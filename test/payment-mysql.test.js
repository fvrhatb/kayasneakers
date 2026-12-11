'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { changeItem, reserveCart, cancelReservation, readCart, adoptGuestCart } = require('../src/cart-service');

const guest = 'g:' + 'a'.repeat(64);
const otherGuest = 'g:' + 'b'.repeat(64);
const member = 'u:1';
const otherMember = 'u:2';
const contact = {
  email: 'checkout@example.test',
  shippingAddress: 'Deneme Mahallesi, Test Sokak 12, İzmir',
  billingAddress: 'Fatura Mahallesi, Test Sokak 34, İzmir'
};

function databaseTest(name, run) {
  test(name, {skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'}, async t => {
    const params = {
      host: '127.0.0.1', port: Number(process.env.KAYA_SCHEMA_TEST_PORT),
      user: process.env.KAYA_SCHEMA_TEST_USER, password: process.env.KAYA_SCHEMA_TEST_PASSWORD,
      timezone: 'Z'
    };
    const database = 'kaya_test_payment_' + randomBytes(8).toString('hex');
    const db = await mysql.createConnection({...params, multipleStatements: true});
    const pools = [];
    let created = false;
    t.after(async () => {
      try {
        for (const pool of pools) await pool.end();
        if (created) await db.query('DROP DATABASE ??', [database]);
      } finally {
        await db.end();
      }
    });
    await db.query('CREATE DATABASE ??', [database]);
    created = true;
    await db.query('USE ??', [database]);
    await db.query(await fs.readFile(require.resolve('../database/schema.sql'), 'utf8'));
    await db.query(`INSERT INTO users(email,name,password_hash) VALUES
      ('member@example.test','Üye','test-only'),('other@example.test','Başka üye','test-only')`);
    await db.query("INSERT INTO brands(name) VALUES ('Deneme')");
    await db.query(`INSERT INTO products(brand_id,name,slug,description,price,status)
      VALUES(1,'İlk model','ilk-model','Test',12.35,'published')`);
    await db.query(`INSERT INTO variants(product_id,sku,color,size_label,stock)
      VALUES(1,'A-42','Krem','42',3),(1,'B-43','Mavi','43',1)`);
    for (let i = 0; i < 2; i++) pools.push(mysql.createPool({...params, database, connectionLimit: 1}));
    const { startPayment, settlePayment } = require('../src/payment-service');
    async function checkout({twoLines = false, legacyGuest = false} = {}) {
      await changeItem(pools[0], member, 1, 2);
      if (twoLines) await changeItem(pools[0], member, 2, 1);
      const expiresAt = await reserveCart(pools[0], member);
      const fields = {...contact, expiresAt, expectedTotal: twoLines ? '37.05' : '24.70'};
      const attempt = await startPayment(pools[0], member, fields);
      if (legacyGuest) {
        await db.execute(`UPDATE payment_attempts a JOIN carts c ON c.id=a.cart_id
          SET a.owner_key=?,a.user_id=NULL,c.owner_key=? WHERE a.reference=?`,[guest,guest,attempt.reference]);
      }
      return {fields, attempt};
    }
    const settle = (reference, amountCents, options = {}, pool = pools[0]) =>
      settlePayment(pool, {reference, status: 'success', amountCents, currency: 'TRY', ...options});
    await run({db, pools, checkout, settle, startPayment, t});
  });
}

async function physicalStock(db) {
  const [variants] = await db.query('SELECT stock FROM variants ORDER BY id');
  return variants.map(v => v.stock);
}

databaseTest('yerel test ödemesini mağaza sahibi panelden bir kez onaylayabilir',
  async ({db,pools,checkout,t}) => {
    const {createApp}=require('../src/app');
    const {attempt}=await checkout();
    await db.execute("UPDATE users SET role='owner' WHERE id=2");
    async function session(id) {
      const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
      await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
        [createHash('sha256').update(token).digest('hex'),id,csrf]);
      return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
    }
    const owner=await session(2),buyer=await session(1);
    const server=await new Promise(resolve=>{
      const http=createApp({pool:pools[0],config:{siteUrl:'http://127.0.0.1',production:false,db:{host:'127.0.0.1'},
        payment:{mode:'local-test',secret:'e'.repeat(64)}}}).listen(0,'127.0.0.1',()=>resolve(http));
    });
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const origin='http://127.0.0.1:'+server.address().port;
    const base='/yonetim/odeme-incelemeleri',detail=base+'/'+attempt.reference;
    const get=target=>fetch(origin+target,{headers:owner,redirect:'manual'});
    const post=(headers,form,target=detail+'/onayla?durum=pending')=>fetch(origin+target,
      {headers,method:'POST',body:new URLSearchParams(form),redirect:'manual'});
    assert.match(await (await get(base)).text(),/Onay bekleyen test ödemeleri/);
    assert.match(await (await get(detail)).text(),/Test ödemesini onayla/);
    assert.equal((await post(buyer,{confirm:'1'})).status,403);
    assert.equal((await post({Cookie:owner.Cookie},{confirm:'1'})).status,403);
    assert.equal((await post(owner,{})).status,422);
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM orders'))[0][0].n,0);

    await expireAttemptAndHold(db,attempt.reference);
    const replies=await Promise.all([1,2].map(()=>post(owner,{confirm:'1',amountCents:'1',currency:'USD'})));
    assert.ok(replies.every(response=>response.status===303));
    const destination=replies[0].headers.get('location');
    assert.match(destination,/durum=pending/);
    const paid=await (await get(destination)).text();
    assert.match(paid,/Test ödemesi onaylandı/);
    assert.match(paid,/Siparişi aç/);
    assert.doesNotMatch(paid,/Test ödemesini onayla/);
    const [[saved]]=await db.execute(`SELECT status,received_amount_cents,received_currency,received_outcome
      FROM payment_attempts WHERE reference=?`,[attempt.reference]);
    assert.equal(saved.status,'paid');
    assert.equal(Number(saved.received_amount_cents),2470);
    assert.equal(saved.received_currency,'TRY');
    assert.equal(saved.received_outcome,'success');
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM orders'))[0][0].n,1);
    const [moves]=await db.query('SELECT user_id,stock_before,stock_after FROM stock_movements');
    assert.deepEqual(moves,[{user_id:2,stock_before:3,stock_after:1}]);
    assert.deepEqual(await physicalStock(db),[1,1]);
  });

databaseTest('test ödeme reddi rezervasyonu kaldırır ve müşteriye kaydedilmiş nedeni gösterir',
  async ({db,pools,checkout,settle,t}) => {
    const {createApp}=require('../src/app');
    const {attempt}=await checkout({twoLines:true});
    await db.execute("UPDATE users SET role='owner' WHERE id=2");
    async function session(id) {
      const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
      await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
        [createHash('sha256').update(token).digest('hex'),id,csrf]);
      return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
    }
    const owner=await session(2),buyer=await session(1);
    const server=await new Promise(resolve=>{
      const http=createApp({pool:pools[0],config:{siteUrl:'http://127.0.0.1',production:false,db:{host:'127.0.0.1'},
        mail:{mode:'local-smtp',testTo:contact.email},payment:{mode:'local-test',secret:'e'.repeat(64)}}}).listen(0,'127.0.0.1',()=>resolve(http));
    });
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const origin='http://127.0.0.1:'+server.address().port;
    const archive='/yonetim/odeme-incelemeleri';
    const detail=archive+'/'+attempt.reference;
    const post=(headers,form,action='reddet')=>fetch(origin+detail+'/'+action+'?durum=pending',
      {headers,method:'POST',body:new URLSearchParams(form),redirect:'manual'});
    const [before]=await db.query('SELECT * FROM stock_reservations');
    assert.equal(before.length,2);
    const form=await (await fetch(origin+detail,{headers:owner})).text();
    assert.match(form,/Test ödemesini reddet/);
    assert.match(form,/<textarea[^>]+name="reason"/);
    assert.equal((await post(buyer,{confirm:'1'})).status,403);
    assert.equal((await post({Cookie:owner.Cookie},{confirm:'1'})).status,403);
    const reason='Stok kontrolü & <test notu>.\nTekrar deneyebilirsiniz.';
    const acceptance={confirm:'1',reason:'  '+reason.replace('\n','\r\n')+'  '};
    const unconfirmed=await post(owner,{reason});
    assert.equal(unconfirmed.status,422);
    assert.match(await unconfirmed.text(),/Stok kontrolü &amp; &lt;test notu&gt;/);
    assert.equal((await post(owner,{confirm:'1',reason:'a'.repeat(501)})).status,422);
    assert.equal((await post(owner,[['confirm','1'],['reason','İlk'],['reason','İkinci']])).status,422);
    assert.deepEqual((await db.query('SELECT * FROM stock_reservations'))[0],before);

    const responses=await Promise.all([post(owner,acceptance),post(owner,acceptance)]);
    assert.ok(responses.every(response=>response.status===303));
    const resultPage=await fetch(origin+responses[0].headers.get('location'),{headers:owner});
    const resultHtml=await resultPage.text();
    assert.match(resultHtml,/Test ödemesi reddedildi/);
    assert.match(resultHtml,/Ret nedeni[\s\S]*Stok kontrolü &amp; &lt;test notu&gt;/);
    assert.doesNotMatch(resultHtml,/Test ödemesini reddet/);
    assert.doesNotMatch(resultHtml,/Test ödemesini onayla/);
    assert.equal((await post(owner,{confirm:'1'},'onayla')).status,409);
    const rejectedList=await fetch(origin+archive+'?durum=failed',{headers:owner});
    assert.match(await rejectedList.text(),new RegExp(attempt.reference));
    const customerStatus=await fetch(origin+'/odeme/durum/'+attempt.reference,{headers:buyer});
    assert.equal(customerStatus.status,200);
    const customerHtml=await customerStatus.text();
    assert.match(customerHtml,/Ödeme reddedildi[\s\S]*stok rezervasyonu kaldırıldı[\s\S]*Ret nedeni[\s\S]*Stok kontrolü &amp; &lt;test notu&gt;\.\nTekrar deneyebilirsiniz\.[\s\S]*Sepetime dön/);
    assert.doesNotMatch(customerHtml,/<test notu>/);
    assert.equal((await fetch(origin+'/odeme/durum/'+attempt.reference,{headers:owner})).status,404);

    const [queued]=await db.query('SELECT id,kind,order_id,payment_reference,status FROM order_emails');
    assert.deepEqual(queued.map(({id,...mail})=>mail),[
      {kind:'test_payment_rejected',order_id:null,payment_reference:attempt.reference,status:'queued'}
    ]);
    const mailList=await fetch(origin+'/yonetim/e-postalar',{headers:owner});
    assert.match(await mailList.text(),/Test ödemesi reddi[\s\S]*\/yonetim\/odeme-incelemeleri\//);
    const preview=await fetch(origin+'/yonetim/e-postalar/'+queued[0].id,{headers:owner});
    assert.equal(preview.status,200);
    assert.match(await preview.text(),/Ret nedeni: Stok kontrolü &amp; &lt;test notu&gt;/);
    const {processOrderMail}=require('../src/order-mail-queue');
    const delivered=[];
    const mailOptions={siteUrl:origin,mail:{mode:'local-smtp',testTo:contact.email},transport:{send:async message=>delivered.push(message)}};
    assert.equal((await processOrderMail(pools[0],{...mailOptions,transport:{send:async()=>{
      throw Object.assign(new Error('Geçici SMTP hatası'),{code:'ETIMEDOUT'});
    }}})).deferred,1);
    assert.equal((await processOrderMail(pools[0],mailOptions)).sent,0);
    await db.execute('UPDATE order_emails SET available_at=UTC_TIMESTAMP(6) WHERE id=?',[queued[0].id]);
    assert.equal((await processOrderMail(pools[0],mailOptions)).sent,1);
    assert.equal((await processOrderMail(pools[0],mailOptions)).sent,0);
    assert.equal(delivered.length,1);
    assert.equal(delivered[0].to,contact.email);
    assert.match(delivered[0].text,/Ret nedeni: Stok kontrolü & <test notu>/);
    const paymentLink=origin+'/odeme/durum/'+attempt.reference+'?giris=1';
    assert.equal(delivered[0].url,paymentLink);
    const loggedOut=await fetch(paymentLink,{redirect:'manual'});
    assert.equal(loggedOut.status,303);
    assert.equal(loggedOut.headers.get('location'),'/hesabim');
    assert.match(loggedOut.headers.get('set-cookie'),/kaya-order-return=/);
    assert.equal((await fetch(paymentLink,{headers:buyer})).status,200);

    const [[saved]]=await db.execute(`SELECT status,rejection_reason,received_outcome,order_id FROM payment_attempts WHERE reference=?`,[attempt.reference]);
    assert.deepEqual(saved,{status:'failed',rejection_reason:reason,received_outcome:null,order_id:null});
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM stock_reservations'))[0][0].n,0);
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM cart_items'))[0][0].n,2);
    await changeItem(pools[1],otherMember,2,1);
    await reserveCart(pools[1],otherMember);
    const [otherHold]=await db.query('SELECT * FROM stock_reservations');
    assert.equal(otherHold.length,1);
    assert.equal((await post(owner,{confirm:'1',reason:'Yeni metin'})).status,303);
    assert.deepEqual((await db.query('SELECT * FROM stock_reservations'))[0],otherHold);
    assert.equal((await settle(attempt.reference,3705)).status,'review');
    assert.deepEqual((await db.query('SELECT * FROM stock_reservations'))[0],otherHold);
    const [[review]]=await db.execute('SELECT rejection_reason,review_reason FROM payment_attempts WHERE reference=?',[attempt.reference]);
    assert.equal(review.rejection_reason,reason);
    assert.match(review.review_reason,/başarılı ödeme bildirildi/);
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM order_emails'))[0][0].n,1);
    await assertNoSale(db);
  });

databaseTest('yerel test onayı süresi dolan ve stoğu başka sepete ayrılan ödemeyi incelemeye taşır',
  async ({db,pools,checkout})=>{
    const {approveTestPayment}=require('../src/payment-service');
    const {attempt}=await checkout();
    await db.execute("UPDATE users SET role='owner' WHERE id=2");
    await expireAttemptAndHold(db,attempt.reference);
    await changeItem(pools[1],otherMember,1,2);
    await reserveCart(pools[1],otherMember);
    await assert.rejects(approveTestPayment(pools[0],attempt.reference,1),{status:403});
    assert.equal((await approveTestPayment(pools[0],attempt.reference,2)).status,'review');
    assert.equal((await approveTestPayment(pools[1],attempt.reference,2)).status,'review');
    const [[saved]]=await db.execute('SELECT status,review_reason,order_id FROM payment_attempts WHERE reference=?',[attempt.reference]);
    assert.match(saved.review_reason,/stok kalmadı/);
    assert.equal(saved.order_id,null);
    await assertNoSale(db);
  });

databaseTest('yerel test onayı iptal edilen ödemeyi değiştirmez',
  async ({db,pools,checkout})=>{
    const {approveTestPayment}=require('../src/payment-service');
    const {attempt}=await checkout();
    await db.execute("UPDATE users SET role='owner' WHERE id=2");
    await cancelReservation(pools[0],member);
    assert.equal((await approveTestPayment(pools[0],attempt.reference,2)).status,'cancelled');
    const [[saved]]=await db.execute('SELECT status,received_outcome,order_id FROM payment_attempts WHERE reference=?',[attempt.reference]);
    assert.deepEqual(saved,{status:'cancelled',received_outcome:null,order_id:null});
    await assertNoSale(db);
  });

databaseTest('kargo ayarı sepet, ödeme ve siparişe yansır, bekleyen ödeme önceki ücreti korur',
  async ({db,pools,settle,startPayment,t}) => {
    const { createApp } = require('../src/app');
    await db.execute("UPDATE users SET role='owner' WHERE id=2");
    async function session(id) {
      const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
      await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
        [createHash('sha256').update(token).digest('hex'),id,csrf]);
      return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
    }
    const buyer = await session(1), owner = await session(2);
    const server = await new Promise(resolve => {
      const http = createApp({pool:pools[0],config:{siteUrl:'http://localhost',production:false,
        payment:{mode:'local-test',secret:'f'.repeat(64)}}}).listen(0,'127.0.0.1',() => resolve(http));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const route = '/yonetim/kargo';
    const request = (path,headers,form) => fetch('http://127.0.0.1:'+server.address().port+path,
      {headers,method:form?'POST':'GET',body:form?new URLSearchParams(form):undefined,redirect:'manual'});
    const settings = {flat_fee:'5,45',free_threshold:'37,05',version:'0.00:'};
    const readSettings = async () => (await request(route,owner)).text();
    const update = async (fee,threshold) => request(route,owner,{
      flat_fee:fee,free_threshold:threshold,version:/name="version" value="([^"]+)"/.exec(await readSettings())[1]
    });
    assert.equal((await request(route)).headers.get('location'),'/hesabim');
    assert.equal((await request(route,buyer)).status,403);
    assert.equal((await request(route,buyer,settings)).status,403);
    assert.equal((await request(route,{Cookie:owner.Cookie},settings)).status,403);
    assert.equal((await request(route,owner,settings)).status,303);
    const staleSettings = await request(route,owner,{...settings,flat_fee:'19'});
    assert.equal(staleSettings.status,409);
    assert.match(await staleSettings.text(),/value="5,45"/);
    const invalid = await request(route,owner,{flat_fee:'-3',free_threshold:'0'});
    assert.equal(invalid.status,422);
    assert.match(await invalid.text(),/aria-invalid="true"/);
    assert.equal((await request(route,owner,{flat_fee:'9999999999,99',free_threshold:''})).status,422);
    assert.match(await (await request(route,owner)).text(),/value="5,45"/);

    await changeItem(pools[0],member,1,2);
    const html = async path => {
      const response = await request(path,buyer);
      assert.equal(response.status,200);
      return response.text();
    };
    const cart = await html('/sepet');
    assert.match(cart,/<dt>Kargo<\/dt><dd>₺5,45<\/dd>/);
    assert.match(cart,/Ücretsiz kargoya[\s\S]*₺12,35/);
    assert.match(cart,/<dt>Sepet toplamı<\/dt><dd>₺30,15<\/dd>/);
    await changeItem(pools[0],member,2,1);
    const free = await html('/sepet');
    assert.match(free,/<dt>Kargo<\/dt><dd>Ücretsiz<\/dd>/);
    assert.match(free,/Ücretsiz kargo kazandın/);
    await changeItem(pools[0],member,2,0,'set');
    const expiresAt = await reserveCart(pools[0],member);
    const checkout = await html('/odeme');
    assert.match(checkout,/<dt>Kargo<\/dt><dd>₺5,45<\/dd>/);
    assert.match(checkout,/name="expected_total" value="30.15"/);
    const form = {email:contact.email,shipping_address:contact.shippingAddress,billing_address:contact.billingAddress,
      currency:'TRY',expires_at:expiresAt,expected_total:'30.15'};
    assert.equal((await update('9999999999,98','')).status,303);
    const overLimit = await html('/odeme');
    assert.match(overLimit,/Sepet toplamı ödeme sınırını aşıyor/);
    assert.doesNotMatch(overLimit,/name="expected_total"/);
    assert.equal((await request('/odeme',buyer,form)).status,422);
    assert.equal((await update('7','')).status,303);
    const stale = await request('/odeme',buyer,form);
    assert.equal(stale.status,409);
    assert.match(await stale.text(),/name="expected_total" value="31.70"/);
    assert.doesNotMatch(await html('/sepet'),/Ücretsiz kargoya/);
    const response = await request('/odeme',buyer,{...form,expected_total:'31.70'});
    assert.equal(response.status,303);
    const statusPath = response.headers.get('location');
    assert.match(statusPath,/^\/odeme\/durum\/[a-f0-9]{32}$/);
    const reference = statusPath.split('/').at(-1);
    assert.equal((await update('0','')).status,303);
    const pending = await html(statusPath);
    assert.match(pending,/<dt>Kargo<\/dt><dd>₺7,00<\/dd>/);
    assert.match(pending,/<dt>Ara toplam<\/dt><dd>₺24,70<\/dd>/);
    const resumedCheckout = await html('/odeme');
    assert.match(resumedCheckout,/Başlatılan ödemeyi aç/);
    assert.match(resumedCheckout,/<dt>Kargo<\/dt><dd>₺7,00<\/dd>/);
    assert.match(resumedCheckout,/İlk model/);
    assert.equal((await startPayment(pools[1],member,{...contact,expiresAt,expectedTotal:'31.70'})).reference,reference);
    const sale = await settle(reference,3170);
    assert.equal(sale.status,'paid');
    assert.equal((await settle(reference,3170)).orderId,sale.orderId);
    const [[order]] = await db.execute('SELECT subtotal,shipping_fee,total FROM orders WHERE reference=?',[reference]);
    assert.deepEqual(order,{subtotal:'24.70',shipping_fee:'7.00',total:'31.70'});
    assert.match(await html(statusPath),/<dt>Kargo<\/dt><dd>₺7,00<\/dd>/);
  });

databaseTest('adres defteri adres ağacını ve sahipliği doğrular, misafir adresini hesaba taşır',
  async ({db,pools}) => {
    const { createAddress, addressesFor, removeAddress, savedCheckoutContact, addressOptions } = require('../src/address-book');
    await db.query(`INSERT INTO address_places (id,parent_id,level,name) VALUES
      ('p35',NULL,'province','İzmir'),('p34',NULL,'province','İstanbul')`);
    await db.query("INSERT INTO address_places (id,parent_id,level,name) VALUES ('d1','p35','district','Konak')");
    await db.query("INSERT INTO address_places (id,parent_id,level,name) VALUES ('n1','d1','neighborhood','Örnek')");
    await db.query("INSERT INTO address_places (id,parent_id,level,name) VALUES ('s1-2','n1','street','Test Sokak')");
    await db.query("INSERT INTO address_places (id,parent_id,level,name) VALUES ('b1-2','s1-2','door','12/A')");
    const pool=pools[0];
    const input={label:'Ev',recipient:'Deneme Alıcı',province_id:'p35',district_id:'d1',neighborhood_id:'n1',
      street_id:'s1-2',door_id:'b1-2',postal_code:'35000',apartment:'3'};
    assert.deepEqual(await addressOptions(pool,'door','s1-2'),[{id:'b1-2',name:'12/A'}]);
    await assert.rejects(createAddress(pool,guest,{...input,province_id:'p34'}),{status:422});
    const id=await createAddress(pool,guest,input);
    assert.equal(await createAddress(pool,guest,input),id);
    const [saved]=await addressesFor(pool,guest);
    assert.match(saved.address_text,/Test Sokak No: 12\/A Daire: 3/);
    const fields={shipping_address_id:String(id),same_billing:'1',email:contact.email};
    await assert.rejects(savedCheckoutContact(pool,otherGuest,fields),{status:422});
    await assert.rejects(removeAddress(pool,otherGuest,String(id)),{status:404});
    const selected=await savedCheckoutContact(pool,guest,fields);
    assert.equal(selected.shippingAddress,saved.address_text);
    assert.equal(selected.billingAddress,saved.address_text);
    const billingId=await createAddress(pool,guest,{label:'İş',recipient:'Deneme Firma',manual:'1',
      province_text:'Ankara',district_text:'Çankaya',neighborhood_text:'Örnek Mahalle',street_text:'Fatura Caddesi',door_number:'8'});
    const separate=await savedCheckoutContact(pool,guest,{...fields,same_billing:'0',billing_address_id:String(billingId)});
    assert.equal(separate.shippingAddress,saved.address_text);
    assert.match(separate.billingAddress,/Deneme Firma\nÖrnek Mahalle, Fatura Caddesi No: 8\nÇankaya \/ Ankara/);
    await adoptGuestCart(pool,guest,'u:7');
    assert.equal((await addressesFor(pool,guest)).length,0);
    assert.deepEqual((await addressesFor(pool,'u:7')).map(row=>row.label).sort(),['Ev','İş']);
    assert.ok((await addressesFor(pool,'u:7')).some(row=>row.address_text===saved.address_text));
  });

async function assertNoSale(db) {
  for (const table of ['orders', 'order_items', 'stock_movements']) {
    const [[{n}]] = await db.query('SELECT COUNT(*) AS n FROM ??', [table]);
    assert.equal(n, 0, table);
  }
  const [[{n}]]=await db.query('SELECT COUNT(*) AS n FROM order_emails WHERE order_id IS NOT NULL');
  assert.equal(n,0);
  assert.deepEqual(await physicalStock(db), [3, 1]);
}

async function expireAttemptAndHold(db, reference) {
  // Move both ends of the reservation's identity to a single instant in the past.
  await db.execute(`UPDATE stock_reservations r JOIN payment_attempts a ON a.cart_id=r.cart_id
    SET r.expires_at='2000-01-01 00:00:00.000001' WHERE a.reference=?`, [reference]);
  await db.execute("UPDATE payment_attempts SET reserved_until='2000-01-01 00:00:00.000001' WHERE reference=?", [reference]);
}

databaseTest('eşzamanlı ödeme bildirimleri tek sipariş, anlık ürün ve adres kopyası, SKU başına tek hareket oluşturur',
  async ({db, pools, checkout, settle, startPayment}) => {
    const {fields, attempt} = await checkout({twoLines: true});
    assert.match(attempt.reference, /^[0-9a-f]{32}$/);
    assert.equal(attempt.status, 'pending');
    assert.equal((await startPayment(pools[1], member, fields)).reference, attempt.reference);
    const [[attemptOwner]] = await db.execute('SELECT user_id,owner_key FROM payment_attempts WHERE reference=?',[attempt.reference]);
    assert.deepEqual(attemptOwner,{user_id:1,owner_key:member});
    await db.query("UPDATE products SET name='Yeni ad',price=77.00 WHERE id=1");
    await db.beginTransaction();
    let callbacks;
    let concurrent = 0;
    try {
      await db.execute('SELECT reference FROM payment_attempts WHERE reference=? FOR UPDATE', [attempt.reference]);
      callbacks = Promise.allSettled(pools.map(pool => settle(attempt.reference, 3705, {}, pool)));
      // Both independent database sessions must reach the transaction before we release the lock.
      const deadline = Date.now() + 5000;
      do {
        const [[row]] = await db.query(`SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST
          WHERE DB=DATABASE() AND ID<>CONNECTION_ID() AND COMMAND IN ('Execute','Query')`);
        concurrent = row.n;
        if (concurrent < 2) await new Promise(resolve => setTimeout(resolve, 10));
      } while (concurrent < 2 && Date.now() < deadline);
    } finally {
      await db.commit();
    }
    const receipts = await callbacks;
    assert.equal(concurrent, 2, 'both callbacks reach independent DB connections');
    for (const receipt of receipts) {
      if (receipt.status === 'rejected') throw receipt.reason;
      assert.equal(receipt.value.status, 'paid');
      assert.equal(receipt.value.orderId, receipts[0].value.orderId);
    }
    const [orders] = await db.query(`SELECT id, reference, user_id, customer_email, shipping_address, billing_address,
      currency, subtotal, shipping_fee, discount, total, payment_status FROM orders`);
    assert.deepEqual(orders, [{
      id: receipts[0].value.orderId, reference: attempt.reference, user_id:1, customer_email: contact.email,
      shipping_address: contact.shippingAddress, billing_address: contact.billingAddress, currency: 'TRY',
      subtotal: '37.05', shipping_fee: '0.00', discount: '0.00', total: '37.05', payment_status: 'paid'
    }]);
    await db.query("UPDATE variants SET sku='YENI',color='Siyah',size_label='39' WHERE id=1");
    const [lines] = await db.query(`SELECT product_name,sku,color,size_label,unit_price,quantity
      FROM order_items WHERE order_id=? ORDER BY variant_id`, [orders[0].id]);
    assert.deepEqual(lines, [
      {product_name:'İlk model', sku:'A-42', color:'Krem', size_label:'42', unit_price:'12.35', quantity:2},
      {product_name:'İlk model', sku:'B-43', color:'Mavi', size_label:'43', unit_price:'12.35', quantity:1}
    ]);
    assert.deepEqual(await physicalStock(db), [1, 0]);
    const [moves] = await db.query('SELECT variant_id,stock_before,stock_after,user_id FROM stock_movements WHERE order_id=? ORDER BY variant_id', [orders[0].id]);
    assert.deepEqual(moves, [
      {variant_id:1, stock_before:3, stock_after:1, user_id:null},
      {variant_id:2, stock_before:1, stock_after:0, user_id:null}
    ]);
    assert.deepEqual((await readCart(pools[0], member)).items, []);
  });

databaseTest('ret bildirimi ve tekrarı stoğu korur ve son çifti başka müşteriye serbest bırakır',
  async ({db, pools, checkout, settle}) => {
    const {attempt} = await checkout({twoLines: true});
    for (const pool of pools) {
      const result = await settle(attempt.reference, 3705, {status:'failed'}, pool);
      assert.equal(result.status, 'failed');
    }
    await assertNoSale(db);
    assert.equal((await readCart(pools[0], member)).expiresAt, null);
    await changeItem(pools[1], otherMember, 2, 1);
    assert.ok(await reserveCart(pools[1], otherMember));
  });

for (const [label, cents, currency] of [['tutar', 2469, 'TRY'], ['para birimi', 2470, 'USD']]) {
  databaseTest(label + ' uyuşmazlığı sipariş açmadan incelemeye kaydedilir', async ({db, checkout, settle}) => {
    const {attempt} = await checkout();
    await settle(attempt.reference, cents, {currency});
    await settle(attempt.reference, cents, {currency});
    await settle(attempt.reference, 9000, {currency:'EUR', status:'failed'});
    const [[row]] = await db.execute(`SELECT status,review_reason,order_id,total,currency,
      received_amount_cents,received_currency,received_outcome FROM payment_attempts WHERE reference=?`, [attempt.reference]);
    assert.equal(row.status, 'review');
    assert.ok(row.review_reason);
    assert.equal(row.order_id, null);
    assert.equal(row.total, '24.70');
    assert.equal(row.currency, 'TRY');
    assert.equal(row.received_amount_cents, cents);
    assert.equal(row.received_currency, currency);
    assert.equal(row.received_outcome, 'success');
    await assertNoSale(db);
  });
}

databaseTest('yönetim ödeme incelemeleri durumu, bildirim farkını ve liste bağlamını gösterir',
  async ({db,pools,checkout,settle,t}) => {
    const { createApp } = require('../src/app');
    const {attempt} = await checkout();
    await settle(attempt.reference,'18446744073709551615',{currency:'USD'});
    await db.execute("UPDATE users SET role='owner' WHERE id=2");
    async function session(id) {
      const token = randomBytes(32).toString('hex');
      await db.execute(`INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at)
        VALUES (?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)`,[createHash('sha256').update(token).digest('hex'),id,randomBytes(32).toString('hex')]);
      return {Cookie:'kaya-session='+token};
    }
    const owner = await session(2), buyer = await session(1);
    const orderReference = randomBytes(16).toString('hex');
    const [order] = await db.execute(`INSERT INTO orders(reference,user_id,customer_email,shipping_address,billing_address,subtotal,total,payment_status)
      VALUES (?,1,?,'Teslimat testi','Fatura testi',24.70,24.70,'paid')`,[orderReference,contact.email]);
    async function attemptWithStatus(status, no, orderId=null) {
      const reference = randomBytes(16).toString('hex');
      await db.execute(`INSERT INTO payment_attempts(reference,cart_id,owner_key,user_id,customer_email,shipping_address,billing_address,
        total,currency,reserved_until,status,order_id)
        SELECT ?,cart_id,owner_key,user_id,customer_email,shipping_address,billing_address,
          total,currency,DATE_ADD(reserved_until,INTERVAL ? SECOND),?,?
        FROM payment_attempts WHERE reference=?`,[reference,no,status,orderId,attempt.reference]);
      return reference;
    }
    const pending = await Promise.all(Array.from({length:31},(_,index)=>attemptWithStatus('pending',index+1)));
    const paid = await attemptWithStatus('paid',40,order.insertId);
    const failed = await attemptWithStatus('failed',41);
    const cancelled = await attemptWithStatus('cancelled',42);
    const legacy = await attemptWithStatus('review',43);
    const server = await new Promise(resolve=>{
      const http = createApp({pool:pools[0],config:{siteUrl:'http://localhost',production:false,mediaDir:require('node:os').tmpdir()}})
        .listen(0,'127.0.0.1',()=>resolve(http));
    });
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const base = '/yonetim/odeme-incelemeleri';
    const get = (path,headers=owner)=>fetch('http://127.0.0.1:'+server.address().port+path,{headers,redirect:'manual'});
    assert.equal((await get(base,{})).headers.get('location'),'/hesabim');
    assert.equal((await get(base,buyer)).status,403);
    assert.equal((await get(base+'/'+attempt.reference,buyer)).status,403);

    const reviewPage = await get(base);
    assert.match(reviewPage.headers.get('cache-control'),/private, no-store/);
    const reviewHtml = await reviewPage.text();
    assert.match(reviewHtml,/class="management-sidebar"/);
    assert.match(reviewHtml,/<option value="review" selected>/);
    assert.ok(reviewHtml.includes(attempt.reference));
    assert.ok(!reviewHtml.includes(paid));
    const detail = await (await get(base+'/'+attempt.reference+'?durum=all')).text();
    assert.match(detail,/İnceleme nedeni/);
    assert.match(detail,/Bildirilen tutar veya para birimi ödeme kaydıyla eşleşmiyor\./);
    assert.match(detail,/184\.467\.440\.737\.095\.516,15 USD/);
    assert.match(detail,/₺24,70/);
    assert.match(detail,/Tutar farklı/);
    assert.match(detail,/Para birimi farklı/);
    assert.match(detail,/İlk model/);
    assert.ok(detail.includes('href="'+base+'?durum=all"'));
    assert.match(await (await get(base+'/'+legacy)).text(),/neden kaydedilmemiş/);

    const pendingFirst = await (await get(base+'?durum=pending')).text();
    assert.ok(pendingFirst.includes(base+'?durum=pending&amp;sayfa=2'));
    assert.equal(pending.filter(reference=>pendingFirst.includes(reference)).length,30);
    const pendingSecond = await (await get(base+'?durum=pending&sayfa=2')).text();
    const [last] = pending.filter(reference=>pendingSecond.includes(reference));
    assert.ok(last);
    assert.ok(pendingSecond.includes(base+'/'+last+'?durum=pending&amp;sayfa=2'));
    const pendingDetail = await (await get(base+'/'+last+'?durum=pending&sayfa=2')).text();
    assert.ok(pendingDetail.includes('href="'+base+'?durum=pending&amp;sayfa=2"'));
    assert.match(pendingDetail,/Bildirim kaydı yok/);
    assert.doesNotMatch(pendingDetail,/İnceleme nedeni/);
    for (const [status,reference] of [['paid',paid],['failed',failed],['cancelled',cancelled]]) {
      const html = await (await get(base+'?durum='+status)).text();
      assert.ok(html.includes(reference));
      assert.ok(!html.includes(attempt.reference));
    }
    assert.ok((await (await get(base+'/'+paid+'?durum=paid')).text()).includes('/yonetim/siparisler/'+orderReference));
    assert.equal((await get(base+'/gecersiz')).status,404);
    assert.equal((await get(base+'?durum=gecersiz')).status,404);
  });

databaseTest('geç başarılı bildirim, stok yeniden uygunsa satışı bir kez tamamlar', async ({db, checkout, settle}) => {
  const {attempt} = await checkout();
  await expireAttemptAndHold(db, attempt.reference);
  const sale = await settle(attempt.reference, 2470);
  assert.equal(sale.status, 'paid');
  assert.equal((await settle(attempt.reference, 2470)).orderId, sale.orderId);
  assert.deepEqual(await physicalStock(db), [1, 1]);
  const [[counts]] = await db.query('SELECT (SELECT COUNT(*) FROM orders) AS orders, (SELECT COUNT(*) FROM stock_movements) AS movements');
  assert.deepEqual(counts, {orders:1, movements:1});
});

for (const alreadyPaid of [false, true]) {
  const label = alreadyPaid ? 'sepet silindikten sonra tamamlanmış sipariş' : 'bekleyen ödeme ve aktif rezervasyon';
  databaseTest(label + ' misafirden üyeye aktarılır', async ({db, pools, checkout, settle, startPayment}) => {
    const {attempt, fields} = await checkout({legacyGuest:true});
    await assert.rejects(startPayment(pools[0],guest,fields),{status:401});
    if (alreadyPaid) {
      assert.equal((await settle(attempt.reference, 2470)).status, 'paid');
      const [[legacySale]] = await db.execute('SELECT user_id FROM orders WHERE reference=?',[attempt.reference]);
      assert.equal(legacySale.user_id,null);
      await db.execute('DELETE FROM carts WHERE owner_key=?', [guest]);
    }
    await adoptGuestCart(pools[0], guest, member);
    const [[owned]] = await db.execute('SELECT user_id,owner_key,status FROM payment_attempts WHERE reference=?', [attempt.reference]);
    assert.deepEqual(owned, {user_id:1, owner_key:member, status:alreadyPaid ? 'paid' : 'pending'});
    assert.equal((await readCart(pools[1], guest)).expiresAt, null);
    if (!alreadyPaid) {
      assert.equal((await readCart(pools[1], member)).expiresAt, fields.expiresAt);
      assert.equal((await startPayment(pools[1], member, fields)).reference, attempt.reference);
      assert.equal((await settle(attempt.reference, 2470)).status, 'paid');
    }
    const [[sale]] = await db.execute('SELECT user_id,customer_email,total,shipping_address FROM orders WHERE reference=?', [attempt.reference]);
    assert.deepEqual(sale, {user_id:1, customer_email:contact.email, total:'24.70', shipping_address:contact.shippingAddress});
  });
}

databaseTest('geç tahsilatta başka rezervasyon son satırı tutuyorsa ilk satır da satılmaz',
  async ({db, pools, checkout, settle}) => {
    const {attempt} = await checkout({twoLines: true});
    await expireAttemptAndHold(db, attempt.reference);
    await changeItem(pools[1], otherMember, 2, 1);
    const theirs = await reserveCart(pools[1], otherMember);
    assert.equal((await settle(attempt.reference, 3705)).status, 'review');
    assert.equal((await settle(attempt.reference, 3705)).status, 'review');
    await assertNoSale(db);
    assert.equal((await readCart(pools[1], otherMember)).expiresAt, theirs);
  });

databaseTest('iptal edilen denemeye geç onay yeni rezervasyonu bozmaz', async ({db, pools, checkout, settle}) => {
  const {fields, attempt} = await checkout();
  await cancelReservation(pools[0], member, fields.expiresAt);
  const next = await reserveCart(pools[0], member);
  assert.equal((await settle(attempt.reference, 2470)).status, 'review');
  assert.equal((await readCart(pools[0], member)).expiresAt, next);
  await assertNoSale(db);
});

databaseTest('tahsilat öncesinde değiştirilen numara için ödeme incelemeye düşer', async ({db, checkout, settle}) => {
  const {attempt} = await checkout();
  await db.query("UPDATE variants SET size_label='39' WHERE id=1");
  assert.equal((await settle(attempt.reference, 2470)).status, 'review');
  await assertNoSale(db);
});

databaseTest('geç onaydan önce arşivlenen ürün kısmen satılmaz', async ({db, checkout, settle}) => {
  const {attempt} = await checkout({twoLines: true});
  await expireAttemptAndHold(db, attempt.reference);
  await db.query("UPDATE products SET status='archived' WHERE id=1");
  assert.equal((await settle(attempt.reference, 3705)).status, 'review');
  await assertNoSale(db);
});

databaseTest('ikinci stok hareketi yazılamazsa sipariş ve ilk hareket geri alınır, tekrar bir kez işler',
  async ({db, pools, checkout, settle}) => {
    const {fields, attempt} = await checkout({twoLines: true});
    // This failure point belongs only to this test's temporary database.
    await db.query(`CREATE TRIGGER fail_second_movement BEFORE INSERT ON stock_movements FOR EACH ROW
      BEGIN
        IF NEW.variant_id=2 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test payment rollback'; END IF;
      END`);
    await assert.rejects(settle(attempt.reference, 3705), /test payment rollback/);
    await assertNoSale(db);
    const [[unchanged]] = await db.execute('SELECT status,order_id FROM payment_attempts WHERE reference=?', [attempt.reference]);
    assert.deepEqual(unchanged, {status:'pending', order_id:null});
    assert.equal((await readCart(pools[0], member)).expiresAt, fields.expiresAt);
    await db.query('DROP TRIGGER fail_second_movement');
    assert.equal((await settle(attempt.reference, 3705)).status, 'paid');
    assert.equal((await settle(attempt.reference, 3705)).status, 'paid');
    const [[counts]] = await db.query(`SELECT (SELECT COUNT(*) FROM orders) AS orders,
      (SELECT COUNT(*) FROM order_items) AS items, (SELECT COUNT(*) FROM stock_movements) AS movements`);
    assert.deepEqual(counts, {orders:1, items:2, movements:2});
    assert.deepEqual(await physicalStock(db), [1, 0]);
  });
