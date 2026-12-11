'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth-password');

const hash = input => createHash('sha256').update(input).digest('hex');

test('checkout requires an account and carries the guest cart and favorites through sign-in and registration', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const settings = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),
    user:process.env.KAYA_SCHEMA_TEST_USER,password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const database = 'kaya_test_login_checkout_' + randomBytes(7).toString('hex');
  const db = await mysql.createConnection({...settings,multipleStatements:true});
  let pool, server, created = false;
  t.after(async()=>{
    if (server) await new Promise(done=>server.close(done));
    if (pool) await pool.end();
    try { if (created) await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('CREATE DATABASE ??',[database]);
  created = true;
  await db.query('USE ??',[database]);
  await db.query(readFileSync(require.resolve('../database/schema.sql'),'utf8'));
  const password = 'deneme-musteri-parolasi';
  await db.execute("INSERT INTO users(email,name,password_hash) VALUES ('user@example.test','Kaya Müşterisi',?)",[await hashPassword(password)]);
  await db.query("INSERT INTO brands(name) VALUES ('Kaya')");
  await db.query(`INSERT INTO products(brand_id,name,slug,description,price,status) VALUES
    (1,'Krem Runner','krem-runner','Örnek',100,'published'),(1,'Bordo Runner','bordo-runner','Örnek',100,'published')`);
  await db.query("INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'K-42','Krem','42',6),(2,'B-42','Bordo','42',1)");
  await db.query("INSERT INTO carts(owner_key) VALUES ('u:1')");
  await db.query('INSERT INTO cart_items(cart_id,variant_id,quantity) VALUES (1,1,1)');
  await db.query('INSERT INTO customer_favorites(user_id,product_id) VALUES (1,1)');
  pool = mysql.createPool({...settings,database});
  const config = {siteUrl:'http://localhost',production:false,mediaDir:require('node:os').tmpdir(),
    payment:{mode:'local-test',secret:randomBytes(32).toString('hex')}};
  server = await new Promise(done=>{const s=createApp({pool,config}).listen(0,'127.0.0.1',()=>done(s));});
  const base = 'http://127.0.0.1:'+server.address().port;
  function browser() {
    const cookies = new Map();
    async function send(path, fields) {
      const headers = {cookie:[...cookies].map(([name,value])=>name+'='+value).join('; ')};
      const response = await fetch(base+path,{headers,redirect:'manual',...(fields ? {method:'POST',
        body:new URLSearchParams({_csrf:cookies.get('kaya-form') || '',...fields})} : {})});
      for (const cookie of response.headers.getSetCookie()) {
        const [name,value] = cookie.split(';')[0].split('=');
        if (value) cookies.set(name,value);
        else cookies.delete(name);
      }
      if (cookies.has('kaya-session')) {
        const [[session]] = await db.execute('SELECT csrf_token FROM sessions WHERE token_hash=?',[hash(cookies.get('kaya-session'))]);
        if (session) cookies.set('kaya-form',session.csrf_token);
      }
      return response;
    }
    return {send,cookies};
  }

  const first = browser();
  assert.match(await (await first.send('/urun/krem-runner')).text(),/Favorilere ekle/);
  const guestKey = 'g:'+hash(first.cookies.get('kaya-cart'));
  assert.equal((await first.send('/sepet/ekle',{variant_id:'1',quantity:'2'})).status,303);
  await first.send('/urun/krem-runner/favori',{action:'add'});
  await first.send('/urun/bordo-runner/favori',{action:'add'});
  assert.match(await (await first.send('/urun/bordo-runner')).text(),/Favorilerden çıkar/);
  assert.match(await (await first.send('/sepet')).text(),/Giriş yap ve ödemeye geç/);
  const login = '/hesabim?devam=odeme';
  for (const response of await Promise.all([first.send('/odeme'),first.send('/odeme',{expected_total:'200'}),first.send('/sepet/rezerve',{})])) {
    assert.equal(response.headers.get('location'),login);
  }
  const [[before]] = await db.query('SELECT (SELECT COUNT(*) FROM orders) AS orders,(SELECT COUNT(*) FROM payment_attempts) AS payments,(SELECT COUNT(*) FROM stock_reservations) AS reservations');
  assert.deepEqual(before,{orders:0,payments:0,reservations:0});
  const rejected = await first.send('/hesabim/giris',{email:'user@example.test',password:'hatalı',devam:'odeme'});
  assert.equal(rejected.status,401);
  assert.match(await rejected.text(),/name="devam" value="odeme"/);
  const signed = await first.send('/hesabim/giris',{email:'user@example.test',password,devam:'odeme'});
  assert.equal(signed.headers.get('location'),'/odeme');
  assert.ok(!first.cookies.has('kaya-cart'));
  assert.match(await (await first.send('/odeme')).text(),/Teslimat bilgileri/);
  const [[cart]] = await db.query("SELECT id FROM carts WHERE owner_key='u:1'");
  assert.deepEqual((await db.execute('SELECT quantity FROM cart_items WHERE cart_id=?',[cart.id]))[0],[{quantity:3}]);
  assert.deepEqual((await db.query('SELECT product_id FROM customer_favorites WHERE user_id=1 ORDER BY product_id'))[0],[{product_id:1},{product_id:2}]);
  assert.equal((await db.execute('SELECT id FROM carts WHERE owner_key=?',[guestKey]))[0].length,0);

  const second = browser();
  await second.send('/urun/bordo-runner');
  await second.send('/urun/bordo-runner/favori',{action:'add'});
  await second.send('/sepet/ekle',{variant_id:'2',quantity:'1'});
  const createdAccount = await second.send('/hesabim/kayit',{name:'Yeni Müşteri',email:'new@example.test',password,devam:'odeme'});
  assert.equal(createdAccount.headers.get('location'),'/odeme');
  assert.match(await (await second.send('/hesabim/favoriler')).text(),/Bordo Runner/);
  assert.doesNotMatch(await (await second.send('/hesabim/favoriler')).text(),/Krem Runner/);

  const [thirdUser] = await db.execute("INSERT INTO users(email,name,password_hash) VALUES ('third@example.test','Üçüncü Müşteri',?)",
    [await hashPassword(password)]);
  const [thirdCart] = await db.execute('INSERT INTO carts(owner_key) VALUES (?)',['u:'+thirdUser.insertId]);
  await db.execute('INSERT INTO cart_items(cart_id,variant_id,quantity) VALUES (?,1,2)',[thirdCart.insertId]);
  const third = browser();
  await third.send('/urun/krem-runner');
  assert.equal((await third.send('/sepet/ekle',{variant_id:'1',quantity:'2'})).status,303);
  const stockConflict = await third.send('/hesabim/giris',{email:'third@example.test',password,devam:'odeme'});
  assert.equal(stockConflict.headers.get('location'),'/sepet?stok=kontrol');
  assert.match(await (await third.send('/sepet?stok=kontrol')).text(),/Adedi düşürün/);
  assert.deepEqual((await db.execute('SELECT quantity FROM cart_items WHERE cart_id=?',[thirdCart.insertId]))[0],[{quantity:4}]);

  const reference = '0123456789abcdef0123456789abcdef';
  const orderPath = '/hesabim/siparisler/'+reference;
  await db.execute(`INSERT INTO orders(reference,user_id,customer_email,shipping_address,billing_address,subtotal,total,payment_status)
    VALUES (?,1,'user@example.test','Özel adres','Özel adres',100,100,'paid')`,[reference]);
  const signedInLink = await first.send(orderPath+'?bolum=iade');
  assert.equal(signedInLink.headers.get('location'),orderPath+'#iadeler');
  assert.equal((await second.send(orderPath+'?bolum=kargo')).status,404);

  const orderBrowser = browser();
  const orderLink = await orderBrowser.send(orderPath+'?bolum=kargo');
  assert.equal(orderLink.headers.get('location'),'/hesabim');
  const badPassword = await orderBrowser.send('/hesabim/giris',{email:'user@example.test',password:'hatalı'});
  assert.equal(badPassword.status,401);
  assert.ok(orderBrowser.cookies.has('kaya-order-return'));
  const accountSignIn = await orderBrowser.send('/hesabim/giris',{email:'user@example.test',password});
  assert.equal(accountSignIn.headers.get('location'),orderPath+'#kargo-takibi');
  assert.ok(!orderBrowser.cookies.has('kaya-order-return'));
  assert.match(await (await orderBrowser.send(orderPath)).text(),/id="kargo-takibi"/);

  const badDestination = browser();
  await badDestination.send('/hesabim');
  badDestination.cookies.set('kaya-order-return',encodeURIComponent('//evil.example'+orderPath));
  const defaultSignIn = await badDestination.send('/hesabim/giris',{email:'user@example.test',password});
  assert.equal(defaultSignIn.headers.get('location'),'/hesabim');
  assert.ok(!badDestination.cookies.has('kaya-order-return'));

  const checkoutBrowser = browser();
  await checkoutBrowser.send(orderPath+'?bolum=iade');
  const checkoutSignIn = await checkoutBrowser.send('/hesabim/giris',{email:'user@example.test',password,devam:'odeme'});
  assert.equal(checkoutSignIn.headers.get('location'),'/odeme');
  assert.ok(!checkoutBrowser.cookies.has('kaya-order-return'));
});
