'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const express = require('express');
const mysql = require('mysql2/promise');
const { createAuth } = require('../src/auth');
const { createApp } = require('../src/app');
const { createCheckout } = require('../src/checkout');
const { loadGoogleConfig } = require('../src/google-auth');

const settings = {GOOGLE_CLIENT_ID:'1234-test.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'server-only-fixture'};
const hash = value => createHash('sha256').update(value).digest('hex');

test('Google settings are optional, complete, and require HTTPS outside the loopback hosts', () => {
  const remote = new URL('https://sneakers.ferhatb.com');
  assert.equal(loadGoogleConfig({},remote),null);
  assert.throws(()=>loadGoogleConfig({GOOGLE_CLIENT_ID:settings.GOOGLE_CLIENT_ID},remote),/GOOGLE_CLIENT_SECRET/);
  assert.throws(()=>loadGoogleConfig(settings,new URL('http://sneakers.ferhatb.com')), /HTTPS/);
  for (const url of [remote,new URL('http://localhost:3217'),new URL('http://127.0.0.1:3217')]) {
    assert.equal(loadGoogleConfig(settings,url).clientId,settings.GOOGLE_CLIENT_ID);
  }
});

test('only account form pages permit the Google navigation under the form policy', async t => {
  const site = new URL('https://sneakers.ferhatb.com');
  const app = createApp({pool:{},config:{siteUrl:site.origin,production:true,google:loadGoogleConfig(settings,site)}});
  const server = await new Promise(done=>{const s=app.listen(0,'127.0.0.1',()=>done(s));});
  t.after(()=>new Promise(done=>server.close(done)));
  const url = 'http://127.0.0.1:'+server.address().port;
  const policy = async path => (await fetch(url+path)).headers.get('content-security-policy');
  assert.match(await policy('/hesabim'),/form-action 'self' https:\/\/accounts\.google\.com;/);
  assert.match(await policy('/hesabim/profil/sifre'),/form-action 'self' https:\/\/accounts\.google\.com;/);
  assert.match(await policy('/hesabim/profil/eposta'),/form-action 'self' https:\/\/accounts\.google\.com;/);
  assert.match(await policy('/healthz'),/form-action 'self';/);
});

test('Google sign-in uses one-time browser state and links only signed-in customer accounts', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const database = 'kaya_test_google_' + randomBytes(8).toString('hex');
  const mysqlConfig = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const db = await mysql.createConnection({...mysqlConfig,multipleStatements:true});
  let pool, server, created = false;
  t.after(async () => {
    if (server) await new Promise(done=>server.close(done));
    if (pool) await pool.end();
    try { if (created) await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('CREATE DATABASE ??',[database]);
  created = true;
  await db.query('USE ??',[database]);
  await db.query(readFileSync(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,password_hash,role) VALUES
    ('old@example.test','Eski Kullanıcı','test-only','customer'),('owner@example.test','Sahip','test-only','owner')`);
  pool = mysql.createPool({...mysqlConfig,database});

  const app = express();
  app.use(express.urlencoded({extended:false}));
  server = await new Promise(done=>{const s=app.listen(0,'127.0.0.1',()=>done(s));});
  const origin = 'http://127.0.0.1:' + server.address().port;
  const localhost = origin.replace('127.0.0.1','localhost');
  let identity = {subject:'google-new-identity',email:'new@example.test',name:'Yeni Kullanıcı'};
  let exchanges = 0;
  const config = {siteUrl:origin,production:false,mail:{mode:'preview'},google:loadGoogleConfig(settings,new URL(origin))};
  app.use(createAuth({pool,config,
    googleExchange:async (config,redirect,code,{nonce,verifier})=>{
      assert.equal(config.clientId,settings.GOOGLE_CLIENT_ID);
      assert.ok([origin,localhost].some(site=>redirect===site+'/hesabim/google/callback'));
      assert.equal(code,'google-fixture-code');
      assert.match(nonce,/^[a-f0-9]{64}$/);
      assert.match(verifier,/^[a-f0-9]{64}$/);
      exchanges++;
      return identity;
    }}));
  app.use(createCheckout({pool,config}));

  async function browser(site = origin) {
    const response = await fetch(site+'/hesabim');
    const html = await response.text();
    assert.doesNotMatch(html,/server-only-fixture/);
    const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
    return {site,cookie,csrf:html.match(/name="_csrf" value="([^\"]+)"/)[1]};
  }
  async function session(id) {
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',[hash(token),id,csrf]);
    return {site:origin,cookie:'kaya-session='+token,csrf};
  }
  const begin = ({site,cookie,csrf},resumeCheckout = false) => fetch(site+'/hesabim/google',{method:'POST',redirect:'manual',
    headers:{cookie,origin:site},body:new URLSearchParams({_csrf:csrf,...(resumeCheckout ? {devam:'odeme'} : {})})});
  const callback = ({site,cookie},state,query = 'code=google-fixture-code') => fetch(site+'/hesabim/google/callback?state='+state+'&'+query,
    {redirect:'manual',headers:{cookie}});
  async function start(browser,resumeCheckout) {
    const response = await begin(browser,resumeCheckout);
    assert.equal(response.status,303);
    const url = new URL(response.headers.get('location'));
    assert.equal(url.origin,'https://accounts.google.com');
    assert.equal(url.searchParams.get('redirect_uri'),browser.site+'/hesabim/google/callback');
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    assert.match(url.searchParams.get('code_challenge'),/^[a-zA-Z0-9_-]{43}$/);
    assert.match(url.searchParams.get('nonce'),/^[a-f0-9]{64}$/);
    assert.ok(!url.searchParams.has('client_secret'));
    return url.searchParams.get('state');
  }
  const guest = await browser(localhost), unrelated = await browser(localhost);
  assert.equal((await begin({...guest,csrf:''})).status,403);
  const pending = await start(guest);
  assert.equal((await callback(unrelated,pending)).headers.get('location'),'/hesabim?google=oturum');
  assert.equal(exchanges,0);
  const signedIn = await callback(guest,pending);
  assert.equal(signedIn.headers.get('location'),'/hesabim');
  const cookie = signedIn.headers.getSetCookie().find(value=>value.startsWith('kaya-session=')).split(';')[0];
  const knownDevice=signedIn.headers.getSetCookie().find(value=>value.startsWith('kaya-device=')).split(';')[0];
  assert.match(await (await fetch(localhost+'/hesabim/profil',{headers:{cookie}})).text(),/Google hesabı bağlı/);
  assert.equal((await callback(guest,pending)).headers.get('location'),'/hesabim?google=oturum');
  assert.equal(exchanges,1);
  assert.ok(guest.cookie.split('; ').includes(knownDevice));
  assert.equal((await callback(guest,await start(guest))).headers.get('location'),'/hesabim');
  assert.deepEqual((await db.execute('SELECT recipient,status FROM login_alerts'))[0],[{recipient:'new@example.test',status:'queued'}]);

  const orderBrowser = await browser(localhost);
  const orderPath = '/hesabim/siparisler/0123456789abcdef0123456789abcdef';
  const orderLink = await fetch(localhost+orderPath+'?bolum=iade',{redirect:'manual',headers:{cookie:orderBrowser.cookie}});
  assert.equal(orderLink.headers.get('location'),'/hesabim');
  const orderCookie = orderLink.headers.getSetCookie().find(value=>value.startsWith('kaya-order-return='));
  assert.ok(orderCookie);
  orderBrowser.cookie += '; '+orderCookie.split(';')[0];
  const orderSignIn = await callback(orderBrowser,await start(orderBrowser));
  assert.equal(orderSignIn.headers.get('location'),orderPath+'#iadeler');
  assert.ok(orderSignIn.headers.getSetCookie().some(value=>value.startsWith('kaya-order-return=;')));

  identity = {subject:'google-existing-customer',email:'old@example.test',name:'Google adı'};
  assert.equal((await callback(guest,await start(guest))).headers.get('location'),'/hesabim?google=kayitli');
  const customer = await session(1);
  const owner = await session(2);
  assert.equal((await begin(owner)).headers.get('location'),'/hesabim');
  assert.equal((await callback(customer,await start(customer))).headers.get('location'),'/hesabim?google=baglandi');
  const [[old]] = await db.query("SELECT google_subject,password_hash,role FROM users WHERE email='old@example.test'");
  assert.deepEqual(old,{google_subject:'google-existing-customer',password_hash:'test-only',role:'customer'});
  assert.equal((await callback(guest,await start(guest))).headers.get('location'),'/hesabim');
  const expired = await start(unrelated);
  await db.execute('UPDATE google_signin_states SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE state_hash=?',[hash(expired)]);
  assert.equal((await callback(unrelated,expired)).headers.get('location'),'/hesabim?google=oturum');
  assert.equal((await callback(unrelated,await start(unrelated),'error=access_denied')).headers.get('location'),'/hesabim?google=iptal');

  await db.query("INSERT INTO brands(name) VALUES ('Kaya')");
  await db.query("INSERT INTO products(brand_id,name,slug,description,price,status) VALUES (1,'Kaya','kaya','Test',25,'published')");
  await db.query("INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'K-42','Krem','42',2)");
  const checkoutBrowser = await browser(localhost);
  const guestCartToken = randomBytes(32).toString('hex');
  checkoutBrowser.cookie += '; kaya-cart='+guestCartToken;
  const [cart] = await db.execute('INSERT INTO carts(owner_key) VALUES (?)',['g:'+hash(guestCartToken)]);
  await db.execute('INSERT INTO cart_items(cart_id,variant_id,quantity) VALUES (?,1,1)',[cart.insertId]);
  await db.execute('INSERT INTO guest_favorites(cart_id,product_id) VALUES (?,1)',[cart.insertId]);
  const cancelled = await callback(checkoutBrowser,await start(checkoutBrowser,true),'error=access_denied');
  assert.equal(cancelled.headers.get('location'),'/hesabim?google=iptal&devam=odeme');
  const resumed = await callback(checkoutBrowser,await start(checkoutBrowser,true));
  assert.equal(resumed.headers.get('location'),'/odeme');
  assert.deepEqual((await db.query("SELECT r.quantity FROM stock_reservations r JOIN carts c ON c.id=r.cart_id WHERE c.owner_key='u:1'"))[0],[{quantity:1}]);
  assert.deepEqual((await db.query('SELECT product_id FROM customer_favorites WHERE user_id=1'))[0],[{product_id:1}]);

  // An existing customer can be promoted without losing their verified Google sign-in.
  await db.execute("UPDATE users SET role='owner' WHERE id=1");
  identity = {subject:'unlinked-google-identity',email:'old@example.test',name:'Google adı'};
  assert.equal((await callback(guest,await start(guest))).headers.get('location'),'/hesabim?google=kayitli');
  identity = {subject:'google-existing-customer',email:'old@example.test',name:'Google adı'};
  assert.equal((await callback(guest,await start(guest))).headers.get('location'),'/yonetim');

  await db.execute('UPDATE users SET email_otp_enabled=1 WHERE id=1');
  const twoStepBrowser=await browser(localhost);
  const twoStep=await callback(twoStepBrowser,await start(twoStepBrowser));
  assert.equal(twoStep.headers.get('location'),'/hesabim/iki-adimli');
  assert.ok(twoStep.headers.getSetCookie().every(value=>!value.startsWith('kaya-session=')));
  const otpCookie=twoStep.headers.getSetCookie().find(value=>value.startsWith('kaya-email-otp=')).split(';')[0];
  twoStepBrowser.cookie+='; '+otpCookie;
  const [[otp]]=await db.execute("SELECT delivery_code FROM email_otp_challenges WHERE user_id=1 AND purpose='login'");
  assert.match(otp.delivery_code,/^[0-9]{6}$/);
  const check=await fetch(localhost+'/hesabim/iki-adimli',{method:'POST',redirect:'manual',
    headers:{Cookie:twoStepBrowser.cookie,Origin:localhost},
    body:new URLSearchParams({_csrf:twoStepBrowser.csrf,code:otp.delivery_code})});
  assert.equal(check.headers.get('location'),'/yonetim');
  assert.ok(check.headers.getSetCookie().some(value=>value.startsWith('kaya-session=')));
});
