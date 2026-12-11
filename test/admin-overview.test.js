'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash, randomBytes} = require('node:crypto');
const {readFileSync} = require('node:fs');
const mysql = require('mysql2/promise');
const {createApp} = require('../src/app');

test('yönetim özeti yalnızca mağaza sahibine güncel iş sayılarını ve stok bağlantılarını gösterir', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const params = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const db = await mysql.createConnection({...params,multipleStatements:true});
  const database = 'kaya_test_admin_home_'+randomBytes(7).toString('hex');
  let pool,server,created = false;
  t.after(async()=>{
    if (server) await new Promise(done=>server.close(done));
    if (pool) await pool.end();
    try { if (created) await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('CREATE DATABASE ??',[database]); created = true;
  await db.query('USE ??',[database]);
  await db.query(readFileSync(require.resolve('../database/schema.sql'),'utf8'));
  const preparing = 'a'.repeat(32), delivered = 'b'.repeat(32);
  await db.query(`INSERT INTO users(email,name,password_hash,role) VALUES
    ('owner@example.test','Mağaza Sahibi','test-only','owner'),('buyer@example.test','Müşteri','test-only','customer');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES
      (1,'Krem Runner','krem-runner','Test',100,'published'),(1,'Taslak model','taslak-model','Test',100,'draft');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES
      (1,'K-42','Krem','42',3),(1,'K-43','Krem','43',3),(2,'D-42','Krem','42',0);
    INSERT INTO carts(owner_key) VALUES ('u:2');
    INSERT INTO cart_items(cart_id,variant_id,quantity) VALUES (1,1,2),(1,2,2);
    INSERT INTO stock_reservations(cart_id,variant_id,quantity,expires_at) VALUES
      (1,1,2,UTC_TIMESTAMP()+INTERVAL 5 MINUTE),(1,2,2,UTC_TIMESTAMP()-INTERVAL 1 MINUTE);
    INSERT INTO orders(reference,user_id,customer_email,shipping_address,billing_address,subtotal,total,payment_status,fulfillment_status) VALUES
      ('${preparing}',2,'buyer@example.test','Örnek adres','Örnek adres',100,100,'paid','preparing'),
      ('${delivered}',2,'buyer@example.test','Örnek adres','Örnek adres',100,100,'paid','delivered');
    INSERT INTO order_items(order_id,variant_id,product_name,sku,color,size_label,unit_price,quantity)
      VALUES(2,1,'Krem Runner','K-42','Krem','42',100,1);
    INSERT INTO return_requests(order_item_id,kind,quantity,reason,request_key) VALUES (1,'refund',1,'Deneme','${'d'.repeat(32)}');
    INSERT INTO payment_attempts(reference,cart_id,owner_key,user_id,customer_email,shipping_address,billing_address,total,currency,reserved_until,status)
      VALUES ('${'c'.repeat(32)}',1,'u:2',2,'buyer@example.test','Örnek adres','Örnek adres',100,'TRY',UTC_TIMESTAMP(),'review');`);
  async function cookie(user) {
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),user,csrf]);
    return {headers:{Cookie:'kaya-session='+token},csrf};
  }
  const {headers:owner,csrf:ownerCsrf} = await cookie(1);
  const {headers:buyer,csrf:buyerCsrf} = await cookie(2);
  pool = mysql.createPool({...params,database});
  server = await new Promise(done=>{const s=createApp({pool,config:{siteUrl:'http://localhost',production:false,
    mediaDir:require('node:os').tmpdir()}}).listen(0,'127.0.0.1',()=>done(s));});
  const get = (url,headers) => fetch('http://127.0.0.1:'+server.address().port+url,{headers,redirect:'manual'});
  assert.equal((await get('/yonetim')).headers.get('location'),'/hesabim');
  assert.equal((await get('/yonetim',buyer)).status,403);
  assert.equal((await get('/yonetim/stok',buyer)).status,403);
  const overview = await get('/yonetim',owner);
  assert.match(overview.headers.get('cache-control'),/private, no-store/);
  const html = await overview.text();
  assert.match(html,/<h1>Yönetim paneli<\/h1>/);
  for (const metric of ['orders','returns','reviews','lowStock']) {
    assert.match(html,new RegExp(`data-metric="${metric}"[^>]*>[\\s\\S]*?<strong>1<\\/strong>`));
  }
  assert.match(html,new RegExp('/yonetim/siparisler/'+preparing));
  assert.doesNotMatch(html,new RegExp('/yonetim/siparisler/'+delivered));
  assert.match(html,/\/yonetim\/urunler\/1\?varyant=1#varyant-1/);
  assert.doesNotMatch(html,/K-43|D-42/);
  const low = await (await get('/yonetim/stok',owner)).text();
  assert.match(low,/K-42/);
  assert.doesNotMatch(low,/K-43|D-42/);
  assert.match(await (await get('/yonetim/urunler/1?varyant=1',owner)).text(),/<details\b[^>]*\bid="varyant-1"[^>]*\bopen\b/);
  assert.match(await (await get('/yonetim/katalog',owner)).text(),/<h1>Marka ve kategori<\/h1>/);

  await t.test('kategori adı güncellenirken vitrin bağlantısı ve ürün ataması korunur',async()=>{
    const root = 'http://127.0.0.1:'+server.address().port;
    const post = (path,fields,headers=owner)=>fetch(root+path,{
      headers,method:'POST',body:new URLSearchParams({_csrf:ownerCsrf,...fields}),redirect:'manual'
    });
    const created = await post('/yonetim/kategoriler',{name:'Kışlık Koşu',slug:''});
    assert.equal(created.status,303);
    const [[category]] = await db.execute('SELECT id,slug FROM categories WHERE name=?',['Kışlık Koşu']);
    assert.equal(category.slug,'kislik-kosu');
    await db.execute('UPDATE products SET category_id=? WHERE id=1',[category.id]);
    await db.query("INSERT INTO categories(name,slug) VALUES ('Günlük Sneaker','gunluk-sneaker')");
    const editPath = '/yonetim/kategoriler/'+category.id;
    const getVersion = async () => {
      const html = await (await get('/yonetim/katalog',owner)).text();
      const editor = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].find(([markup])=>markup.includes('action="'+editPath+'"'));
      assert.ok(editor);
      assert.match(editor[0],/name="slug"[^>]*readonly/);
      return editor[0].match(/name="version" value="([a-f0-9]{64})"/)[1];
    };
    const version = await getVersion();
    assert.equal((await post(editPath,{name:'Yeni ad',version,_csrf:buyerCsrf},buyer)).status,403);
    assert.equal((await post(editPath,{name:'Yeni ad',version,_csrf:''})).status,403);
    assert.equal((await post(editPath,{name:'Günlük Sneaker',version})).status,409);
    assert.equal((await post(editPath,{name:'Yeni ad',slug:'baska-adres',version})).status,422);
    assert.equal((await post(editPath,{name:'Kış Koşusu',slug:category.slug,version})).status,303);
    const conflict = await post(editPath,{name:'Eski taslak',version});
    assert.equal(conflict.status,409);
    assert.match(await conflict.text(),/Kayıt başka bir işlemle değişti/);
    const [[linked]] = await db.execute('SELECT c.id,c.name,c.slug FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=1');
    assert.deepEqual(linked,{id:category.id,slug:'kislik-kosu',name:'Kış Koşusu'});
    const storefront = await get('/ayakkabilar?kategori=kislik-kosu');
    assert.equal(storefront.status,200);
    assert.match(await storefront.text(),/Kış Koşusu/);
  });

  await t.test('düşük stok filtreleri ve hızlı stok kaydı aktif rezervasyon, yetki ve sürümü doğrular',async()=>{
    const base = '/yonetim/stok';
    const filtered = base+'?q=Krem&numara=42';
    const stockPath = base+'/1/1?q=Krem&numara=42';
    const post = (fields,headers=owner) => fetch('http://127.0.0.1:'+server.address().port+stockPath,
      {headers,method:'POST',redirect:'manual',body:new URLSearchParams({_csrf:ownerCsrf,...fields})});
    await db.query("INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'LOW-43','Siyah','43',1)");
    const page = await get(filtered,owner);
    assert.equal(page.status,200);
    const list = await page.text();
    assert.match(list,/action="\/yonetim\/stok\/1\/1\?q=Krem&amp;numara=42"/);
    assert.match(list,/K-42/);
    assert.doesNotMatch(list,/LOW-43|D-42/);
    assert.match(list,/<option value="42" selected>/);
    const otherSize = await (await get(base+'?q=Krem&numara=43',owner)).text();
    assert.match(otherSize,/LOW-43/);
    assert.doesNotMatch(otherSize,/K-42/);
    const literal = await (await get(base+'?q=%25',owner)).text();
    assert.doesNotMatch(literal,/K-42|LOW-43/);
    const version = list.match(/name="version" value="([a-f0-9]{64})"/)[1];

    assert.equal((await post({version,stock:'4',reason:'Teslimat',_csrf:buyerCsrf},buyer)).status,403);
    assert.equal((await post({version,stock:'4',reason:'Teslimat',_csrf:''})).status,403);
    const under = await post({version,stock:'1',reason:'Sayım'});
    assert.equal(under.status,409);
    assert.match(await under.text(),/Stok, rezerve edilen çift sayısının altına inemez/);
    assert.equal((await post({version,stock:'4'})).status,422);
    const results = await Promise.all([post({version,stock:'4',reason:'Teslimat',sku:'Değiştirme'}),
      post({version,stock:'4',reason:'Teslimat',size_label:'99'})]);
    assert.deepEqual(results.map(result=>result.status).sort(),[303,409]);
    const saved = results.find(result=>result.status===303);
    assert.equal(saved.headers.get('location'),filtered+'&kaydedildi=1');
    const [[variant]] = await db.execute('SELECT stock,sku,size_label FROM variants WHERE id=1');
    assert.deepEqual(variant,{stock:4,sku:'K-42',size_label:'42'});
    const [moves] = await db.execute('SELECT user_id,stock_before,stock_after,reason FROM stock_movements WHERE variant_id=1');
    assert.deepEqual(moves,[{user_id:1,stock_before:3,stock_after:4,reason:'Teslimat'}]);
    const conflict = await post({version,stock:'3',reason:'Eski taslak'});
    assert.equal(conflict.status,409);
    const conflictHtml = await conflict.text();
    assert.match(conflictHtml,/name="stock"[^>]*value="4"/);
    assert.doesNotMatch(conflictHtml,/Eski taslak/);
    const updated = await (await get(saved.headers.get('location'),owner)).text();
    assert.match(updated,/role="status">Stok güncellendi/);
    const newVersion = updated.match(/name="version" value="([a-f0-9]{64})"/)[1];
    const restocked = await post({version:newVersion,stock:'8',reason:'Yeni teslimat'});
    assert.equal(restocked.status,303);
    const after = await (await get(restocked.headers.get('location'),owner)).text();
    assert.match(after,/<option value="42" selected>/);
    assert.doesNotMatch(after,/K-42/);
    const removed = await post({version:newVersion,stock:'4',reason:'Eski taslak'});
    assert.equal(removed.status,409);
    assert.match(await removed.text(),/href="\/yonetim\/urunler\/1\?varyant=1#varyant-1">Ürün detayını aç/);
    assert.equal((await db.execute('SELECT quantity FROM stock_reservations WHERE variant_id=1'))[0][0].quantity,2);
  });
});
