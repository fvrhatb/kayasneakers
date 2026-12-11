'use strict';

const assert = require('node:assert/strict');
const { createHash,randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth-password');

const path='/hesabim/oturumlar';
const hash=value=>createHash('sha256').update(value).digest('hex');
const controlId=token=>hash('kaya-session-control:'+hash(token));
const hex=()=>randomBytes(32).toString('hex');
const desktop='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36 PrivateBrand';
const mobile='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';

test('hesap cihazlarını ayırır, mevcut oturumu işaretler ve yalnız kendi oturumlarını kapatır',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const settings={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const name='kaya_test_account_sessions_'+randomBytes(6).toString('hex');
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
  const email='account@example.test',password='hesap-parolasi-123';
  await pool.execute(`INSERT INTO users(email,name,password_hash) VALUES (?, 'Müşteri', ?),('other@example.test','Başka',NULL)`,
    [email,await hashPassword(password)]);
  async function seedSession(userId,expiresInHours=1) {
    const token=hex();
    await pool.execute(`INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at)
      VALUES (?,?,?,TIMESTAMPADD(HOUR,?,UTC_TIMESTAMP()))`,[hash(token),userId,hex(),expiresInHours]);
    return token;
  }
  const legacy=await seedSession(1),expired=await seedSession(1,-1),other=await seedSession(2);
  const app=createApp({pool,config:{siteUrl:'http://127.0.0.1',production:false}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const origin='http://127.0.0.1:'+server.address().port;
  function request(url,{cookie,form,agent=desktop}={}) {
    const headers={'User-Agent':agent};
    if (cookie) headers.Cookie=cookie;
    return fetch(origin+url,{headers,method:form?'POST':'GET',body:form?new URLSearchParams(form):undefined,redirect:'manual'});
  }
  const csrf=html=>html.match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  const cookie=(response,name)=>response.headers.getSetCookie().find(item=>item.startsWith(name+'=')).split(';')[0];
  const guest=await request('/hesabim');
  const login=await request('/hesabim/giris',{cookie:cookie(guest,'kaya-form'),form:{email,password,_csrf:csrf(await guest.text())}});
  assert.equal(login.status,303);
  const member=cookie(login,'kaya-session');
  const currentToken=member.split('=')[1];
  const list=await request(path,{cookie:member});
  assert.equal(list.status,200);
  assert.match(list.headers.get('cache-control'),/no-store/);
  const html=await list.text();
  assert.match(html,/Aktif oturumlar/);
  assert.match(html,/Bu cihaz/);
  assert.match(html,/Chrome · Windows/);
  assert.ok(html.includes(controlId(legacy)));
  assert.ok(!html.includes(controlId(other)) && !html.includes(controlId(expired)));
  assert.ok(!html.includes(hash(currentToken)) && !html.includes(currentToken) && !html.includes('PrivateBrand'));
  const token=csrf(html);
  const close=(id,csrfToken=token)=>request(path+'/kapat',{cookie:member,form:{id,_csrf:csrfToken}});
  assert.equal((await close(controlId(other))).status,404);
  assert.equal((await close(controlId(legacy),'')).status,403);
  assert.equal((await request(path,{cookie:'kaya-session='+other})).status,200);

  assert.equal((await request(path,{cookie:'kaya-session='+legacy,agent:mobile})).status,200);
  const [[lastSeen]]=await pool.execute('SELECT device_label,UNIX_TIMESTAMP(last_seen_at) AS seen FROM sessions WHERE token_hash=?',[hash(legacy)]);
  assert.equal(lastSeen.device_label,'Safari · iOS');
  assert.ok(Number(lastSeen.seen)>0);
  await request(path,{cookie:'kaya-session='+legacy,agent:desktop});
  assert.deepEqual((await pool.execute('SELECT device_label,UNIX_TIMESTAMP(last_seen_at) AS seen FROM sessions WHERE token_hash=?',[hash(legacy)]))[0][0],lastSeen);
  assert.match(await (await request(path,{cookie:member})).text(),/Safari · iOS/);
  assert.equal((await close(controlId(legacy))).status,303);
  assert.equal((await request(path,{cookie:'kaya-session='+legacy})).headers.get('location'),'/hesabim');
  assert.equal((await request(path,{cookie:member})).status,200);

  for (let i=0;i<12;i++) await seedSession(1);
  const firstPage=await (await request(path,{cookie:member})).text();
  assert.match(firstPage,/Sonraki sayfa/);
  const lastPage=await (await request(path+'?sayfa=2',{cookie:member})).text();
  assert.match(lastPage,/Önceki sayfa/);
  assert.doesNotMatch(lastPage,/account-session-badge">Bu cihaz/);
  const lastId=lastPage.match(/name="id" value="([a-f0-9]{64})"/)[1];
  const lastClosed=await request(path+'/kapat',{cookie:member,form:{id:lastId,_csrf:token,sayfa:'2'}});
  assert.equal(lastClosed.status,303);
  const emptyPage=await request(lastClosed.headers.get('location'),{cookie:member});
  assert.equal(emptyPage.headers.get('location'),path+'?sonuc=kapandi');

  // Keep one session on a second page to verify bulk closure is not limited to visible rows.
  const offPage=await seedSession(1);
  const bulkPath=path+'/digerlerini-kapat';
  assert.match(await (await request(path+'?sayfa=2',{cookie:member})).text(),/Diğer tüm oturumları kapat/);
  assert.equal((await request(bulkPath,{cookie:member,form:{_csrf:''}})).status,403);
  assert.equal((await request(path,{cookie:'kaya-session='+offPage})).status,200);
  const bulk=await request(bulkPath,{cookie:member,form:{_csrf:token}});
  assert.equal(bulk.status,303);
  assert.equal(bulk.headers.get('location'),path+'?sonuc=digerleri-kapandi');
  assert.ok(bulk.headers.getSetCookie().every(value=>!value.startsWith('kaya-session=')));
  const remaining=await request(bulk.headers.get('location'),{cookie:member});
  assert.equal(remaining.status,200);
  const remainingHtml=await remaining.text();
  assert.match(remainingHtml,/Diğer tüm oturumlar kapatıldı/);
  assert.equal(remainingHtml.match(/name="id"/g).length,1);
  assert.match(remainingHtml,/disabled>Diğer tüm oturumları kapat/);
  assert.equal((await request(path,{cookie:'kaya-session='+offPage})).headers.get('location'),'/hesabim');
  assert.equal((await request(path,{cookie:'kaya-session='+other})).status,200);
  const [[count]]=await pool.execute('SELECT COUNT(*) AS n FROM sessions WHERE user_id=1 AND expires_at>UTC_TIMESTAMP()');
  assert.equal(count.n,1);

  const self=await close(controlId(currentToken));
  assert.equal(self.headers.get('location'),'/hesabim');
  assert.ok(self.headers.getSetCookie().some(line=>line.startsWith('kaya-session=;')));
  assert.equal((await request(path,{cookie:member})).headers.get('location'),'/hesabim');
});
