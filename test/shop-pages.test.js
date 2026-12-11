'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');

test('mağaza sahibi bilgi sayfalarını yayımlar ve eski form yeni metnin üzerine yazamaz', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const connection = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const database = 'kaya_test_shop_pages_'+randomBytes(7).toString('hex');
  const db = await mysql.createConnection({...connection,multipleStatements:true});
  let pool,server,createdDatabase = false;
  t.after(async () => {
    try {
      if (server) await new Promise(resolve=>server.close(resolve));
      if (pool) await pool.end();
      if (createdDatabase) await db.query('DROP DATABASE ??',[database]);
    } finally {
      await db.end();
    }
  });
  await db.query('CREATE DATABASE ??',[database]); createdDatabase = true;
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES
    ('owner@example.test','Yönetici','owner'),('buyer@example.test','Müşteri','customer')`);
  const csrf = 'c'.repeat(64);
  async function session(userId) {
    const token = randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),userId,csrf]);
    return {Cookie:'kaya-session='+token};
  }
  const owner = await session(1), buyer = await session(2);
  pool = mysql.createPool({...connection,database});
  server = await new Promise(resolve => {
    const listener = createApp({pool,config:{siteUrl:'https://kaya.example',mediaDir:tmpdir()}})
      .listen(0,'127.0.0.1',()=>resolve(listener));
  });
  const origin = 'http://127.0.0.1:'+server.address().port;
  const base = '/yonetim/magaza-sayfalari';
  const editor = base+'/contact';
  const request = (path,opts) => fetch(origin+path,{redirect:'manual',...opts});
  const fields = {revision:'0',title:'Kaya Destek',intro:'Mağaza iletişimi',body:'İlk <b>satır</b>.\n\nİkinci paragraf.',
    contact_email:'destek+kaya@example.test',contact_phone:'+90 (212) 555 01 23'};
  const post = (path,values,headers=owner) => request(path,{method:'POST',headers,body:new URLSearchParams({_csrf:csrf,...values})});
  const save = (overrides={},headers=owner) => post(editor,{...fields,...overrides},headers);

  const delivery = await request('/kargo-ve-teslimat');
  assert.equal(delivery.status,200);
  assert.match(await delivery.text(),/Siparişiniz kargoya verildiğinde kargo firması/);
  const returns = await request('/iade-ve-degisim');
  assert.match(await returns.text(),/Talep oluşturma/);
  const contact = await request('/iletisim');
  assert.equal(contact.status,200);
  const blankContact = await contact.text();
  assert.match(blankContact,/<link rel="canonical" href="https:\/\/kaya\.example\/iletisim">/);
  assert.doesNotMatch(blankContact,/href="(?:mailto:|tel:)/);
  const tracking = await request('/siparis-takibi');
  assert.equal(tracking.status,200);
  assert.match(await tracking.text(),/Üye olarak verdiğiniz siparişler/);
  const sitemap = await (await request('/sitemap.xml')).text();
  for (const path of ['/kargo-ve-teslimat','/iade-ve-degisim','/siparis-takibi','/iletisim']) {
    assert.ok(sitemap.includes(`<loc>https://kaya.example${path}</loc>`));
  }

  assert.equal((await request(base)).headers.get('location'),'/hesabim');
  assert.equal((await request(base,{headers:buyer})).status,403);
  const list = await request(base,{headers:owner});
  assert.equal(list.status,200);
  const listContent = await list.text();
  for (const key of ['delivery','returns','contact']) assert.ok(listContent.includes(`href="${base}/${key}"`));

  const form = await request(editor,{headers:owner});
  assert.match(form.headers.get('cache-control'),/private, no-store/);
  assert.match(await form.text(),/name="revision" value="0"/);
  assert.equal((await save({},buyer)).status,403);
  assert.equal((await save({_csrf:''})).status,403);
  const invalid = await save({contact_email:'javascript:alert(1)'});
  assert.equal(invalid.status,422);
  assert.match(await invalid.text(),/id="shop-page-contact_email"[^>]*aria-invalid="true" aria-describedby="shop-page-contact_email-error"/);
  assert.match(await (await request('/iletisim')).text(),/<h1>İletişim<\/h1>/);

  const created = await save();
  assert.equal(created.status,303);
  assert.equal(created.headers.get('location'),editor+'?kaydedildi=1');
  const published = await (await request('/iletisim')).text();
  assert.match(published,/<h1>Kaya Destek<\/h1>/);
  assert.match(published,/<p>İlk &lt;b&gt;satır&lt;\/b&gt;\.<\/p>\s*<p>İkinci paragraf\.<\/p>/);
  assert.match(published,/href="mailto:destek%2Bkaya@example.test"/);
  assert.match(published,/href="tel:\+902125550123"/);
  assert.equal((await save({title:'Eski düzenleme'})).status,409);
  assert.equal((await save({revision:'1',title:'Yeni destek',contact_email:'',contact_phone:''})).status,303);
  assert.equal((await save({revision:'1',title:'Eski başlık'})).status,409);
  const updated = await (await request('/iletisim')).text();
  assert.match(updated,/<h1>Yeni destek<\/h1>/);
  assert.doesNotMatch(updated,/Eski başlık|href="(?:mailto:|tel:)/);

  const deliveryFields = {revision:'0',title:'Teslimat ayrıntıları',intro:'',body:'Gönderi bilgileri sipariş ayrıntısında görünür.'};
  const deliveryEditor = base+'/delivery';
  const concurrent = await Promise.all([
    post(deliveryEditor,deliveryFields),
    post(deliveryEditor,{...deliveryFields,title:'Kargo ayrıntıları'})
  ]);
  assert.deepEqual(concurrent.map(response=>response.status).sort(),[303,409]);
  const publicDelivery = await (await request('/kargo-ve-teslimat')).text();
  assert.match(publicDelivery,concurrent[0].status === 303 ? /<h1>Teslimat ayrıntıları<\/h1>/ : /<h1>Kargo ayrıntıları<\/h1>/);
  const returnsEditor = await (await request(base+'/returns',{headers:owner})).text();
  assert.match(returnsEditor,/name="revision" value="0"/);
  assert.doesNotMatch(returnsEditor,/name="contact_(?:email|phone)"/);
});
