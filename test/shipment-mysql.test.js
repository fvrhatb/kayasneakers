'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');

test('kargo güncellemeleri yetkili panelden girilir ve yalnız sipariş sahibine görünür', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const settings = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),
    user:process.env.KAYA_SCHEMA_TEST_USER,password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const admin = await mysql.createConnection({...settings,multipleStatements:true});
  const database = 'kaya_test_shipment_' + randomBytes(7).toString('hex');
  let created = false, pool, server;
  t.after(async () => {
    if (server) await new Promise(done => server.close(done));
    if (pool) await pool.end();
    try { if (created) await admin.query('DROP DATABASE ??',[database]); } finally { await admin.end(); }
  });
  await admin.query('CREATE DATABASE ??',[database]);
  created = true;
  await admin.query('USE ??',[database]);
  await admin.query(readFileSync(require.resolve('../database/schema.sql'),'utf8'));
  await admin.query(`INSERT INTO users(email,name,password_hash,role) VALUES
    ('owner@example.test','Sahip','test-only','owner'),
    ('buyer@example.test','Alıcı','test-only','customer'),
    ('other@example.test','Başka müşteri','test-only','customer')`);
  const hash = value => createHash('sha256').update(value).digest('hex');
  async function session(userId) {
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
    await admin.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',[hash(token),userId,csrf]);
    return {headers:{Cookie:'kaya-session='+token},csrf};
  }
  const [owner,buyer,other] = await Promise.all([session(1),session(2),session(3)]);
  const paid = 'a'.repeat(32), guest = 'b'.repeat(32), unpaid = 'c'.repeat(32);
  for (const [ref,member,payment] of [[paid,2,'paid'],[guest,null,'paid'],[unpaid,2,'pending']]) {
    await admin.execute(`INSERT INTO orders(reference,user_id,customer_email,shipping_address,billing_address,subtotal,total,payment_status)
      VALUES (?,?,'buyer@example.test','Teslimat','Fatura',70,70,?)`,[ref,member,payment]);
  }
  const guestToken = randomBytes(32).toString('hex');
  await admin.execute(`INSERT INTO payment_attempts(reference,cart_id,owner_key,customer_email,shipping_address,billing_address,total,currency,reserved_until,status,order_id)
    SELECT reference,42,?,'guest@example.test','Teslimat','Fatura',total,currency,UTC_TIMESTAMP(6),'paid',id FROM orders WHERE reference=?`,['g:'+hash(guestToken),guest]);
  const pending = 'd'.repeat(32);
  await admin.execute(`INSERT INTO payment_attempts(reference,cart_id,owner_key,user_id,customer_email,shipping_address,billing_address,total,currency,reserved_until)
    VALUES (?,43,'u:2',2,'buyer@example.test','Teslimat','Fatura',70,'TRY',UTC_TIMESTAMP(6)+INTERVAL 15 MINUTE)`,[pending]);
  await admin.execute(`INSERT INTO payment_items(reference,variant_id,product_id,product_name,sku,color,size_label,unit_price,quantity)
    VALUES (?,1,1,'Eski model & seri','K-42','Krem','42',35,2)`,[pending]);
  await admin.execute(`INSERT INTO order_items(order_id,product_name,sku,color,size_label,unit_price,quantity)
    SELECT id,'Siparişteki model','S-43','Mavi','43',70,1 FROM orders WHERE reference=?`,[guest]);

  pool = mysql.createPool({...settings,database});
  const config = {siteUrl:'http://localhost',production:false,mediaDir:require('node:os').tmpdir()};
  server = await new Promise(done => { const s = createApp({pool,config}).listen(0,'127.0.0.1',()=>done(s)); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const adminPath = '/yonetim/siparisler/';
  const memberPath = '/hesabim/siparisler/';
  const get = (path,headers) => fetch(base+path,{headers,redirect:'manual'});
  const post = (ref,account,fields,query='') => fetch(base+adminPath+ref+'/kargo'+query,{method:'POST',redirect:'manual',
    headers:account.headers,body:new URLSearchParams({_csrf:account.csrf,...fields})});
  const version = async ref => {
    const html = await (await get(adminPath+ref,owner.headers)).text();
    return html.match(/name="fulfillment_version" value="(\d+)"/)?.[1];
  };
  const allOrders = await get(adminPath,owner.headers);
  assert.match(allOrders.headers.get('cache-control'),/private, no-store/);
  assert.match(await allOrders.text(),/name="q"[\s\S]*name="odeme"[\s\S]*name="gonderi"/);
  assert.equal((await get(adminPath+'?q=Al%C4%B1c%C4%B1',buyer.headers)).status,403);
  const searchByCustomer = await (await get(adminPath+'?q=Al%C4%B1c%C4%B1&odeme=paid',owner.headers)).text();
  assert.match(searchByCustomer,new RegExp(paid));
  assert.doesNotMatch(searchByCustomer,new RegExp(guest+'|'+unpaid));
  assert.match(await (await get(adminPath+'?q='+paid.toUpperCase(),owner.headers)).text(),new RegExp(paid));
  assert.match(await (await get(adminPath+'?q=%25',owner.headers)).text(),/Eşleşen sipariş bulunamadı/);
  assert.equal(await version(paid),'0');
  assert.equal((await post(paid,buyer,{fulfillment_version:'0',fulfillment_status:'preparing'})).status,403);
  assert.equal((await post(paid,{...owner,csrf:''},{fulfillment_version:'0',fulfillment_status:'preparing'})).status,403);
  assert.equal((await post(unpaid,owner,{fulfillment_version:'0',fulfillment_status:'preparing'})).status,409);
  assert.equal((await post(paid,owner,{fulfillment_version:'0',fulfillment_status:'delivered'})).status,409);
  assert.equal((await post(paid,owner,{fulfillment_version:'0',fulfillment_status:'preparing'})).status,303);
  assert.match(await (await get(memberPath, buyer.headers)).text(),/Hazırlanıyor/);
  const invalid = await post(paid,owner,{fulfillment_version:'1',fulfillment_status:'shipped',shipping_carrier:'Kaya Kargo'});
  assert.equal(invalid.status,422);
  assert.match(await invalid.text(),/name="shipping_carrier"[^>]*value="Kaya Kargo"/);
  const shipping = {fulfillment_version:'1',fulfillment_status:'shipped',shipping_carrier:'Kaya Kargo',tracking_code:'TR-123'};
  const results = await Promise.all([post(paid,owner,shipping),post(paid,owner,shipping)]);
  assert.deepEqual(results.map(r=>r.status),[303,303]);
  assert.equal(await version(paid),'2');
  const shippedOrders = await (await get(adminPath+'?q=TR-123&odeme=paid&gonderi=shipped',owner.headers)).text();
  assert.match(shippedOrders,new RegExp(paid+'\\?q=TR-123&amp;odeme=paid&amp;gonderi=shipped#kargo-duzenle'));
  assert.doesNotMatch(shippedOrders,new RegExp(guest+'|'+unpaid));
  assert.equal((await post(paid,owner,{...shipping,tracking_code:'TR-FARKLI'})).status,409);
  const memberResponse = await get(memberPath+paid,buyer.headers);
  assert.match(memberResponse.headers.get('cache-control'),/private, no-store/);
  const memberHtml = await memberResponse.text();
  assert.match(memberHtml,/aria-current="step"[\s\S]*?Kargoya verildi/);
  assert.match(memberHtml,/id="kargo-takibi"/);
  assert.match(memberHtml,/Kargoya verildi/);
  assert.match(memberHtml,/Kaya Kargo/);
  assert.match(memberHtml,/TR-123/);
  const memberList = await (await get(memberPath,buyer.headers)).text();
  assert.match(memberList,/Kaya Kargo[\s\S]*?TR-123/);
  assert.match(memberList,new RegExp(paid+'#kargo-takibi'));
  assert.equal((await get(memberPath+paid,other.headers)).status,404);
  const [[shipped]] = await admin.execute("SELECT shipped_at,payment_status,total FROM orders WHERE reference=?",[paid]);
  assert.ok(shipped.shipped_at);
  assert.equal(shipped.payment_status,'paid');
  assert.equal(shipped.total,'70.00');
  const deliveredResponse = await post(paid,owner,{...shipping,fulfillment_version:'2',fulfillment_status:'delivered'},'?q=TR-123&odeme=paid&gonderi=shipped');
  assert.equal(deliveredResponse.status,303);
  assert.equal(deliveredResponse.headers.get('location'),adminPath+paid+'?q=TR-123&odeme=paid&gonderi=shipped&kargo=kaydedildi#kargo-duzenle');
  assert.match(await (await get(memberPath+paid,buyer.headers)).text(),/Teslim edildi/);
  const [[delivered]] = await admin.execute('SELECT shipped_at,delivered_at FROM orders WHERE reference=?',[paid]);
  assert.deepEqual(delivered.shipped_at,shipped.shipped_at);
  assert.ok(delivered.delivered_at >= delivered.shipped_at);
  assert.equal((await post(paid,owner,{...shipping,fulfillment_version:'3'})).status,409);

  assert.equal((await post(guest,owner,{...shipping,fulfillment_version:'0',shipping_carrier:'Örnek & Kargo',tracking_code:'G-45'})).status,303);
  const guestStatus = '/odeme/durum/' + guest;
  const guestResponse = await get(guestStatus,{Cookie:'kaya-cart='+guestToken});
  assert.equal(guestResponse.status,200);
  const guestHtml = await guestResponse.text();
  assert.match(guestHtml,/<h2[^>]*>Ödeme onaylandı<\/h2>/);
  assert.match(guestHtml,/Sipariş özeti[\s\S]+Siparişteki model[\s\S]+Mavi · 43 numara · 1 çift/);
  assert.match(guestHtml,/Örnek &amp; Kargo[\s\S]+G-45/);
  assert.equal((await get(guestStatus,other.headers)).status,404);

  const pendingPath = '/odeme/durum/' + pending;
  const pendingResponse = await get(pendingPath,buyer.headers);
  assert.equal(pendingResponse.status,200);
  assert.match(pendingResponse.headers.get('cache-control'),/private, no-store/);
  const pendingHtml = await pendingResponse.text();
  assert.match(pendingHtml,/<h2[^>]*>Ödeme onayı bekleniyor<\/h2>/);
  assert.match(pendingHtml,/Sipariş özeti[\s\S]+Eski model &amp; seri[\s\S]+Krem · 42 numara · 2 çift[\s\S]+Ödeme tutarı/);
  assert.doesNotMatch(pendingHtml,/<h2[^>]*>Kargo takibi<\/h2>|Sipariş numarası/);
  assert.equal((await get(pendingPath,other.headers)).status,404);
  await admin.execute("UPDATE payment_attempts SET reserved_until=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE reference=?",[pending]);
  assert.match(await (await get(pendingPath,buyer.headers)).text(),/Stok rezervasyonunun süresi doldu/);
  await admin.execute("UPDATE payment_attempts SET status='failed' WHERE reference=?",[pending]);
  assert.match(await (await get(pendingPath,buyer.headers)).text(),/<h2[^>]*>Ödeme reddedildi<\/h2>/);
});
