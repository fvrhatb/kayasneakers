'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { orderFilters, orderSearchParams, readAdminOrders } = require('../src/admin-order-data');

test('sipariş ölçütleri URL içinde korunur ve ilk sayfa için sayfa numarası eklenmez', () => {
  const filters = orderFilters({ q: '  Kaya & Oğlu + %  ', odeme: 'paid', gonderi: 'preparing', sayfa: '2' });
  assert.deepEqual(filters, { q: 'Kaya & Oğlu + %', payment: 'paid', shipping: 'preparing', page: 2 });
  assert.equal(orderSearchParams(filters).toString(), 'q=Kaya+%26+O%C4%9Flu+%2B+%25&odeme=paid&gonderi=preparing&sayfa=2');
  assert.equal(orderSearchParams(orderFilters({})).toString(), '');
});

test('sipariş araması ölçütleri sınırlar ve geçersiz sayfayı reddeder', () => {
  assert.deepEqual(orderFilters({ q: 'x'.repeat(151), odeme: 'review', gonderi: 'constructor' }),
    { q: 'x'.repeat(150), payment: '', shipping: '', page: 1 });
  assert.deepEqual(orderFilters({ q: ['a', 'b'], odeme: ['paid', 'failed'], gonderi: 'cancelled' }),
    { q: '', payment: '', shipping: 'cancelled', page: 1 });
  assert.throws(() => orderFilters({ sayfa: '0' }), { status: 404 });
});

test('sipariş okumaları arama işaretlerini olduğu gibi eşleştirir ve 30 kayıttan sonra sonraki sayfayı bildirir', async () => {
  const rows = Array.from({ length: 31 }, (_, index) => ({
    reference: String(62 - index), payment_status: 'paid', fulfillment_status: 'shipped',
    total: '100.00', currency: 'TRY', created_epoch: 1770000000, customer_email: 'guest@example.test',
    customer_name: null, shipping_carrier: 'Örnek kargo', tracking_code: 'Çağ!%_'
  }));
  const pool = { async execute(sql, params) {
    assert.match(sql, /LEFT JOIN users u ON u\.id\s*=\s*o\.user_id/i);
    assert.match(sql, /\(CONVERT\(LOWER\(o\.reference\) USING utf8mb4\) COLLATE utf8mb4_bin LIKE \? ESCAPE '!'\s+OR o\.customer_email LIKE \? ESCAPE '!'\s+OR u\.name LIKE \? ESCAPE '!'\s+OR o\.tracking_code LIKE \? ESCAPE '!'\)/i);
    assert.match(sql, /AND o\.payment_status\s*=\s*\?\s+AND o\.fulfillment_status\s*=\s*\?/i);
    assert.match(sql, /ORDER BY o\.id DESC LIMIT 31 OFFSET 30/i);
    assert.deepEqual(params, ['%çağ!!!%!_%', '%Çağ!!!%!_%', '%Çağ!!!%!_%', '%Çağ!!!%!_%', 'paid', 'shipped']);
    return [rows];
  } };
  const result = await readAdminOrders(pool, orderFilters({ q: 'Çağ!%_', odeme: 'paid', gonderi: 'shipped', sayfa: '2' }));
  assert.deepEqual(result, { rows: rows.slice(0, 30), more: true });
});

test('sipariş aramasının boş bir sayfası için sonraki sayfa bağlantısı oluşmaz', async () => {
  const pool = { async execute(sql, params) {
    assert.doesNotMatch(sql, /\bWHERE\b/i);
    assert.deepEqual(params, []);
    return [[]];
  } };
  assert.deepEqual(await readAdminOrders(pool, orderFilters({})), { rows: [], more: false });
});
