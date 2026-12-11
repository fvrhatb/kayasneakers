'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderOrderEmail, renderTestEmail } = require('../src/order-mail-message');
const { loadMailConfig, createOrderMailTransport } = require('../src/order-mail-transport');

const siteUrl = 'https://kaya.example';
const reference = '0123456789abcdef0123456789abcdef';
const order = { reference, user_id: 41, total: '1299.90', currency: 'TRY' };
const review = {
  kind: 'product_review_rejected', reference: '18446744073709551615', product_name: 'Kaya & <Runner>',
  payload: JSON.stringify({ reason: 'Fotoğrafı & <yazıyı> düzeltin.\nTekrar onaya gönderin.' })
};

test('confirmation includes the paid total and the member order link in both formats', () => {
  const message = renderOrderEmail({ ...order, kind: 'order_confirmed', payload: {} }, siteUrl);
  const url = 'https://kaya.example/hesabim/siparisler/' + reference;

  assert.match(message.subject, /Siparişiniz onaylandı/);
  assert.ok(message.text.includes('₺1.299,90'));
  assert.ok(message.text.includes(url));
  assert.ok(message.html.includes(`href="${url}"`));
  assert.match(message.html, /<table role="presentation"/);
  assert.match(message.html, /<th scope="row"[^>]*>Ödenen toplam<\/th>/);
});

test('test ödeme reddi, nedeni ve müşterinin ödeme bağlantısını ortak e-posta tasarımıyla gösterir', () => {
  const reason='Stok & <kontrol>.\nTekrar deneyebilirsiniz.';
  const row={...order,kind:'test_payment_rejected',payload:{},rejection_reason:reason};
  const message=renderOrderEmail(row,siteUrl,{localTest:true});
  const url=siteUrl+'/odeme/durum/'+reference+'?giris=1';
  assert.match(message.subject,/^\[Yerel test\] Test ödemeniz reddedildi/);
  assert.match(message.html,/<table role="presentation"[\s\S]*KAYA[\s\S]*SNEAKERS/);
  assert.match(message.html,/Ret nedeni[\s\S]*Stok &amp; &lt;kontrol&gt;\.<br>Tekrar deneyebilirsiniz\./);
  assert.match(message.text,/Ret nedeni: Stok & <kontrol>\.\nTekrar deneyebilirsiniz\./);
  assert.ok(message.html.includes('href="'+url+'"'));
  assert.ok(message.text.includes(url));
  assert.doesNotMatch(message.text,/Sipariş numarası|Ödenen toplam/);
  const {memberOrderLocation}=require('../src/order-login');
  assert.equal(memberOrderLocation(new URL(url).pathname+'?giris=1'),'/odeme/durum/'+reference);
  assert.equal(memberOrderLocation(new URL(url).pathname+'?giris=1&next=https://other.example'),null);
  const withoutReason=renderOrderEmail({...row,rejection_reason:null},siteUrl);
  assert.doesNotMatch(withoutReason.text,/Ret nedeni/);
});

test('SMTP test message uses the shared layout and contains no order data', () => {
  const message = renderTestEmail(siteUrl);
  assert.equal(message.subject, 'E-posta tasarım testi · Kaya Sneakers');
  assert.match(message.html, /<table role="presentation"/);
  assert.match(message.html, /<th scope="row"[^>]*>Gönderim türü<\/th>/);
  assert.match(message.text, /Tek seferlik test/);
  assert.doesNotMatch(message.text + message.html, /Sipariş numarası|Ödenen toplam/);
  assert.ok(message.html.includes(`href="${siteUrl}/"`));
  assert.throws(() => renderTestEmail('javascript:alert(1)'));
});

test('ürün yorumu reddi, ürün adını ve çok satırlı nedeni düzenleme bağlantısıyla gösterir', () => {
  const message = renderOrderEmail(review, siteUrl);
  const url = 'https://kaya.example/yorumlar/18446744073709551615/duzenle';

  assert.equal(message.subject, 'Ürün yorumunuz reddedildi · Kaya Sneakers');
  assert.equal(message.action, 'Yorumumu düzenle');
  assert.equal(message.url, url);
  assert.match(message.text, /Ürün: Kaya & <Runner>/);
  assert.match(message.text, /Ret nedeni: Fotoğrafı & <yazıyı> düzeltin\.\nTekrar onaya gönderin\./);
  assert.ok(message.text.includes('Yorumumu düzenle\n' + url));
  assert.match(message.html, /<table role="presentation"/);
  assert.match(message.html, /Kaya &amp; &lt;Runner&gt;/);
  assert.match(message.html, /Fotoğrafı &amp; &lt;yazıyı&gt; düzeltin\.<br>Tekrar onaya gönderin\./);
  assert.ok(message.html.includes(`href="${url}"`));
  assert.doesNotMatch(message.text + message.html, /Sipariş numarası|Ödeme numarası/);
});

test('yorum ret bildiriminde yerel SMTP etiketi yorumu belirtir', () => {
  const message = renderOrderEmail(review, siteUrl, { localTest: true });

  assert.match(message.subject, /^\[Yerel test\] Ürün yorumunuz reddedildi/);
  assert.match(message.text, /Bu bildirim yerel yorum testi için oluşturuldu\./);
});

test('yorum e-postası yalnızca geçerli yorum kimliklerinden düzenleme bağlantısı oluşturur', () => {
  assert.doesNotThrow(() => renderOrderEmail(review, siteUrl));
  for (const reference of ['0', '042', '18446744073709551616', '42\n', '../42', '//other.example/']) {
    assert.throws(() => renderOrderEmail({ ...review, reference }, siteUrl));
  }
});

test('shipment escapes carrier names and points members to their shipment section', () => {
  const message = renderOrderEmail({ ...order, kind: 'order_shipped', payload: JSON.stringify({
    carrier: 'Kaya & <Kargo>', code: 'ABC-123', customerEmail: 'hidden@example.test'
  }) }, siteUrl);

  assert.ok(message.text.includes('Kaya & <Kargo>'));
  assert.ok(message.html.includes('Kaya &amp; &lt;Kargo&gt;'));
  assert.ok(message.html.includes('ABC-123'));
  assert.ok(message.html.includes(`href="https://kaya.example/hesabim/siparisler/${reference}?bolum=kargo"`));
  assert.doesNotMatch(message.text + message.html, /hidden@example\.test/);
});

test('legacy guest shipment opens the browser-bound payment page shipment section', () => {
  const message = renderOrderEmail({ ...order, user_id: null, kind: 'order_shipped',
    payload: { carrier: 'Kaya Kargo', code: 'ABC-123' } }, siteUrl);

  assert.ok(message.text.includes(`https://kaya.example/odeme/durum/${reference}#kargo-takibi`));
});

test('shipment corrections describe the updated tracking details', () => {
  const message = renderOrderEmail({ ...order, kind: 'order_shipped',
    payload: { carrier: 'Kaya Kargo', code: 'ABC-124', corrected: true } }, siteUrl);

  assert.match(message.subject, /Kargo takip bilgileriniz güncellendi/);
  assert.match(message.text, /ABC-124/);
  assert.ok(message.text.includes(`https://kaya.example/hesabim/siparisler/${reference}?bolum=kargo`));
});

test('return decisions and completed outcomes describe the correct action', () => {
  const outcomes = [
    [{ kind: 'refund', outcome: 'approved', requestId: 10 }, /Ücret iadesi talebiniz onaylandı/],
    [{ kind: 'exchange', outcome: 'rejected', requestId: 11 }, /Numara değişimi talebiniz reddedildi/],
    [{ kind: 'refund', outcome: 'refund', requestId: 10, amount: '149.90' }, /₺149,90/],
    [{ kind: 'exchange', outcome: 'dispatch', requestId: 12, carrier: 'Kaya Kargo', code: 'ABC-123', size: '42⅔' }, /42⅔[\s\S]*Kaya Kargo[\s\S]*ABC-123/]
  ];

  for (const [payload, expected] of outcomes) {
    const message = renderOrderEmail({ ...order, kind: 'return_outcome', payload }, siteUrl);
    assert.match(message.text, expected);
    assert.ok(message.text.includes(`https://kaya.example/hesabim/siparisler/${reference}?bolum=iade`));
  }
});

test('legacy guest return decision excludes private details and opens the returns section', () => {
  const message = renderOrderEmail({ ...order, user_id: null, kind: 'return_outcome',
    payload: { kind: 'refund', outcome: 'rejected', requestId: 11,
      admin_note: 'PRIVATE NOTE', customer_name: 'PRIVATE NAME', shipping_address: 'PRIVATE ADDRESS' }
  }, siteUrl);

  assert.doesNotMatch(message.subject + message.text + message.html, /PRIVATE/);
  assert.ok(message.text.includes(`https://kaya.example/odeme/durum/${reference}#iadeler`));
});

test('invalid references and website schemes cannot create off-site links', () => {
  const row = { ...order, kind: 'order_confirmed', payload: {} };
  assert.throws(() => renderOrderEmail({ ...row, reference: '//other.example/' }, siteUrl));
  assert.throws(() => renderOrderEmail(row, 'javascript:alert(1)'));
});

const context = { production: false, siteUrl: 'http://localhost:3000', dbHost: '127.0.0.1' };
const smtpEnv = { MAIL_MODE: 'smtp', MAIL_FROM: 'siparis@kaya.example', MAIL_SMTP_HOST: 'smtp.kaya.example',
  MAIL_SMTP_USER: 'mail-account', MAIL_SMTP_PASS: 'test-only-secret' };

test('SMTP stays off by default and preview requires a local site and database', () => {
  const preview = { MAIL_MODE: 'preview' };
  assert.equal(createOrderMailTransport(loadMailConfig({}, context)), null);
  assert.equal(createOrderMailTransport(loadMailConfig(preview, context)), null);
  assert.throws(() => loadMailConfig(preview, { ...context, production: true }), /MAIL_MODE/);
  assert.throws(() => loadMailConfig(preview, { ...context, dbHost: 'db.kaya.example' }), /MAIL_MODE/);
  assert.throws(() => loadMailConfig(preview, { ...context, siteUrl }), /MAIL_MODE/);
});

test('SMTP requires credentials and verified encryption on either supported TLS mode', () => {
  const { smtp } = loadMailConfig(smtpEnv, context);
  assert.equal(smtp.port, 587);
  assert.equal(smtp.secure, false);
  assert.equal(smtp.requireTLS, true);
  assert.equal(smtp.tls.rejectUnauthorized, true);
  assert.ok(smtp.connectionTimeout <= 10000);
  assert.ok(smtp.socketTimeout <= 15000);

  const implicit = loadMailConfig({ ...smtpEnv, MAIL_SMTP_PORT: '465' }, context).smtp;
  assert.equal(implicit.secure, true);
  assert.equal(implicit.tls.rejectUnauthorized, true);

  assert.throws(() => loadMailConfig({ ...smtpEnv, MAIL_SMTP_PASS: '' }, context), /MAIL_SMTP_PASS/);
  assert.throws(() => loadMailConfig({ ...smtpEnv, MAIL_FROM: 'mail@kaya.example,second@kaya.example' }, context), /MAIL_FROM/);
});

test('local SMTP requires loopback site and database plus a single test recipient', async () => {
  const local = {...smtpEnv,MAIL_MODE:'local-smtp',MAIL_LOCAL_TO:'test@kaya.example'};
  const config = loadMailConfig(local,context);
  assert.equal(config.mode,'local-smtp');
  assert.equal(config.testTo,'test@kaya.example');
  const transport = createOrderMailTransport(config);
  try {
    await assert.rejects(transport.send({to:'other@kaya.example'}),{code:'SMTP_RECIPIENT_REJECTED'});
  } finally { transport.close(); }
  assert.throws(()=>loadMailConfig(local,{...context,production:true}),/MAIL_MODE/);
  assert.throws(()=>loadMailConfig(local,{...context,siteUrl}),/MAIL_MODE/);
  assert.throws(()=>loadMailConfig(local,{...context,dbHost:'db.kaya.example'}),/MAIL_MODE/);
  assert.throws(()=>loadMailConfig({...local,MAIL_LOCAL_TO:'a@b.test,b@b.test'},context),/MAIL_LOCAL_TO/);
});

test('SMTP rejects multiple recipient addresses before any delivery attempt', async () => {
  const transport = createOrderMailTransport(loadMailConfig(smtpEnv, context));
  try {
    await assert.rejects(transport.send({ to: 'first@kaya.example,second@kaya.example' }),
      { code: 'SMTP_RECIPIENT_REJECTED' });
  } finally {
    transport.close();
  }
});
