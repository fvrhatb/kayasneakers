'use strict';

const assert = require('node:assert/strict');
const { createHash,randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth-password');

const requestPath='/hesabim/sifremi-unuttum';
const resetPath='/hesabim/sifre-sifirla';
const digest=value=>createHash('sha256').update(value).digest('hex');

test('parola sıfırlama hesap bilgisini gizler, bağlantı bir kez çalışır ve eski oturumlar kapanır',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const settings={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const name='kaya_test_password_reset_'+randomBytes(6).toString('hex');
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
  const email='customer@example.test';
  const password='parola-ilk-123456';
  const replacement='yeni-parola-123456';
  await pool.execute(`INSERT INTO users(email,name,password_hash,google_subject) VALUES
    (?,'Müşteri',?,NULL),('google@example.test','Google',NULL,'verified-google')`,[email,await hashPassword(password)]);
  const mail={mode:'smtp'};
  let loginRead;
  const appPool={
    getConnection:()=>pool.getConnection(),
    async execute(sql,params) {
      const result=await pool.execute(sql,params);
      if (loginRead && sql.startsWith('SELECT id, role, password_hash FROM users WHERE email')) {
        const barrier=loginRead;
        loginRead=null;
        barrier.selected();
        await barrier.resume;
      }
      return result;
    }
  };
  const app=createApp({pool:appPool,config:{siteUrl:'http://127.0.0.1',production:false,mail}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const origin='http://127.0.0.1:'+server.address().port;
  function request(path,cookie,form) {
    return fetch(origin+path,{headers:cookie ? {Cookie:cookie} : {},method:form?'POST':'GET',
      body:form?new URLSearchParams(form):undefined,redirect:'manual'});
  }
  const formCookie=response=>response.headers.getSetCookie().find(item=>item.startsWith('kaya-form=')).split(';')[0];
  const formToken=html=>html.match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  const form=await request(requestPath);
  assert.equal(form.status,200);
  const guest=formCookie(form),csrf=formToken(await form.text());
  const requestLink=account=>request(requestPath,guest,{_csrf:csrf,email:account});
  const outcomes=await Promise.all([email,'unknown@example.test','google@example.test',email].map(requestLink));
  for (const response of outcomes) {
    assert.equal(response.status,303);
    assert.equal(response.headers.get('location'),requestPath+'?gonderildi=1');
  }
  assert.deepEqual((await pool.execute('SELECT user_id,status FROM password_resets'))[0],[{user_id:1,status:'queued'}]);

  const {processPasswordResetMail}=require('../src/password-reset-mail');
  const sent=[];
  const delivery={siteUrl:origin,mail,transport:{send:async message=>sent.push(message)}};
  await Promise.all([processPasswordResetMail(pool,delivery),processPasswordResetMail(pool,delivery)]);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,email);
  const link=new URL(sent[0].url);
  assert.equal(link.pathname,resetPath);
  assert.equal(link.search,'');
  const token=link.hash.slice(1);
  assert.match(token,/^[a-f0-9]{64}$/);
  const [[row]]=await pool.execute('SELECT token_hash,delivery_token,status FROM password_resets WHERE user_id=1');
  assert.deepEqual(row,{token_hash:digest(token),delivery_token:null,status:'sent'});
  await pool.execute('UPDATE password_resets SET requested_at=UTC_TIMESTAMP()-INTERVAL 3 MINUTE WHERE user_id=1');
  assert.equal((await requestLink(email)).status,303);
  const [[stillActive]]=await pool.execute('SELECT token_hash,delivery_token,status FROM password_resets WHERE user_id=1');
  assert.deepEqual(stillActive,row);

  const login=secret=>request('/hesabim/giris',guest,{_csrf:csrf,email,password:secret});
  const existing=await login(password);
  assert.equal(existing.status,303);
  const session=existing.headers.getSetCookie().find(item=>item.startsWith('kaya-session=')).split(';')[0];
  assert.equal((await request(resetPath,guest)).status,200);
  const newPassword={token,password:replacement,password_confirmation:replacement};
  assert.equal((await request(resetPath,guest,newPassword)).status,403);
  assert.equal((await request(resetPath,guest,{_csrf:csrf,...newPassword,password_confirmation:'does-not-match'})).status,422);
  const captured=Promise.withResolvers();
  const hold=Promise.withResolvers();
  loginRead={selected:captured.resolve,resume:hold.promise};
  const staleLogin=login(password);
  let results;
  try {
    await Promise.race([captured.promise,staleLogin.then(()=>assert.fail('Parola satırı okunmadan giriş isteği tamamlandı.'))]);
    results=await Promise.all([1,2].map(()=>request(resetPath,guest,{_csrf:csrf,...newPassword})));
  } finally { hold.resolve(); }
  assert.deepEqual(results.map(response=>response.status).sort(),[303,422]);
  assert.equal((await staleLogin).status,401);
  assert.equal(results.find(response=>response.status===303).headers.get('location'),resetPath+'?tamam=1');
  assert.equal((await request('/hesabim/profil',session)).headers.get('location'),'/hesabim');
  assert.equal((await login(password)).status,401);
  assert.equal((await login(replacement)).status,303);

  assert.equal((await requestLink(email)).status,303);
  await processPasswordResetMail(pool,delivery);
  const expired=new URL(sent.at(-1).url).hash.slice(1);
  await pool.execute('UPDATE password_resets SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE user_id=1');
  assert.equal((await request(resetPath,guest,{_csrf:csrf,...newPassword,token:expired})).status,422);

  await pool.execute('DELETE FROM password_resets WHERE user_id=1');
  mail.mode='disabled';
  const unavailable=await Promise.all([requestLink(email),requestLink('another@example.test')]);
  for (const response of unavailable) {
    assert.equal(response.status,503);
    assert.match(await response.text(),/Şifre sıfırlama e-postası şu anda gönderilemiyor/);
  }
  assert.equal((await pool.execute('SELECT COUNT(*) AS total FROM password_resets'))[0][0].total,0);
});
