'use strict';

const { currency, priceCents } = require('./money');
const { renderMail } = require('./order-mail-components');
const { testPaymentRejectionKind, productReviewRejectionKind } = require('./order-mail-outbox');
const { reviewEditPath } = require('./order-login');

function invalidContent() {
  return new Error('Sipariş e-postası içeriği geçersiz.');
}

function displayAmount(value, code) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value)) || !/^[A-Z]{3}$/.test(code)) {
    throw invalidContent();
  }
  if (code === 'TRY') return currency(priceCents(value));
  return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: code,
    minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
}

function singleLine(value) {
  return typeof value === 'string' ? value.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').trim() : '';
}

function trackingDetails(payload) {
  const carrier = singleLine(payload.carrier);
  const code = singleLine(payload.code);
  if (!carrier || !code) throw invalidContent();
  return [['Kargo firması', carrier], ['Takip kodu', code]];
}

function returnMessage(payload, code) {
  const { kind, outcome, requestId } = payload;
  if (kind !== 'refund' && kind !== 'exchange') throw invalidContent();
  const label = kind === 'refund' ? 'Ücret iadesi' : 'Numara değişimi';
  const details = /^\d{1,10}$/.test(String(requestId)) ? [['Talep numarası', requestId]] : [];
  let title;

  switch (outcome) {
    case 'approved':
      title = `${label} talebiniz onaylandı`;
      break;
    case 'rejected':
      title = `${label} talebiniz reddedildi`;
      break;
    case 'refund':
      if (kind !== 'refund') throw invalidContent();
      title = Number(payload.amount) === 0 ? 'İade işleminiz tamamlandı' : 'Ücret iadeniz tamamlandı';
      details.push(['İade tutarı', displayAmount(payload.amount, code)]);
      break;
    case 'dispatch': {
      if (kind !== 'exchange') throw invalidContent();
      title = 'Değişim ürününüz kargoya verildi';
      const size = singleLine(payload.size);
      if (size) details.push(['Yeni numara', size]);
      details.push(...trackingDetails(payload));
      break;
    }
    default:
      throw invalidContent();
  }

  return { category: 'İade ve değişim', title, details, section: 'iade', guestAnchor: 'iadeler', action: 'İade ve değişimi görüntüle',
    description: 'Talebinizin ayrıntılarını siparişinizin iade ve değişim bölümünde görebilirsiniz.' };
}

function orderMessage(row, payload) {
  switch (row.kind) {
    case 'order_confirmed':
      return { category: 'Sipariş', title: 'Siparişiniz onaylandı', action: 'Siparişi görüntüle',
        description: 'Ödemenizi aldık. Siparişinizin durumunu aşağıdaki bağlantıdan takip edebilirsiniz.',
        details: [['Ödenen toplam', displayAmount(row.total, row.currency)]] };
    case 'order_shipped':
      return { category: 'Kargo', title: payload.corrected === true ? 'Kargo takip bilgileriniz güncellendi' : 'Siparişiniz kargoya verildi',
        action: 'Kargoyu takip et', section: 'kargo', guestAnchor: 'kargo-takibi',
        description: 'Gönderinizi siparişinizin kargo takibi bölümünden takip edebilirsiniz.', details: trackingDetails(payload) };
    case 'return_outcome':
      return returnMessage(payload, row.currency);
    case testPaymentRejectionKind:
      return { category:'Test ödemesi', title:'Test ödemeniz reddedildi', action:'Ödeme durumunu görüntüle',
        description:'Sipariş oluşturulmadı ve stok rezervasyonu kaldırıldı. Sepetinizden tekrar deneyebilirsiniz.',
        details:row.rejection_reason ? [['Ret nedeni',row.rejection_reason]] : [] };
    default:
      throw invalidContent();
  }
}

function mailSite(siteUrl) {
  const site = new URL(siteUrl);
  if (!['http:', 'https:'].includes(site.protocol) || site.username || site.password) throw invalidContent();
  return site.origin;
}

function orderLink(row, message, siteUrl) {
  const origin = mailSite(siteUrl);
  if (!/^[a-f0-9]{32}$/.test(row.reference)) throw invalidContent();

  if (row.kind===testPaymentRejectionKind) return new URL('/odeme/durum/'+row.reference+'?giris=1',origin).href;
  if (row.user_id === null) {
    const url = new URL('/odeme/durum/' + row.reference, origin);
    if (message.guestAnchor) url.hash = message.guestAnchor;
    return url.href;
  }
  const url = new URL('/hesabim/siparisler/' + row.reference, origin);
  if (message.section) url.searchParams.set('bolum', message.section);
  return url.href;
}

function orderEmailContent(row, payload, siteUrl) {
  const message = orderMessage(row, payload);
  const url = orderLink(row, message, siteUrl);
  const payment = row.kind===testPaymentRejectionKind;
  const details = [[payment?'Ödeme numarası':'Sipariş numarası', row.reference], ...message.details];
  return {...message,details,url,localContext:payment?'yerel test ödemesinden':'yerel test siparişinden'};
}

function reviewRejectionContent(row, payload, siteUrl) {
  const path = reviewEditPath(row.reference);
  const productName = singleLine(row.product_name);
  const { reason } = payload;
  if (!path || !productName || typeof reason !== 'string' || !reason.trim()) throw invalidContent();
  return {
    category: 'Ürün yorumu', title: 'Ürün yorumunuz reddedildi', action: 'Yorumumu düzenle',
    description: 'Ret nedenini aşağıda görebilirsiniz. Yorumunuzu düzenleyip tekrar onaya gönderebilirsiniz.',
    details: [['Ürün', productName], ['Ret nedeni', reason]],
    url: new URL(path, mailSite(siteUrl)).href, localContext: 'yerel yorum testi için'
  };
}

function renderOrderEmail(row, siteUrl, {localTest=false}={}) {
  const payload = (typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload) ?? {};
  const {localContext,...message} = row.kind===productReviewRejectionKind
    ? reviewRejectionContent(row,payload,siteUrl)
    : orderEmailContent(row,payload,siteUrl);
  if (!localTest) return renderMail(message);
  const test = renderMail({...message,category:'Yerel test · '+message.category,
    description:`Bu bildirim ${localContext} oluşturuldu. ${message.description}`});
  return {...test,subject:'[Yerel test] '+test.subject};
}

function renderTestEmail(siteUrl) {
  return renderMail({
    category: 'SMTP testi', title: 'E-posta tasarım testi',
    description: 'Ferhat, sipariş onayı, kargo takibi ve iade bildirimlerinde kullanılacak Kaya Sneakers e-posta tasarımını bu mesajdan kontrol edebilirsin.',
    details: [['Gönderen','Kaya Sneakers'],['Gönderim türü','Tek seferlik test']],
    action: 'Mağaza adresini aç', url: mailSite(siteUrl)+'/'
  });
}

module.exports = { renderOrderEmail, renderTestEmail };
