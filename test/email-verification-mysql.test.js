'use strict';

const assert = require('node:assert/strict');
const {createHash,randomBytes} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const {createApp} = require('../src/app');

test('parolalı kayıtta doğrulama postası kuyruklanır ve bağlantı yalnız kendi hesabında bir kez çalışır',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const config={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const name='kaya_test_email_verify_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...config,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[name]);
  const pool=mysql.createPool({...config,database:name,connectionLimit:4});
  let server;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    await pool.end();
    try { await db.query('DROP DATABASE ??',[name]); } finally { await db.end(); }
  });
  await db.query('USE ??',[name]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  const siteUrl='http://127.0.0.1';
  const mail={mode:'smtp'};
  const app=createApp({pool,config:{siteUrl,production:false,mail}});
  server=await new Promise(resolve=>{const http=app.listen(0,'127.0.0.1',()=>resolve(http));});
  const origin=siteUrl+':'+server.address().port;
  function request(path,cookie,form) {
    return fetch(origin+path,{headers:cookie ? {Cookie:cookie} : {},method:form?'POST':'GET',
      body:form?new URLSearchParams(form):undefined,redirect:'manual'});
  }
  const csrf=html=>html.match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  const cookie=(response,name)=>response.headers.getSetCookie().find(item=>item.startsWith(name+'=')).split(';')[0];
  const email='first@example.test';
  const form=await request('/hesabim?mod=kayit');
  const guest=cookie(form,'kaya-form');
  const registration={_csrf:csrf(await form.text()),email,password:'uzun-sifre-123',name:'Birinci'};
  assert.equal((await request('/hesabim/kayit',guest,{...registration,email:'a..b@example.test'})).status,422);
  assert.equal((await pool.execute('SELECT COUNT(*) AS n FROM email_verifications'))[0][0].n,0);
  const signup=await request('/hesabim/kayit',guest,registration);
  assert.equal(signup.status,303);
  const member=cookie(signup,'kaya-session');
  const verify='/hesabim/eposta-dogrula';
  const resend=verify+'/yeniden-gonder';
  const profile=await request('/hesabim/profil',member);
  const profileHtml=await profile.text();
  assert.match(profileHtml,/eposta-dogrulama/);
  assert.match(profileHtml,/yeniden-gonder/);
  const csrfMember=csrf(profileHtml);
  const [queued]=await pool.execute('SELECT user_id,status FROM email_verifications');
  assert.deepEqual(queued,[{user_id:1,status:'queued'}]);
  assert.equal((await request(resend,member,{_csrf:csrfMember})).status,429);

  const {processEmailVerificationMail}=require('../src/email-verification');
  const outgoing=[];
  const work={siteUrl:origin,mail,transport:{send:async message=>outgoing.push(message)}};
  let uncertain;
  const retry=await processEmailVerificationMail(pool,{...work,transport:{send:async message=>{
    uncertain=message;
    throw Object.assign(new Error('connection lost'),{code:'ESOCKET'});
  }}});
  assert.equal(retry.deferred,1);
  await pool.execute('UPDATE email_verifications SET available_at=UTC_TIMESTAMP(6) WHERE user_id=1');
  await Promise.all([processEmailVerificationMail(pool,work),processEmailVerificationMail(pool,work)]);
  assert.equal(outgoing.length,1);
  assert.equal(outgoing[0].messageId,uncertain.messageId);
  assert.equal(outgoing[0].url,uncertain.url);
  assert.equal(outgoing[0].to,email);
  assert.match(outgoing[0].html,/E-postanı doğrula/);
  const url=new URL(outgoing[0].url);
  assert.equal(url.pathname,verify);
  assert.equal(url.search,'');
  const token=url.hash.slice(1);
  assert.match(token,/^[a-f0-9]{64}$/);
  const [[row]]=await pool.execute('SELECT token_hash,delivery_token,status FROM email_verifications WHERE user_id=1');
  assert.deepEqual(row,{token_hash:createHash('sha256').update(token).digest('hex'),delivery_token:null,status:'sent'});
  const visited=await request(verify,member);
  assert.equal(visited.status,200);
  assert.equal(visited.headers.get('referrer-policy'),'same-origin');
  assert.equal((await pool.execute('SELECT email_verified_at FROM users WHERE id=1'))[0][0].email_verified_at,null);
  assert.equal((await request(verify,member,{token})).status,403);
  const otherSession='e'.repeat(64),otherCsrf='a'.repeat(64);
  await pool.execute("INSERT INTO users(email,name) VALUES ('other@example.test','Başka')");
  await pool.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES (?,2,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
    [createHash('sha256').update(otherSession).digest('hex'),otherCsrf]);
  assert.equal((await request(verify,'kaya-session='+otherSession,{_csrf:otherCsrf,token})).status,422);
  const results=await Promise.all([1,2].map(()=>request(verify,member,{_csrf:csrfMember,token})));
  assert.deepEqual(results.map(response=>response.status).sort(),[303,422]);
  assert.ok((await pool.execute('SELECT email_verified_at FROM users WHERE id=1'))[0][0].email_verified_at);
  assert.equal((await pool.execute('SELECT COUNT(*) AS n FROM email_verifications'))[0][0].n,0);

  const other='kaya-session='+otherSession;
  assert.equal((await request(resend,other,{_csrf:otherCsrf})).status,303);
  await processEmailVerificationMail(pool,work);
  const expiredToken=new URL(outgoing.at(-1).url).hash.slice(1);
  await pool.execute(`UPDATE email_verifications SET requested_at=UTC_TIMESTAMP()-INTERVAL 25 HOUR,
    expires_at=UTC_TIMESTAMP()-INTERVAL 1 HOUR WHERE user_id=2`);
  assert.equal((await request(verify,other,{_csrf:otherCsrf,token:expiredToken})).status,422);
  assert.equal((await request(resend,other,{_csrf:otherCsrf})).status,303);
  await processEmailVerificationMail(pool,work);
  const renewed=new URL(outgoing.at(-1).url).hash.slice(1);
  assert.notEqual(renewed,expiredToken);
  assert.equal((await request(verify,other,{_csrf:otherCsrf,token:expiredToken})).status,422);
  assert.equal((await request(verify,other,{_csrf:otherCsrf,token:renewed})).status,303);
});
