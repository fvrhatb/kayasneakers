'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');

test('oturum cihaz etiketi yalnız bilinen tarayıcı ve işletim sistemi adlarını içerir',()=>{
  const {sessionDeviceLabel}=require('../src/account-sessions');
  assert.equal(sessionDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Edg/130.0'), 'Edge · Windows');
  assert.equal(sessionDeviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Version/18.2 Mobile/01 Safari/605.1'), 'Safari · iOS');
  assert.equal(sessionDeviceLabel('Mozilla/5.0 (Linux; Android 15; Private Device Name) Chrome/129.0 SamsungBrowser/30.0'), 'Samsung Internet · Android');
  assert.equal(sessionDeviceLabel('Mozilla/5.0 (X11; CrOS x86_64) Chrome/129.0 Safari/537.36'), 'Chrome · ChromeOS');
  assert.equal(sessionDeviceLabel('Mozilla/5.0 (X11; Linux x86_64) Firefox/131.0'), 'Firefox · Linux');
  assert.equal(sessionDeviceLabel('private-model-abc'),null);
  assert.equal(sessionDeviceLabel('x'.repeat(1024)+' Chrome/129.0'),null);
  assert.equal(sessionDeviceLabel(undefined),null);
});

test('sayfa numarası ve oturum yönetim kimliği biçimleri sınırlandırılır',()=>{
  const {sessionPage,validSessionControlId}=require('../src/account-sessions');
  assert.equal(sessionPage('18'),18);
  assert.equal(sessionPage(7),7);
  for (const invalid of [undefined,'0','-1','9e5','9.1',' 9','9\n','99999999',['9']]) assert.equal(sessionPage(invalid),1);
  assert.equal(validSessionControlId('b'.repeat(64)),true);
  assert.equal(validSessionControlId('b'.repeat(64)+'\n'),false);
  assert.equal(validSessionControlId('B'.repeat(64)),false);
});

test('aktif oturum listesi hesaba göre sıralanır ve görünüm yalnız yönetim kimliğini alır',async()=>{
  const {activeSessions}=require('../src/account-sessions');
  const rows=Array.from({length:13},(_,index)=>({id:'id-'+index,device_label:null,created_epoch:'12',
    last_seen_epoch:index ? null : '12.5',expires_epoch:'55',is_current:index===0 ? 1 : 0,token_hash:'private'}));
  const pool={execute:async(sql,values)=>{
    assert.match(sql,/SHA2\(CONCAT\('kaya-session-control:',s\.token_hash\),256\) AS id/);
    assert.match(sql,/WHERE s\.user_id=\? AND s\.expires_at>UTC_TIMESTAMP\(6\)/);
    assert.match(sql,/ORDER BY is_current DESC/);
    assert.match(sql,/LIMIT 13 OFFSET 12/);
    assert.deepEqual(values,['selected',3]);
    return [rows];
  }};
  const {sessions,more}=await activeSessions(pool,{userId:3,currentHash:'selected',pageNumber:2});
  assert.equal(more,true);
  assert.equal(sessions.length,12);
  assert.deepEqual(sessions[0],{id:'id-0',deviceLabel:null,createdEpoch:12,lastSeenEpoch:12.5,expiresEpoch:55,current:true});
  assert.equal(sessions[1].lastSeenEpoch,null);
});

test('oturum kapatma işlemi kullanıcının satırını ve aktif oturumunu kilitleyip yalnız seçili oturumu siler',async()=>{
  const {revokeAccountSession}=require('../src/account-sessions');
  const calls=[];
  const currentHash='4'.repeat(64);
  const currentId=createHash('sha256').update('kaya-session-control:'+currentHash).digest('hex');
  const remoteId='c'.repeat(64);
  let active=true;
  const db={
    query:async()=>{},beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},
    async execute(sql,params) {
      calls.push([sql,params]);
      if (sql.startsWith('SELECT id FROM users')) return [[{id:7}]];
      if (sql.startsWith('SELECT user_id FROM sessions')) return [active ? [{user_id:7}] : []];
      return [{affectedRows:params[1]===remoteId || params[1]===currentId ? 1 : 0}];
    }
  };
  const pool={getConnection:async()=>db};
  const revoke=targetId=>revokeAccountSession(pool,{userId:7,currentHash,targetId});
  assert.equal(await revoke(remoteId),'closed');
  assert.match(calls[0][0],/FROM users WHERE id=\? FOR UPDATE/);
  assert.deepEqual(calls[0][1],[7]);
  assert.match(calls[1][0],/FROM sessions[\s\S]+FOR UPDATE/);
  assert.deepEqual(calls[1][1],[currentHash,7]);
  assert.match(calls[2][0],/DELETE FROM sessions WHERE user_id=\? AND expires_at>UTC_TIMESTAMP\(6\)/);
  assert.deepEqual(calls[2][1],[7,remoteId]);
  assert.equal(await revoke(currentId),'current');
  assert.equal(await revoke('d'.repeat(64)),'missing');
  calls.length=0;
  active=false;
  assert.equal(await revoke(remoteId),'stale');
  assert.equal(calls.length,2);
  assert.equal(await revoke('invalid'),'missing');
  assert.equal(calls.length,2);
});
