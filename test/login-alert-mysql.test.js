'use strict';

const assert = require('node:assert/strict');
const { createHash,randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth-password');

test('yalnız yeni tarayıcı oturumları doğrulanmış adres için tek güvenlik bildirimi oluşturur',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const settings={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database='kaya_test_login_alert_'+randomBytes(6).toString('hex');
  const root=await mysql.createConnection({...settings,multipleStatements:true});
  await root.query('CREATE DATABASE ??',[database]);
  const pool=mysql.createPool({...settings,database,connectionLimit:5});
  let server;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    await pool.end();
    try { await root.query('DROP DATABASE ??',[database]); } finally { await root.end(); }
  });
  await root.query('USE ??',[database]);
  await root.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  const email='account@example.test',password='mevcut-parola-123';
  const unverified='unverified@example.test';
  const stored=await hashPassword(password);
  await pool.execute(`INSERT INTO users(email,name,password_hash,email_verified_at) VALUES
    (?,'Müşteri',?,UTC_TIMESTAMP(6)),(?,'Başka',?,NULL)`,[email,stored,unverified,stored]);
  const siteUrl='http://127.0.0.1';
  const mail={mode:'smtp'};
  const app=createApp({pool,config:{siteUrl,production:false,mail}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const origin=siteUrl+':'+server.address().port;
  const agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36';
  const getCookie=(response,name)=>response.headers.getSetCookie().find(item=>item.startsWith(name+'='));
  async function loginForm() {
    const opened=await fetch(origin+'/hesabim');
    const form=getCookie(opened,'kaya-form').split(';')[0];
    const csrf=(await opened.text()).match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
    const device=getCookie(opened,'kaya-device').split(';')[0];
    return {form,csrf,device};
  }
  function login({form,csrf,device},account=email,secret=password) {
    return fetch(origin+'/hesabim/giris',{method:'POST',redirect:'manual',headers:{'User-Agent':agent,Cookie:[form,device].join('; ')},
      body:new URLSearchParams({email:account,password:secret,_csrf:csrf})});
  }
  const browser=await loginForm();
  const wrong=await login(browser,email,'not-my-password');
  assert.equal(wrong.status,401);
  assert.equal(getCookie(wrong,'kaya-device'),undefined);
  const [first,concurrent]=await Promise.all([login(browser),login(browser)]);
  assert.equal(first.status,303);
  assert.equal(concurrent.status,303);
  const deviceCookie=getCookie(first,'kaya-device');
  assert.ok(deviceCookie?.includes('HttpOnly'));
  assert.ok(deviceCookie.includes('SameSite=Lax'));
  const device=deviceCookie.split(';')[0];
  assert.equal(device,browser.device);
  const deviceToken=device.split('=')[1];
  assert.match(deviceToken,/^[a-f0-9]{64}$/);
  const repeat=await login({...await loginForm(),device});
  assert.equal(repeat.status,303);
  assert.ok(getCookie(repeat,'kaya-device').startsWith(device+';'));
  const second=await login(await loginForm());
  assert.notEqual(getCookie(second,'kaya-device').split(';')[0],device);
  assert.equal((await login({...await loginForm(),device},unverified)).status,303);
  const [known]=await pool.execute('SELECT device_hash FROM login_devices ORDER BY user_id');
  const accountHash=id=>createHash('sha256').update(`kaya-login-device:${id}:${deviceToken}`).digest('hex');
  assert.ok(known.some(row=>row.device_hash===accountHash(1)));
  assert.ok(known.some(row=>row.device_hash===accountHash(2)));
  assert.ok(known.every(row=>row.device_hash!==deviceToken));
  const [queued]=await pool.query('SELECT user_id,recipient,device_label,status FROM login_alerts ORDER BY id');
  assert.deepEqual(queued,Array.from({length:2},()=>({user_id:1,recipient:email,device_label:'Chrome · Windows',status:'queued'})));
  const {processLoginAlertMail}=require('../src/login-alert-mail');
  const sent=[];
  const config={siteUrl:origin,mail,transport:{send:async message=>sent.push(message)}};
  await Promise.all([processLoginAlertMail(pool,config),processLoginAlertMail(pool,config)]);
  assert.equal(sent.length,2);
  assert.ok(sent.every(message=>message.to===email && /Chrome · Windows/.test(message.text) && /İstanbul/.test(message.text)));
  assert.ok(sent.every(message=>/Bu giriş bana ait değil/.test(message.html)));
  assert.ok(sent.every(message=>message.html.includes(origin+'/hesabim/oturumlar')));
  const [[primary]]=await pool.execute('SELECT id,request_key,target_session_hash FROM login_alerts WHERE target_device_hash=?',[accountHash(1)]);
  const [primaryMail,secondaryMail]=[sent.find(message=>message.messageId.includes(primary.request_key)),
    sent.find(message=>!message.messageId.includes(primary.request_key))];
  const reportPath='/hesabim/giris-bildirimi';
  const reportUrl=new URL(primaryMail.url);
  assert.equal(reportUrl.pathname,reportPath);
  assert.match(reportUrl.hash,/^#[a-f0-9]{64}$/);
  const firstSession=[first,concurrent].map(item=>getCookie(item,'kaya-session').split(';')[0]).find(cookie=>
    createHash('sha256').update(cookie.split('=')[1]).digest('hex')===primary.target_session_hash);
  assert.ok(firstSession);
  const secondSession=getCookie(second,'kaya-session').split(';')[0];
  const sessionStatus=cookie=>fetch(origin+'/hesabim/oturumlar',{redirect:'manual',headers:{Cookie:cookie}});
  const opened=await fetch(origin+reportPath,{redirect:'manual'});
  assert.equal(opened.status,200);
  assert.equal((await sessionStatus(firstSession)).status,200);
  const reportCookie=getCookie(opened,'kaya-form').split(';')[0];
  const reportCsrf=(await opened.text()).match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  const report=(csrf,token=reportUrl.hash.slice(1),cookie=reportCookie)=>fetch(origin+reportPath,{method:'POST',redirect:'manual',
    headers:{Cookie:cookie},body:new URLSearchParams({_csrf:csrf,token})});
  assert.equal((await report('')).status,403);
  const confirmed=await Promise.all([report(reportCsrf),report(reportCsrf)]);
  assert.deepEqual(confirmed.map(response=>response.status).sort(),[303,422]);
  assert.equal(confirmed.find(response=>response.status===303).headers.get('location'),'/hesabim/sifremi-unuttum?guvenlik=oturum');
  assert.equal((await sessionStatus(firstSession)).headers.get('location'),'/hesabim');
  assert.equal((await sessionStatus(secondSession)).status,200);
  const [[marked]]=await pool.execute('SELECT reported_at,report_delivery_token FROM login_alerts WHERE id=?',[primary.id]);
  assert.ok(marked.reported_at);
  assert.equal(marked.report_delivery_token,null);
  assert.equal((await pool.execute('SELECT COUNT(*) AS n FROM login_devices WHERE user_id=1 AND device_hash=?',[accountHash(1)]))[0][0].n,0);
  await pool.execute('UPDATE login_alerts SET signed_in_at=UTC_TIMESTAMP()-INTERVAL 8 DAY WHERE id<>?',[primary.id]);
  const secondToken=new URL(secondaryMail.url).hash.slice(1);
  assert.equal((await report(reportCsrf,secondToken)).status,422);
  const stillOpen=await sessionStatus(secondSession);
  assert.equal(stillOpen.status,200);
  await pool.execute('UPDATE login_alerts SET signed_in_at=UTC_TIMESTAMP() WHERE id<>?',[primary.id]);
  const currentCsrf=(await stillOpen.text()).match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  const currentClosed=await report(currentCsrf,secondToken,secondSession);
  assert.equal(currentClosed.status,303);
  assert.equal(getCookie(currentClosed,'kaya-session'),undefined);
  assert.equal((await sessionStatus(secondSession)).headers.get('location'),'/hesabim');
});
