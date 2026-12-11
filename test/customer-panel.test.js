'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');

test('müşteri paneli favorileri ve ödeme adreslerini hesaba göre ayırır', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const settings = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),
    user:process.env.KAYA_SCHEMA_TEST_USER,password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const db = await mysql.createConnection({...settings,multipleStatements:true});
  const database = 'kaya_test_account_' + randomBytes(7).toString('hex');
  let created = false, pool, server;
  t.after(async()=>{
    if (server) await new Promise(done=>server.close(done));
    if (pool) await pool.end();
    try { if (created) await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('CREATE DATABASE ??',[database]);
  created = true;
  await db.query('USE ??',[database]);
  await db.query(readFileSync(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,password_hash) VALUES
    ('one@example.test','Müşteri Bir','test-only'),('two@example.test','Müşteri İki','test-only')`);
  await db.query("INSERT INTO brands(name) VALUES ('Kaya')");
  await db.query("INSERT INTO products(brand_id,name,slug,description,price,status) VALUES (1,'Krem Runner','krem-runner','Örnek ayakkabı',125,'published')");
  await db.query(`INSERT INTO customer_addresses(owner_key,label,recipient,address_text,address_hash)
    VALUES ('u:1','Eski ev','Müşteri Bir','Müşteri Bir\nÖnceden kayıtlı sokak 2\nKadıköy / İstanbul',?)`,[randomBytes(32).toString('hex')]);
  pool = mysql.createPool({...settings,database});
  server = await new Promise(done=>{const s=createApp({pool,config:{siteUrl:'http://localhost',production:false,
    mediaDir:require('node:os').tmpdir()}}).listen(0,'127.0.0.1',()=>done(s));});
  const base = 'http://127.0.0.1:'+server.address().port;
  async function session(userId) {
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),userId,csrf]);
    return {headers:{Cookie:'kaya-session='+token},csrf};
  }
  const first = await session(1), second = await session(2);
  const get = (url,account) => fetch(base+url,{headers:account?.headers,redirect:'manual'});
  const post = (url,account,fields = {}) => fetch(base+url,{method:'POST',redirect:'manual',headers:account.headers,
    body:new URLSearchParams({_csrf:account.csrf,...fields})});
  const dashboard = await get('/hesabim',first);
  assert.match(dashboard.headers.get('cache-control'),/private, no-store/);
  assert.match(await dashboard.text(),/Favorilerim[\s\S]+Adreslerim[\s\S]+Son siparişler/);
  assert.equal((await get('/hesabim/favoriler')).headers.get('location'),'/hesabim');
  assert.match(await (await get('/urun/krem-runner',first)).text(),/Favorilere ekle/);
  assert.equal((await post('/urun/krem-runner/favori',first,{action:'add',_csrf:''})).status,403);
  assert.equal((await post('/urun/krem-runner/favori',first,{action:'add'})).status,303);
  assert.equal((await post('/urun/krem-runner/favori',first,{action:'add'})).status,303);
  assert.match(await (await get('/hesabim/favoriler',first)).text(),/Krem Runner/);
  assert.doesNotMatch(await (await get('/hesabim/favoriler',second)).text(),/Krem Runner/);
  assert.equal((await post('/hesabim/favoriler/kaldir',first,{product_id:'1'})).status,303);
  assert.doesNotMatch(await (await get('/hesabim/favoriler',first)).text(),/Krem Runner/);

  const edit = '/hesabim/adresler/1/duzenle';
  assert.match(await (await get(edit,first)).text(),/Önceden kayıtlı sokak 2/);
  assert.equal((await get(edit,second)).status,404);
  assert.equal((await post('/hesabim/adresler/kaldir',second,{address_id:'1'})).status,404);
  const newAddress = {manual:'1',label:'İş',recipient:'Müşteri Bir',province_text:'İstanbul',district_text:'Kadıköy',
    neighborhood_text:'Caferağa',street_text:'Moda Caddesi',door_number:'21'};
  assert.equal((await post('/hesabim/adresler',first,newAddress)).status,303);
  assert.match(await (await get('/hesabim/adresler/2/duzenle',first)).text(),/value="Moda Caddesi"/);
  assert.equal((await post('/hesabim/adresler/2/duzenle',first,{...newAddress,door_number:'22'})).status,303);
  assert.match(await (await get('/hesabim/adresler',first)).text(),/Moda Caddesi No: 22/);
  assert.doesNotMatch(await (await get('/hesabim/adresler',second)).text(),/Moda Caddesi|Eski ev/);
});
