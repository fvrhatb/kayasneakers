'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const databaseDir = path.join(__dirname, '../database');
const migrationDir = path.join(databaseDir, 'migrations');
const readSchema = () => fs.readFileSync(path.join(databaseDir, 'schema.sql'), 'utf8');
const migrations = () => fs.readdirSync(migrationDir).filter(name => /^\d{3}_.*\.sql$/.test(name)).sort();
const readMigration = name => fs.readFileSync(path.join(migrationDir, name), 'utf8');

test('release SQL is self-contained and only seeds schema versions', () => {
  const schema = readSchema();
  const files = migrations();
  assert.ok(files.includes('006_catalog_categories.sql'));
  assert.ok(files.includes('007_brand_logos.sql'));
  assert.ok(files.includes('008_product_gallery.sql'));
  assert.ok(files.includes('016_seo_shop_pages.sql'));
  assert.ok(files.includes('017_coupons.sql'));
  assert.ok(files.includes('018_coupon_usage_limits.sql'));
  assert.ok(files.includes('019_coupon_catalog_scope.sql'));
  assert.ok(files.includes('020_coupon_product_scope.sql'));
  assert.ok(files.includes('021_automatic_campaigns.sql'));
  assert.ok(files.includes('022_quantity_campaigns.sql'));
  assert.ok(files.includes('023_campaign_free_quantities.sql'));
  assert.ok(files.includes('024_report_indexes.sql'));
  assert.ok(files.includes('025_stock_alerts.sql'));
  assert.ok(files.includes('026_email_verification.sql'));
  assert.ok(files.includes('027_password_reset.sql'));
  assert.ok(files.includes('028_email_change.sql'));
  assert.ok(files.includes('029_session_activity.sql'));
  assert.ok(files.includes('030_login_alerts.sql'));
  assert.ok(files.includes('031_unrecognized_login.sql'));
  assert.ok(files.includes('032_email_otp.sql'));
  assert.ok(files.includes('033_customer_notes.sql'));
  assert.ok(files.includes('034_customer_note_actions.sql'));
  assert.ok(files.includes('035_payment_rejection_reason.sql'));
  assert.ok(files.includes('036_test_payment_rejection_mail.sql'));
  assert.ok(files.includes('037_customer_note_pins.sql'));
  assert.ok(files.includes('038_management_activity.sql'));
  assert.ok(files.includes('039_stock_movement_identity.sql'));
  assert.ok(files.includes('040_product_reviews.sql'));
  assert.ok(files.includes('041_product_review_photos.sql'));
  assert.ok(files.includes('042_product_review_moderation.sql'));
  assert.ok(files.includes('043_product_review_rejection_reason.sql'));
  assert.ok(files.includes('044_product_review_rejection_mail.sql'));
  assert.ok(files.includes('045_catalog_cache_revision.sql'));
  assert.ok(files.includes('046_catalog_cache_activity.sql'));
  assert.ok(files.includes('047_catalog_cache_stats.sql'));
  assert.ok(files.includes('048_catalog_cache_history.sql'));
  assert.ok(files.includes('049_staff_roles.sql'));
  for (const sql of [schema, ...files.map(readMigration)]) {
    assert.doesNotMatch(sql, /\b(?:CREATE\s+(?:DATABASE|USER)|USE\s+\w+|DEFINER\s*=|DROP\s+(?:DATABASE|TABLE)|TRUNCATE|LOAD\s+DATA|REPLACE\s+INTO)\b/i);
    for (const match of sql.matchAll(/\bINSERT\s+INTO\s+`?(\w+)/gi)) {
      assert.equal(match[1], 'schema_migrations');
    }
  }
});

// An explicitly enabled local DB test creates its own randomly named databases.
test('clean import and incremental installation yield the same empty schema', {
  skip: process.env.KAYA_SCHEMA_TEST_PORT ? false : 'set KAYA_SCHEMA_TEST_PORT to enable a local database run'
}, async (t) => {
  const mysql = require('mysql2/promise');
  const connection = await mysql.createConnection({
    host: '127.0.0.1',
    port: Number(process.env.KAYA_SCHEMA_TEST_PORT),
    user: process.env.KAYA_SCHEMA_TEST_USER,
    password: process.env.KAYA_SCHEMA_TEST_PASSWORD,
    multipleStatements: true
  });
  const suffix = randomBytes(8).toString('hex');
  const fresh = 'kaya_test_fresh_' + suffix;
  const upgraded = 'kaya_test_upgrade_' + suffix;
  const legacy = 'kaya_test_legacy_' + suffix;
  const created = [];
  t.after(async () => {
    try {
      for (const name of created) await connection.query('DROP DATABASE ??', [name]);
    } finally {
      await connection.end();
    }
  });
  for (const dbName of [fresh, upgraded, legacy]) {
    await connection.query('CREATE DATABASE ??', [dbName]);
    created.push(dbName);
  }
  await connection.query('USE ??', [fresh]);
  await connection.query(readSchema());
  const expected = await inspectInstallation(connection);
  await connection.query('USE ??', [upgraded]);
  const files = migrations();
  for (const file of files) await connection.query(readMigration(file));
  assert.deepEqual(await inspectInstallation(connection), expected);
  const [versions] = await connection.query('SELECT version FROM schema_migrations ORDER BY version');
  assert.deepEqual(versions.map(row => row.version), files.map(file => file.slice(0, -4)));
  await connection.query("INSERT INTO brands (name) VALUES ('Migration test')");
  // An operator checks the ledger and imports only pending files on an existing store.
  const applied = new Set(versions.map(row => row.version));
  for (const file of files) {
    if (!applied.has(file.slice(0, -4))) await connection.query(readMigration(file));
  }
  const [brands] = await connection.query('SELECT name FROM brands');
  assert.deepEqual(brands.map(row => row.name), ['Migration test']);
  await connection.query('USE ??',[legacy]);
  await connection.query(readMigration('001_initial.sql'));
  await connection.query("INSERT INTO brands(name) VALUES ('Mevcut marka')");
  await connection.query("INSERT INTO products(brand_id,name,slug,description,price,status) VALUES(1,'Mevcut model','mevcut','Eski katalog',19.90,'published')");
  await connection.query("INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES(1,'K-42','Krem','42',5)");
  await connection.query("INSERT INTO users(email,name,password_hash,role) VALUES ('owner@example.test','Owner','test-only','owner')");
  const legacySessionToken='d'.repeat(64);
  await connection.execute(`INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at)
    VALUES (?,1,?,UTC_TIMESTAMP()+INTERVAL 1 DAY)`,[legacySessionToken,'c'.repeat(64)]);
  await connection.query("INSERT INTO stock_movements(variant_id,user_id,stock_before,stock_after,reason) VALUES(1,1,1,5,'Count')");
  await connection.query(readMigration('002_cart_reservations.sql'));
  await connection.query("INSERT INTO carts(owner_key) VALUES ('u:1')");
  await connection.query('INSERT INTO cart_items(cart_id,variant_id,quantity) VALUES(1,1,2)');
  await connection.query('INSERT INTO stock_reservations(cart_id,variant_id,quantity,expires_at) VALUES(1,1,2,DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 15 MINUTE))');
  await connection.query(readMigration('003_payments_orders.sql'));
  const previousRef = 'f'.repeat(32);
  await connection.execute(`INSERT INTO orders(reference,user_id,customer_email,shipping_address,billing_address,subtotal,total,payment_status,fulfillment_status)
    VALUES (?,1,'owner@example.test','Teslimat','Fatura',19.90,19.90,'paid','shipped')`,[previousRef]);
  await connection.execute(`INSERT INTO order_items(order_id,variant_id,product_name,sku,color,size_label,unit_price,quantity)
    VALUES (1,1,'Mevcut model','K-42','Krem','42',19.90,1)`);
  const previousPaymentRef = 'e'.repeat(32);
  const legacyCouponRef = 'c'.repeat(32);
  for (const file of files.slice(3)) {
    if (file === '014_shipping_settings.sql') {
      await connection.execute(`INSERT INTO payment_attempts(reference,cart_id,owner_key,user_id,customer_email,shipping_address,
        billing_address,total,currency,reserved_until) VALUES (?,1,'u:1',1,'owner@example.test','Teslimat','Fatura',39.80,'TRY',UTC_TIMESTAMP(6))`,
      [previousPaymentRef]);
    }
    if (file === '018_coupon_usage_limits.sql') {
      await connection.execute(`INSERT INTO coupons(code,kind,value,starts_at,ends_at)
        VALUES ('ESKI10','fixed',10,UTC_TIMESTAMP()-INTERVAL 1 DAY,UTC_TIMESTAMP()+INTERVAL 1 DAY)`);
      await connection.execute(`INSERT INTO payment_attempts(reference,cart_id,owner_key,user_id,customer_email,shipping_address,
        billing_address,total,currency,reserved_until,discount,coupon_code,status,order_id)
        VALUES (?,1,'u:1',1,'owner@example.test','Teslimat','Fatura',19.90,'TRY',UTC_TIMESTAMP(6)+INTERVAL 1 SECOND,10,'ESKI10','paid',1)`,
      [legacyCouponRef]);
    }
    if (file==='034_customer_note_actions.sql') {
      await connection.query("INSERT INTO users(email,name) VALUES ('legacy-customer@example.test','Önceki müşteri')");
      await connection.execute('INSERT INTO customer_notes(customer_id,author_id,body,request_key) VALUES (2,1,?,?)',
        ['Önceki destek notu','e'.repeat(32)]);
    }
    if (file==='036_test_payment_rejection_mail.sql') {
      await connection.query(`INSERT INTO order_emails(order_id,event_key,kind,payload,available_at)
        VALUES (1,'order_confirmed:1','order_confirmed','{}',UTC_TIMESTAMP(6))`);
    }
    if (file==='042_product_review_moderation.sql') {
      await connection.query(`INSERT INTO product_reviews(product_id,user_id,rating,fit,body,hidden_at)
        VALUES (1,1,5,'true','Fotoğraflı',UTC_TIMESTAMP(6)),(1,2,4,'large','Fotoğrafsız',NULL);
        INSERT INTO product_review_photos(review_id,content_type,image_data) VALUES (1,'image/png',X'0001')`);
    }
    await connection.query(readMigration(file));
  }
  const [[kept]] = await connection.query('SELECT v.stock,p.price,b.name FROM variants v JOIN products p ON p.id=v.product_id JOIN brands b ON b.id=p.brand_id WHERE v.sku=?',['K-42']);
  assert.deepEqual({...kept},{stock:5,price:'19.90',name:'Mevcut marka'});
  const [[legacySession]]=await connection.execute(`SELECT token_hash,device_label,last_seen_at FROM sessions
    WHERE user_id=1 AND expires_at>UTC_TIMESTAMP()`);
  assert.deepEqual(legacySession,{token_hash:legacySessionToken,device_label:null,last_seen_at:null});
  const [[legacyNote]]=await connection.query('SELECT customer_id,author_id,body,version,deleted_at,pinned_at FROM customer_notes');
  assert.deepEqual(legacyNote,{customer_id:2,author_id:1,body:'Önceki destek notu',version:0,deleted_at:null,pinned_at:null});
  const [[legacyMail]]=await connection.query('SELECT order_id,payment_reference,kind,status FROM order_emails');
  assert.deepEqual(legacyMail,{order_id:1,payment_reference:null,kind:'order_confirmed',status:'queued'});
  const [legacyReviews]=await connection.query('SELECT body,moderation_status,review_version,hidden_at IS NOT NULL AS hidden FROM product_reviews ORDER BY id');
  assert.deepEqual(legacyReviews,[{body:'Fotoğraflı',moderation_status:'pending',review_version:0,hidden:1},
    {body:'Fotoğrafsız',moderation_status:'not_required',review_version:0,hidden:0}]);
  const [[catalog]] = await connection.query('SELECT category_id,published_at,status,seo_title,seo_description,seo_image_url FROM products WHERE id=1');
  assert.deepEqual({...catalog},{category_id:null,published_at:null,status:'published',seo_title:null,seo_description:null,seo_image_url:null});
  await connection.query("INSERT INTO categories (name,slug) VALUES ('Koşu','kosu')");
  await assert.rejects(connection.query("INSERT INTO categories (name,slug) VALUES ('Yol','kosu')"),{code:'ER_DUP_ENTRY'});
  await assert.rejects(connection.query("INSERT INTO categories (name,slug) VALUES ('Koşu','yol')"),{code:'ER_DUP_ENTRY'});
  await connection.query('UPDATE products SET category_id=1 WHERE id=1');
  await assert.rejects(connection.query('UPDATE products SET category_id=2 WHERE id=1'),{code:'ER_NO_REFERENCED_ROW_2'});
  const [[movement]] = await connection.query('SELECT user_id,order_id,return_request_id,stock_before,stock_after,reason FROM stock_movements');
  assert.deepEqual({...movement},{user_id:1,order_id:null,return_request_id:null,stock_before:1,stock_after:5,reason:'Count'});
  const [[reservation]] = await connection.query(`SELECT c.owner_key,i.quantity AS in_cart,r.quantity AS held
    FROM carts c JOIN cart_items i ON i.cart_id=c.id JOIN stock_reservations r USING(cart_id,variant_id)
    WHERE r.expires_at>UTC_TIMESTAMP(6)`);
  assert.deepEqual({...reservation},{owner_key:'u:1',in_cart:2,held:2});
  const [[keptOrder]] = await connection.execute(`SELECT o.payment_status,o.fulfillment_status,o.total,o.shipping_carrier,o.tracking_code,o.shipped_at,
    o.delivered_at,o.fulfillment_version,i.sku,i.quantity,i.product_id FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.reference=?`,[previousRef]);
  assert.deepEqual({...keptOrder},{payment_status:'paid',fulfillment_status:'shipped',total:'19.90',
    shipping_carrier:null,tracking_code:null,shipped_at:null,delivered_at:null,fulfillment_version:0,sku:'K-42',quantity:1,product_id:1});
  const [[keptPayment]] = await connection.execute('SELECT total,shipping_fee,discount,coupon_code,status,rejection_reason FROM payment_attempts WHERE reference=?',[previousPaymentRef]);
  assert.deepEqual({...keptPayment},{total:'39.80',shipping_fee:'0.00',discount:'0.00',coupon_code:null,status:'pending',rejection_reason:null});
  const [[legacyCoupon]] = await connection.execute(`SELECT a.coupon_id,c.total_usage_limit,c.per_user_usage_limit
    FROM payment_attempts a JOIN coupons c ON c.id=a.coupon_id WHERE a.reference=?`,[legacyCouponRef]);
  assert.deepEqual({...legacyCoupon},{coupon_id:1,total_usage_limit:null,per_user_usage_limit:null});
  for (const table of ['shipping_settings','payment_items','return_requests','return_events','shop_pages']) {
    const [[empty]] = await connection.query('SELECT COUNT(*) AS n FROM ??',[table]);
    assert.equal(empty.n,0);
  }
  await connection.query("INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES(1,'K-43','Krem','43',5)");
  const token = 'a'.repeat(32);
  const submitReturn = `INSERT INTO return_requests
    (order_item_id,kind,quantity,reason,replacement_variant_id,replacement_sku,replacement_size,request_key)
    VALUES (1,'exchange',?,'Numara değişimi',2,'K-43','43',?)`;
  await connection.execute(submitReturn,[1,token]);
  await assert.rejects(connection.execute(submitReturn,[1,token]),{code:'ER_DUP_ENTRY'});
  // MySQL and MariaDB use different error numbers for CHECK violations.
  await assert.rejects(connection.execute(submitReturn,[0,'b'.repeat(32)]),
    error => [3819,4025].includes(error.errno));
  await connection.query("INSERT INTO return_events(return_request_id,actor_id,action,notes) VALUES (1,1,'approved','İncelendi')");
  const [[event]] = await connection.query('SELECT actor_id,action,notes FROM return_events WHERE return_request_id=1');
  assert.deepEqual({...event},{actor_id:1,action:'approved',notes:'İncelendi'});
  await connection.query('DELETE FROM variants WHERE id=2');
  const [[request]] = await connection.query(`SELECT status,version,replacement_variant_id,replacement_sku,replacement_size
    FROM return_requests WHERE order_item_id=1`);
  assert.deepEqual({...request},{status:'requested',version:0,replacement_variant_id:null,replacement_sku:'K-43',replacement_size:'43'});
  const returnMovement = `INSERT INTO stock_movements(variant_id,user_id,return_request_id,stock_before,stock_after,reason)
    VALUES (1,1,1,5,6,'İade')`;
  await connection.query(returnMovement);
  await assert.rejects(connection.query(returnMovement),{code:'ER_DUP_ENTRY'});
  for (const dbName of [fresh, upgraded]) {
    await connection.query('USE ??', [dbName]);
    const addresses = ['sena@cafe.example', 'sena@café.example'];
    for (const email of addresses) {
      await connection.query('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)',
        [email, 'Schema test', 'test-only']);
    }
    for (const email of addresses) {
      const [matching] = await connection.query('SELECT email FROM users WHERE email = ?', [email]);
      assert.deepEqual(matching.map(row => row.email), [email]);
    }
  }
});

async function inspectInstallation(connection) {
  const [tables] = await connection.query('SHOW TABLES');
  const definitions = {};
  for (const table of tables.map(row => Object.values(row)[0]).sort()) {
    const [[entry]] = await connection.query('SHOW CREATE TABLE ??', [table]);
    definitions[table] = entry['Create Table'];
    if (table !== 'schema_migrations') {
      const [[counts]] = await connection.query('SELECT COUNT(*) AS total FROM ??', [table]);
      assert.equal(Number(counts.total), 0, table + ' should start empty');
    }
  }
  return definitions;
}
