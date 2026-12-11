'use strict';

const assert = require('node:assert/strict');
const {createHash,randomBytes} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const {createApp} = require('../src/app');
const {hashPassword} = require('../src/auth-password');
const {saveVariant,variantVersion} = require('../src/catalog-data');

test('müşteri stok bildirimini seçtiği varyanta hesabıyla ekler ve yalnız kendi bildirimini iptal eder', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const source={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database='kaya_test_alerts_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...source,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[database]);
  const pool=mysql.createPool({...source,database,connectionLimit:4});
  let server;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    await pool.end();
    try { await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  const password='test-parola-cok-uzun';
  await db.execute('INSERT INTO users(email,name,password_hash) VALUES (?,?,?),(?,?,?)',
    ['buyer@example.test','Birinci',await hashPassword(password),'other@example.test','İkinci',null]);
  await db.query(`INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES
      (1,'Runner','runner','Test',100,'published'),(1,'Başka','baska','Test',100,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES
      (1,'R-42','Krem','42',0),(1,'R-43','Siyah','43',2),(2,'X-42','Krem','42',0);`);
  const formToken=randomBytes(32).toString('hex');
  const app=createApp({pool,config:{siteUrl:'http://localhost',production:false}});
  server=await new Promise(resolve=>{const http=app.listen(0,'127.0.0.1',()=>resolve(http));});
  const origin='http://127.0.0.1:'+server.address().port;
  function request(path,cookie,form) {
    return fetch(origin+path,{headers:{Cookie:cookie},method:form?'POST':'GET',body:form?new URLSearchParams(form):undefined,redirect:'manual'});
  }
  const endpoint='/urun/runner/stok-bildirimi';
  const guest='kaya-form='+formToken;
  const guestView=await request('/urun/runner',guest);
  assert.match(await guestView.text(),/Stoğa gelince haber ver/);
  const guestSubmit=await request(endpoint,guest,{_csrf:formToken,variant_id:'1',action:'subscribe'});
  assert.equal(guestSubmit.status,303);
  assert.equal(guestSubmit.headers.get('location'),'/hesabim');
  const targetCookie=guestSubmit.headers.getSetCookie().find(item=>item.startsWith('kaya-stock-return=')).split(';')[0];
  const login=await request('/hesabim/giris',guest+'; '+targetCookie,{_csrf:formToken,email:'buyer@example.test',password});
  assert.equal(login.status,303);
  assert.equal(login.headers.get('location'),'/urun/runner?stok-varyant=1#stok-bildirimi');
  const member=login.headers.getSetCookie().find(item=>item.startsWith('kaya-session=')).split(';')[0];
  const token=async cookie=>{
    const response=await request('/urun/runner?stok-varyant=1',cookie);
    const html=await response.text();
    assert.match(html,/id="stok-bildirimi"/);
    return html.match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  };
  const csrf=await token(member);
  const subscribe=(id,valid=csrf)=>request(endpoint,member,{_csrf:valid,variant_id:String(id),action:'subscribe'});
  assert.equal((await subscribe(1,'' )).status,403);
  const verification=await subscribe(1);
  assert.equal(verification.status,303);
  assert.equal(verification.headers.get('location'),'/hesabim/profil#eposta-dogrulama');
  const stockReturn=verification.headers.getSetCookie().find(item=>item.startsWith('kaya-stock-return='));
  assert.equal(decodeURIComponent(stockReturn.split(';')[0].split('=')[1]),'/urun/runner?stok-varyant=1#stok-bildirimi');
  assert.equal((await db.execute('SELECT COUNT(*) AS n FROM stock_alerts'))[0][0].n,0);
  await db.execute('UPDATE users SET email_verified_at=UTC_TIMESTAMP(6) WHERE id=1');
  assert.equal((await subscribe(2)).status,409);
  assert.equal((await subscribe(3)).status,404);
  assert.deepEqual((await Promise.all([subscribe(1),subscribe(1)])).map(r=>r.status),[303,303]);
  const [waiting]=await db.execute('SELECT user_id,variant_id,wanted_color,wanted_size,status FROM stock_alerts');
  assert.deepEqual(waiting,[{user_id:1,variant_id:1,wanted_color:'Krem',wanted_size:'42',status:'waiting'}]);
  const otherToken=randomBytes(32).toString('hex'),otherCsrf=randomBytes(32).toString('hex');
  await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,2,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
    [createHash('sha256').update(otherToken).digest('hex'),otherCsrf]);
  assert.equal((await request(endpoint,'kaya-session='+otherToken,{_csrf:otherCsrf,variant_id:'1',action:'cancel'})).status,303);
  assert.equal((await db.execute('SELECT COUNT(*) AS n FROM stock_alerts'))[0][0].n,1);
  assert.equal((await request(endpoint,member,{_csrf:csrf,variant_id:'1',action:'cancel'})).status,303);
  assert.equal((await db.execute('SELECT COUNT(*) AS n FROM stock_alerts'))[0][0].n,0);
  assert.equal((await subscribe(1)).status,303);
  const [[variant]]=await db.execute('SELECT * FROM variants WHERE id=1');
  await saveVariant(pool,1,{variant_id:'1',sku:variant.sku,color:'Siyah',size_label:'41',stock:'0',version:variantVersion(variant)},1);
  assert.equal((await db.execute('SELECT COUNT(*) AS n FROM stock_alerts'))[0][0].n,0);
});
