'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

function fixture() {
  const db = new DatabaseSync(':memory:');
  let now = '2026-12-08 12:00:00.000000';
  db.function('UTC_TIMESTAMP', precision => now);
  db.function('GREATEST', (left,right) => Math.max(left,right));
  db.function('UNIX_TIMESTAMP',date=>Date.parse(date)/1000);
  db.function('TIMESTAMPDIFF',(_unit,start,end)=>end===null ? null : (Date.parse(end+'Z')-Date.parse(start+'Z'))/1000);
  db.exec(`
    CREATE TABLE catalog_cache_revision(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL);
    CREATE TABLE brands(id INTEGER PRIMARY KEY, name TEXT UNIQUE, logo_url TEXT);
    CREATE TABLE categories(id INTEGER PRIMARY KEY, name TEXT UNIQUE, slug TEXT UNIQUE);
    CREATE TABLE storefront_settings(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, settings TEXT NOT NULL);
    CREATE TABLE products(id INTEGER PRIMARY KEY, brand_id INTEGER, name TEXT, slug TEXT, description TEXT,
      image_url TEXT, price NUMERIC, status TEXT, category_id INTEGER REFERENCES categories(id), published_at TEXT,
      seo_title TEXT, seo_description TEXT, seo_image_url TEXT);
    CREATE TABLE variants(id INTEGER PRIMARY KEY, product_id INTEGER, sku TEXT, color TEXT, size_label TEXT, stock INTEGER);
    CREATE TABLE stock_alerts(variant_id INTEGER, user_id INTEGER, status TEXT, wanted_color TEXT, wanted_size TEXT);
    CREATE TABLE customer_favorites(user_id INTEGER, product_id INTEGER, created_at TEXT);
    CREATE TABLE product_images(id INTEGER PRIMARY KEY, product_id INTEGER, image_url TEXT, alt_text TEXT, color TEXT, sort_order INTEGER);
    CREATE TABLE product_reviews(id INTEGER PRIMARY KEY,product_id INTEGER,user_id INTEGER,rating INTEGER,fit TEXT,body TEXT,
      created_at TEXT,hidden_at TEXT,moderation_status TEXT DEFAULT 'not_required',rejection_reason TEXT,review_version INTEGER DEFAULT 0);
    CREATE TABLE product_review_photos(review_id INTEGER PRIMARY KEY,content_type TEXT,image_data BLOB);
    CREATE TABLE stock_reservations(cart_id INTEGER, variant_id INTEGER, quantity INTEGER, expires_at TEXT);
    CREATE TABLE coupons(id INTEGER PRIMARY KEY, kind TEXT, application_mode TEXT, active INTEGER,
      starts_at TEXT, ends_at TEXT, buy_quantity INTEGER, pay_quantity INTEGER, total_usage_limit INTEGER);
    CREATE TABLE coupon_brands(coupon_id INTEGER, brand_id INTEGER);
    CREATE TABLE coupon_categories(coupon_id INTEGER, category_id INTEGER);
    CREATE TABLE coupon_products(coupon_id INTEGER, product_id INTEGER);
    CREATE TABLE payment_attempts(coupon_id INTEGER, status TEXT, reserved_until TEXT);
    CREATE TABLE stock_movements(id INTEGER PRIMARY KEY, variant_id INTEGER, user_id INTEGER, stock_before INTEGER, stock_after INTEGER, reason TEXT,
      created_at TEXT, return_request_id INTEGER, order_id INTEGER, product_name TEXT, sku TEXT, color TEXT, size_label TEXT, actor_name TEXT);
    CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE orders(id INTEGER PRIMARY KEY, reference TEXT);
    INSERT INTO brands (id,name) VALUES(1, 'Test marka');
    INSERT INTO products (id,brand_id,name,slug,description,image_url,price,status) VALUES
      (1,1,'Model','model','Model açıklaması','/media/model.jpg',2499.90,'published'),(2,1,'Gizli','gizli','Taslak',NULL,400,'draft');
    INSERT INTO variants VALUES(1,1,'BLUE40','Mavi','40',0),(2,1,'WHITE40','Beyaz','40',1),(3,1,'BLUE42','Mavi','42⅔',3),(4,2,'DRAFT40','Mavi','40',5);
  `);
  const adapter = {
    async execute(sql, params = []) {
      const stmt = db.prepare(sql.replace(/ FOR UPDATE\b/gi, '').replace(/\bBINARY ([\w.]+)/g, '$1 COLLATE BINARY')
        .replace('ON DUPLICATE KEY UPDATE revision=', 'ON CONFLICT(id) DO UPDATE SET revision=')
        .replace(/TIMESTAMPDIFF\(SECOND,/g,"TIMESTAMPDIFF('SECOND',"));
      if (/^\s*SELECT/i.test(sql)) return [stmt.all(...params)];
      const result = stmt.run(...params);
      return [{ insertId: Number(result.lastInsertRowid), affectedRows: result.changes }];
    },
    async getConnection() { return adapter; },
    async beginTransaction() { db.exec('BEGIN'); },
    async commit() { db.exec('COMMIT'); },
    async rollback() { db.exec('ROLLBACK'); },
    release() {}
  };
  return { db, pool: adapter, setClock(value) { now = value; } };
}

async function serveCatalog(t, pool, user) {
  const express = require('express');
  const { createCatalog } = require('../src/catalog');
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  if (user) app.use((req, res, next) => { req.user = user; next(); });
  app.use(createCatalog({ pool, config: { siteUrl: 'https://kaya.example' } }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('public catalog data is reused and archiving refreshes both router instances',async t=>{
  const {db,pool}=fixture();
  t.after(()=>db.close());
  let brandReads=0;
  const counted={...pool,async execute(sql,params){
    if (sql.includes('FROM brands b LEFT JOIN products')) brandReads++;
    return pool.execute(sql,params);
  }};
  const first=await serveCatalog(t,counted);
  const second=await serveCatalog(t,counted);
  const load=async origin=>(await fetch(origin+'/markalar')).text();
  assert.match(await load(first),/Test marka/);
  assert.match(await load(first),/Test marka/);
  assert.match(await load(second),/Test marka/);
  assert.equal(brandReads,2);
  const {saveProduct,productVersion}=require('../src/catalog-data');
  const product=db.prepare('SELECT * FROM products WHERE id=1').get();
  await saveProduct(pool,product.id,{...product,brand_id:String(product.brand_id),price:String(product.price),
    version:productVersion(product),status:'archived'});
  assert.doesNotMatch(await load(first),/Test marka/);
  assert.doesNotMatch(await load(second),/Test marka/);
  assert.equal(brandReads,4);
});

test('vitrin ve katalog yalnız uygulanabilir adet kampanyasını ürün kartında gösterir', async t => {
  const {db,pool,setClock} = fixture();
  t.after(()=>db.close());
  db.exec(`
    INSERT INTO categories VALUES (1,'Koşu','kosu'),(2,'Günlük','gunluk');
    INSERT INTO brands (id,name) VALUES (2,'Diğer marka');
    UPDATE products SET category_id=1 WHERE id=1;
    INSERT INTO products (id,brand_id,category_id,name,slug,description,price,status) VALUES
      (3,2,1,'Marka dışı','marka-disi','',1000,'published'),(4,1,2,'Kategori dışı','kategori-disi','',1000,'published'),
      (5,1,1,'Ürün dışı','urun-disi','',1000,'published'),(6,1,1,'Tükendi','tukendi','',1000,'published');
    INSERT INTO variants VALUES (6,3,'OTHER42','Mavi','42',3),(7,4,'DAILY42','Mavi','42',3),
      (8,5,'UNSELECTED42','Mavi','42',3),(9,6,'SOLD42','Mavi','42',1);
    INSERT INTO stock_reservations VALUES (1,9,1,'2026-12-08 12:30:00.000000');
    INSERT INTO coupons VALUES
      (1,'buy_x_pay_y','automatic',1,'2026-12-08 11:00:00.000000','2026-12-08 13:00:00.000000',3,2,2),
      (2,'buy_x_pay_y','automatic',1,'2026-12-08 13:00:00.000000','2026-12-08 14:00:00.000000',2,1,NULL);
    INSERT INTO coupon_brands VALUES (1,1);
    INSERT INTO coupon_categories VALUES (1,1);
    INSERT INTO coupon_products VALUES (1,1),(1,3),(1,4),(1,6);
    INSERT INTO payment_attempts VALUES (1,'paid',NULL),(1,'pending','2026-12-08 11:30:00.000000');
    INSERT INTO storefront_settings VALUES (1,1,'{"featured":[1]}');
  `);
  const url = await serveCatalog(t,pool);
  for (const path of ['/','/ayakkabilar']) {
    const response = await fetch(url+path);
    assert.equal(response.status,200);
    const html = await response.text();
    assert.match(html,/<a class="ks-campaign-badge" href="\/ayakkabilar\?kampanya=1"[^>]*>\s*<span>3 al 2 öde<\/span>/);
    assert.equal((html.match(/class="ks-campaign-badge"/g) || []).length,path==='/' ? 2 : 1);
  }
  // A card with one sellable variant cannot promise a campaign whose entire scope has fewer than three units.
  db.exec("INSERT INTO stock_reservations VALUES (2,3,2,'2026-12-08 12:30:00.000000')");
  assert.doesNotMatch(await (await fetch(url+'/ayakkabilar')).text(),/ks-campaign-badge/);
  db.exec('DELETE FROM stock_reservations WHERE cart_id=2');
  db.exec("INSERT INTO payment_attempts VALUES (1,'pending','2026-12-08 12:30:00.000000')");
  assert.doesNotMatch(await (await fetch(url+'/ayakkabilar')).text(),/ks-campaign-badge/);
  setClock('2026-12-08 13:00:00.000000');
  const later = await (await fetch(url+'/ayakkabilar')).text();
  assert.doesNotMatch(later,/3 al 2 öde/);
  assert.match(later,/<a class="ks-campaign-badge" href="\/ayakkabilar\?kampanya=2"[^>]*>\s*<span>2 al 1 öde<\/span>/);
});

test('kampanya bağlantısı yalnız uygun stoktaki modelleri listeler ve filtre kapsamını korur', async t => {
  const {db,pool,setClock} = fixture();
  t.after(()=>db.close());
  db.exec(`
    INSERT INTO categories VALUES (1,'Koşu','kosu'),(2,'Günlük','gunluk');
    INSERT INTO brands (id,name) VALUES (2,'Diğer marka');
    UPDATE products SET category_id=1 WHERE id=1;
    INSERT INTO products (id,brand_id,category_id,name,slug,description,price,status) VALUES
      (3,2,1,'Marka dışı','marka-disi','',1000,'published'),(4,1,2,'Kategori dışı','kategori-disi','',1000,'published'),
      (5,1,1,'Ürün dışı','urun-disi','',1000,'published'),(6,1,1,'Tükendi','tukendi','',1000,'published'),
      (7,1,1,'Fiyatsız','fiyatsiz','',0,'published');
    INSERT INTO variants VALUES (6,3,'OTHER42','Kırmızı','42',3),(7,4,'DAILY42','Kırmızı','42',3),
      (8,5,'UNSELECTED42','Kırmızı','42',3),(9,6,'SOLD42','Kırmızı','42',1),(10,7,'FREE42','Kırmızı','42',3);
    INSERT INTO stock_reservations VALUES (1,9,1,'2026-12-08 12:30:00.000000');
    INSERT INTO coupons VALUES
      (1,'buy_x_pay_y','automatic',1,'2026-12-08 11:00:00.000000','2026-12-08 13:00:00.000000',3,2,NULL),
      (2,'buy_x_pay_y','automatic',1,'2026-12-08 11:00:00.000000','2026-12-08 13:00:00.000000',2,1,NULL);
    INSERT INTO coupon_brands VALUES (1,1);
    INSERT INTO coupon_categories VALUES (1,1);
    INSERT INTO coupon_products VALUES (1,1),(1,2),(1,3),(1,4),(1,6),(1,7);
  `);
  const {searchProducts,loadFacets} = require('../src/catalog-data');
  const scoped = await searchProducts(pool,{kampanya:'1'});
  assert.deepEqual(scoped.items.map(row=>row.slug),['model']);
  assert.deepEqual((await loadFacets(pool,scoped.filters)).colors.map(row=>row.value),['Beyaz','Mavi']);

  const url = await serveCatalog(t,pool);
  const response = await fetch(url+'/ayakkabilar?kampanya=1&renk=Mavi&sirala=artan');
  assert.equal(response.status,200);
  const html = await response.text();
  assert.match(html,/<h1>3 al 2 öde kampanyası<\/h1>/);
  assert.match(html,/href="\/urun\/model"/);
  assert.doesNotMatch(html,/href="\/urun\/(?:marka-disi|kategori-disi|urun-disi|tukendi|fiyatsiz|gizli)"/);
  assert.match(html,/<form id="catalog-filter-form"[^>]*>\s*<input type="hidden" name="kampanya" value="1">/);
  assert.match(html,/<form id="catalog-sort"[^>]*>\s*<input type="hidden" name="kampanya" value="1">/);
  assert.match(html,/<form class="shop-search"[^>]*>(?:(?!<\/form>)[\s\S])*?name="kampanya" value="1"/);
  assert.match(html,/class="catalog-clear" href="\/ayakkabilar\?kampanya=1&amp;sirala=artan"/);
  assert.match(html,/<a class="ks-campaign-badge" href="\/ayakkabilar\?kampanya=1"[^>]*>\s*<span>3 al 2 öde<\/span>/);
  assert.doesNotMatch(html,/ks-campaign-badge[^>]*>\s*<span>2 al 1 öde/);

  // A shopper can follow a campaign link even if a reservation has reduced global stock below the bundle threshold.
  db.exec("UPDATE variants SET stock=0 WHERE id=3");
  assert.equal((await fetch(url+'/ayakkabilar?kampanya=1')).status,200);
  db.exec("UPDATE variants SET stock=0 WHERE product_id=1");
  const empty = await fetch(url+'/ayakkabilar?kampanya=1');
  assert.equal(empty.status,200);
  assert.match(await empty.text(),/Şu anda kampanyada stokta ürün yok/);

  const product = db.prepare(`INSERT INTO products (id,brand_id,category_id,name,slug,description,price,status)
    VALUES (?,1,1,? ,?,'',1000,'published')`);
  const variant = db.prepare(`INSERT INTO variants VALUES (?, ?, ?,'Mavi','42',1)`);
  const rule = db.prepare('INSERT INTO coupon_products VALUES (1,?)');
  for (let n=11; n<=23; n++) {
    product.run(n,`Kampanya modeli ${n}`,`kampanya-modeli-${n}`);
    variant.run(n,n,`PROMO${n}`);
    rule.run(n);
  }
  const pageOne = await (await fetch(url+'/ayakkabilar?kampanya=1&renk=Mavi&sirala=artan')).text();
  assert.match(pageOne,/href="\/ayakkabilar\?kampanya=1&amp;renk=Mavi&amp;sirala=artan&amp;sayfa=2"/);
  const pageTwo = await (await fetch(url+'/ayakkabilar?kampanya=1&renk=Mavi&sirala=artan&sayfa=2')).text();
  assert.match(pageTwo,/href="\/urun\/kampanya-modeli-11"/);
  assert.doesNotMatch(pageTwo,/href="\/urun\/kampanya-modeli-12"/);

  db.exec("UPDATE coupons SET total_usage_limit=1 WHERE id=1; INSERT INTO payment_attempts VALUES (1,'pending','2026-12-08 12:30:00.000000')");
  assert.equal((await fetch(url+'/ayakkabilar?kampanya=1')).status,404);
  setClock('2026-12-08 13:00:00.000000');
  for (const path of ['/ayakkabilar?kampanya=1','/ayakkabilar?kampanya=99','/ayakkabilar?kampanya=0','/ayakkabilar?kampanya=1&kampanya=2']) {
    const expired = await fetch(url+path);
    assert.equal(expired.status,404,path);
    const text = await expired.text();
    assert.match(text,/Kampanya şu anda kullanılamıyor/);
    assert.match(text,/href="\/ayakkabilar"[^>]*>Tüm ayakkabıları gör/);
  }
});

test('numara ve renk aynı stoktaki SKU ile eşleşir, taslak gizli kalır', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const { searchProducts } = require('../src/catalog-data');
  assert.deepEqual((await searchProducts(pool, { renk: 'Mavi', numara: '40' })).items, []);
  const result = await searchProducts(pool, { renk: 'Mavi', numara: '42⅔' });
  assert.deepEqual(result.items.map(row => row.slug), ['model']);
  assert.equal(result.total, 1);
  assert.equal((await searchProducts(pool, { enaz: '2500' })).total, 0);
});

test('tekrarlanan marka, renk ve numara seçimleri aynı ölçütte birleşir', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const { searchProducts } = require('../src/catalog-data');
  db.exec(`
    INSERT INTO brands (id,name) VALUES(2,'İkinci marka'),(3,'Üçüncü marka');
    INSERT INTO products (id,brand_id,name,slug,description,image_url,price,status) VALUES
      (3,2,'Model Kırmızı','kirmizi','',NULL,1200,'published'),
      (4,3,'Model Öteki','oteki','',NULL,1500,'published'),
      (5,1,'Model Tükendi','tukendi','',NULL,1500,'published'),
      (6,1,'Model Çapraz','capraz','',NULL,1500,'published');
    INSERT INTO variants VALUES
      (5,3,'RED43','Kırmızı','43',3),(6,4,'OTHER43','Kırmızı','43',3),
      (7,5,'SOLD43','Mavi','43',1),(8,6,'CROSSRED','Kırmızı','44',2),(9,6,'CROSSWHITE','Beyaz','43',4);
    INSERT INTO stock_reservations VALUES(1,7,1,'2026-12-08 12:15:00.000000');
  `);
  const result = await searchProducts(pool, {
    q: 'Model', marka: ['Test marka', 'İkinci marka', 'Test marka'],
    renk: ['Mavi', 'Kırmızı'], numara: ['42⅔', '43'], enaz: '1000', encok: '2500', stok: '1'
  });
  assert.deepEqual(result.items.map(row => row.slug), ['kirmizi', 'model']);
  assert.deepEqual(result.filters.marka, ['Test marka', 'İkinci marka']);
});

test('fiyat sıralamasında eşit fiyatlı modeller en yeni kayıttan başlar', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const { searchProducts } = require('../src/catalog-data');
  db.exec(`INSERT INTO products (id,brand_id,name,slug,description,image_url,price,status) VALUES
    (3,1,'İkinci','ikinci','',NULL,1000,'published'),
    (4,1,'Üçüncü','ucuncu','',NULL,1000,'published')`);
  for (const [sort, slugs] of [
    ['artan', ['ucuncu', 'ikinci', 'model']],
    ['azalan', ['model', 'ucuncu', 'ikinci']],
    ['yeni', ['ucuncu', 'ikinci', 'model']]
  ]) {
    const result = await searchProducts(pool, { sirala: sort });
    assert.equal(result.sort, sort);
    assert.deepEqual(result.items.map(row => row.slug), slugs);
  }
});

test('kategori filtresi yalnızca seçilen kategorideki yayındaki modelleri ve seçeneklerini getirir', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const { searchProducts, loadFacets } = require('../src/catalog-data');
  db.exec(`
    INSERT INTO categories VALUES(1,'Koşu','kosu'),(2,'Günlük','gunluk');
    UPDATE products SET category_id=1 WHERE id IN (1,2);
    INSERT INTO brands (id,name) VALUES(2,'Başka marka');
    INSERT INTO products (id,brand_id,name,slug,description,image_url,price,status,category_id)
      VALUES(3,2,'Günlük model','gunluk-model','',NULL,1500,'published',2);
    INSERT INTO variants VALUES(5,3,'DAILY41','Siyah','41',5);
  `);
  const { filters, items, total } = await searchProducts(pool, { kategori: 'kosu', numara: '42⅔' });
  assert.deepEqual(filters, { kategori: 'kosu', numara: ['42⅔'] });
  assert.deepEqual(items.map(row => [row.slug, row.category_name]), [['model', 'Koşu']]);
  assert.equal(total, 1);
  assert.deepEqual((await loadFacets(pool, filters)).sizes.map(row => row.value), ['40', '42⅔']);
  assert.equal((await searchProducts(pool, { kategori: 'kayitsiz' })).total, 0);
  await assert.rejects(searchProducts(pool, { kategori: ['kosu', 'gunluk'] }), { status: 422 });
  await assert.rejects(searchProducts(pool, { kategori: 'koşu' }), { status: 422 });
});

test('katalog kategori geçişleri sıralama ve marka seçimini korur', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  db.exec(`
    INSERT INTO categories VALUES(1,'Koşu','kosu'),(2,'Günlük','gunluk'),(3,'Taslak kategorisi','taslak');
    UPDATE products SET category_id=1 WHERE id=1;
    UPDATE products SET category_id=3 WHERE id=2;
    INSERT INTO products (id,brand_id,name,slug,description,image_url,price,status,category_id)
      VALUES(3,1,'Günlük model','gunluk-model','',NULL,1500,'published',2);
  `);
  const url = await serveCatalog(t, pool);
  const page = await (await fetch(url + '/ayakkabilar?kategori=kosu&marka=Test+marka&sirala=artan')).text();
  const nav = page.match(/<nav class="catalog-categories"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(nav);
  assert.match(nav,/href="\/ayakkabilar\?kategori=kosu&amp;marka=Test\+marka&amp;sirala=artan" aria-current="page">Koşu/);
  assert.match(nav,/href="\/ayakkabilar\?kategori=gunluk&amp;marka=Test\+marka&amp;sirala=artan">Günlük/);
  assert.match(nav,/href="\/ayakkabilar\?marka=Test\+marka&amp;sirala=artan">Tümü/);
  assert.doesNotMatch(nav,/Taslak kategorisi/);
  const general = await (await fetch(url + '/ayakkabilar')).text();
  assert.match(general,/src="\/storefront\/kaya-catalog-cover\.jpg"/);
});

test('yeni sıralaması ilk yayını izler ve yeniden yayında tarihi korur', async t => {
  const { db, pool, setClock } = fixture();
  t.after(() => db.close());
  const { saveProduct, saveVariant, productVersion, searchProducts } = require('../src/catalog-data');
  const form = { brand_id: '1', description: 'Ürün açıklaması', image_url: '/media/model.jpg', price: '100' };
  const earlierDraft = await saveProduct(pool, null, { ...form, name: 'Model üç', slug: 'model-uc' });
  const laterDraft = await saveProduct(pool, null, { ...form, name: 'Model dört', slug: 'model-dort' });
  for (const productId of [earlierDraft, laterDraft]) {
    await saveVariant(pool, productId, { sku: 'TEST-' + productId, stock: '1', size_label: '40', color: 'Beyaz' }, 1);
  }
  const updateStatus = (productId, status) => {
    const row = db.prepare('SELECT * FROM products WHERE id=?').get(productId);
    return saveProduct(pool, productId, { ...form, name: row.name, slug: row.slug, version: productVersion(row), status });
  };
  await updateStatus(laterDraft, 'published');
  setClock('2026-12-08 12:05:00.000000');
  await updateStatus(earlierDraft, 'published');
  await updateStatus(laterDraft, 'archived');
  setClock('2026-12-08 12:10:00.000000');
  await updateStatus(laterDraft, 'published');
  const { items } = await searchProducts(pool, { sirala: 'yeni' });
  assert.deepEqual(items.map(row => row.slug), ['model-uc', 'model-dort', 'model']);
  assert.deepEqual(items.map(row => row.published_at), ['2026-12-08 12:05:00.000000', '2026-12-08 12:00:00.000000', null]);
});

test('ürün düzenlemede kategori alanı eksikse kalır, boşsa temizlenir', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const { saveProduct, productVersion } = require('../src/catalog-data');
  db.exec("INSERT INTO categories VALUES(1,'Koşu','kosu')");
  const form = { brand_id: '1', name: 'Yeni model', slug: 'yeni-model', price: '100' };
  const productId = await saveProduct(pool, null, { ...form, category_id: '1' });
  const storedProduct = () => db.prepare('SELECT * FROM products WHERE id=?').get(productId);
  assert.equal(storedProduct().category_id, 1);
  await saveProduct(pool, productId, { ...form, name: 'Güncel model', version: productVersion(storedProduct()) });
  assert.equal(storedProduct().category_id, 1);
  const version = productVersion(storedProduct());
  await saveProduct(pool, productId, { ...form, name: 'Güncel model', version, category_id: '' });
  assert.equal(storedProduct().category_id, null);
  await assert.rejects(saveProduct(pool, productId, { ...form, version, category_id: '1' }), { status: 409 });
  await assert.rejects(saveProduct(pool, null, { ...form, category_id: '9' }), { status: 422 });
});

test('mağaza sahibi panelden kategori ekleyip yeni ürüne atayabilir', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const url = await serveCatalog(t, pool, { id: 1, role: 'owner', name: 'Mağaza sahibi' });
  const post = (path, fields) => fetch(url + path, { method: 'POST', body: new URLSearchParams(fields), redirect: 'manual' });
  const invalid = await post('/yonetim/kategoriler', { name: 'Koşu', slug: 'koşu' });
  assert.equal(invalid.status, 422);
  assert.match(await invalid.text(), /Kategori adresi için küçük harf/);
  const created = await post('/yonetim/kategoriler', { name: ' Koşu ', slug: 'kosu' });
  assert.equal(created.status, 303);
  const productForm = await (await fetch(url + '/yonetim/urunler/yeni')).text();
  assert.match(productForm, /<select\b[^>]*\bname="category_id"[^>]*>[^<]*<option value="">Kategorisiz<\/option><option value="1">Koşu<\/option>/);
  const product = await post('/yonetim/urunler', { name: 'Kros', slug: 'kros', brand_id: '1', category_id: '1', price: '100' });
  assert.equal(product.status, 303);
  const stored = db.prepare('SELECT p.slug, c.slug AS category FROM products p JOIN categories c ON c.id=p.category_id WHERE p.slug=?').get('kros');
  assert.deepEqual({ ...stored }, { slug: 'kros', category: 'kosu' });
});

test('yönetim ürün listesi aramayı ve durum filtresini birleştirir', async t => {
  const { pool } = fixture();
  const url = await serveCatalog(t,pool,{id:1,role:'owner'});
  const listing = await fetch(url+'/yonetim/urunler?q=BLUE40&durum=yayinda');
  assert.equal(listing.status,200);
  const html = await listing.text();
  assert.match(html,/href="\/yonetim\/urunler\/yeni"/);
  assert.match(html,/href="\/yonetim\/urunler\/1"/);
  assert.doesNotMatch(html,/href="\/yonetim\/urunler\/2"/);
});

test('ürün ekleme ekranı boş bırakılan kalıcı adresi model adından üretir', async t => {
  const { db,pool } = fixture();
  const url = await serveCatalog(t,pool,{id:1,role:'owner'});
  assert.equal((await fetch(url+'/yonetim/urunler/yeni')).status,200);
  const response = await fetch(url+'/yonetim/urunler',{
    method:'POST',redirect:'manual',body:new URLSearchParams({name:'Işık Koşu 42',brand_id:'1',price:'450,50',slug:''})
  });
  assert.equal(response.status,303);
  assert.deepEqual({...db.prepare('SELECT slug,price,status FROM products WHERE name=?').get('Işık Koşu 42')},
    {slug:'isik-kosu-42',price:450.5,status:'draft'});
});

test('filtre seçenekleri diğer ölçütlere göre yayındaki modelleri bir kez sayar', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const { searchProducts, loadFacets } = require('../src/catalog-data');
  db.exec(`
    INSERT INTO brands (id,name) VALUES(2,'İkinci marka'),(3,'Görünmez marka');
    INSERT INTO products (id,brand_id,name,slug,description,image_url,price,status) VALUES
      (3,2,'Model İkinci','ikinci','',NULL,1500,'published'),
      (4,3,'Model Pahalı','pahali','',NULL,3000,'published'),
      (5,3,'Arama Dışı','arama-disi','',NULL,1500,'published');
    INSERT INTO variants VALUES
      (5,1,'BLUE43','Mavi','43',1),(6,1,'WHITE42','Beyaz','42⅔',2),(7,1,'RED42','Kırmızı','42⅔',1),
      (8,3,'SECOND42','Mavi','42⅔',1),(9,4,'EXPENSIVE42','Mavi','42⅔',1),(10,5,'OTHER42','Mavi','42⅔',1),
      (11,1,'BLACK42','Siyah','42⅔',1);
    INSERT INTO stock_reservations VALUES(1,7,1,'2026-12-08 12:15:00.000000');
  `);
  const { filters } = await searchProducts(pool, {
    q: 'Model', marka: 'Test marka', renk: ['Mavi','Beyaz'], numara: '42⅔', encok: '2500'
  });
  const facets = await loadFacets(pool, filters);
  assert.deepEqual(facets, {
    brands: [{ value: 'İkinci marka', count: 1 }, { value: 'Test marka', count: 1 }],
    colors: [{ value: 'Beyaz', count: 1 }, { value: 'Mavi', count: 1 }, { value: 'Siyah', count: 1 }],
    sizes: [{ value: '40', count: 1 }, { value: '42⅔', count: 1 }, { value: '43', count: 1 }]
  });
});

test('yerel ürün fotoğrafları ve HTTPS adresleri doğrulanır', () => {
  const { imageUrl } = require('../src/catalog-data');
  assert.equal(imageUrl('/media/model.jpg'), '/media/model.jpg');
  assert.equal(imageUrl('https://images.example/1.webp'), 'https://images.example/1.webp');
  for (const value of ['//other.example/a.png', '/media/../.env', 'http://images.example/1.png', '/\\other.example/a.png', '/%2e%2e/a.jpg']) {
    assert.throws(() => imageUrl(value));
  }
});

test('ayrılmış son çift filtrede kapanır ve yönetici rezervasyonu bozamaz', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const { searchProducts, saveVariant, variantVersion, saveProduct, productVersion } = require('../src/catalog-data');
  db.prepare("INSERT INTO stock_reservations VALUES (1,2,1,'2026-12-08 12:15:00.000000')").run();
  assert.equal((await searchProducts(pool, { renk:'Beyaz', numara:'40' })).total, 0);
  const row = db.prepare('SELECT * FROM variants WHERE id=2').get();
  const form = {...row, variant_id:'2', version:variantVersion(row), stock:'0', reason:'Sayım'};
  await assert.rejects(saveVariant(pool,1,form,1), { status:409 });
  await assert.rejects(saveVariant(pool,1,{...form,stock:'1',size_label:'41'},1), { status:409 });
  const p = db.prepare('SELECT * FROM products WHERE id=1').get();
  await assert.rejects(saveProduct(pool,1,{...p,price:String(p.price),version:productVersion(p),status:'archived'}), {status:409});
  db.prepare("UPDATE stock_reservations SET expires_at='2026-12-08 12:00:00.000000'").run();
  assert.equal((await searchProducts(pool, { renk:'Beyaz', numara:'40' })).total, 1);
  await saveVariant(pool,1,form,1);
});

test('stok düzeltmesi önceki miktarı ve işlemi yapan kişiyi korur, eski formu reddeder', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const { saveVariant, variantVersion } = require('../src/catalog-data');
  const row = db.prepare('SELECT * FROM variants WHERE id=3').get();
  const form = { variant_id: '3', version: variantVersion(row), sku: 'BLUE42', color: 'Mavi', size_label: '42⅔', stock: '6', reason: 'Sayım' };
  await saveVariant(pool, 1, form, 7);
  await assert.rejects(saveVariant(pool, 1, { ...form, stock: '9' }, 8), { status: 409 });
  assert.equal(db.prepare('SELECT stock FROM variants WHERE id=3').get().stock, 6);
  const movement = db.prepare('SELECT user_id,stock_before,stock_after,reason FROM stock_movements').get();
  assert.deepEqual({ ...movement }, { user_id: 7, stock_before: 3, stock_after: 6, reason: 'Sayım' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_movements').get().n, 1);
});

test('taslaktan yayına ve arşive geçiş vitrini ve sitemap dosyasını birlikte günceller', async t => {
  const { saveProduct, saveVariant, productVersion } = require('../src/catalog-data');
  const { db, pool } = fixture();
  t.after(() => db.close());
  db.exec(`
    INSERT INTO categories VALUES(1,'Koşu','kosu'),(2,'Gizli kategori','gizli-kategori');
    UPDATE products SET category_id=id;
  `);
  const url = await serveCatalog(t, pool);
  const homepage = await (await fetch(url + '/')).text();
  assert.match(homepage,/\/storefront\/kaya-court-campaign\.jpg/);
  assert.ok(homepage.indexOf('id="yeni-gelenler"') < homepage.indexOf('id="kategoriler"'));
  assert.match(homepage,/<h1[^>]*>Sokak senin\./);
  assert.match(homepage,/href="#yeni-gelenler"/);
  assert.doesNotMatch(homepage,/Numaranı bul|href="\/ayakkabilar\?numara=/);
  assert.match(homepage,/href="\/ayakkabilar\?kategori=kosu"/);
  assert.match(homepage,/href="\/ayakkabilar\?marka=Test%20marka"/);
  assert.doesNotMatch(homepage,/href="\/ayakkabilar\?kategori=gizli-kategori"/);
  assert.doesNotMatch(homepage,/href="\/urun\/gizli"/);
  const form = { name: 'İlkbahar', slug: 'ilkbahar', brand_id: '1', image_url: '/media/model.jpg', description: 'Beyaz bağcıklı model.', price: '1650,90' };
  const productId = await saveProduct(pool, null, form);
  const publish = status => {
    const row = db.prepare('SELECT * FROM products WHERE id=?').get(productId);
    return saveProduct(pool, productId, { ...form, version: productVersion(row), status });
  };
  await assert.rejects(publish('published'), { status: 422 });
  assert.equal((await fetch(url + '/urun/ilkbahar')).status, 404);
  await saveVariant(pool, productId, { sku: 'SPRING-40', stock: '0', size_label: '40', color: 'Beyaz' }, 1);
  await publish('published');
  const detail = await (await fetch(url + '/urun/ilkbahar')).text();
  assert.match(detail, /Tükendi/);
  const data = JSON.parse(detail.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
  assert.equal(data['@graph'][0].hasVariant[0].offers.availability, 'https://schema.org/OutOfStock');
  assert.match(await (await fetch(url + '/sitemap.xml')).text(), /https:\/\/kaya\.example\/urun\/ilkbahar/);
  assert.match(await (await fetch(url + '/ayakkabilar?numara=42%E2%85%94')).text(), /noindex/);
  await publish('archived');
  assert.equal((await fetch(url + '/urun/ilkbahar')).status, 404);
  assert.doesNotMatch(await (await fetch(url + '/sitemap.xml')).text(), /ilkbahar/);
});

test('marka logosu karttan markayı açar ve üst arama marka seçimini korur', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  db.exec(`
    INSERT INTO brands (id,name,logo_url) VALUES (2,'Vans','/brand/catalog/vans.svg'),(3,'adidas','/brand/catalog/adidas.svg');
    INSERT INTO products (id,brand_id,name,slug,description,image_url,price,status) VALUES
      (3,2,'Canvas Model','vans-model','','/media/vans.jpg',2000,'published');
  `);
  const url = await serveCatalog(t, pool);
  const home = await (await fetch(url + '/')).text();
  assert.match(home,/href="\/ayakkabilar\?marka=Vans"[^]*?src="\/brand\/catalog\/vans\.svg"/);
  const directory = await (await fetch(url + '/markalar')).text();
  assert.match(directory,/src="\/brand\/catalog\/adidas\.svg"/);
  const branded = await (await fetch(url + '/ayakkabilar?marka=Vans&q=Model')).text();
  assert.match(branded,/<h1>Vans<\/h1>/);
  assert.match(branded,/<form class="shop-search"[^]*?name="marka" value="Vans"[^]*?<\/form>/);
  assert.match(branded,/href="\/urun\/vans-model"/);
  assert.doesNotMatch(branded,/href="\/urun\/model"/);
  const empty = await (await fetch(url + '/ayakkabilar?marka=adidas')).text();
  assert.match(empty,/Bu markada henüz ayakkabı yok/);
});

test('mağaza sahibi marka oluştururken veya sonradan logo atayabilir ve kaldırabilir', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const url = await serveCatalog(t, pool, { id: 1, role: 'owner' });
  const post = (path, values) => fetch(url + path, { method:'POST', body:new URLSearchParams(values), redirect:'manual' });
  const created = await post('/yonetim/markalar', { name:'Vans', image_url:'/brand/catalog/vans.svg' });
  assert.equal(created.status,303);
  const brand = db.prepare('SELECT * FROM brands WHERE name = ?').get('Vans');
  assert.equal(brand.logo_url,'/brand/catalog/vans.svg');
  const edit = '/yonetim/markalar/' + brand.id + '/logo';
  const invalid = await post(edit,{ image_url:'javascript:alert(1)' });
  assert.equal(invalid.status,422);
  assert.equal(db.prepare('SELECT logo_url FROM brands WHERE id = ?').get(brand.id).logo_url,brand.logo_url);
  const tooLong = await post(edit,{image_url:'https://example.test/'+'ç'.repeat(400)+'.png'});
  assert.equal(tooLong.status,422);
  assert.equal(db.prepare('SELECT logo_url FROM brands WHERE id = ?').get(brand.id).logo_url,brand.logo_url);
  assert.equal((await post(edit,{ image_url:'/media/yeni-logo.png' })).status,303);
  assert.equal(db.prepare('SELECT logo_url FROM brands WHERE id = ?').get(brand.id).logo_url,'/media/yeni-logo.png');
  assert.equal((await post(edit,{ image_url:'' })).status,303);
  assert.equal(db.prepare('SELECT logo_url FROM brands WHERE id = ?').get(brand.id).logo_url,null);
});

test('ürün detayında fotoğraflar sıralı ve stoktaki numaralar tek sepet formunda', async t => {
  const { db,pool }=fixture();
  t.after(()=>db.close());
  db.exec(`INSERT INTO product_images VALUES
    (1,1,'/media/detay.jpg','Taban detayı','Mavi',20),
    (2,1,'/media/on.jpg','Ön görünüm',NULL,10),
    (3,2,'/media/taslak.jpg','Taslak',NULL,0)`);
  const url=await serveCatalog(t,pool);
  const html=await (await fetch(url+'/urun/model')).text();
  assert.match(html,/data-pdp-stage/);
  assert.ok(html.indexOf('href="/media/on.jpg"')<html.indexOf('href="/media/detay.jpg"'));
  assert.match(html,/href="\/media\/detay.jpg"[^>]*data-photo-color="Mavi"/);
  assert.doesNotMatch(html,/\/media\/taslak.jpg/);
  assert.equal([...html.matchAll(/action="\/sepet\/ekle"/g)].length,1);
  assert.match(html,/id="sku-1"[^]*?name="variant_id" value="1" disabled/);
  assert.match(html,/name="variant_id" value="3" required/);
});

test('ürün SEO alanları panelden kaydedilir ve boşaltılınca ürün bilgilerine dönülür', async t => {
  const { db,pool } = fixture();
  t.after(() => db.close());
  const url = await serveCatalog(t,pool,{id:1,role:'owner'});
  const editor = '/yonetim/urunler/1';
  const editorHtml = async () => (await fetch(url+editor)).text();
  const productHtml = async () => (await fetch(url+'/urun/model')).text();
  const versionIn = html => html.match(/action="\/yonetim\/urunler\/1\/seo[^>]*>[\s\S]*?name="version" value="([a-f0-9]{64})"/)?.[1];
  const post = data => fetch(url+editor+'/seo',{method:'POST',body:new URLSearchParams(data),redirect:'manual'});
  const version = versionIn(await editorHtml());
  assert.ok(version);
  const response = await post({version,seo_title:'  Paylaşım & arama  ',seo_description:'Özel açıklama',seo_image_url:'/media/paylasim.jpg'});
  assert.equal(response.status,303);
  assert.equal(response.headers.get('location'),editor+'?kaydedildi=seo#urun-seo');
  assert.match(await (await fetch(url+response.headers.get('location'))).text(),/role="status">SEO bilgileri kaydedildi/);

  const html = await productHtml();
  assert.match(html,/<title>Paylaşım &amp; arama<\/title>/);
  assert.match(html,/<meta name="description" content="Özel açıklama">/);
  assert.match(html,/<meta property="og:title" content="Paylaşım &amp; arama">/);
  assert.match(html,/<meta property="og:description" content="Özel açıklama">/);
  assert.match(html,/<meta property="og:image" content="https:\/\/kaya\.example\/media\/paylasim\.jpg">/);
  assert.match(html,/<meta property="og:type" content="product">/);
  assert.match(html,/<meta property="og:url" content="https:\/\/kaya\.example\/urun\/model">/);
  assert.match(html,/<meta name="twitter:title" content="Paylaşım &amp; arama">/);
  assert.match(html,/<meta name="twitter:description" content="Özel açıklama">/);
  assert.match(html,/<meta name="twitter:image" content="https:\/\/kaya\.example\/media\/paylasim\.jpg">/);
  assert.match(html,/<link rel="canonical" href="https:\/\/kaya\.example\/urun\/model">/);
  assert.match(html,/<h1[^>]*>Model<\/h1>/);
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1])['@graph'];
  assert.equal(graph[0].description,'Model açıklaması');
  assert.doesNotMatch(JSON.stringify(graph),/Paylaşım|Özel açıklama|paylasim\.jpg/);

  assert.equal((await post({version:versionIn(await editorHtml()),seo_title:' ',seo_description:'',seo_image_url:''})).status,303);
  assert.deepEqual({...db.prepare('SELECT seo_title,seo_description,seo_image_url FROM products WHERE id=1').get()},
    {seo_title:null,seo_description:null,seo_image_url:null});
  const reverted = await productHtml();
  assert.match(reverted,/<title>Test marka Model · Kaya Sneakers<\/title>/);
  assert.match(reverted,/<meta name="description" content="Model açıklaması">/);
  assert.match(reverted,/<meta property="og:image" content="https:\/\/kaya\.example\/media\/model\.jpg">/);
});

test('ürün SEO doğrulaması taslağı gösterir ve başka formdaki ürün kaydı SEO alanlarını korur', async t => {
  const { db,pool } = fixture();
  t.after(() => db.close());
  const { productVersion } = require('../src/catalog-data');
  const url = await serveCatalog(t,pool,{id:1,role:'owner'});
  const editor = '/yonetim/urunler/1';
  const post = (suffix,data) => fetch(url+editor+suffix,{method:'POST',body:new URLSearchParams(data),redirect:'manual'});
  const row = () => db.prepare('SELECT * FROM products WHERE id=1').get();
  const before = row();
  const form = await (await fetch(url+editor)).text();
  const version = form.match(/action="\/yonetim\/urunler\/1\/seo[^>]*>[\s\S]*?name="version" value="([a-f0-9]{64})"/)?.[1];
  assert.ok(version);
  const data = {version,seo_title:'Yeni SEO',seo_description:'Açıklama',seo_image_url:''};
  for (const invalid of [{seo_title:'x'.repeat(121)},{seo_description:'a'.repeat(321)},{seo_image_url:'javascript:alert(1)'}]) {
    const response = await post('/seo',{...data,...invalid});
    assert.equal(response.status,422);
    const html = await response.text();
    assert.match(html,/<section[^>]*id="urun-seo"[^>]*>[\s\S]*?role="alert"/);
    assert.match(html,/name="seo_description"[^>]*>Açıklama|name="seo_title"[^>]*value="Yeni SEO"/);
    assert.equal(row().seo_title,null);
  }
  assert.equal((await post('/seo',data)).status,303);
  assert.equal((await post('/seo',{...data,seo_title:'Eski form'})).status,409);
  const updated = await post('',{brand_id:String(before.brand_id), name:'Model güncellendi', slug:before.slug,
    description:before.description, image_url:before.image_url, price:String(before.price), status:before.status, version:productVersion(before)});
  assert.equal(updated.status,303);
  assert.equal(row().name,'Model güncellendi');
  assert.equal(row().seo_title,'Yeni SEO');
});

test('mağaza sahibi galeri fotoğrafını ekler, düzenler ve kaldırır', async t => {
  const {db,pool}=fixture();
  t.after(()=>db.close());
  const url=await serveCatalog(t,pool,{id:1,role:'owner'});
  const post=(route,data)=>fetch(url+route,{method:'POST',body:new URLSearchParams(data),redirect:'manual'});
  const route='/yonetim/urunler/1/fotograflar';
  assert.equal((await post(route,{image_url:'/media/yan.jpg',alt_text:'Yan açı',color:'Beyaz',sort_order:'2'})).status,303);
  const row=db.prepare('SELECT * FROM product_images').get();
  assert.deepEqual({...row},{id:1,product_id:1,image_url:'/media/yan.jpg',alt_text:'Yan açı',color:'Beyaz',sort_order:2});
  assert.equal((await post('/yonetim/urunler/2/fotograflar',{image_id:'1',action:'remove'})).status,404);
  assert.equal((await post(route,{image_id:'1',image_url:'/media/yakin.jpg',alt_text:'Yakın plan',sort_order:'1'})).status,303);
  assert.equal(db.prepare('SELECT image_url FROM product_images').get().image_url,'/media/yakin.jpg');
  assert.equal((await post(route,{image_id:'1',action:'remove'})).status,303);
  assert.equal(db.prepare('SELECT * FROM product_images').get(),undefined);
});

test('katalogda numara filtresini kaldırmak diğer numarayı ve sıralamayı korur', async t => {
  const { db, pool } = fixture();
  t.after(() => db.close());
  const url = await serveCatalog(t, pool);
  const response = await fetch(url + '/ayakkabilar?numara=40&numara=42%E2%85%94&sirala=artan');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<aside\b[^>]*aria-label="Ayakkabı filtreleri"/);
  assert.match(html, /<dialog\b[^>]*aria-labelledby="catalog-dialog-title"/);
  assert.match(html, /id="catalog-dialog-title"[^]*? Ayakkabı filtreleri<\/strong>/);
  const removalLinks = [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*aria-label="Numara · (40|42⅔) filtresini kaldır"/g)];
  assert.equal(removalLinks.length, 2);

  const remainingByRemoved = new Map(removalLinks.map(([, href, removed]) => {
    const link = new URL(href.replaceAll('&amp;', '&'), url);
    assert.equal(link.pathname, '/ayakkabilar');
    assert.deepEqual(link.searchParams.getAll('sirala'), ['artan']);
    return [removed, link.searchParams.getAll('numara')];
  }));
  assert.deepEqual(remainingByRemoved, new Map([['40', ['42⅔']], ['42⅔', ['40']]]));
});
