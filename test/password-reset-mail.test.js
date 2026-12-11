'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const siteUrl = 'https://sneakers.example.test';
const email = 'customer@example.test';
const requestKey = 'b'.repeat(32);
const token = 'c'.repeat(64);

function fixture({usable=true,passwordAccount=true}={}) {
  const updates=[];
  let status='queued', attempts=0;
  const key={user_id:1,request_key:requestKey};
  const pool={
    async execute(sql) {
      if (sql.startsWith('DELETE')) {
        assert.match(sql,/expires_at\s*<=\s*UTC_TIMESTAMP/);
        return [[]];
      }
      assert.match(sql,/JOIN users/);
      assert.match(sql,/password_hash IS NOT NULL/);
      assert.match(sql,/expires_at\s*>\s*UTC_TIMESTAMP/);
      return [[key]];
    },
    async getConnection() {
      let userLocked=false;
      return {
        async query(){}, async beginTransaction(){}, async commit(){}, async rollback(){}, release(){},
        async execute(sql,args) {
          if (/FROM users/.test(sql)) {
            assert.match(sql,/FOR UPDATE/);
            assert.match(sql,/password_hash IS NOT NULL/);
            assert.deepEqual(args,[1]);
            userLocked=true;
            return [passwordAccount?[{email}]:[]];
          }
          assert.equal(userLocked,true);
          if (sql.startsWith('SELECT')) {
            assert.match(sql,/FOR UPDATE/);
            assert.match(sql,/expires_at\s*>\s*UTC_TIMESTAMP/);
            assert.deepEqual(args,[1,email,requestKey]);
            return [status==='queued' && usable ? [{email,request_key:requestKey,delivery_token:token,attempts}] : []];
          }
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

test('sıfırlama postası yeniden denemede aynı bağlantıyı ve mesaj kimliğini kullanır',async()=>{
  const {processPasswordResetMail}=require('../src/password-reset-mail');
  const {pool,updates}=fixture();
  const outgoing=[];
  const transport={send:async message=>{
    outgoing.push(message);
    if (outgoing.length===1) throw Object.assign(new Error('SMTP bağlantısı kapandı'),{code:'ESOCKET'});
  }};
  const config={siteUrl,mail:{mode:'smtp'},transport};
  assert.equal((await processPasswordResetMail(pool,config)).deferred,1);
  assert.equal((await processPasswordResetMail(pool,config)).sent,1);
  assert.equal(outgoing.length,2);
  const [first,second]=outgoing;
  assert.equal(first.to,email);
  assert.equal(first.url,siteUrl+'/hesabim/sifre-sifirla#'+token);
  assert.equal(first.url,second.url);
  assert.equal(first.messageId,second.messageId);
  assert.match(second.html,/30 dakika/);
  assert.equal(updates[0][0],'queued');
  assert.equal(updates[0][1],token);
  assert.equal(updates[1][0],'sent');
  assert.equal(updates[1][1],null);
});

test('yerel SMTP izin listesi dışındaki sıfırlama isteği yalnız yerel veritabanında önizlenir',async()=>{
  const {processPasswordResetMail}=require('../src/password-reset-mail');
  const {pool,updates}=fixture();
  const config={siteUrl:'http://127.0.0.1:3217',production:false,
    mail:{mode:'local-smtp',testTo:'different@example.test'},transport:{send:async()=>assert.fail('posta gönderilmemeli')}};
  assert.equal((await processPasswordResetMail(pool,{...config,production:true})).previewed,0);
  assert.equal((await processPasswordResetMail(pool,{...config,siteUrl})).previewed,0);
  assert.deepEqual(updates,[]);
  assert.equal((await processPasswordResetMail(pool,config)).previewed,1);
  assert.deepEqual(updates[0].slice(0,2),['previewed',token]);
});

test('sıfırlama kuyruğu kilit altında eskimiş istekleri ve parolasız hesapları atlar',async()=>{
  const {processPasswordResetMail}=require('../src/password-reset-mail');
  const config={siteUrl,mail:{mode:'smtp'},transport:{send:async()=>assert.fail('posta gönderilmemeli')}};
  for (const state of [{usable:false},{passwordAccount:false}]) {
    const {pool,updates}=fixture(state);
    assert.deepEqual(await processPasswordResetMail(pool,config),{sent:0,previewed:0,deferred:0,failed:0});
    assert.deepEqual(updates,[]);
  }
});
