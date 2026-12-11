'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const siteUrl = 'https://sneakers.example.test';
const recipient = 'member@example.test';
const requestKey = 'b'.repeat(32);
const reportToken = 'c'.repeat(64);
const signedInEpoch = Date.UTC(2026,11,10,22,43)/1000;

function fixture({email=recipient,verified=1,label='Firefox · Windows',report=null}={}) {
  const updates=[];
  let status='queued',attempts=0;
  const pool={
    async execute(sql) {
      if (sql.startsWith('DELETE FROM login_devices')) return [[]];
      if (sql.startsWith('DELETE FROM login_alerts')) {
        assert.match(sql,/signed_in_at\s*<=\s*UTC_TIMESTAMP\(6\)\s*-\s*INTERVAL 30 DAY/);
        return [[]];
      }
      assert.match(sql,/FROM login_alerts/);
      return [[{id:5,user_id:1}]];
    },
    async getConnection() {
      let userLocked=false;
      return {
        async query(){},async beginTransaction(){},async commit(){},async rollback(){},release(){},
        async execute(sql,args) {
          if (/FROM users u/.test(sql)) {
            assert.match(sql,/u\.email_verified_at IS NOT NULL OR u\.google_subject IS NOT NULL/);
            assert.match(sql,/FOR UPDATE/);
            assert.deepEqual(args,[1]);
            userLocked=true;
            return [email ? [{email,verified}] : []];
          }
          assert.equal(userLocked,true);
          if (sql.startsWith('SELECT')) {
            assert.match(sql,/WHERE id=\? AND user_id=\?/);
            assert.match(sql,/TIMESTAMPDIFF\(SECOND,'1970-01-01 00:00:00',signed_in_at\)/);
            assert.match(sql,/FOR UPDATE/);
            assert.deepEqual(args,[5,1]);
            return [status==='queued' ? [{id:5,recipient,device_label:label,signed_in_epoch:signedInEpoch,request_key:requestKey,
              report_delivery_token:report,attempts}] : []];
          }
          assert.equal(args.at(-1),5);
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

test('yeni giriş postası tarayıcıyı ve İstanbul saatini içerir, yeniden denemede mesaj kimliği sabittir',async()=>{
  const {processLoginAlertMail}=require('../src/login-alert-mail');
  const {pool,updates}=fixture();
  const outgoing=[];
  const transport={send:async message=>{
    outgoing.push(message);
    if(outgoing.length===1) throw Object.assign(new Error('SMTP bağlantısı kapandı'),{code:'ESOCKET'});
  }};
  const config={siteUrl,mail:{mode:'smtp'},transport};
  assert.equal((await processLoginAlertMail(pool,config)).deferred,1);
  assert.equal((await processLoginAlertMail(pool,config)).sent,1);
  assert.equal((await processLoginAlertMail(pool,config)).sent,0);
  assert.equal(outgoing.length,2);
  const [first,second]=outgoing;
  assert.equal(first.to,recipient);
  assert.equal(first.messageId,second.messageId);
  assert.equal(first.url,siteUrl+'/hesabim/oturumlar');
  assert.match(first.text,/Tarayıcı: Firefox · Windows/);
  assert.match(first.text,/Giriş saati \(İstanbul\): 11 Ara 2026.*01:43/);
  assert.match(first.html,/Firefox · Windows/);
  assert.deepEqual(updates.map(args=>args[0]),['queued','sent']);
});

test('e-posta şüpheli giriş için onay bağlantısı ve aktif oturumlar kısayolu içerir',async()=>{
  const {processLoginAlertMail}=require('../src/login-alert-mail');
  const {pool,updates}=fixture({report:reportToken});
  const outgoing=[];
  const transport={send:async message=>{
    outgoing.push(message);
    if(outgoing.length===1) throw Object.assign(new Error('SMTP bağlantısı kapandı'),{code:'ESOCKET'});
  }};
  const config={siteUrl,mail:{mode:'smtp'},transport};
  assert.equal((await processLoginAlertMail(pool,config)).deferred,1);
  assert.equal((await processLoginAlertMail(pool,config)).sent,1);
  const [first,second]=outgoing;
  assert.equal(first.action,'Bu giriş bana ait değil');
  assert.equal(first.url,siteUrl+'/hesabim/giris-bildirimi#'+reportToken);
  assert.equal(second.url,first.url);
  assert.match(first.html,/Bu giriş bana ait değil<\/a>/);
  assert.match(first.html,/href="https:\/\/sneakers\.example\.test\/hesabim\/oturumlar"/);
  assert.ok(first.text.includes(first.url));
  assert.ok(first.text.includes(siteUrl+'/hesabim/oturumlar'));
  assert.deepEqual(updates,[['queued',1,1,5],['sent',0,0,5]]);
});

test('adresi değişen veya doğrulaması kaldırılan hesaba eski giriş postası gitmez',async()=>{
  const {processLoginAlertMail}=require('../src/login-alert-mail');
  for(const state of [{email:'changed@example.test'},{verified:0}]) {
    const {pool,updates}=fixture(state);
    const result=await processLoginAlertMail(pool,{siteUrl,mail:{mode:'smtp'},
      transport:{send:async()=>assert.fail('eski alıcıya gönderilmemeli')}});
    assert.equal(result.superseded,1);
    assert.equal(updates[0][0],'superseded');
  }
});

test('yerel gönderim izin listesiyle kısıtlanır ve tanınmayan tarayıcı etiketi anlaşılır',async()=>{
  const {processLoginAlertMail}=require('../src/login-alert-mail');
  const {pool,updates}=fixture({report:reportToken});
  const config={siteUrl:'http://127.0.0.1:3217',production:false,mail:{mode:'local-smtp',testTo:'allowed@example.test'},
    transport:{send:async()=>assert.fail('posta gönderilmemeli')}};
  assert.equal((await processLoginAlertMail(pool,{...config,production:true})).previewed,0);
  assert.equal((await processLoginAlertMail(pool,{...config,siteUrl})).previewed,0);
  assert.deepEqual(updates,[]);
  assert.equal((await processLoginAlertMail(pool,config)).previewed,1);
  assert.equal(updates[0][0],'previewed');
  assert.equal(updates[0][2],1);

  const allowed=fixture({label:null});
  const outgoing=[];
  assert.equal((await processLoginAlertMail(allowed.pool,{...config,mail:{...config.mail,testTo:recipient},
    transport:{send:async message=>outgoing.push(message)}})).sent,1);
  assert.equal(outgoing[0].to,recipient);
  assert.match(outgoing[0].subject,/^\[Yerel test\]/);
  assert.match(outgoing[0].text,/Tarayıcı bilgisi alınamadı/);
});
