'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash, randomBytes} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const mysql = require('mysql2/promise');
const {createApp} = require('../src/app');

test('kısmi iade ve numara değişimi miktarı, stok hareketini ve sahipliği korur', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const {openReturn, updateReturn, loadReturnOptions, getReturn} = require('../src/return-service');
  const {changeItem,reserveCart} = require('../src/cart-service');
  const settings = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),
    user:process.env.KAYA_SCHEMA_TEST_USER,password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const connection = await mysql.createConnection({...settings,multipleStatements:true});
  const database = 'kaya_test_returns_'+randomBytes(7).toString('hex');
  let created = false, pool, server;
  t.after(async () => {
    if (server) await new Promise(done => server.close(done));
    if (pool) await pool.end();
    try { if (created) await connection.query('DROP DATABASE ??',[database]); } finally { await connection.end(); }
  });
  await connection.query('CREATE DATABASE ??',[database]); created = true;
  await connection.query('USE ??',[database]);
  await connection.query(readFileSync(require.resolve('../database/schema.sql'),'utf8'));
  await connection.query(`INSERT INTO users(email,name,password_hash,role) VALUES
      ('owner@example.test','Sahip','test-only','owner'),('buyer@example.test','Alıcı','test-only','customer'),
      ('other@example.test','Başka müşteri','test-only','customer');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES(1,'Model','model','Test',30.00,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES(1,'K42','Krem','42',0),(1,'K43','Krem','43',1),(1,'S43','Siyah','43',1);
    INSERT INTO orders(reference,user_id,customer_email,shipping_address,billing_address,subtotal,total,payment_status,fulfillment_status)
      VALUES ('${'a'.repeat(32)}',2,'buyer@example.test','Teslimat','Fatura',60,60,'paid','delivered');
    INSERT INTO order_items(order_id,variant_id,product_name,sku,color,size_label,unit_price,quantity)
      VALUES (1,1,'Model','K42','Krem','42',30,2);`);
  pool = mysql.createPool({...settings,database});
  const ref = 'a'.repeat(32), buyer = {userId:2}, wrong = {userId:3};
  const form = {item_id:'1',kind:'refund',quantity:'1',reason:'Numara küçük',request_key:'a'.repeat(32)};
  await assert.rejects(openReturn(pool,ref,wrong,form),{status:404});
  await assert.rejects(openReturn(pool,ref,buyer,{...form,kind:'exchange',replacement_variant_id:'3'}),{status:422});
  const action = (id,verb,version,extra={}) => updateReturn(pool,id,1,{action:verb,version:String(version),...extra});
  const rejected = await openReturn(pool,ref,buyer,{...form,quantity:'2',request_key:'d'.repeat(32)});
  await action(rejected,'approve',0);
  await action(rejected,'receive',1);

  server = await new Promise(done => {
    const app = createApp({pool,config:{siteUrl:'http://localhost',production:false,mediaDir:tmpdir()}});
    const listening = app.listen(0,'127.0.0.1',() => done(listening));
  });
  const session = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
  await connection.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
    [createHash('sha256').update(session).digest('hex'),buyer.userId,csrf]);
  const base = 'http://127.0.0.1:'+server.address().port;
  const ownerToken = randomBytes(32).toString('hex'), ownerCsrf = randomBytes(32).toString('hex');
  await connection.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
    [createHash('sha256').update(ownerToken).digest('hex'),1,ownerCsrf]);
  const adminPath = '/yonetim/iadeler';
  const ownerHeaders = {Cookie:'kaya-session='+ownerToken};
  const getAdmin = path => fetch(base+path,{headers:ownerHeaders,redirect:'manual'});
  const postAdmin = (path,fields) => fetch(base+path,{headers:ownerHeaders,method:'POST',
    body:new URLSearchParams({_csrf:ownerCsrf,...fields}),redirect:'manual'});
  const reviewPath = adminPath+'/'+rejected+'?durum=received';
  const queue = await getAdmin(adminPath+'?durum=received');
  assert.match(queue.headers.get('cache-control'),/private, no-store/);
  const queueHtml = await queue.text();
  assert.match(queueHtml,/class="management-sidebar"/);
  assert.ok(queueHtml.includes('href="'+reviewPath+'"'));
  assert.doesNotMatch(await (await getAdmin(adminPath+'?durum=requested')).text(),new RegExp(adminPath+'/'+rejected+'\\?'));
  const review = await (await getAdmin(reviewPath)).text();
  assert.ok(review.includes('href="'+adminPath+'?durum=received"'));
  assert.match(review, /name="action" value="reject"/);
  assert.equal((await postAdmin(reviewPath,{action:'reject',version:'2',admin_note:'',_csrf:''})).status,403);
  const missingReason = await postAdmin(reviewPath,{action:'reject',version:'2',admin_note:''});
  assert.equal(missingReason.status,422);
  assert.match(await missingReason.text(),/role="alert"/);
  const reject = await postAdmin(reviewPath,{action:'reject',version:'2',admin_note:'İnceleme sonucu'});
  assert.equal(reject.status,303);
  assert.match(reject.headers.get('location'),/durum=received/);
  assert.match(await (await getAdmin(reject.headers.get('location'))).text(),/Talep reddedildi/);
  const rejectedQueue = await (await getAdmin(adminPath+'?durum=rejected')).text();
  assert.ok(rejectedQueue.includes('href="'+adminPath+'/'+rejected+'?durum=rejected"'));
  assert.equal((await loadReturnOptions(pool,1))[0].remaining,2);

  const accountPath = '/hesabim/siparisler/'+ref;
  const endpoint = accountPath+'/iade';
  const saved = accountPath+'?iade=kaydedildi#iadeler';
  const headers = {Cookie:'kaya-session='+session};
  const get = async path => fetch(base+path,{headers,redirect:'manual'});
  const post = async fields => fetch(base+endpoint,{headers,method:'POST',body:new URLSearchParams(fields),redirect:'manual'});
  assert.equal((await get(adminPath)).status,403);
  const detail = await get(accountPath);
  assert.equal(detail.status,200);
  assert.match(detail.headers.get('cache-control'), /private, no-store/);
  const detailHtml = await detail.text();
  assert.match(detailHtml, /checkout-block account-order-returns/);
  assert.match(detailHtml, /İnceleme sonucu/);
  function fieldsFor(html, kind) {
    const target = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].find(([markup]) => markup.includes(`name="kind" value="${kind}"`));
    assert.ok(target, `${kind} form missing`);
    assert.ok(target[0].includes(`method="post" action="${endpoint}"`));
    const fields = Object.fromEntries([...target[0].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)]
      .map(([,name,value]) => [name,value]));
    assert.equal(fields._csrf,csrf);
    assert.equal(fields.item_id,'1');
    assert.match(fields.request_key,/^[a-f0-9]{32}$/);
    return fields;
  }
  const refundFields = fieldsFor(detailHtml,'refund');
  const exchangeFields = fieldsFor(detailHtml,'exchange');
  assert.equal((await post({...refundFields,_csrf:'',quantity:'1',reason:'Numara küçük'})).status,403);
  const invalid = await post({...refundFields,quantity:'3',reason:'Numara küçük'});
  assert.equal(invalid.status,409);
  const invalidHtml = await invalid.text();
  assert.match(invalidHtml, /role="alert">Talep adedi bu ürün için kalan miktarı aşıyor\./);
  assert.match(invalidHtml, /<details[^>]* open><summary>Ücret iadesi iste<\/summary>[\s\S]*?name="quantity"[^>]+value="3"/);
  const retryFields = fieldsFor(invalidHtml,'refund');
  assert.equal(retryFields.request_key,refundFields.request_key);
  for (const response of await Promise.all([
    post({...retryFields,quantity:'1',reason:'Numara küçük'}),
    post({...retryFields,quantity:'1',reason:'Numara küçük'})
  ])) {
    assert.equal(response.status,303);
    assert.equal(response.headers.get('location'),saved);
  }
  const browserExchange = await post({...exchangeFields,quantity:'1',reason:'Numara küçük',replacement_variant_id:'2'});
  assert.equal(browserExchange.status,303);
  assert.equal(browserExchange.headers.get('location'),saved);
  const [savedRequests] = await connection.query("SELECT id,kind FROM return_requests WHERE order_item_id=1 AND status='requested'");
  assert.equal(savedRequests.length,2);
  const refund = savedRequests.find(row => row.kind === 'refund').id;
  const exchange = savedRequests.find(row => row.kind === 'exchange').id;
  await assert.rejects(openReturn(pool,ref,buyer,{...form,request_key:'c'.repeat(32)}),{status:409});
  assert.equal((await loadReturnOptions(pool,1)).find(x=>x.id===1)?.remaining ?? 0,0);

  await assert.rejects(action(refund,'refund',0,{refund_amount:'30.00'}),{status:409});
  const approvePath = adminPath+'/'+refund+'?durum=requested';
  const approved = await postAdmin(approvePath,{action:'approve',version:'0',admin_note:'Onay notu'});
  assert.equal(approved.status,303);
  assert.match(approved.headers.get('location'),/durum=requested/);
  const approvedPage = await (await getAdmin(approved.headers.get('location'))).text();
  assert.match(approvedPage,/Talep onaylandı/);
  assert.match(approvedPage,/name="action" value="receive"/);
  assert.doesNotMatch(approvedPage,/name="action" value="approve"/);
  assert.equal((await getReturn(pool,refund)).status,'approved');
  await action(refund,'receive',1);
  await assert.rejects(action(refund,'refund',2,{refund_amount:'30.01'}),{status:422});
  await action(refund,'refund',2,{refund_amount:'30.00'});
  assert.equal((await getReturn(pool,refund)).refund_amount,'30.00');
  const stock = async id => (await connection.execute('SELECT stock FROM variants WHERE id=?',[id]))[0][0].stock;
  assert.equal(await stock(1),0);
  await Promise.all([action(refund,'restock',3),action(refund,'restock',3)]);
  assert.equal(await stock(1),1);

  await action(exchange,'approve',0);
  await action(exchange,'receive',1);
  const thirdCart = 'g:'+'3'.repeat(64);
  await changeItem(pool,thirdCart,2,1);
  await reserveCart(pool,thirdCart);
  const packageDetails = {shipping_carrier:'Kaya Kargo',tracking_code:'X-43'};
  await assert.rejects(action(exchange,'dispatch',2,packageDetails),{status:409});
  await connection.query('UPDATE stock_reservations SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND');
  await Promise.all([action(exchange,'dispatch',2,packageDetails),action(exchange,'dispatch',2,packageDetails)]);
  assert.equal(await stock(2),0);
  const replacement = await getReturn(pool,exchange);
  assert.equal(replacement.status,'completed');
  assert.equal(replacement.tracking_code,'X-43');
  const history = await (await get(saved)).text();
  assert.match(history, /role="status">Talebiniz alındı/);
  assert.match(history, /Değişim takip kodu<\/dt><dd>X-43/);
  assert.match(history, /Kaydedilen iade tutarı<\/dt><dd>[^<]*30,00/);
  const [[movements]] = await connection.query('SELECT COUNT(*) AS n FROM stock_movements WHERE return_request_id IS NOT NULL');
  assert.equal(movements.n,2);
  assert.equal((await connection.query('SELECT payment_status FROM orders WHERE id=1'))[0][0].payment_status,'paid');
});
