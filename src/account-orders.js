'use strict';

const { escapeHtml: e, icon } = require('./view');
const { currency, priceCents } = require('./cart');
const { fulfillmentLabels } = require('./order-shipping');
const { discountLabel,lineDiscountLabel } = require('./discount-view');

const orderPath = '/hesabim/siparisler';
const date = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeZone:'Europe/Istanbul'});
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const payment = {
  pending:['Ödeme bekleniyor','warm'], paid:['Ödendi','green'], failed:['Ödeme başarısız','red'], refunded:['Ücret iade edildi','neutral']
};
const tones = {unfulfilled:'neutral',preparing:'warm',shipped:'blue',delivered:'green',cancelled:'red'};
const stageSteps = [['unfulfilled','Sipariş alındı'],['preparing','Hazırlanıyor'],['shipped','Kargoya verildi'],['delivered','Teslim edildi']];

function time(epoch,withTime = false) {
  if (epoch == null) return '';
  const instant = new Date(Number(epoch)*1000);
  return `<time datetime="${instant.toISOString()}">${e((withTime ? dateTime : date).format(instant))}</time>`;
}

function amount(value,code) {
  return code === 'TRY' ? currency(priceCents(value)) : `${e(value)} ${e(code)}`;
}

function addressInfo(label,value) {
  return `<div><dt>${label}</dt><dd>${e(value)}</dd></div>`;
}

function label(text,tone,shape) {
  return `<span class="order-badge" data-tone="${tone}">${icon(shape)}${text}</span>`;
}

function badges(order) {
  const [text,tone] = payment[order.payment_status];
  return `<div class="order-badges" role="group" aria-label="Ödeme ve sipariş durumu">
    ${label(text,tone,'invoice')}${label(fulfillmentLabels[order.fulfillment_status],tones[order.fulfillment_status],'parcel')}
  </div>`;
}

function picture(url) {
  return `<span class="account-order-photo">${url ? `<img src="${e(url)}" alt="" width="80" height="65" loading="lazy">` : icon('bag')}</span>`;
}

function overviewMeta(order) {
  return `<dl class="account-order-meta">
    ${addressInfo('Sipariş numarası',order.reference)}
    <div><dt>Sipariş tarihi</dt><dd>${time(order.created_epoch)}</dd></div>
    <div><dt>Sipariş toplamı</dt><dd>${amount(order.total,order.currency)}</dd></div>
  </dl>`;
}

function orderCard(order) {
  const href = orderPath+'/'+encodeURIComponent(order.reference);
  return `<li class="checkout-block account-order-card">
    <header class="account-order-card-head">${overviewMeta(order)}${badges(order)}</header>
    <div class="account-order-card-body">
      ${order.product_name ? `<div class="account-order-product">${picture(order.image_url)}<div>
        <h2>${e(order.product_name)}</h2><p>${Number(order.total_quantity)} çift</p></div></div>` : ''}
      ${order.tracking_code ? `<a class="account-order-tracking" href="${href}#kargo-takibi" aria-label="Kargo takibi · ${e(order.shipping_carrier)} · ${e(order.tracking_code)}">
        <span class="checkout-icon">${icon('parcel')}</span><span><strong>${e(order.shipping_carrier)}</strong><small>${e(order.tracking_code)}</small></span>${icon('arrow')}</a>` : ''}
      <a class="account-order-link" href="${href}" aria-label="${e(order.reference)} numaralı siparişin ayrıntısı">Siparişi görüntüle ${icon('arrow')}</a>
    </div>
  </li>`;
}

function ordersPage(orders,pageNumber,more) {
  if (!orders.length) return `<section class="checkout-block customer-empty" aria-labelledby="orders-empty-title">
    <span class="checkout-icon">${icon('parcel')}</span><h2 id="orders-empty-title">Henüz siparişin yok</h2>
    <p>Sipariş verdiğinde ürünleri ve kargo durumunu burada görebilirsin.</p>
    <a class="checkout-primary" href="/ayakkabilar">Ayakkabıları keşfet ${icon('arrow')}</a>
  </section>`;
  return `<ul class="account-orders" aria-label="Sipariş geçmişi">${orders.map(orderCard).join('')}</ul>
    ${pageNumber>1 || more ? `<nav class="customer-pagination" aria-label="Sipariş sayfaları">
      ${pageNumber>1 ? `<a href="${orderPath}${pageNumber>2 ? '?sayfa='+(pageNumber-1) : ''}">Önceki sayfa</a>` : ''}
      ${more ? `<a href="${orderPath}?sayfa=${pageNumber+1}">Sonraki sayfa</a>` : ''}</nav>` : ''}`;
}

function tracking(order) {
  const stage = stageSteps.findIndex(([key])=>key === order.fulfillment_status);
  const showProgress = stage >= 0 && (order.payment_status === 'paid' || stage >= 2);
  const dates = [order.created_epoch,null,order.shipped_epoch,order.delivered_epoch];
  const note = order.fulfillment_status === 'cancelled' ? 'Bu sipariş iptal edildi.' : order.payment_status === 'pending' ?
    'Kargo takibi, ödeme onaylanıp sipariş kargoya verildiğinde görünür.' : 'Bu sipariş için henüz takip kodu yok.';
  return `<section id="kargo-takibi" tabindex="-1" class="checkout-block account-order-shipment" aria-labelledby="account-tracking-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('parcel')}</span><h2 id="account-tracking-title">Kargo takibi</h2></header>
    <div class="checkout-block-body">
      ${showProgress ? `<ol class="account-shipment-steps" aria-label="Gönderi aşamaları">${stageSteps.map(([,name],index)=>{
        const current = index === stage;
        const complete = index < stage;
        return `<li${current ? ' aria-current="step"' : ''} class="${complete ? 'stage-complete' : current ? 'stage-current' : 'stage-upcoming'}">
          <span class="account-shipment-marker" aria-hidden="true">${complete || (current && index === 3) ? icon('check') : '<span></span>'}</span>
          <span><strong>${name}</strong>${time(dates[index],true)}</span>
        </li>`;
      }).join('')}</ol>` : ''}
      ${order.tracking_code ? `<dl class="account-order-tracking-info">
        ${addressInfo('Kargo firması',order.shipping_carrier)}${addressInfo('Takip kodu',order.tracking_code)}
      </dl>` : `<p class="account-order-note">${note}</p>`}
    </div>
  </section>`;
}

function itemsCard(items,code,couponMode) {
  return `<section class="checkout-block" aria-labelledby="account-items-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('bag')}</span><h2 id="account-items-title">Siparişteki ürünler</h2></header>
    <div class="checkout-block-body">${items.length ? `<ul class="account-order-items">${items.map(item=>`<li>
      ${picture(item.image_url)}<span><strong>${e(item.product_name)}</strong>
      <small>${e(item.color)} · ${e(item.size_label)} numara · ${e(item.quantity)} çift</small>
      ${couponMode === 'automatic' && priceCents(item.discount ?? '0.00') > 0n ? `<small>${lineDiscountLabel(couponMode)} −${amount(item.discount,code)}</small>` : ''}</span>
      <strong>${amount(item.line_total,code)}</strong></li>`).join('')}</ul>` : '<p class="account-order-note">Ürün bilgisi bulunamadı.</p>'}</div>
  </section>`;
}

function totalsCard(order) {
  const totalItem = (title,value,classes = '')=>`<div${classes ? ` class="${classes}"` : ''}><dt>${title}</dt><dd>${value}</dd></div>`;
  const showDiscount = Number(order.discount) > 0;
  return `<section class="checkout-block" aria-labelledby="account-total-title">
    <header class="checkout-block-heading"><h2 id="account-total-title">Sipariş özeti</h2></header>
    <div class="checkout-block-body"><dl class="checkout-review-totals account-order-totals">
      ${totalItem('Ara toplam',amount(order.subtotal,order.currency))}
      ${totalItem('Kargo',amount(order.shipping_fee,order.currency))}
      ${showDiscount ? totalItem(discountLabel(order.coupon_mode,order.coupon_code),'−'+amount(order.discount,order.currency)) : ''}
      ${totalItem('Toplam',amount(order.total,order.currency),'checkout-review-total')}
    </dl></div>
  </section>`;
}

function addressCard(order) {
  return `<section class="checkout-block" aria-labelledby="account-address-title">
    <header class="checkout-block-heading"><h2 id="account-address-title">Teslimat ve fatura</h2></header>
    <dl class="checkout-block-body account-order-addresses">
      ${addressInfo('Teslimat adresi',order.shipping_address)}
      ${addressInfo('Fatura adresi',order.billing_address===order.shipping_address ? 'Teslimat adresiyle aynı.' : order.billing_address)}
      ${addressInfo('E-posta adresi',order.customer_email)}
    </dl>
  </section>`;
}

function orderDetailPage(order,items,returns) {
  return `<a class="account-orders-back" href="${orderPath}">${icon('arrow')} Siparişlerime dön</a>
    <section class="checkout-block account-order-overview" aria-label="Sipariş bilgileri">
      <div class="checkout-block-body">${overviewMeta(order)}${badges(order)}</div>
      <nav aria-label="Sipariş ayrıntılarına geç" class="account-order-jumps">
        <a href="#kargo-takibi">${icon('parcel')} Kargo takibi</a>
        ${returns ? `<a href="#iadeler">${icon('refresh')} İade ve değişim</a>` : ''}
      </nav>
    </section>
    <div class="account-order-detail-grid"><div>${tracking(order)}${itemsCard(items,order.currency,order.coupon_mode)}</div>
      <div>${totalsCard(order)}${addressCard(order)}</div></div>
    ${returns}`;
}

module.exports = { ordersPage, orderDetailPage };
