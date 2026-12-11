'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.function('UTC_TIMESTAMP', { varargs: true }, () => '2026-12-08 12:00:00');
  db.function('TIMESTAMPDIFF',(_unit,start,end)=>end===null ? null : (Date.parse(end+'Z')-Date.parse(start+'Z'))/1000);
  db.function('TIMESTAMPADD', (unit, interval, value) => {
    assert.ok(['DAY','MINUTE'].includes(unit));
    const multiplier=unit==='DAY' ? 86400000 : 60000;
    return new Date(Date.parse(value.replace(' ', 'T') + 'Z') + interval * multiplier).toISOString().slice(0,19).replace('T',' ');
  });
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, email TEXT, name TEXT, role TEXT, google_subject TEXT, email_verified_at TEXT, password_hash TEXT, email_otp_enabled INTEGER DEFAULT 0);
    CREATE TABLE sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER, csrf_token TEXT, expires_at TEXT, device_label TEXT, last_seen_at TEXT);
    CREATE TABLE brands(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE categories(id INTEGER PRIMARY KEY, name TEXT, slug TEXT);
    CREATE TABLE products(id INTEGER PRIMARY KEY, brand_id INTEGER, category_id INTEGER, name TEXT, slug TEXT COLLATE NOCASE,
      description TEXT, price NUMERIC, image_url TEXT, status TEXT);
    CREATE TABLE product_images(id INTEGER PRIMARY KEY, product_id INTEGER, image_url TEXT, alt_text TEXT, color TEXT, sort_order INTEGER);
    CREATE TABLE product_reviews(id INTEGER PRIMARY KEY,product_id INTEGER,user_id INTEGER,rating INTEGER,fit TEXT,body TEXT,
      created_at TEXT,hidden_at TEXT,moderation_status TEXT DEFAULT 'not_required',rejection_reason TEXT,review_version INTEGER DEFAULT 0);
    CREATE TABLE product_review_photos(review_id INTEGER PRIMARY KEY,content_type TEXT,image_data BLOB);
    CREATE TABLE orders(id INTEGER PRIMARY KEY,user_id INTEGER,payment_status TEXT,fulfillment_status TEXT);
    CREATE TABLE order_items(order_id INTEGER,variant_id INTEGER,product_id INTEGER);
    CREATE TABLE payment_attempts(reference TEXT,order_id INTEGER);
    CREATE TABLE payment_items(reference TEXT,product_id INTEGER);
    CREATE TABLE variants(id INTEGER PRIMARY KEY, product_id INTEGER, sku TEXT, color TEXT, size_label TEXT, stock INTEGER);
    CREATE TABLE stock_alerts(variant_id INTEGER, user_id INTEGER, status TEXT, wanted_color TEXT, wanted_size TEXT);
    CREATE TABLE stock_reservations(cart_id INTEGER, variant_id INTEGER, quantity INTEGER, expires_at TEXT);
    CREATE TABLE carts(id INTEGER PRIMARY KEY, owner_key TEXT NOT NULL UNIQUE);
    CREATE TABLE customer_favorites(user_id INTEGER REFERENCES users(id), product_id INTEGER REFERENCES products(id),
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,product_id));
    CREATE TABLE guest_favorites(cart_id INTEGER REFERENCES carts(id) ON DELETE CASCADE, product_id INTEGER REFERENCES products(id),
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(cart_id,product_id));
    INSERT INTO users(id,email,name,role) VALUES(1,'kaya@example.org','Kaya','customer'),(2,'deniz@example.org','Deniz','customer');
    INSERT INTO brands VALUES(1,'Kaya');
    INSERT INTO products VALUES (1,1,NULL,'Model','model','Model açıklaması',1200,'/media/model.webp','published'),
      (2,1,NULL,'Taslak','taslak','Taslak açıklaması',900,NULL,'draft');
  `);
  const pool = {
    async execute(sql, params = []) {
      sql = sql.replace(/ FOR UPDATE$/, '')
        .replace(/\bBINARY ([\w.]+)/g, '$1 COLLATE BINARY')
        .replace('ON DUPLICATE KEY UPDATE id=id', 'ON CONFLICT(owner_key) DO NOTHING')
        .replace(/TIMESTAMPADD\((DAY|MINUTE),/g, "TIMESTAMPADD('$1',")
        .replace(/TIMESTAMPDIFF\(SECOND,/g,"TIMESTAMPDIFF('SECOND',")
        .replace(/DELETE FROM guest_favorites WHERE (.*) ORDER BY created_at LIMIT 32/,
          'DELETE FROM guest_favorites WHERE rowid IN (SELECT rowid FROM guest_favorites WHERE $1 ORDER BY created_at LIMIT 32)');
      const statement = db.prepare(sql);
      if (/^\s*SELECT/i.test(sql)) return [statement.all(...params)];
      try {
        return [{ affectedRows: statement.run(...params).changes }];
      } catch (error) {
        if (error.errcode === 1555) error.code = 'ER_DUP_ENTRY';
        throw error;
      }
    },
    async getConnection() {
      return {
        execute: pool.execute,
        async query(sql) { assert.equal(sql, 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED'); },
        async beginTransaction() { db.exec('BEGIN'); },
        async commit() { db.exec('COMMIT'); },
        async rollback() { db.exec('ROLLBACK'); },
        release() {}
      };
    }
  };
  return { db, pool };
}

async function listen(t, pool) {
  const express = require('express');
  const { createAuth } = require('../src/auth');
  const { createCatalog } = require('../src/catalog');
  const config = { production: false, siteUrl: 'http://localhost' };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(createAuth({ pool, config }));
  app.use(createCatalog({ pool, config }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('favoriler kullanıcıya aittir ve yayındaki ürünleri istikrarlı biçimde sayfalar', async t => {
  const { db, pool } = fixture(t);
  const { favoriteCount, readFavorites, setFavorite, isFavorite } = require('../src/favorites');
  db.exec(`WITH RECURSIVE ids(id) AS (VALUES(3) UNION ALL SELECT id+1 FROM ids WHERE id < 14)
    INSERT INTO products SELECT id,1,NULL,'Model '||id,'model-'||id,'Açıklama',1100,NULL,'published' FROM ids;
    INSERT INTO customer_favorites (user_id,product_id,created_at)
      SELECT 1,id,'2026-12-08 09:00:00' FROM products WHERE status='published';
    INSERT INTO customer_favorites (user_id,product_id,created_at) VALUES (2,1,'2026-12-07 09:00:00');`);
  assert.equal(await favoriteCount(pool, 1), 13);
  assert.equal(await favoriteCount(pool, 2), 1);
  const first = await readFavorites(pool, 1, 1);
  assert.equal(first.more, true);
  assert.deepEqual(first.items.map(row => row.id), [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  const second = await readFavorites(pool, 1, 2);
  assert.equal(second.more, false);
  assert.deepEqual(second.items.map(row => ({ ...row })), [{ id: 1, name: 'Model', brand_name: 'Kaya', slug: 'model', price: 1200, image_url: '/media/model.webp' }]);
  db.exec("UPDATE products SET status='archived' WHERE id=1");
  assert.equal(await isFavorite(pool, 2, 1), false);
  assert.equal(await favoriteCount(pool, 2), 0);
  assert.deepEqual(await readFavorites(pool, 2, 1), { items: [], more: false });
  assert.equal(await setFavorite(pool, 2, 1, false), true);
  assert.equal(await setFavorite(pool, 2, 2, true), false);
  db.exec("UPDATE products SET status='published' WHERE id=1");
  assert.equal(await isFavorite(pool, 2, 1), false);
  assert.equal(await isFavorite(pool, 1, 1), true);
});

test('ürün favorisi oturumu ve geçerli formu kullanır, tekrar gönderimde değişmez', async t => {
  const { db, pool } = fixture(t);
  const base = await listen(t, pool);
  const path = '/urun/model';
  const browserSession = 'a'.repeat(64);
  const csrf = 'b'.repeat(64);
  db.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,?)')
    .run(createHash('sha256').update(browserSession).digest('hex'), 1, csrf, '2026-12-09 12:00:00');
  const sessionCookie = 'kaya-session=' + browserSession;
  const get = cookie => fetch(base + path, { headers: cookie ? { cookie } : {} });
  const post = (cookie, fields, url = path + '/favori') => fetch(base + url, { method: 'POST',
    headers: { cookie }, body: new URLSearchParams(fields), redirect: 'manual' });
  const before = await get(sessionCookie);
  assert.match(before.headers.get('cache-control'), /private, no-store/);
  const form = (await before.text()).match(/<form class="pdp-favorite-form"[^]*?<\/form>/)[0];
  assert.match(form, /action="\/urun\/model\/favori"/);
  assert.match(form, new RegExp(`name="_csrf" value="${csrf}"`));
  assert.match(form, /name="action" value="add"/);
  assert.equal((await post(sessionCookie, { action: 'add' })).status, 403);
  assert.equal((await post(sessionCookie, { _csrf: csrf, action: 'toggle' })).status, 422);
  assert.equal((await post(sessionCookie, { _csrf: csrf, action: 'add' }, '/urun/taslak/favori')).status, 404);
  for (const url of [path + '/favori', '/urun/MODEL/favori']) {
    const added = await post(sessionCookie, { _csrf: csrf, action: 'add', user_id: '2', next: 'https://example.org' }, url);
    assert.equal(added.status, 303);
    assert.equal(added.headers.get('location'), path);
  }
  assert.deepEqual(db.prepare('SELECT user_id,product_id FROM customer_favorites').all().map(row => ({ ...row })), [{ user_id: 1, product_id: 1 }]);
  assert.match(await (await get(sessionCookie)).text(), /name="action" value="remove"[^]*?Favorilerden çıkar/);
  assert.doesNotMatch(await (await get()).text(), /Favorilerden çıkar/);
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await post(sessionCookie, { _csrf: csrf, action: 'remove' })).status, 303);
  }
  assert.match(await (await get(sessionCookie)).text(), /name="action" value="add"/);
});

test('misafir ürün favorisini sepet çereziyle ekler ve kaldırır', async t => {
  const { db, pool } = fixture(t);
  const url = await listen(t, pool) + '/urun/model';
  const guest = await fetch(url);
  assert.match(guest.headers.get('cache-control'), /private, no-store/);
  const form = (await guest.text()).match(/<form class="pdp-favorite-form"[^]*?<\/form>/)?.[0] || '';
  assert.match(form, /action="\/urun\/model\/favori"/);
  assert.match(form, /name="action" value="add"[^]*?Favorilere ekle/);
  const cookies = guest.headers.getSetCookie().map(value => value.split(';')[0]);
  assert.ok(cookies.some(value => value.startsWith('kaya-cart=')));
  const token = cookies.find(value => value.startsWith('kaya-form=')).split('=')[1];
  const cookie = cookies.join('; ');
  const post = (action, csrf = token) => fetch(url + '/favori', { method: 'POST', redirect: 'manual',
    headers: { cookie }, body: new URLSearchParams({ _csrf: csrf, action }) });
  assert.equal((await post('add', '')).status, 403);
  for (let attempt = 0; attempt < 2; attempt++) {
    const saved = await post('add');
    assert.equal(saved.status, 303);
    assert.equal(saved.headers.get('location'), '/urun/model');
    assert.ok(!saved.headers.getSetCookie().some(value => value.startsWith('kaya-cart=')));
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM guest_favorites').get().total, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM customer_favorites').get().total, 0);
  const saved = await fetch(url, { headers: { cookie } });
  assert.match(saved.headers.get('cache-control'), /private, no-store/);
  assert.match(await saved.text(), /name="action" value="remove"[^]*?Favorilerden çıkar/);
  assert.doesNotMatch(await (await fetch(url)).text(), /Favorilerden çıkar/);
  db.exec("UPDATE guest_favorites SET created_at='2000-01-01 00:00:00'");
  assert.doesNotMatch(await (await fetch(url, { headers: { cookie } })).text(), /Favorilerden çıkar/);
  assert.equal((await post('add')).status, 303);
  assert.match(await (await fetch(url, { headers: { cookie } })).text(), /Favorilerden çıkar/);
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await post('remove')).status, 303);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM guest_favorites').get().total, 0);
  assert.match(await (await fetch(url, { headers: { cookie } })).text(), /name="action" value="add"/);
});
