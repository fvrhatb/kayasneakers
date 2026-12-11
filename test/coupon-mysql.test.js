'use strict';

const assert = require('node:assert/strict');
const {createHash,randomBytes} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');

test('kupon yetkileri, sepet eşiği, ödeme anı ve indirimli iade tutarı birlikte korunur', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const source = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database = 'kaya_test_coupon_'+randomBytes(7).toString('hex');
  const db = await mysql.createConnection({...source,multipleStatements:true});
  let pool,server,created=false;
  t.after(async()=>{
    try {
      if (server) await new Promise(resolve=>server.close(resolve));
      if (pool) await pool.end();
      if (created) await db.query('DROP DATABASE ??',[database]);
    } finally { await db.end(); }
  });
  await db.query('CREATE DATABASE ??',[database]); created=true;
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES ('buyer@example.test','Müşteri','customer'),('owner@example.test','Yönetici','owner');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES (1,'Deneme','deneme','Deneme',100,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'K-42','Krem','42',6),(1,'K-43','Mavi','43',6);
    INSERT INTO shipping_settings(id,flat_fee,free_threshold) VALUES (1,35,300);`);
  async function identity(id) {
    const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),id,csrf]);
    return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
  }
  const buyer=await identity(1),owner=await identity(2);
  pool=mysql.createPool({...source,database,connectionLimit:4});
  const {createApp}=require('../src/app');
  const {changeItem,reserveCart,adoptGuestCart,readCart}=require('../src/cart-service');
  const {changeCartCoupon,quoteCart}=require('../src/coupon-service');
  const {startPayment,settlePayment}=require('../src/payment-service');
  const {updateShipping}=require('../src/order-shipping');
  const {openReturn,updateReturn}=require('../src/return-service');
  server=await new Promise(resolve=>{
    const http=createApp({pool,config:{siteUrl:'http://localhost',production:false,payment:{mode:'local-test',secret:'f'.repeat(64)}}})
      .listen(0,'127.0.0.1',()=>resolve(http));
  });
  const origin='http://127.0.0.1:'+server.address().port;
  const request=(url,headers,form)=>fetch(origin+url,{headers,method:form?'POST':'GET',
    body:form?new URLSearchParams(form):undefined,redirect:'manual'});
  const html=async (url,headers)=>{
    const response=await request(url,headers);
    assert.equal(response.status,200,url);
    return response.text();
  };
  const admin='/yonetim/kuponlar';
  const rules={code:'KAYA10',kind:'percent',value:'10',minimum_subtotal:'250',starts_at:'2024-01-01T12:00',
    ends_at:'2090-01-01T12:00',active:'1'};
  assert.equal((await request(admin)).headers.get('location'),'/hesabim');
  assert.equal((await request(admin,buyer)).status,403);
  assert.equal((await request(admin,buyer,rules)).status,403);
  assert.equal((await request(admin,{Cookie:owner.Cookie},rules)).status,403);
  assert.equal((await request(admin,owner,{...rules,ends_at:rules.starts_at})).status,422);
  assert.equal((await request(admin,owner,{...rules,value:'100'})).status,422);
  assert.equal((await request(admin,owner,rules)).status,303);
  const [[coupon]]=await db.execute(`SELECT id,code,DATE_FORMAT(starts_at,'%H:%i') AS start_in_utc FROM coupons`);
  assert.equal(coupon.code,'KAYA10');
  assert.equal(coupon.start_in_utc,'09:00');
  assert.match(await html(admin,owner),/KAYA10/);

  const member='u:1',guest='g:'+'a'.repeat(64);
  await changeItem(pool,guest,1,2);
  await assert.rejects(changeCartCoupon(pool,guest,'kaya10'),{status:422});
  await changeItem(pool,guest,2,1);
  await changeCartCoupon(pool,guest,'kaya10');
  await adoptGuestCart(pool,guest,member);
  const cart=await readCart(pool,member);
  assert.equal(cart.couponId,coupon.id);
  const quote=await quoteCart(pool,cart.items,cart.couponId);
  assert.deepEqual({discount:quote.discount,total:quote.total,fee:quote.fee},{discount:3000n,total:27000n,fee:0n});
  assert.match(await html('/sepet',buyer),/KAYA10/);
  assert.match(await html('/sepet',buyer),/₺270,00/);
  assert.equal((await request('/sepet/kupon',buyer,{code:'YOK'})).status,422);
  assert.match(await html('/sepet',buyer),/₺270,00/);
  const expiresAt=await reserveCart(pool,member);
  assert.equal((await request('/sepet/kupon/kaldir',buyer,{})).status,409);
  const checkout=await html('/odeme',buyer);
  assert.match(checkout,/name="expected_total" value="270.00"/);
  assert.match(checkout,/KAYA10/);
  const form={email:'buyer@example.test',shipping_address:'Teslimat',billing_address:'Fatura',currency:'TRY',
    expires_at:expiresAt,expected_total:'270.00',expected_discount:'30.00',expected_coupon_code:'KAYA10'};
  await db.execute('UPDATE coupons SET active=0 WHERE id=?',[coupon.id]);
  const stale=await request('/odeme',buyer,form);
  assert.equal(stale.status,409);
  assert.match(await stale.text(),/name="expected_total" value="300.00"/);
  await db.execute('UPDATE coupons SET active=1 WHERE id=?',[coupon.id]);
  const payment=await request('/odeme',buyer,form);
  assert.equal(payment.status,303);
  const link=payment.headers.get('location');
  const reference=link.split('/').at(-1);
  assert.match(reference,/^[a-f0-9]{32}$/);
  await db.execute("UPDATE coupons SET ends_at=UTC_TIMESTAMP()-INTERVAL 1 HOUR,code='YENI10' WHERE id=?",[coupon.id]);
  assert.equal((await startPayment(pool,member,{email:form.email,shippingAddress:form.shipping_address,billingAddress:form.billing_address,
    expiresAt,expectedTotal:'270.00',expectedDiscount:'30.00',expectedCouponCode:'KAYA10'})).reference,reference);
  assert.match(await html('/odeme',buyer),/KAYA10/);
  assert.match(await html(link,buyer),/KAYA10/);
  // Payments already in flight when 019 is applied have no line snapshot.
  await db.execute('UPDATE payment_items SET discount=NULL WHERE reference=?',[reference]);
  const event={reference,status:'success',amountCents:27000,currency:'TRY'};
  const sales=await Promise.all([settlePayment(pool,event),settlePayment(pool,event)]);
  assert.equal(sales[0].status,'paid');
  assert.equal(sales[0].orderId,sales[1].orderId);
  const [[order]]=await db.execute('SELECT id,subtotal,shipping_fee,discount,coupon_code,total FROM orders WHERE reference=?',[reference]);
  assert.deepEqual(order,{id:sales[0].orderId,subtotal:'300.00',shipping_fee:'0.00',discount:'30.00',coupon_code:'KAYA10',total:'270.00'});
  const [lines]=await db.execute('SELECT id,discount FROM order_items WHERE order_id=? ORDER BY variant_id',[order.id]);
  assert.deepEqual(lines.map(line=>line.discount),['20.00','10.00']);
  const [[empty]]=await db.execute("SELECT coupon_id FROM carts WHERE owner_key='u:1'");
  assert.equal(empty.coupon_id,null);

  const shipping={shipping_carrier:'Test Kargo',tracking_code:'KAYA42'};
  await updateShipping(pool,reference,{...shipping,fulfillment_status:'shipped',fulfillment_version:'0'});
  await updateShipping(pool,reference,{...shipping,fulfillment_status:'delivered',fulfillment_version:'1'});
  const returnId=await openReturn(pool,reference,{userId:1},{item_id:String(lines[0].id),quantity:'1',reason:'Test',
    kind:'refund',request_key:'b'.repeat(32)});
  await updateReturn(pool,returnId,2,{action:'approve',version:'0'});
  await updateReturn(pool,returnId,2,{action:'receive',version:'1'});
  assert.match(await html('/yonetim/iadeler/'+returnId,owner),/en fazla\s*<strong>₺90,00<\/strong>/);
  await assert.rejects(updateReturn(pool,returnId,2,{action:'refund',version:'2',refund_amount:'90.01'}),{status:422});
  await updateReturn(pool,returnId,2,{action:'refund',version:'2',refund_amount:'90.00'});

  await changeItem(pool,member,1,1);
  await assert.rejects(changeCartCoupon(pool,member,'YENI10'),/süresi doldu/);
  const fixed={...rules,code:'SABIT20',kind:'fixed',value:'20,45',minimum_subtotal:'0'};
  assert.equal((await request(admin,owner,fixed)).status,303);
  assert.equal((await request('/sepet/kupon',buyer,{code:' sabit20 '})).status,303);
  assert.match(await html('/sepet',buyer),/₺114,55/);
  assert.equal((await request('/sepet/kupon/kaldir',buyer,{})).status,303);
  assert.match(await html('/sepet',buyer),/₺135,00/);

  await changeItem(pool,member,1,0);
  await db.query(`INSERT INTO products(brand_id,name,slug,description,price,status) VALUES (1,'Kuruş','kurus','Test',0.01,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (2,'KURUS-42','Krem','42',3);`);
  assert.equal((await request(admin,owner,{...fixed,code:'KURUS',value:'0,02'})).status,303);
  await changeItem(pool,member,3,3);
  await changeCartCoupon(pool,member,'KURUS');
  const centExpiry=await reserveCart(pool,member);
  const centAttempt=await startPayment(pool,member,{email:form.email,shippingAddress:form.shipping_address,
    billingAddress:form.billing_address,expiresAt:centExpiry,expectedTotal:'35.01'});
  const centSale=await settlePayment(pool,{...event,reference:centAttempt.reference,amountCents:3501});
  const [[centLine]]=await db.execute('SELECT id FROM order_items WHERE order_id=?',[centSale.orderId]);
  await updateShipping(pool,centAttempt.reference,{...shipping,fulfillment_status:'shipped',fulfillment_version:'0'});
  await updateShipping(pool,centAttempt.reference,{...shipping,fulfillment_status:'delivered',fulfillment_version:'1'});
  const centReturn=await openReturn(pool,centAttempt.reference,{userId:1},{item_id:String(centLine.id),quantity:'1',
    reason:'Test',kind:'refund',request_key:'d'.repeat(32)});
  await updateReturn(pool,centReturn,2,{action:'approve',version:'0'});
  await updateReturn(pool,centReturn,2,{action:'receive',version:'1'});
  assert.match(await html('/yonetim/iadeler/'+centReturn,owner),/ödenecek iade tutarı ₺0,00/);
  await updateReturn(pool,centReturn,2,{action:'refund',version:'2',refund_amount:'0'});
  const [[zeroRefund]]=await db.execute('SELECT status,refund_amount FROM return_requests WHERE id=?',[centReturn]);
  assert.deepEqual(zeroRefund,{status:'completed',refund_amount:'0.00'});

  await changeItem(pool,member,1,1);
  await changeCartCoupon(pool,member,'SABIT20');
  await db.execute("UPDATE coupons SET active=0 WHERE code='SABIT20'");
  assert.equal((await request(admin,owner,{...fixed,code:'YENI20'})).status,303);
  await changeItem(pool,guest,2,1);
  await changeCartCoupon(pool,guest,'YENI20');
  await adoptGuestCart(pool,guest,member);
  const merged=await readCart(pool,member);
  assert.equal((await quoteCart(pool,merged.items,merged.couponId)).couponCode,'YENI20');
});

test('3 al 2 öde yalnızca tamamlanan gruplardaki en ucuz uygun adetleri ücretsiz yapar', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const source={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database='kaya_test_quantity_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...source,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[database]);
  const pool=mysql.createPool({...source,database,connectionLimit:4});
  t.after(async()=>{
    await pool.end();
    try { await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name) VALUES ('quantity@example.test','Müşteri');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES
      (1,'Ucuz','ucuz','Test',100,'published'),(1,'Orta','orta','Test',140,'published'),
      (1,'Yüksek','yuksek','Test',250,'published'),(1,'Kapsam dışı','diger','Test',10,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES
      (1,'A-42','Krem','42',10),(2,'B-42','Krem','42',10),(3,'C-42','Krem','42',10),(4,'D-42','Krem','42',10);
    INSERT INTO coupons(code,application_mode,kind,value,buy_quantity,pay_quantity,starts_at,ends_at)
      VALUES ('ADET3','automatic','buy_x_pay_y',NULL,3,2,UTC_TIMESTAMP()-INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 1 DAY);
    INSERT INTO coupon_products(coupon_id,product_id) VALUES (1,1),(1,2),(1,3);`);
  const {changeItem,reserveCart,readCart}=require('../src/cart-service');
  const {quoteCart}=require('../src/coupon-service');
  const {startPayment,settlePayment}=require('../src/payment-service');
  const owner='u:1';
  const quote=async()=>{
    const cart=await readCart(pool,owner);
    return quoteCart(pool,cart.items,cart.couponId,{userId:1,holdOwnerKey:cart.expiresAt ? owner : null});
  };
  await changeItem(pool,owner,4,5);
  assert.equal((await quote()).campaignProgress,undefined);
  await changeItem(pool,owner,1,1);
  await changeItem(pool,owner,3,1);
  const incomplete=await quote();
  assert.equal(incomplete.discount,0n);
  assert.deepEqual(incomplete.campaignProgress,{campaignId:1,buyQuantity:3,payQuantity:2,remainingQuantity:1,remainingSubtotal:0n,applied:false});
  await db.execute('UPDATE variants SET stock=IF(id=2,0,1) WHERE id IN (1,2,3)');
  assert.equal((await quote()).campaignProgress,undefined);
  await db.execute('UPDATE variants SET stock=10 WHERE id IN (1,2,3)');
  await db.execute('UPDATE coupons SET minimum_subtotal=400 WHERE id=1');
  assert.equal((await quote()).campaignProgress.remainingSubtotal,5000n);
  await db.execute('UPDATE coupons SET minimum_subtotal=0 WHERE id=1');
  await changeItem(pool,owner,2,1);
  const firstGroup=await quote();
  assert.deepEqual([...firstGroup.lineDiscounts],[[1,10000n]]);
  assert.deepEqual([...firstGroup.freeQuantities],[[1,1]]);
  assert.equal(firstGroup.campaignProgress.applied,true);

  await changeItem(pool,owner,1,2);
  await changeItem(pool,owner,3,3);
  const sameItem=await quote();
  assert.deepEqual([...sameItem.lineDiscounts],[[1,20000n]]);
  assert.deepEqual([...sameItem.freeQuantities],[[1,2]]);

  await changeItem(pool,owner,1,1);
  await changeItem(pool,owner,2,2);
  await changeItem(pool,owner,3,4);
  const repeated=await quote();
  assert.equal(repeated.discount,24000n);
  assert.equal(repeated.total,119000n);
  assert.deepEqual([...(repeated.lineDiscounts)],[[1,10000n],[2,14000n]]);
  const expiresAt=await reserveCart(pool,owner);
  const form={email:'quantity@example.test',shippingAddress:'Teslimat',billingAddress:'Fatura',expiresAt,
    expectedTotal:'1190.00',expectedDiscount:'240.00',expectedCouponCode:'ADET3',expectedCouponMode:'automatic'};
  const payment=await startPayment(pool,owner,form);
  await db.execute('UPDATE coupons SET pay_quantity=1 WHERE id=1');
  assert.deepEqual([...(await quote()).freeQuantities],[[1,1],[2,1]]);
  assert.equal((await startPayment(pool,owner,form)).reference,payment.reference);
  const event={reference:payment.reference,status:'success',amountCents:119000,currency:'TRY'};
  const sales=await Promise.all([settlePayment(pool,event),settlePayment(pool,event)]);
  assert.equal(sales[0].status,'paid');
  assert.equal(sales[0].orderId,sales[1].orderId);
  const [lines]=await db.execute('SELECT sku,discount FROM order_items WHERE order_id=? ORDER BY variant_id',[sales[0].orderId]);
  assert.deepEqual(lines.map(({sku,discount})=>[sku,discount]),[['A-42','100.00'],['B-42','140.00'],['C-42','0.00'],['D-42','0.00']]);
});

test('kuponun son hakkı eşzamanlı ödemede bir kez ayrılır ve süresi geçen ödeme hakkı tüketmez', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const source = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database = 'kaya_test_coupon_limits_'+randomBytes(6).toString('hex');
  const db = await mysql.createConnection({...source,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[database]);
  const pool=mysql.createPool({...source,database,connectionLimit:4});
  t.after(async()=>{
    await pool.end();
    try { await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name) VALUES ('one@example.test','Bir'),('two@example.test','İki');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES
      (1,'Bir','bir','Deneme',100,'published'),(1,'İki','iki','Deneme',100,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'K-42','Krem','42',6),(2,'K-43','Mavi','43',6);
    INSERT INTO coupons(code,kind,value,starts_at,ends_at,total_usage_limit,per_user_usage_limit)
      VALUES ('TEST10','fixed',10,UTC_TIMESTAMP()-INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 1 DAY,1,1);`);
  const {changeItem,reserveCart}=require('../src/cart-service');
  const {changeCartCoupon}=require('../src/coupon-service');
  const {startPayment,settlePayment}=require('../src/payment-service');
  const hold = async (id,code='TEST10') => {
    await changeItem(pool,'u:'+id,id,1);
    await changeCartCoupon(pool,'u:'+id,code);
    return reserveCart(pool,'u:'+id);
  };
  const begin = (id,expiresAt,code='TEST10')=>startPayment(pool,'u:'+id,{email:'buyer@example.test',shippingAddress:'Teslimat',
    billingAddress:'Fatura',expectedTotal:'90.00',expectedDiscount:'10.00',expectedCouponCode:code,expiresAt});
  const settle = (payment,status='success')=>settlePayment(pool,{reference:payment.reference,status,amountCents:9000,currency:'TRY'});
  const expire = payment=>db.execute(`UPDATE payment_attempts a JOIN stock_reservations r
    ON r.cart_id=a.cart_id AND r.expires_at=a.reserved_until
    SET a.reserved_until=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND,r.expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE a.reference=?`,
  [payment.reference]);
  const expiries = await Promise.all([hold(1),hold(2)]);
  const race = await Promise.allSettled(expiries.map((expiry,i)=>begin(i+1,expiry)));
  const winner = race.findIndex(result=>result.status==='fulfilled');
  assert.notEqual(winner,-1);
  const loser = 1-winner;
  assert.equal(race[loser].status,'rejected');
  assert.equal(race[loser].reason.status,409);
  const initial = race[winner].value;
  assert.equal((await begin(winner+1,expiries[winner])).reference,initial.reference);
  await expire(initial);
  const next = await begin(loser+1,expiries[loser]);
  assert.equal((await settle(initial)).status,'review');
  assert.equal((await settle(next,'failed')).status,'failed');
  const retry = await begin(loser+1,await hold(loser+1));
  const sales = await Promise.all([settle(retry),settle(retry)]);
  assert.equal(sales[0].status,'paid');
  assert.equal(sales[0].orderId,sales[1].orderId);
  const [[used]] = await db.execute(`SELECT COUNT(*) AS n FROM payment_attempts WHERE coupon_id=1 AND status='paid'`);
  assert.equal(used.n,1);
  await db.execute("UPDATE coupons SET code='YENI10',total_usage_limit=2 WHERE id=1");
  await changeItem(pool,'u:'+(loser+1),loser+1,1);
  await assert.rejects(changeCartCoupon(pool,'u:'+(loser+1),'YENI10'),/hesabınız/);
  const late = await begin(winner+1,await hold(winner+1,'YENI10'),'YENI10');
  await expire(late);
  assert.equal((await settle(late)).status,'paid');

  await db.execute('UPDATE coupons SET total_usage_limit=3,per_user_usage_limit=2 WHERE id=1');
  const held = await begin(winner+1,await hold(winner+1,'YENI10'),'YENI10');
  await db.execute('UPDATE coupons SET total_usage_limit=2,per_user_usage_limit=1 WHERE id=1');
  assert.equal((await settle(held)).status,'paid');
});

test('marka ve kategori kuponu yalnız uygun satırları indirir ve ödeme dağılımını saklar', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const source={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database='kaya_test_coupon_scope_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...source,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[database]);
  const pool=mysql.createPool({...source,database,connectionLimit:4});
  t.after(async()=>{
    await pool.end();
    try { await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name) VALUES ('scope@example.test','Müşteri');
    INSERT INTO brands(name) VALUES ('Kaya'),('Başka'),('İkinci uygun');
    INSERT INTO categories(name,slug) VALUES ('Koşu','kosu'),('Günlük','gunluk');
    INSERT INTO products(brand_id,category_id,name,slug,description,price,status) VALUES
      (1,1,'Koşu A','kosu-a','Test',100,'published'),(1,2,'Günlük','gunluk','Test',400,'published'),
      (2,1,'Başka','baska','Test',200,'published'),(3,1,'Koşu B','kosu-b','Test',50,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES
      (1,'A-42','Krem','42',6),(2,'B-42','Krem','42',6),(3,'C-42','Krem','42',6),(4,'D-42','Krem','42',6);
    INSERT INTO coupons(code,kind,value,minimum_subtotal,starts_at,ends_at)
      VALUES ('KOSU10','percent',10,151,UTC_TIMESTAMP()-INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 1 DAY);
    INSERT INTO coupon_brands(coupon_id,brand_id) VALUES (1,1),(1,3);
    INSERT INTO coupon_categories(coupon_id,category_id) VALUES (1,1);`);
  const {changeItem,reserveCart,readCart}=require('../src/cart-service');
  const {changeCartCoupon,quoteCart}=require('../src/coupon-service');
  const {startPayment,settlePayment}=require('../src/payment-service');
  const key='u:1';
  await changeItem(pool,key,2,1);
  await changeItem(pool,key,3,1);
  await assert.rejects(changeCartCoupon(pool,key,'KOSU10'),/uygun ürün bulunmuyor/i);
  await changeItem(pool,key,1,1);
  await changeItem(pool,key,4,1);
  await assert.rejects(changeCartCoupon(pool,key,'KOSU10'),/₺151,00/);
  await db.execute('UPDATE coupons SET minimum_subtotal=150 WHERE id=1');
  await changeCartCoupon(pool,key,'KOSU10');
  const cart=await readCart(pool,key);
  const quote=()=>quoteCart(pool,cart.items,cart.couponId,{userId:1});
  const original=await quote();
  assert.equal(original.total,73500n);
  assert.deepEqual([...original.lineDiscounts],[[1,1000n],[4,500n]]);
  await db.query("UPDATE coupons SET kind='fixed',value=200 WHERE id=1");
  const fixed=await quote();
  assert.equal(fixed.total,60000n);
  assert.deepEqual([...fixed.lineDiscounts],[[1,10000n],[4,5000n]]);
  await db.query("UPDATE coupons SET kind='percent',value=10 WHERE id=1");
  const expiresAt=await reserveCart(pool,key);
  const form={email:'scope@example.test',shippingAddress:'Teslimat',billingAddress:'Fatura',expiresAt,
    expectedTotal:'735.00',expectedDiscount:'15.00',expectedCouponCode:'KOSU10'};
  const expectedAllocation=createHash('sha256').update('1:1000,4:500').digest('hex');
  await db.query('UPDATE coupon_brands SET brand_id=2 WHERE coupon_id=1 AND brand_id=3; UPDATE products SET price=250-price WHERE id IN (3,4);');
  await assert.rejects(startPayment(pool,key,{...form,expectedAllocation}),/uygulandığı ürünler değişti/);
  await db.query('UPDATE coupon_brands SET brand_id=3 WHERE coupon_id=1 AND brand_id=2; UPDATE products SET price=250-price WHERE id IN (3,4);');
  const payment=await startPayment(pool,key,{...form,expectedAllocation});
  await db.query('UPDATE coupon_categories SET category_id=2 WHERE coupon_id=1; UPDATE products SET category_id=2 WHERE id=4;');
  assert.equal((await startPayment(pool,key,{...form,expectedAllocation})).reference,payment.reference);
  const sale=await settlePayment(pool,{reference:payment.reference,status:'success',amountCents:73500,currency:'TRY'});
  assert.equal(sale.status,'paid');
  const [lines]=await db.execute('SELECT sku,discount FROM order_items WHERE order_id=? ORDER BY variant_id',[sale.orderId]);
  assert.deepEqual(lines.map(({sku,discount})=>[sku,discount]),[['A-42','10.00'],['B-42','0.00'],['C-42','0.00'],['D-42','5.00']]);

  await t.test('seçilen ürünün bütün varyantları uygun, aynı marka ve kategorideki başka ürün hariç',async()=>{
    await db.query(`UPDATE products SET brand_id=1,category_id=1 WHERE id=4;
      INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'A-43','Mavi','43',6);
      INSERT INTO coupons(code,kind,value,minimum_subtotal,starts_at,ends_at)
        VALUES ('OZEL10','percent',10,150,UTC_TIMESTAMP()-INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 1 DAY);
      INSERT INTO coupon_products(coupon_id,product_id) VALUES (2,1);`);
    await changeItem(pool,key,4,1);
    await assert.rejects(changeCartCoupon(pool,key,'OZEL10'),/uygun ürün bulunmuyor/i);
    await changeItem(pool,key,1,1);
    await assert.rejects(changeCartCoupon(pool,key,'OZEL10'),/₺150,00/);
    await changeItem(pool,key,5,1);
    await changeCartCoupon(pool,key,'OZEL10');
    const mixed=await readCart(pool,key);
    const estimate=await quoteCart(pool,mixed.items,mixed.couponId,{userId:1});
    assert.equal(estimate.total,23000n);
    assert.deepEqual([...estimate.lineDiscounts],[[1,1000n],[5,1000n]]);

    await db.query('INSERT INTO coupon_brands(coupon_id,brand_id) VALUES (2,3)');
    assert.match((await quoteCart(pool,mixed.items,mixed.couponId,{userId:1})).couponError,/uygun ürün bulunmuyor/i);
    await db.query('UPDATE coupon_brands SET brand_id=1 WHERE coupon_id=2');
    const hold=await reserveCart(pool,key);
    const scopedPayment=await startPayment(pool,key,{...form,expiresAt:hold,expectedTotal:'230.00',
      expectedDiscount:'20.00',expectedCouponCode:'OZEL10'});
    await db.execute('UPDATE coupon_products SET product_id=4 WHERE coupon_id=2');
    const scopedSale=await settlePayment(pool,{reference:scopedPayment.reference,status:'success',amountCents:23000,currency:'TRY'});
    assert.equal(scopedSale.status,'paid');
    const [purchased]=await db.execute('SELECT sku,discount FROM order_items WHERE order_id=? ORDER BY variant_id',[scopedSale.orderId]);
    assert.deepEqual(purchased.map(({sku,discount})=>[sku,discount]),[['A-42','10.00'],['D-42','0.00'],['A-43','10.00']]);
  });

  await t.test('otomatik kampanya kodsuz uygulanır, en iyi kuralı seçer ve son hakkı bir kez ayırır',async()=>{
    await db.query(`INSERT INTO users(email,name) VALUES ('another-scope@example.test','İkinci müşteri');
      INSERT INTO coupons(code,kind,value,starts_at,ends_at,application_mode,total_usage_limit) VALUES
        ('OTO25','fixed',25,UTC_TIMESTAMP()-INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 1 DAY,'automatic',1),
        ('OTO10','fixed',10,UTC_TIMESTAMP()-INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 1 DAY,'automatic',NULL),
        ('ELLE5','fixed',5,UTC_TIMESTAMP()-INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 1 DAY,'code',NULL),
        ('GELECEK50','fixed',50,UTC_TIMESTAMP()+INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 2 DAY,'automatic',NULL);
      INSERT INTO coupon_products(coupon_id,product_id) SELECT id,1 FROM coupons WHERE code IN ('OTO25','OTO10');`);
    const quote = async owner=>{
      const cart=await readCart(pool,owner);
      return quoteCart(pool,cart.items,cart.couponId,{userId:Number(owner.slice(2)),holdOwnerKey:cart.expiresAt ? owner : null});
    };
    await changeItem(pool,key,1,1);
    await changeItem(pool,key,3,1);
    const best=await quote(key);
    assert.equal(best.couponCode,'OTO25');
    assert.equal(best.couponMode,'automatic');
    assert.deepEqual([...best.lineDiscounts],[[1,2500n]]);
    await assert.rejects(changeCartCoupon(pool,key,'OTO25'),/otomatik/i);
    await changeCartCoupon(pool,key,'ELLE5');
    assert.equal((await quote(key)).couponCode,'ELLE5');
    await changeCartCoupon(pool,key,null);
    assert.equal((await quote(key)).couponCode,'OTO25');

    const other='u:2';
    await changeItem(pool,other,5,1);
    const owners=[key,other];
    const holds=await Promise.all(owners.map(owner=>reserveCart(pool,owner)));
    const begin = (index,code,total,discount)=>startPayment(pool,owners[index],{...form,expiresAt:holds[index],
      expectedCouponCode:code,expectedCouponMode:'automatic',expectedTotal:total,expectedDiscount:discount});
    const race=await Promise.allSettled([begin(0,'OTO25','275.00','25.00'),begin(1,'OTO25','75.00','25.00')]);
    const winner=race.findIndex(result=>result.status==='fulfilled');
    assert.notEqual(winner,-1);
    const loser=1-winner;
    assert.equal(race[loser].status,'rejected');
    assert.equal(race[loser].reason.status,409);
    assert.equal((await quote(owners[loser])).couponCode,'OTO10');
    await db.execute("UPDATE coupons SET active=0 WHERE code='OTO25'");
    await db.query('UPDATE products SET price=110 WHERE id=1; INSERT INTO shipping_settings(id,flat_fee,free_threshold) VALUES (1,35,1)');
    const frozen=await quote(owners[winner]);
    assert.equal(frozen.couponCode,'OTO25');
    assert.equal(frozen.lineUnitPrices.get(winner ? 5 : 1),10000n);
    assert.equal(frozen.remaining,null);
    assert.equal(frozen.total,winner ? 7500n : 27500n);
    await db.query('UPDATE products SET price=100 WHERE id=1; DELETE FROM shipping_settings WHERE id=1');
    const next=await begin(loser,'OTO10',loser ? '90.00' : '290.00','10.00');
    assert.equal(next.status,'pending');
    const payment=race[winner].value;
    const notice={reference:payment.reference,status:'success',amountCents:winner ? 7500 : 27500,currency:'TRY'};
    const sales=await Promise.all([settlePayment(pool,notice),settlePayment(pool,notice)]);
    assert.equal(sales[0].status,'paid');
    assert.equal(sales[0].orderId,sales[1].orderId);
    const [[order]]=await db.execute('SELECT coupon_code,coupon_mode,discount FROM orders WHERE id=?',[sales[0].orderId]);
    assert.deepEqual(order,{coupon_code:'OTO25',coupon_mode:'automatic',discount:'25.00'});
  });
});
