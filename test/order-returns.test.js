'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { orderReturns } = require('../src/returns');

const order = {id:12, payment_status:'paid', fulfillment_status:'delivered', currency:'TRY'};
const item = {id:37, product_id:2, original_id:3, product_name:'Kaya Runner', color:'Krem', size_label:'42', remaining:2};
const action = '/hesabim/siparisler/'+'a'.repeat(32)+'/iade';
const token = 'b'.repeat(64);

function returnData({requests = [], items = [], sizes = []} = {}) {
  return {
    async execute(sql, [id]) {
      if (sql.includes('FROM return_requests r JOIN order_items')) {
        assert.equal(id, order.id);
        return [requests];
      }
      if (sql.includes('FROM order_items i LEFT JOIN variants')) {
        assert.equal(id, order.id);
        return [items.map(row => ({...row}))];
      }
      if (sql.includes('FROM variants v JOIN products')) {
        assert.equal(id, item.product_id);
        return [sizes];
      }
      throw new Error('Unexpected SQL: '+sql);
    }
  };
}

test('hesapta teslimat ve ödeme bekleyen siparişler için iade alanı ve durum açıklaması görünür', async () => {
  for (const [overrides, message] of [
    [{fulfillment_status:'shipped'}, /teslim edildikten sonra/],
    [{payment_status:'cancelled'}, /Ödeme tamamlanmadan/]
  ]) {
    const pool = returnData();
    const unavailable = {...order, ...overrides};
    const html = await orderReturns(pool, unavailable, {action, token, account:true});
    assert.match(html, /<section class="checkout-block account-order-returns" id="iadeler" aria-labelledby="iade-basligi">/);
    assert.match(html, /<h2 id="iade-basligi">İade ve değişim<\/h2>/);
    assert.match(html, message);
    assert.doesNotMatch(html, /<form/);
    assert.equal(await orderReturns(pool, unavailable, {action, token}), '');
  }
});

test('hesapta hatalı değişim formu açık kalır ve gönderim alanları ile taslak korunur', async () => {
  const requestKey = 'c'.repeat(32);
  const html = await orderReturns(returnData({items:[item], sizes:[{id:4, size_label:'43', stock:1}, {id:5, size_label:'44', stock:0}]}),
    order, {action, token, account:true, errorMessage:'Adedi kontrol edin <1>.',
      draft:{item_id:'37', kind:'exchange', request_key:requestKey, replacement_variant_id:'4', quantity:'2', reason:'42 < dar'}});
  const forms = [...html.matchAll(/<details\b[^>]*>([\s\S]*?)<\/details>/g)].map(match => match[0]);
  assert.equal(forms.length, 2);
  const [refund, exchange] = forms;
  for (const form of forms) {
    assert.match(form, new RegExp(`method="post" action="${action}"`));
    assert.match(form, new RegExp(`name="_csrf" value="${token}"`));
    assert.match(form, /name="item_id" value="37"/);
  }
  assert.match(refund, /name="kind" value="refund"/);
  assert.doesNotMatch(refund, /<details[^>]*\bopen\b/);
  assert.match(exchange, /<details[^>]*\bopen\b/);
  assert.match(exchange, /name="kind" value="exchange"/);
  assert.match(exchange, new RegExp(`name="request_key" value="${requestKey}"`));
  assert.match(exchange, /name="replacement_variant_id"[^>]*>[\s\S]*?<option value="4" selected>/);
  assert.doesNotMatch(exchange, /<option value="5"/);
  assert.match(exchange, /name="quantity"[^>]*max="1"[^>]*value="2"/);
  assert.match(exchange, /name="reason"[^>]*>42 &lt; dar<\/textarea>/);
  assert.match(html, /role="alert">Adedi kontrol edin &lt;1&gt;\.<\/p>/);
});

test('hesapta eski taleplerin durumu, iade tutarı ve yeni gönderisi görünür', async () => {
  const requests = [
    {...item, id:2, kind:'exchange', status:'completed', quantity:1, reason:'Dar', replacement_size:'43',
      shipping_carrier:'Kaya Kargo', tracking_code:'X-43', created_epoch:1796745600},
    {...item, id:1, kind:'refund', status:'completed', quantity:1, reason:'Uymadı', refund_amount:'30.50',
      created_epoch:1796745600}
  ];
  const html = await orderReturns(returnData({requests, items:[{...item, remaining:0}]}), order, {action, token, account:true, saved:true});
  assert.match(html, /role="status">Talebiniz alındı/);
  assert.match(html, /Numara değişimi[\s\S]+Tamamlandı[\s\S]+İstenen numara<\/dt><dd>43/);
  assert.match(html, /Değişim kargo firması<\/dt><dd>Kaya Kargo[\s\S]+Değişim takip kodu<\/dt><dd>X-43/);
  assert.match(html, /Ücret iadesi[\s\S]+Kaydedilen iade tutarı<\/dt><dd>[^<]*30,50/);
  assert.match(html, /Talep açılabilecek ürün kalmadı/);
  assert.doesNotMatch(html, /<form/);
});

test('hesapta numara tükenince açık taslak korunur ve değişim gönderilemez', async () => {
  const html = await orderReturns(returnData({items:[item]}), order, {action, token, account:true,
    errorMessage:'Seçilen numarada yeterli satılabilir stok yok.',
    draft:{item_id:'37', kind:'exchange', request_key:'c'.repeat(32), replacement_variant_id:'4', quantity:'1', reason:'Dar'}});
  assert.match(html, /<details[^>]+\bopen\b>[\s\S]*?name="kind" value="exchange"[\s\S]*?name="reason"[^>]*>Dar<\/textarea>[\s\S]*?<button[^>]*\bdisabled\b/);
  assert.match(html, /Değişim için stokta başka numara bulunmuyor/);
});
