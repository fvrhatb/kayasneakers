'use strict';

const assert = require('node:assert/strict');
const { createHash,randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { hashPassword,verifyPassword } = require('../src/auth-password');
const { queuePasswordReset } = require('../src/password-reset');

const changePath='/hesabim/profil/sifre';
const hex=()=>randomBytes(32).toString('hex');
const digest=token=>createHash('sha256').update(token).digest('hex');

test('hesaptan parola değişikliği mevcut parolayı doğrular, oturumu yeniler ve eski sıfırlamaları iptal eder',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const settings={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const name='kaya_test_password_change_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...settings,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[name]);
  const pool=mysql.createPool({...settings,database:name,connectionLimit:5});
  let server;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    await pool.end();
    try { await db.query('DROP DATABASE ??',[name]); } finally { await db.end(); }
  });
  await db.query('USE ??',[name]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  const email='account@example.test';
  const current='mevcut-parola-123';
  const newPassword='yeni-parola-456';
  const original=await hashPassword(current);
  await pool.execute(`INSERT INTO users(email,name,password_hash,google_subject) VALUES
    (?,'Müşteri',?,NULL),('google@example.test','Google',NULL,'trusted-google')`,[email,original]);
  async function seedSession(id) {
    const token=hex(),csrf=hex();
    await pool.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [digest(token),id,csrf]);
    return {cookie:'kaya-session='+token,csrf};
  }
  const active=await seedSession(1),other=await seedSession(1),google=await seedSession(2);
  await queuePasswordReset(pool,email);
  const app=createApp({pool,config:{siteUrl:'http://127.0.0.1',production:false}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const origin='http://127.0.0.1:'+server.address().port;
  function request(path,cookie,form) {
    return fetch(origin+path,{headers:cookie ? {Cookie:cookie} : {},method:form?'POST':'GET',
      body:form?new URLSearchParams(form):undefined,redirect:'manual'});
  }
  const profile='/hesabim/profil';
  assert.match(await (await request('/hesabim',active.cookie)).text(),/href="\/hesabim\/profil#sifre-degistir"/);
  const profileHtml=await (await request(profile,active.cookie)).text();
  assert.match(profileHtml,/action="\/hesabim\/profil\/sifre#sifre-degistir"/);
  assert.match(profileHtml,/name="current_password"[^>]*autocomplete="current-password"/);
  assert.match(profileHtml,/name="password_confirmation"[^>]*autocomplete="new-password"/);
  assert.doesNotMatch(await (await request(profile,google.cookie)).text(),/action="\/hesabim\/profil\/sifre/);
  const fields={current_password:current,password:newPassword,password_confirmation:newPassword};
  const submit=(member,body={})=>request(changePath,member.cookie,{_csrf:member.csrf,...fields,...body});
  assert.equal((await request(changePath,active.cookie,fields)).status,403);
  assert.equal((await submit(google)).status,403);
  const wrong=await submit(active,{current_password:'yanlis-parola-789'});
  assert.equal(wrong.status,422);
  const wrongHtml=await wrong.text();
  assert.match(wrongHtml,/Mevcut şifren hatalı/);
  assert.doesNotMatch(wrongHtml,/yanlis-parola-789|yeni-parola-456/);
  assert.equal((await submit(active,{password_confirmation:'eslesmeyen-parola'})).status,422);
  assert.equal((await submit(active,{password:current,password_confirmation:current})).status,422);
  const [[before]]=await pool.execute('SELECT password_hash FROM users WHERE id=1');
  assert.equal(before.password_hash,original);

  const saved=await submit(active);
  assert.equal(saved.status,303);
  assert.equal(saved.headers.get('location'),profile+'?sifre=guncellendi#sifre-degistir');
  const rotated=saved.headers.getSetCookie().find(line=>line.startsWith('kaya-session=')).split(';')[0];
  assert.notEqual(rotated,active.cookie);
  const after=await request(saved.headers.get('location'),rotated);
  assert.equal(after.status,200);
  assert.match(await after.text(),/Şifren güncellendi/);
  for (const stale of [active,other]) {
    const rejected=await request(profile,stale.cookie);
    assert.equal(rejected.headers.get('location'),'/hesabim');
    assert.ok(rejected.headers.getSetCookie().every(line=>!line.startsWith('kaya-session=')));
  }
  assert.equal((await request(profile,google.cookie)).status,200);
  const [[updated]]=await pool.execute('SELECT password_hash FROM users WHERE id=1');
  assert.equal(await verifyPassword(newPassword,updated.password_hash),true);
  assert.equal(await verifyPassword(current,updated.password_hash),false);
  assert.equal((await pool.execute('SELECT COUNT(*) AS total FROM password_resets WHERE user_id=1'))[0][0].total,0);
});
