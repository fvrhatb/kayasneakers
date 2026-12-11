'use strict';

const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {readFile}=require('node:fs/promises');
const test=require('node:test');
const mysql=require('mysql2/promise');
const {createApp}=require('../src/app');
const {hashPassword}=require('../src/auth-password');

test('e-posta koduyla doğrulama açılır, giriş tamamlanır ve doğrulama kapatılır',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const settings={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database='kaya_test_email_otp_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...settings,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[database]);
  const pool=mysql.createPool({...settings,database,connectionLimit:6});
  let server;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    await pool.end();
    try { await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  const email='member@example.test',password='mevcut-parola-123';
  await pool.execute("INSERT INTO users(email,name,password_hash,email_verified_at) VALUES (?,'Kaya Test',?,UTC_TIMESTAMP(6))",[email,await hashPassword(password)]);
  const mail={mode:'smtp'};
  const app=createApp({pool,config:{siteUrl:'http://127.0.0.1',production:false,mail}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const origin='http://127.0.0.1:'+server.address().port;
  const challenge='/hesabim/iki-adimli',profile='/hesabim/profil';
  function browser(){
    const jar=new Map();
    let csrf;
    async function send(path,form) {
      const cookie=[...jar].map(([key,value])=>key+'='+value).join('; ');
      const response=await fetch(origin+path,{headers:{Cookie:cookie},method:form?'POST':'GET',
        body:form?new URLSearchParams({_csrf:csrf,...form}):undefined,redirect:'manual'});
      for (const header of response.headers.getSetCookie()) {
        const [key,value]=header.split(';')[0].split('=');
        if (value) jar.set(key,value); else jar.delete(key);
      }
      const body=await response.text();
      csrf=body.match(/name="_csrf" value="([a-f0-9]{64})"/)?.[1] || csrf;
      return {status:response.status,location:response.headers.get('location'),body};
    }
    return {send,jar};
  }
  const owner=browser(),visitor=browser();
  const firstFactor=async client=>{
    await client.send('/hesabim');
    return client.send('/hesabim/giris',{email,password});
  };
  assert.equal((await firstFactor(owner)).location,'/hesabim');
  const settingsPage=await owner.send(profile);
  assert.match(settingsPage.body,/İki adımlı doğrulamayı aç/);
  assert.equal((await owner.send(profile+'/eposta',{email:'replacement@example.test',current_password:password})).status,303);
  assert.equal((await owner.send(challenge+'/ayar',{action:'enable'})).location,challenge);
  assert.equal((await pool.execute('SELECT email_otp_enabled FROM users WHERE id=1'))[0][0].email_otp_enabled,0);

  const {processEmailOtpMail}=require('../src/email-otp-mail');
  async function codeFromMail() {
    const sent=[];
    await processEmailOtpMail(pool,{siteUrl:origin,mail,transport:{send:async message=>sent.push(message)}});
    assert.equal(sent.length,1);
    assert.equal(sent[0].to,email);
    const code=sent[0].text.match(/\b\d{6}\b/)?.[0];
    assert.ok(code);
    assert.equal((await pool.execute('SELECT delivery_code FROM email_otp_challenges'))[0][0].delivery_code,null);
    return code;
  }
  const setupCode=await codeFromMail();
  assert.doesNotMatch((await owner.send(challenge)).body,/Yerel test kodu/);
  assert.equal((await owner.send(challenge,{code:setupCode})).status,303);
  assert.match((await owner.send(profile)).body,/İki adımlı doğrulamayı kapat/);
  assert.equal((await pool.execute('SELECT email_otp_enabled FROM users WHERE id=1'))[0][0].email_otp_enabled,1);
  assert.equal((await pool.execute('SELECT COUNT(*) AS n FROM email_changes WHERE user_id=1'))[0][0].n,0);
  assert.equal((await owner.send(profile+'/eposta',{email:'replacement@example.test',current_password:password})).status,409);

  assert.equal((await firstFactor(visitor)).location,challenge);
  assert.equal(visitor.jar.has('kaya-session'),false);
  assert.equal((await visitor.send(profile)).location,'/hesabim');
  await visitor.send(challenge);
  const loginCode=await codeFromMail();
  const nobody=browser();
  await nobody.send('/hesabim');
  assert.ok([422,410].includes((await nobody.send(challenge,{code:loginCode})).status));
  const wrong=loginCode==='000000'?'000001':'000000';
  assert.equal((await visitor.send(challenge,{code:wrong})).status,422);
  assert.equal(visitor.jar.has('kaya-session'),false);
  assert.equal((await visitor.send(challenge,{code:loginCode})).location,'/hesabim');
  assert.equal((await visitor.send(profile)).status,200);
  assert.equal((await pool.execute('SELECT COUNT(*) AS n FROM email_otp_challenges'))[0][0].n,0);

  const locked=browser();
  assert.equal((await firstFactor(locked)).location,challenge);
  await locked.send(challenge);
  const lockedCode=await codeFromMail();
  for (let attempt=0;attempt<5;attempt++) {
    assert.equal((await locked.send(challenge,{code:lockedCode==='000000'?'000001':'000000'})).status,422);
  }
  assert.equal((await locked.send(challenge,{code:lockedCode})).status,422);
  assert.equal(locked.jar.has('kaya-session'),false);

  const checkout=browser();
  await checkout.send('/hesabim?devam=odeme');
  const checkoutGate=await checkout.send('/hesabim/giris',{email,password,devam:'odeme'});
  assert.equal(checkoutGate.location,challenge+'?devam=odeme');
  const checkoutPrompt=await checkout.send(checkoutGate.location);
  assert.match(checkoutPrompt.body,/href="\/hesabim\?devam=odeme"/);
  assert.match(checkoutPrompt.body,/action="\/hesabim\/iki-adimli\?devam=odeme"/);
  const checkoutCode=await codeFromMail();
  await pool.execute("UPDATE email_otp_challenges SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE purpose='login'");
  const expired=await checkout.send(checkoutGate.location,{code:checkoutCode});
  assert.equal(expired.status,422);
  assert.match(expired.body,/href="\/hesabim\?devam=odeme"/);

  assert.equal((await visitor.send(challenge+'/ayar',{action:'disable'})).location,challenge);
  const closingCode=await codeFromMail();
  await visitor.send(challenge);
  assert.equal((await visitor.send(challenge,{code:closingCode})).status,303);
  assert.equal((await pool.execute('SELECT email_otp_enabled FROM users WHERE id=1'))[0][0].email_otp_enabled,0);
  assert.equal((await firstFactor(browser())).location,'/hesabim');
});
