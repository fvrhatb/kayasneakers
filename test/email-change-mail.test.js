'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const siteUrl = 'https://sneakers.example.test';
const oldEmail = 'original@example.test';
const newEmail = 'changed@example.test';
const requestKey = 'b'.repeat(32);
const token = 'c'.repeat(64);

function fixture({currentEmail=oldEmail,currentKey=requestKey,destination=newEmail}={}) {
  const updates=[];
  let status='queued',attempts=0;
  const key={user_id:1,request_key:requestKey};
  const pool={
    async execute(sql) {
      if (sql.startsWith('DELETE')) {
        assert.match(sql,/expires_at\s*<=\s*UTC_TIMESTAMP/);
        return [[]];
      }
      assert.match(sql,/u\.email=r\.old_email/);
      assert.match(sql,/u\.password_hash IS NOT NULL/);
      assert.match(sql,/expires_at\s*>\s*UTC_TIMESTAMP/);
      return [[key]];
    },
    async getConnection() {
      let userLocked=false;
      return {
        async query(){}, async beginTransaction(){}, async commit(){}, async rollback(){}, release(){},
        async execute(sql,args) {
          if (/FROM users/.test(sql)) {
            assert.match(sql,/password_hash IS NOT NULL FOR UPDATE/);
            assert.deepEqual(args,[1]);
            userLocked=true;
            return [currentEmail ? [{email:currentEmail}] : []];
          }
          assert.equal(userLocked,true);
          if (sql.startsWith('SELECT')) {
            assert.match(sql,/WHERE r\.user_id=\? AND r\.old_email=\? AND r\.request_key=\?/);
            assert.match(sql,/FOR UPDATE/);
            assert.match(sql,/expires_at\s*>\s*UTC_TIMESTAMP/);
            assert.deepEqual(args,[1,currentEmail,requestKey]);
            return [status==='queued' && currentEmail===oldEmail && currentKey===requestKey
              ? [{new_email:destination,request_key:requestKey,delivery_token:token,attempts}] : []];
          }
          assert.match(sql,/WHERE user_id=\? AND request_key=\?/);
          assert.deepEqual(args.slice(-2),[1,requestKey]);
          updates.push(args);
          status=args[0];
          attempts++;
          return [[]];
        }
      };
    }
  };
  return {pool,updates};
}

test('e-posta değişikliği postası yalnız yeni adrese gider ve yeniden denemede aynı bağlantıyı kullanır',async()=>{
  const {processEmailChangeMail}=require('../src/email-change-mail');
  const {pool,updates}=fixture();
  const outgoing=[];
  const transport={send:async message=>{
    outgoing.push(message);
    if (outgoing.length===1) throw Object.assign(new Error('SMTP bağlantısı kapandı'),{code:'ESOCKET'});
  }};
  const config={siteUrl,mail:{mode:'smtp'},transport};
  assert.equal((await processEmailChangeMail(pool,config)).deferred,1);
  assert.equal((await processEmailChangeMail(pool,config)).sent,1);
  assert.equal(outgoing.length,2);
  const [first,second]=outgoing;
  assert.equal(first.to,newEmail);
  assert.equal(first.url,siteUrl+'/hesabim/eposta-degistir/onay#'+token);
  assert.equal(first.url,second.url);
  assert.equal(first.messageId,second.messageId);
  assert.match(second.html,/60 dakika/);
  assert.doesNotMatch(second.html,/original@example\.test/);
  assert.deepEqual(updates[0].slice(0,2),['queued',token]);
  assert.deepEqual(updates[1].slice(0,2),['sent',null]);
});

test('yerel SMTP yalnız izin verilen yeni adrese gönderir ve kalan istekleri önizler',async()=>{
  const {processEmailChangeMail}=require('../src/email-change-mail');
  const {pool,updates}=fixture();
  const config={siteUrl:'http://127.0.0.1:3217',production:false,
    mail:{mode:'local-smtp',testTo:oldEmail},transport:{send:async()=>assert.fail('posta gönderilmemeli')}};
  assert.equal((await processEmailChangeMail(pool,{...config,production:true})).previewed,0);
  assert.equal((await processEmailChangeMail(pool,{...config,siteUrl})).previewed,0);
  assert.deepEqual(updates,[]);
  assert.equal((await processEmailChangeMail(pool,config)).previewed,1);
  assert.deepEqual(updates[0].slice(0,2),['previewed',token]);

  const allowed=fixture();
  const outgoing=[];
  assert.equal((await processEmailChangeMail(allowed.pool,{...config,mail:{...config.mail,testTo:newEmail},
    transport:{send:async message=>outgoing.push(message)}})).sent,1);
  assert.deepEqual(outgoing.map(message=>message.to),[newEmail]);
  assert.match(outgoing[0].subject,/^\[Yerel test\]/);
  assert.deepEqual(allowed.updates[0].slice(0,2),['sent',null]);
});

test('eskimiş e-posta değişikliği istekleri gönderilmez ve kalıcı ret ham kodu kaldırır',async()=>{
  const {processEmailChangeMail}=require('../src/email-change-mail');
  const config={siteUrl,mail:{mode:'smtp'},transport:{send:async()=>assert.fail('posta gönderilmemeli')}};
  for (const state of [{currentEmail:newEmail},{currentEmail:null},{currentKey:'d'.repeat(32)}]) {
    const {pool,updates}=fixture(state);
    assert.deepEqual(await processEmailChangeMail(pool,config),{sent:0,previewed:0,deferred:0,failed:0});
    assert.deepEqual(updates,[]);
  }
  const {pool,updates}=fixture();
  const rejected={send:async()=>{throw Object.assign(new Error('Alıcı reddedildi'),{code:'SMTP_RECIPIENT_REJECTED'});}};
  assert.equal((await processEmailChangeMail(pool,{...config,transport:rejected})).failed,1);
  assert.deepEqual(updates[0].slice(0,2),['failed',null]);
});
