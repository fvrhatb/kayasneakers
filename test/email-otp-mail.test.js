'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const recipient='customer@example.test';
const challenge='a'.repeat(64);
const actor='b'.repeat(64);
const otp='007842';
const siteUrl='https://sneakers.example.test';
const privateValues=new RegExp(`${otp}|${challenge}`);

function queueFixture({email=recipient,verified=1,enabled=1,purpose='login',code=otp,actorActive=1}={}) {
  const updates=[];
  let state='queued';
  let attempts=0;
  const pool={
    async execute(sql) {
      if (sql.startsWith('DELETE')) {
        assert.match(sql,/expires_at\s*<=\s*UTC_TIMESTAMP/);
        return [[]];
      }
      assert.match(sql,/FROM email_otp_challenges/);
      assert.match(sql,/expires_at>UTC_TIMESTAMP/);
      return [[{user_id:1,challenge_hash:challenge}]];
    },
    async getConnection() {
      let userLocked=false;
      return {
        async query(){},async beginTransaction(){},async commit(){},async rollback(){},release(){},
        async execute(sql,args) {
          if (sql.includes('FROM users')) {
            assert.match(sql,/FOR UPDATE/);
            assert.deepEqual(args,[1]);
            userLocked=true;
            return [email ? [{email,verified,email_otp_enabled:enabled}] : []];
          }
          assert.equal(userLocked,true);
          if (sql.startsWith('SELECT') && sql.includes('FROM sessions')) {
            assert.match(sql,/expires_at>UTC_TIMESTAMP/);
            assert.deepEqual(args,[actor,1]);
            return [actorActive ? [{active:1}] : []];
          }
          if (sql.startsWith('SELECT')) {
            assert.match(sql,/FOR UPDATE/);
            assert.deepEqual(args,[challenge,1]);
            return [state==='queued' ? [{recipient,purpose,delivery_code:code,delivery_attempts:attempts,
              actor_session_hash:purpose==='login' ? null : actor}] : []];
          }
          assert.match(sql,/UPDATE email_otp_challenges/);
          assert.match(sql,/delivery_attempts=delivery_attempts\+1/);
          assert.equal(args.at(-1),challenge);
          updates.push(args);
          [state,code]=args;
          attempts++;
          return [[]];
        }
      };
    }
  };
  return {pool,updates};
}

test('doğrulama kodu başarısız gönderimde korunur ve SMTP kabul edince kaldırılır',async()=>{
  const {processEmailOtpMail}=require('../src/email-otp-mail');
  const {pool,updates}=queueFixture();
  const outgoing=[];
  const transport={send:async message=>{
    outgoing.push(message);
    if (outgoing.length===1) throw Object.assign(new Error('SMTP iletiyi kabul edemedi'),{code:'ESOCKET'});
  }};
  const config={siteUrl,mail:{mode:'smtp'},transport};
  assert.equal((await processEmailOtpMail(pool,config)).deferred,1);
  assert.equal((await processEmailOtpMail(pool,config)).sent,1);
  assert.equal((await processEmailOtpMail(pool,config)).sent,0);
  assert.equal(outgoing.length,2);
  assert.equal(outgoing[0].messageId,outgoing[1].messageId);
  assert.deepEqual(updates.map(update=>update.slice(0,2)),[['queued',otp],['sent',null]]);
  for (const message of outgoing) {
    assert.equal(message.to,recipient);
    assert.equal(message.url,siteUrl+'/hesabim/iki-adimli');
    assert.match(message.text,/Doğrulama kodu: 007842/);
    assert.match(message.html,/007842/);
    assert.match(message.text,/10 dakika/);
    assert.doesNotMatch(message.url+message.messageId,privateValues);
  }
});

test('yerel önizlemede kod saklanır ve yalnız izin verilen alıcı gerçek SMTP kullanır',async()=>{
  const {processEmailOtpMail}=require('../src/email-otp-mail');
  const local='http://127.0.0.1:3217';
  const {pool,updates}=queueFixture();
  const config={siteUrl:local,production:false,mail:{mode:'local-smtp',testTo:'developer@example.test'},
    transport:{send:async()=>assert.fail('İzinsiz adrese kod gönderilemez')}};
  assert.equal((await processEmailOtpMail(pool,{...config,siteUrl})).previewed,0);
  assert.equal((await processEmailOtpMail(pool,{...config,production:true})).previewed,0);
  assert.equal((await processEmailOtpMail(pool,{...config,db:{host:'database.example.test'}})).previewed,0);
  assert.deepEqual(updates,[]);
  assert.equal((await processEmailOtpMail(pool,config)).previewed,1);
  assert.deepEqual(updates[0].slice(0,2),['previewed',otp]);

  const allowed=queueFixture({enabled:0,purpose:'enable'});
  const outgoing=[];
  assert.equal((await processEmailOtpMail(allowed.pool,{...config,mail:{...config.mail,testTo:recipient},
    transport:{send:async message=>outgoing.push(message)}})).sent,1);
  assert.match(outgoing[0].subject,/^\[Yerel test\]/);
  assert.match(outgoing[0].text,/açmak için/);
  assert.deepEqual(allowed.updates[0].slice(0,2),['sent',null]);
});

test('güncel olmayan hesap ve oturum için posta gönderilmez ve ham kod kaldırılır',async()=>{
  const {processEmailOtpMail}=require('../src/email-otp-mail');
  const config={siteUrl,mail:{mode:'smtp'},transport:{send:async()=>assert.fail('Geçersiz istek için posta gönderilemez')}};
  for (const input of [{email:'changed@example.test'},{verified:0},{enabled:0},
    {purpose:'disable',actorActive:0},{purpose:'enable'},{code:'0000'}]) {
    const {pool,updates}=queueFixture(input);
    assert.equal((await processEmailOtpMail(pool,config)).failed,1);
    assert.deepEqual(updates[0].slice(0,2),['failed',null]);
  }

  const {pool,updates}=queueFixture();
  const rejected={send:async()=>{throw Object.assign(new Error('SMTP alıcıyı kabul etmedi'),{code:'SMTP_RECIPIENT_REJECTED'});}};
  assert.equal((await processEmailOtpMail(pool,{...config,transport:rejected})).failed,1);
  assert.deepEqual(updates[0].slice(0,2),['failed',null]);
});
