'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { changeItem,reserveCart } = require('../src/cart-service');
const { startPayment,settlePayment } = require('../src/payment-service');
const { updateShipping } = require('../src/order-shipping');
const { openReturn,updateReturn } = require('../src/return-service');

test('sipariş, gönderi ve iade/değişim geçişleri birer bildirim oluşturur ve kuyruk güvenle yeniden denenir', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t=>{
  const source = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database = 'kaya_test_order_mail_'+randomBytes(7).toString('hex');
  const db = await mysql.createConnection({...source,multipleStatements:true});
  let pool,created=false;
  t.after(async()=>{
    try {
      if (pool) await pool.end();
      if (created) await db.query('DROP DATABASE ??',[database]);
    } finally { await db.end(); }
  });
  await db.query('CREATE DATABASE ??',[database]); created=true;
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES ('customer@example.test','Müşteri','customer'),('owner@example.test','Yönetici','owner');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES (1,'Deneme ayakkabı','deneme','Örnek',25,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'K-42','Krem','42',3),(1,'K-43','Krem','43',3);`);
  pool = mysql.createPool({...source,database,connectionLimit:4});
  const member = 'u:1';
  await changeItem(pool,member,1,2);
  const expiresAt = await reserveCart(pool,member);
  const {reference} = await startPayment(pool,member,{email:'checkout@example.test',shippingAddress:'Teslimat',billingAddress:'Fatura',
    expectedTotal:'50.00',expiresAt});
  const pending = await db.query('SELECT id FROM order_emails');
  assert.equal(pending[0].length,0);
  const event = {reference,status:'success',amountCents:5000,currency:'TRY'};
  const settled = await Promise.all([settlePayment(pool,event),settlePayment(pool,event)]);
  assert.equal(settled[0].orderId,settled[1].orderId);
  const shipping = {fulfillment_status:'shipped',fulfillment_version:'0',shipping_carrier:'Örnek Kargo',tracking_code:'TEST-42'};
  await Promise.all([updateShipping(pool,reference,shipping),updateShipping(pool,reference,shipping)]);
  await updateShipping(pool,reference,{...shipping,fulfillment_status:'delivered',fulfillment_version:'1'});

  const form = {item_id:'1',quantity:'1',reason:'Deneme'};
  const identity = {userId:1};
  const declined = await openReturn(pool,reference,identity,{...form,kind:'refund',request_key:'a'.repeat(32)});
  const action = (id,action,version,fields={})=>updateReturn(pool,id,2,{action,version:String(version),...fields});
  await action(declined,'reject',0,{admin_note:'Test nedeni'});
  const refund = await openReturn(pool,reference,identity,{...form,kind:'refund',request_key:'b'.repeat(32)});
  const exchange = await openReturn(pool,reference,identity,{...form,kind:'exchange',request_key:'c'.repeat(32),replacement_variant_id:'2'});
  for (const id of [refund,exchange]) {
    await action(id,'approve',0);
    await action(id,'receive',1);
  }
  await action(refund,'refund',2,{refund_amount:'25.00'});
  const replacement = {shipping_carrier:'Deneme Kargo',tracking_code:'DEGISIM-43'};
  await Promise.all([action(exchange,'dispatch',2,replacement),action(exchange,'dispatch',2,replacement)]);
  const [queued] = await db.execute('SELECT kind,status,payload FROM order_emails ORDER BY id');
  assert.deepEqual(queued.map(row=>row.kind),['order_confirmed','order_shipped',...Array(5).fill('return_outcome')]);
  assert.ok(queued.every(row=>row.status==='queued'));
  const payload = row => typeof row.payload==='string' ? JSON.parse(row.payload) : row.payload;
  assert.deepEqual(queued.slice(2).map(row=>payload(row).outcome),['rejected','approved','approved','refund','dispatch']);
  assert.equal(payload(queued.at(-1)).code,'DEGISIM-43');

  const { processOrderMail } = require('../src/order-mail-queue');
  const { enqueueOrderEmail } = require('../src/order-mail-outbox');
  const siteUrl = 'https://sneakers.example.test';
  const messages = [];
  let retryMessageId;
  const transport = {send:async message=>{messages.push(message);}};
  assert.equal((await processOrderMail(pool,{siteUrl})).sent,0);
  assert.equal((await processOrderMail(pool,{siteUrl,mail:{mode:'smtp'},transport:{send:async message=>{
    retryMessageId = message.messageId;
    throw Object.assign(new Error('SMTP özel veri'),{code:'EENVELOPE',responseCode:450});
  }},limit:1})).deferred,1);
  const [[retry]] = await db.execute('SELECT id,status,attempts,last_error,available_at>UTC_TIMESTAMP() AS is_delayed FROM order_emails ORDER BY id LIMIT 1');
  assert.deepEqual(retry,{id:1,status:'queued',attempts:1,last_error:'EENVELOPE',is_delayed:1});
  await db.execute('UPDATE order_emails SET available_at=UTC_TIMESTAMP() WHERE id=?',[retry.id]);
  const runs = await Promise.all(Array.from({length:2},()=>processOrderMail(pool,{siteUrl,mail:{mode:'smtp'},transport})));
  assert.equal(runs.reduce((sum,result)=>sum+result.sent,0),7);
  assert.equal(messages.length,7);
  assert.ok(messages.every(message=>message.to==='checkout@example.test'));
  assert.equal(new Set(messages.map(message=>message.messageId)).size,7);
  assert.equal(messages.find(message=>message.messageId===retryMessageId)?.to,'checkout@example.test');
  assert.ok(messages.some(message=>message.text.includes(siteUrl+'/hesabim/siparisler/'+reference+'?bolum=kargo')));
  assert.ok(messages.some(message=>message.text.includes('DEGISIM-43')));
  assert.ok(messages.every(message=>!message.text.includes('Test nedeni')));
  const [[allSent]] = await db.execute("SELECT COUNT(*) AS n FROM order_emails WHERE status='sent' AND sent_at IS NOT NULL");
  assert.equal(allSent.n,7);

  const orderId = settled[0].orderId;
  await enqueueOrderEmail(db,orderId,'order_confirmed','preview-test');
  let outbound = false;
  const previewed = await processOrderMail(pool,{siteUrl,mail:{mode:'preview'},transport:{send:async()=>{outbound=true;}}});
  assert.equal(previewed.previewed,1);
  assert.equal(outbound,false);
  await enqueueOrderEmail(db,orderId,'order_confirmed','failed-test');
  await db.execute("UPDATE order_emails SET attempts=4 WHERE status='queued'");
  const permanent = await processOrderMail(pool,{siteUrl,mail:{mode:'smtp'},transport:{send:async()=>{throw new Error('SMTP özel veri');}}});
  assert.equal(permanent.failed,1);
  const [[failed]] = await db.execute("SELECT attempts,last_error FROM order_emails WHERE status='failed'");
  assert.deepEqual(failed,{attempts:5,last_error:'MAIL_SEND_FAILED'});

  const correction = (version,code)=>updateShipping(pool,reference,{...shipping,fulfillment_status:'delivered',
    fulfillment_version:String(version),tracking_code:code});
  await correction(2,'ESKI-KOD');
  await correction(3,'YENI-KOD');
  const deliveryOptions = {siteUrl,mail:{mode:'smtp'}};
  await processOrderMail(pool,{...deliveryOptions,limit:1,transport:{send:async()=>{throw new Error('Geçici SMTP hatası');}}});
  assert.equal((await processOrderMail(pool,{...deliveryOptions,transport})).sent,1);
  assert.ok(messages.at(-1).text.includes('YENI-KOD'));
  await db.execute("UPDATE order_emails SET available_at=UTC_TIMESTAMP() WHERE status='queued'");
  assert.equal((await processOrderMail(pool,{...deliveryOptions,transport})).superseded,1);
  assert.ok(messages.every(message=>!message.text.includes('ESKI-KOD')));

  await enqueueOrderEmail(db,orderId,'order_confirmed','local-smtp-test');
  const localOptions = {siteUrl:'http://127.0.0.1:3217',mail:{mode:'local-smtp',testTo:'local@example.test'},transport};
  const before = messages.length;
  assert.equal((await processOrderMail(pool,localOptions)).previewed,1);
  assert.equal(messages.length,before);
  await db.execute('UPDATE orders SET customer_email=? WHERE id=?',['local@example.test',orderId]);
  await enqueueOrderEmail(db,orderId,'order_confirmed','local-smtp-test-allowed');
  const local = await processOrderMail(pool,localOptions);
  assert.equal(local.sent,1);
  assert.equal(messages.at(-1).to,'local@example.test');
  assert.match(messages.at(-1).subject,/^\[Yerel test\]/);
  assert.match(messages.at(-1).text,/yerel test siparişinden/);
});
