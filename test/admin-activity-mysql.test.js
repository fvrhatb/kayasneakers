'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { productVersion, variantVersion } = require('../src/catalog-data');
const { changeItem, reserveCart } = require('../src/cart-service');
const { startPayment, approveTestPayment } = require('../src/payment-service');
const { openReturn,updateReturn } = require('../src/return-service');

test('yönetim işlem geçmişi fiyat, stok ve sipariş durumunu eski ve yeni değerleriyle gösterir', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const config = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database = 'kaya_test_activity_' + randomBytes(6).toString('hex');
  const db = await mysql.createConnection({...config,multipleStatements:true});
  let server, pool, created=false;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    if (pool) await pool.end();
    try { if (created) await db.query('DROP DATABASE ??',[database]); }
    finally { await db.end(); }
  });
  await db.query('CREATE DATABASE ??',[database]);
  created=true;
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES ('owner@example.test','Kaya Yönetici','owner'),
    ('member@example.test','Kaya Müşteri','customer');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,image_url,price,status)
    VALUES (1,'Model & Kaya','model-kaya','Örnek ürün','/storefront/kaya-catalog-cover.jpg',100.30,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'KAYA-42','Beyaz','42',3);`);
  pool=mysql.createPool({...config,database,connectionLimit:4});
  const app=createApp({pool,config:{siteUrl:'http://127.0.0.1',production:false}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  async function member(id) {
    const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),id,csrf]);
    return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
  }
  const owner=await member(1),buyer=await member(2);
  const origin='http://127.0.0.1:'+server.address().port;
  const request=(path,headers,fields)=>fetch(origin+path,{headers,method:fields?'POST':'GET',redirect:'manual',
    body:fields?new URLSearchParams(fields):undefined});
  const history='/yonetim/islem-gecmisi';
  assert.equal((await request(history)).headers.get('location'),'/hesabim');
  assert.equal((await request(history,buyer)).status,403);
  assert.equal((await request(history,owner)).status,200);

  const [[product]]=await db.query('SELECT * FROM products WHERE id=1');
  const productForm={brand_id:'1',name:product.name,slug:product.slug,description:product.description,image_url:product.image_url,
    status:product.status,price:'149.95',version:productVersion(product)};
  assert.equal((await request('/yonetim/urunler/1',owner,productForm)).status,303);
  assert.equal((await request('/yonetim/urunler/1',owner,{...productForm,price:'200.00'})).status,409);
  const [[updatedProduct]]=await db.query('SELECT * FROM products WHERE id=1');
  assert.equal((await request('/yonetim/urunler/1',owner,{...productForm,version:productVersion(updatedProduct)})).status,303);
  const [[variant]]=await db.query('SELECT * FROM variants WHERE id=1');
  const variantForm={variant_id:'1',sku:variant.sku,color:variant.color,size_label:variant.size_label,
    stock:'4',reason:'Yeni sayım',version:variantVersion(variant)};
  assert.equal((await request('/yonetim/urunler/1/varyantlar',owner,variantForm)).status,303);

  await changeItem(pool,'u:2',1,1);
  const expiresAt=await reserveCart(pool,'u:2');
  const {reference}=await startPayment(pool,'u:2',{email:'member@example.test',shippingAddress:'Teslimat adresi',
    billingAddress:'Fatura adresi',expectedTotal:'149.95',expiresAt});
  await Promise.all([approveTestPayment(pool,reference,1),approveTestPayment(pool,reference,1)]);
  const shipping='/yonetim/siparisler/'+reference+'/kargo';
  assert.equal((await request(shipping,owner,{fulfillment_status:'preparing',fulfillment_version:'0'})).status,303);
  assert.equal((await request(shipping,owner,{fulfillment_status:'preparing',fulfillment_version:'0'})).status,303);

  const response=await request(history,owner);
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  const page=await response.text();
  assert.match(page,/Kaya Yönetici/);
  assert.match(page,/Model &amp; Kaya/);
  assert.match(page,/100,30/);
  assert.match(page,/149,95/);
  assert.match(page,/KAYA-42/);
  assert.match(page,/Hazırlık bekliyor/);
  assert.match(page,/Hazırlanıyor/);
  assert.match(page,/Ödendi/);
  assert.doesNotMatch(page,/member@example\.test|Teslimat adresi|Fatura adresi/);
  const stock=await (await request(history+'?tur=stock&q=KAYA-42',owner)).text();
  assert.match(stock,/KAYA-42/);
  assert.doesNotMatch(stock,/149,95/);
  assert.match(await (await request(history+'?tur=price&q=KAYA-42',owner)).text(),/149,95/);
  const order=await (await request(history+'?tur=order&q='+reference,owner)).text();
  assert.match(order,new RegExp(reference));
  assert.doesNotMatch(order,/149,95/);
  const absent=await (await request(history+'?q=%25%5F',owner)).text();
  assert.doesNotMatch(absent,/149,95/);

  const [events]=await db.query('SELECT kind,actor_id,before_value,after_value FROM management_activity ORDER BY id');
  assert.deepEqual(events,[{kind:'price',actor_id:1,before_value:'100.30',after_value:'149.95'},
    {kind:'payment',actor_id:1,before_value:'pending',after_value:'paid'},
    {kind:'fulfillment',actor_id:1,before_value:'unfulfilled',after_value:'preparing'}]);
  const [moves]=await db.query('SELECT user_id,stock_before,stock_after FROM stock_movements ORDER BY id');
  assert.deepEqual(moves,[{user_id:1,stock_before:3,stock_after:4},{user_id:1,stock_before:4,stock_after:3}]);

  await db.execute("UPDATE orders SET fulfillment_status='delivered' WHERE reference=?",[reference]);
  const [[line]]=await db.query('SELECT id FROM order_items');
  const claim=await openReturn(pool,reference,{userId:2},{item_id:String(line.id),kind:'refund',quantity:'1',
    reason:'Deneme iadesi',request_key:'a'.repeat(32)});
  await updateReturn(pool,claim,1,{action:'approve',version:'0'});
  await updateReturn(pool,claim,1,{action:'receive',version:'1'});
  await updateReturn(pool,claim,1,{action:'restock',version:'2'});
  const byOrder=await (await request(history+'?tur=stock&q='+reference,owner)).text();
  assert.match(byOrder,/İade\/değişim stok girişi/);
  await db.execute("UPDATE variants SET sku='YENI-42' WHERE id=1");
  const byFormerStockSku=await (await request(history+'?tur=stock&q=KAYA-42',owner)).text();
  assert.match(byFormerStockSku,/KAYA-42/);
  assert.match(byFormerStockSku,/İade\/değişim stok girişi/);
  assert.doesNotMatch(byFormerStockSku,/YENI-42/);

  const epoch=value=>Date.parse(value)/1000;
  const timedPrice=(label,time,microseconds=0)=>db.execute(`INSERT INTO management_activity
    (kind,subject_id,subject_label,subject_reference,before_value,after_value,created_at)
    VALUES ('price',1,?,'tarih-ornek','10.00','11.00',DATE_ADD(FROM_UNIXTIME(?),INTERVAL ? MICROSECOND))`,
  [label,epoch(time),microseconds]);
  await timedPrice('Tarih örneği aralıktan önce','2026-12-09T20:59:59Z',999999);
  await timedPrice('Tarih örneği ilk an','2026-12-09T21:00:00Z');
  await timedPrice('Tarih örneği son an','2026-12-11T20:59:59Z',999999);
  await timedPrice('Tarih örneği aralıktan sonra','2026-12-11T21:00:00Z');
  await db.execute(`INSERT INTO stock_movements(variant_id,product_name,stock_before,stock_after,reason,created_at)
    VALUES (1,'Tarih örneği stok içinde',4,5,'Test',FROM_UNIXTIME(?)),
      (1,'Tarih örneği stok dışında',5,4,'Test',FROM_UNIXTIME(?))`,[epoch('2026-12-10T21:00:00Z'),epoch('2026-12-11T21:00:00Z')]);
  const period='baslangic=2026-12-10&bitis=2026-12-11';
  const query='?q='+encodeURIComponent('Tarih örneği');
  const filtered=await request(history+query+'&'+period,owner);
  assert.equal(filtered.status,200);
  const filteredHtml=await filtered.text();
  assert.match(filteredHtml,/name="baslangic" value="2026-12-10"/);
  assert.match(filteredHtml,/name="bitis" value="2026-12-11"/);
  assert.match(filteredHtml,/Tarih örneği son an[\s\S]*Tarih örneği stok içinde[\s\S]*Tarih örneği ilk an/);
  assert.doesNotMatch(filteredHtml,/Tarih örneği (aralıktan|stok dışında)/);
  const singleDay=await (await request(history+query+'&tur=price&baslangic=2026-12-11&bitis=2026-12-11',owner)).text();
  assert.match(singleDay,/Tarih örneği son an/);
  assert.doesNotMatch(singleDay,/Tarih örneği (ilk an|stok içinde|aralıktan)/);
  const openStart=await (await request(history+query+'&bitis=2026-12-10',owner)).text();
  assert.match(openStart,/Tarih örneği aralıktan önce/);
  assert.doesNotMatch(openStart,/Tarih örneği son an/);
  const openEnd=await (await request(history+query+'&baslangic=2026-12-12',owner)).text();
  assert.match(openEnd,/Tarih örneği aralıktan sonra/);
  assert.doesNotMatch(openEnd,/Tarih örneği son an/);
  const invalid=await request(history+query+'&baslangic=2026-02-30',owner);
  assert.equal(invalid.status,422);
  assert.match(await invalid.text(),/Geçerli bir başlangıç tarihi/);
  const reversed=await request(history+query+'&baslangic=2026-12-12&bitis=2026-12-11',owner);
  assert.equal(reversed.status,422);
  assert.match(await reversed.text(),/Bitiş tarihi başlangıç tarihinden önce olamaz/);
  assert.equal((await request(history+'?bitis=2026-12-11&bitis=2026-12-12',owner)).status,422);

  for(let i=1;i<=31;i++) await timedPrice('Tarih örneği sayfalı '+i,'2026-12-10T17:00:00Z');
  const pages=await (await request(history+query+'&tur=price&'+period,owner)).text();
  const next=pages.match(/href="([^" ]+)" rel="next"/)[1].replaceAll('&amp;','&');
  assert.match(next,/tur=price&baslangic=2026-12-10&bitis=2026-12-11&sayfa=2$/);
  const following=await (await request(next,owner)).text();
  assert.match(following,/Tarih örneği ilk an/);
  assert.doesNotMatch(following,/Tarih örneği aralıktan önce/);

  const cache='/yonetim/onbellek';
  const clear=cache+'/temizle';
  const cacheHistory=history+'?tur=cache';
  const revision=async()=>((await db.execute('SELECT CAST(revision AS CHAR) AS revision FROM catalog_cache_revision WHERE id=1'))[0][0].revision);
  assert.match(await (await request(cache,owner)).text(),/Henüz temizleme kaydı yok/);
  const oldRevision=await revision();
  await db.query(`CREATE TRIGGER test_fail_cache_audit BEFORE INSERT ON management_activity FOR EACH ROW
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='simulated write failure'`);
  try {
    assert.equal((await request(clear,owner,{})).status,503);
    assert.equal(await revision(),oldRevision);
    assert.match(await (await request(cacheHistory,owner)).text(),/Filtrelere uyan işlem bulunamadı/);
  } finally { await db.query('DROP TRIGGER test_fail_cache_audit'); }

  assert.equal((await request(clear,owner,{actor_id:'99'})).status,303);
  assert.notEqual(await revision(),oldRevision);
  const [backupOwner]=await db.execute("INSERT INTO users(email,name,role) VALUES ('backup@example.test','İkinci Yönetici','owner')");
  const backupSession=await member(backupOwner.insertId);
  assert.equal((await request(clear,backupSession,{})).status,303);
  const [clears]=await db.query(`SELECT id,actor_id,actor_name,UNIX_TIMESTAMP(created_at) AS created_epoch
    FROM management_activity WHERE kind='cache_clear' ORDER BY created_at DESC,id DESC`);
  assert.deepEqual(clears.map(row=>[row.actor_id,row.actor_name]),[[backupOwner.insertId,'İkinci Yönetici'],[1,'Kaya Yönetici']]);
  await db.execute("UPDATE users SET name='Yeni Profil Adı' WHERE id=?",[backupOwner.insertId]);
  const time=new Date(Number(clears[0].created_epoch)*1000).toISOString();
  const panel=await (await request(cache,owner)).text();
  assert.match(panel,/İkinci Yönetici/);
  assert.doesNotMatch(panel,/Yeni Profil Adı/);
  assert.ok(panel.includes('datetime="'+time+'"'));
  const historyView=await (await request(cacheHistory,owner)).text();
  assert.match(historyView,/option value="cache" selected>Önbellek temizleme/);
  assert.match(historyView,/İkinci Yönetici[\s\S]*Kaya Yönetici/);
  assert.ok(historyView.includes('datetime="'+time+'"'));
  assert.doesNotMatch(historyView,/100,30|149,95|YENI-42/);
});
