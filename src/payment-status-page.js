'use strict';

const { page, escapeHtml: e, icon } = require('./view');
const { priceCents,decimal } = require('./money');
const { discountLabel,lineDiscountLabel } = require('./discount-view');

const results = {
  pending: {title:'Ödeme onayı bekleniyor', icon:'clock', copy:'Ödeme sonucu ulaştığında siparişiniz bu sayfada görünecek.'},
  paid: {title:'Ödeme onaylandı', icon:'check', copy:'Siparişiniz alındı. Gönderinizin güncel durumunu kargo takibinden görebilirsiniz.'},
  failed: {title:'Ödeme reddedildi', icon:'cross', copy:'Sipariş oluşturulmadı. Bu ödemeye ait stok rezervasyonu kaldırıldı. Sepetinizden tekrar deneyebilirsiniz.'},
  cancelled: {title:'Ödeme iptal edildi', icon:'cross', copy:'Sipariş oluşturulmadı. Alışverişe devam etmek için sepetinize dönebilirsiniz.'},
  review: {title:'Ödeme inceleniyor', icon:'alert', copy:'Mağaza ödeme sonucunu inceliyor. İnceleme tamamlanana kadar yeniden ödeme yapmayın.'},
  refunded: {title:'Ücret iade edildi', icon:'refresh', copy:'Sipariş ve iade ayrıntılarını aşağıdan görebilirsiniz.'}
};
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});

function action(href, label, shape, primary = false) {
  return `<a class="${primary ? 'checkout-primary' : 'payment-status-secondary'}" href="${e(href)}">${icon(shape)} ${label}</a>`;
}

function resultCard({attempt,order,here,canResume,csrfToken,customer,testPayment,localApprovalPath}) {
  const status = order?.payment_status === 'refunded' ? 'refunded' : attempt.status;
  const result = results[status];
  const pending = status === 'pending';
  const expired = pending && !attempt.within_hold;
  const copy=pending && testPayment ? 'Mağaza yöneticisi test ödemesinin sonucunu kaydettiğinde bu sayfada görebilirsiniz.' : result.copy;
  const expiry=expired && testPayment ? 'Stok rezervasyonunun süresi doldu. Onay sırasında stok yeniden kontrol edilir.' :
    'Stok rezervasyonunun süresi doldu. Mevcut ödeme için sonuç bekleniyor.';
  const refresh = primary => action(here,'Durumu güncelle','refresh',primary);
  let actions;
  if (canResume) actions = `<form method="post" action="${e(here)}/devam">
    <input type="hidden" name="_csrf" value="${e(csrfToken)}">
    <button class="checkout-primary" type="submit">Ödeme ekranını yeniden aç ${icon('arrow')}</button>
  </form>${refresh(false)}`;
  else if (pending && localApprovalPath) actions=action(localApprovalPath,'Test ödeme onayını aç','arrow',true)+refresh(false);
  else if (pending || status === 'review') actions = refresh(true);
  else if (order) actions = action('#kargo-takibi','Kargo takibi','parcel',true)
    + (customer ? action('/hesabim/siparisler','Siparişlerim','arrow') : action('/ayakkabilar','Alışverişe devam et','arrow'));
  else actions = action('/sepet','Sepetime dön','bag',true);

  return `<section class="checkout-block payment-result" data-payment-status="${status}" aria-labelledby="payment-result-title">
    <div class="payment-result-header">
      <span class="payment-result-icon">${icon(result.icon)}</span>
      <div><h2 id="payment-result-title">${result.title}</h2><p>${copy}</p></div>
    </div>
    <div class="checkout-block-body payment-result-body">
      ${expired ? '<p class="checkout-hold">'+icon('clock')+'<span>'+expiry+'</span></p>' : ''}
      <dl class="payment-result-info">
        <div><dt>${order ? 'Sipariş numarası' : 'Ödeme numarası'}</dt><dd>${e(order?.reference ?? attempt.reference)}</dd></div>
        ${pending && attempt.within_hold ? `<div><dt>Rezervasyon bitişi</dt><dd><time datetime="${e(attempt.expires_at)}">${e(dateTime.format(new Date(attempt.expires_at)))}</time></dd></div>` : ''}
        ${status==='failed' && attempt.rejection_reason ? `<div class="payment-rejection-note"><dt>Ret nedeni</dt><dd>${e(attempt.rejection_reason)}</dd></div>` : ''}
      </dl>
      <div class="payment-status-actions">${actions}</div>
    </div>
  </section>`;
}

function summary({attempt, order, items, amount, testPayment}) {
  const count = items.reduce((sum,item)=>sum+Number(item.quantity),0);
  const code = order?.currency ?? attempt.currency;
  const row = (label,value,classes = '') => `<div${classes ? ` class="${classes}"` : ''}><dt>${label}</dt><dd>${value}</dd></div>`;
  const fee = order?.shipping_fee ?? attempt.shipping_fee;
  const discount = (order ? order.discount : attempt.discount) ?? '0.00';
  const couponCode = order ? order.coupon_code : attempt.coupon_code;
  const couponMode = order ? order.coupon_mode : attempt.coupon_mode;
  const subtotal = order?.subtotal ?? decimal(priceCents(attempt.total)-priceCents(fee)+priceCents(discount));
  const totals = row('Ara toplam',amount(subtotal,code)) + row('Kargo',priceCents(fee)===0n?'Ücretsiz':amount(fee,code))
    + (priceCents(discount) > 0n ? row(discountLabel(couponMode,couponCode),'−'+amount(discount,code)) : '');
  return `<aside class="checkout-order-summary checkout-block payment-summary" aria-labelledby="payment-summary-title" id="siparis-ozeti" tabindex="-1">
    <header class="checkout-block-heading"><h2 id="payment-summary-title">Sipariş özeti</h2>${count ? `<small>${count} çift</small>` : ''}</header>
    <div class="checkout-block-body">
      ${items.length ? `<ul class="checkout-order-lines">${items.map(item=>{
        const cents = priceCents(item.unit_price)*BigInt(item.quantity);
        const photo = item.image_url ? `<img src="${e(item.image_url)}" alt="" width="64" height="58">` : icon('bag');
        return `<li><div class="checkout-line-photo">${photo}</div>
          <div><strong>${e(item.product_name)}</strong><small>${e(item.color)} · ${e(item.size_label)} numara · ${e(item.quantity)} çift</small>
            ${couponMode === 'automatic' && priceCents(item.discount ?? '0.00') > 0n ? `<small class="checkout-line-coupon">${lineDiscountLabel(couponMode)} <span>−${amount(item.discount,code)}</span></small>` : ''}</div>
          <span class="checkout-line-total">${amount(decimal(cents),code)}</span></li>`;
      }).join('')}</ul>` : '<p class="payment-summary-empty">Bu kayıtta ürün ayrıntısı bulunmuyor.</p>'}
      <dl class="checkout-review-totals">${totals}${row(order ? 'Sipariş toplamı' : 'Ödeme tutarı',amount(order?.total ?? attempt.total,code),'checkout-review-total')}</dl>
      ${testPayment ? '<p class="checkout-note">Test ödemesi · Gerçek tahsilat yapılmaz.</p>' : ''}
    </div>
  </aside>`;
}

function addresses(order) {
  const same = order.shipping_address === order.billing_address;
  return `<section class="checkout-block" aria-labelledby="payment-address-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('invoice')}</span><h2 id="payment-address-title">Teslimat ve fatura</h2></header>
    <dl class="checkout-block-body payment-address-info">
      <div><dt>Teslimat adresi</dt><dd>${e(order.shipping_address)}</dd></div>
      <div><dt>Fatura adresi</dt><dd>${same ? 'Teslimat adresi ile aynı.' : e(order.billing_address)}</dd></div>
      <div><dt>E-posta</dt><dd>${e(order.customer_email)}</dd></div>
    </dl>
  </section>`;
}

function paymentStatusPage({req,res,attempt,order,items,here,canResume,testPayment,amount,shipment,returns,error,localApprovalPath}) {
  const body = `<section class="wrap checkout-page payment-status-page">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span>
      <a href="/odeme">Ödeme</a><span aria-hidden="true">/</span><span aria-current="page">Ödeme durumu</span></nav>
    <header class="checkout-page-heading"><h1>Ödeme durumu</h1></header>
    ${error ? `<p class="checkout-notice" role="alert">${e(error.message)}</p>` : ''}
    <div class="checkout-page-layout payment-status-layout">
      ${resultCard({attempt,order,here,canResume,csrfToken:res.locals.csrfToken,customer:req.user,testPayment,localApprovalPath})}
      ${summary({attempt,order,items,amount,testPayment})}
      ${order ? `<div class="payment-status-extra"><div id="kargo-takibi" tabindex="-1">${shipment}</div>${addresses(order)}${returns}</div>` : ''}
    </div>
  </section>`;
  return res.status(error?.status || 200).set('Cache-Control','private, no-store').send(page({
    title:'Ödeme durumu',noindex:true,user:req.user,bodyClass:'shop-checkout-page',body,
    head:'<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/payment-status.css?v=3">'
  }));
}

module.exports = { paymentStatusPage };
