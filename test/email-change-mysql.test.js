'use strict';

const assert = require('node:assert/strict');
const { createHash,randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth-password');
const { queueEmailVerification } = require('../src/email-verification');
const { queuePasswordReset } = require('../src/password-reset');
const { googleAccount } = require('../src/google-auth');

const profile='/hesabim/profil';
const changePath=profile+'/eposta';
const confirmPath='/hesabim/eposta-degistir/onay';
const digest=token=>createHash('sha256').update(token).digest('hex');
const hex=()=>randomBytes(32).toString('hex');

test('yeni e-posta yalnız aynı hesap bağlantıyı onayladığında etkinleşir, eski giriş ve güvenlik bağlantıları iptal edilir',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const settings={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const name='kaya_test_email_change_'+randomBytes(6).toString('hex');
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
  const replacement='new@example.test';
  const occupied='google@example.test';
  const password='mevcut-parola-123';
  await pool.execute(`INSERT INTO users(email,name,password_hash,google_subject) VALUES
    (?,'Müşteri',?,'initial-google'),(?,'Google',NULL,'other-google')`,[email,await hashPassword(password),occupied]);
  async function seedSession(id) {
    const token=hex(),csrf=hex();
    await pool.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [digest(token),id,csrf]);
    return {cookie:'kaya-session='+token,csrf};
  }
  const active=await seedSession(1),other=await seedSession(1),google=await seedSession(2);
  await queueEmailVerification(pool,1,email);
  await queuePasswordReset(pool,email);
  const mail={mode:'smtp'};
  const app=createApp({pool,config:{siteUrl:'http://127.0.0.1',production:false,mail}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const origin='http://127.0.0.1:'+server.address().port;
  function request(path,cookie,form) {
    return fetch(origin+path,{headers:cookie ? {Cookie:cookie} : {},method:form?'POST':'GET',
      body:form?new URLSearchParams(form):undefined,redirect:'manual'});
  }

  assert.match(await (await request(profile,active.cookie)).text(),/id="eposta-degistir"/);
  const send=(member,target,secret=password)=>request(changePath,member.cookie,{_csrf:member.csrf,email:target,current_password:secret});
  assert.equal((await send(active,occupied)).status,409);
  assert.equal((await send(active,replacement,'wrong-secret')).status,422);
  assert.equal((await send(google,replacement)).status,403);
  assert.equal((await request(changePath,active.cookie,{email:replacement,current_password:password})).status,403);
  const queued=await send(active,replacement);
  assert.equal(queued.status,303);
  assert.equal(queued.headers.get('location'),profile+'#eposta-degistir');
  const [[before]]=await pool.execute('SELECT email FROM users WHERE id=1');
  assert.equal(before.email,email);
  const profileHtml=await (await request(profile,active.cookie)).text();
  assert.match(profileHtml,/new@example\.test/);
  assert.doesNotMatch(profileHtml,/eposta-degistir\/onay#[a-f0-9]+/);

  const {processEmailChangeMail}=require('../src/email-change-mail');
  const sent=[];
  const delivery={siteUrl:origin,mail,transport:{send:async message=>sent.push(message)}};
  await Promise.all([processEmailChangeMail(pool,delivery),processEmailChangeMail(pool,delivery)]);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,replacement);
  const url=new URL(sent[0].url);
  assert.equal(url.pathname,confirmPath);
  assert.equal(url.search,'');
  const token=url.hash.slice(1);
  assert.match(token,/^[a-f0-9]{64}$/);
  const [[stored]]=await pool.execute('SELECT token_hash,delivery_token,status FROM email_changes WHERE user_id=1');
  assert.deepEqual(stored,{token_hash:digest(token),delivery_token:null,status:'sent'});
  const opened=await request(confirmPath,active.cookie);
  assert.equal(opened.status,200);
  assert.equal(opened.headers.get('referrer-policy'),'same-origin');
  assert.equal((await pool.execute('SELECT email FROM users WHERE id=1'))[0][0].email,email);

  function confirm(member) { return request(confirmPath,member.cookie,{_csrf:member.csrf,token}); }
  assert.equal((await confirm(google)).status,422);
  await pool.execute("INSERT INTO users(email,name) VALUES (?,'Yeni kayıt')",[replacement]);
  assert.equal((await confirm(active)).status,409);
  await pool.execute('DELETE FROM users WHERE email=?',[replacement]);
  const confirmed=await confirm(active);
  assert.equal(confirmed.status,303);
  assert.equal(confirmed.headers.get('location'),profile+'?eposta=guncellendi#eposta-degistir');
  const setCookie=confirmed.headers.getSetCookie().find(value=>value.startsWith('kaya-session='));
  const rotated=setCookie.split(';')[0];
  assert.notEqual(rotated,active.cookie);
  const updatedPage=await request(confirmed.headers.get('location'),rotated);
  assert.equal(updatedPage.status,200);
  const updatedHtml=await updatedPage.text();
  assert.match(updatedHtml,/new@example\.test/);
  const csrf=updatedHtml.match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  assert.equal((await confirm({cookie:rotated,csrf})).status,422);
  assert.equal((await request(profile,other.cookie)).headers.get('location'),'/hesabim');
  const [[updated]]=await pool.execute('SELECT email,email_verified_at,google_subject FROM users WHERE id=1');
  assert.equal(updated.email,replacement);
  assert.ok(updated.email_verified_at);
  assert.equal(updated.google_subject,'initial-google');
  assert.equal((await googleAccount(pool,{subject:'initial-google',email,name:'Müşteri'})).id,1);
  for (const table of ['email_changes','password_resets','email_verifications']) {
    assert.equal((await pool.query('SELECT COUNT(*) AS n FROM ?? WHERE user_id=1',[table]))[0][0].n,0);
  }
  const form=await request('/hesabim');
  const guest=form.headers.getSetCookie().find(value=>value.startsWith('kaya-form=')).split(';')[0];
  const guestCsrf=(await form.text()).match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  assert.equal((await request('/hesabim/giris',guest,{_csrf:guestCsrf,email,password})).status,401);
  assert.equal((await request('/hesabim/giris',guest,{_csrf:guestCsrf,email:replacement,password})).status,303);

  const changed={cookie:rotated,csrf};
  assert.equal((await send(changed,'older@example.test')).status,303);
  const readToken=async()=>(await pool.execute('SELECT delivery_token FROM email_changes WHERE user_id=1'))[0][0].delivery_token;
  const superseded=await readToken();
  assert.equal((await send(changed,'latest@example.test')).status,303);
  const expiring=await readToken();
  assert.notEqual(expiring,superseded);
  const submitToken=token=>request(confirmPath,rotated,{_csrf:csrf,token});
  assert.equal((await submitToken(superseded)).status,422);
  await pool.execute('UPDATE email_changes SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE user_id=1');
  assert.equal((await submitToken(expiring)).status,422);
  assert.equal((await pool.execute('SELECT email FROM users WHERE id=1'))[0][0].email,replacement);
});
