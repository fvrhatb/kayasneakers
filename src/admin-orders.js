'use strict';

const { escapeHtml:e, icon } = require('./view');
const { discountLabel } = require('./discount-view');
const { currency,priceCents } = require('./cart');
const { CatalogError } = require('./catalog-data');
const { requireManagementAccess } = require('./auth');
const { fulfillmentLabels,shippingOptions,ShippingError,updateShipping } = require('./order-shipping');
const { orderReturns } = require('./returns');
const { managementLayout } = require('./admin-overview');
const { orderPaymentLabels,orderFilters,orderSearchParams,readAdminOrders } = require('./admin-order-data');

const base = '/yonetim/siparisler';
const styles = '<link rel="stylesheet" href="/checkout.css"><link rel="stylesheet" href="/admin-orders.css?v=1">';
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const paymentTone = {paid:'green',pending:'amber',failed:'red',refunded:'muted'};
const shippingTone = {unfulfilled:'muted',preparing:'amber',shipped:'blue',delivered:'green',cancelled:'red'};

function url(path,filters,notice) {
  const params = orderSearchParams(filters);
  if (notice) params.set('kargo','kaydedildi');
  return path+(params.size ? '?'+params : '');
}

const detailPath = reference => base+'/'+encodeURIComponent(reference);
const amount = (value,code) => code === 'TRY' ? currency(priceCents(value)) : `${e(value)} ${e(code)}`;
const time = epoch => epoch == null ? '' : e(dateTime.format(new Date(Number(epoch)*1000)));
const field = (label,value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

function badge(label,tone) {
  return `<span class="admin-order-badge" data-tone="${e(tone)}">${e(label)}</span>`;
}

function badges(order) {
  return `<div class="admin-order-badges" role="group" aria-label="Ödeme ve gönderi durumu">
    ${badge(orderPaymentLabels[order.payment_status],paymentTone[order.payment_status])}
    ${badge(fulfillmentLabels[order.fulfillment_status],shippingTone[order.fulfillment_status])}
  </div>`;
}

function options(labels,selected) {
  return Object.entries(labels).map(([key,label])=>`<option value="${key}"${key===selected ? ' selected' : ''}>${e(label)}</option>`).join('');
}

function filterBar(filters) {
  return `<form class="checkout-block admin-order-filters" method="get" action="${base}" role="search" aria-label="Sipariş arama ve filtreleme">
    <label for="admin-order-q">Sipariş ara
      <input type="search" id="admin-order-q" name="q" maxlength="150" value="${e(filters.q)}" placeholder="Numara, isim, e-posta veya takip kodu">
    </label>
    <label for="admin-order-payment">Ödeme durumu
      <select id="admin-order-payment" name="odeme"><option value="">Tümü</option>${options(orderPaymentLabels,filters.payment)}</select>
    </label>
    <label for="admin-order-fulfillment">Gönderi durumu
      <select id="admin-order-fulfillment" name="gonderi"><option value="">Tümü</option>${options(fulfillmentLabels,filters.shipping)}</select>
    </label>
    <div class="admin-order-filter-actions"><button class="checkout-primary" type="submit">${icon('search')} Ara</button>
      ${filters.q || filters.payment || filters.shipping ? `<a class="management-shop" href="${base}">Temizle</a>` : ''}</div>
  </form>`;
}

function listRow(order,filters) {
  const target = url(detailPath(order.reference),filters);
  return `<li class="admin-order-row">
    <div class="admin-order-reference"><a href="${e(target)}">${e(order.reference)}</a><small>${time(order.created_epoch)}</small></div>
    <div class="admin-order-customer"><strong>${e(order.customer_name || 'Misafir')}</strong><small>${e(order.customer_email)}</small></div>
    <div class="admin-order-states"><strong>${amount(order.total,order.currency)}</strong>${badges(order)}</div>
    <div class="admin-order-delivery">${order.tracking_code ? `<strong>${e(order.shipping_carrier)}</strong><small>${e(order.tracking_code)}</small>` : '<small>Takip kodu yok</small>'}
      ${shippingOptions(order).length ? `<a href="${e(target)}#kargo-duzenle">Kargoyu düzenle ${icon('arrow')}</a>` : `<a href="${e(target)}">Sipariş detayı ${icon('arrow')}</a>`}</div>
  </li>`;
}

function listContent(filters,rows,more) {
  const filtering = filters.q || filters.payment || filters.shipping;
  let pagination = '';
  if (filters.page>1 || more) pagination = `<nav class="management-pagination" aria-label="Sipariş sayfaları">
    ${filters.page>1 ? `<a href="${e(url(base,{...filters,page:filters.page-1}))}">Önceki sayfa</a>` : ''}
    ${more ? `<a href="${e(url(base,{...filters,page:filters.page+1}))}">Sonraki sayfa</a>` : ''}</nav>`;
  return `${filterBar(filters)}<section class="checkout-block" aria-labelledby="admin-order-list-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('parcel')}</span><h2 id="admin-order-list-title">Sipariş listesi</h2></header>
    ${rows.length ? `<div class="admin-order-columns" aria-hidden="true"><span>Sipariş</span><span>Müşteri</span><span>Tutar ve durum</span><span>Kargo</span></div>
      <ul class="admin-order-rows">${rows.map(order=>listRow(order,filters)).join('')}</ul>` :
      `<p class="checkout-block-body management-empty" role="status">${filtering ? 'Eşleşen sipariş bulunamadı.' : 'Henüz sipariş yok.'}</p>`}
  </section>${pagination}`;
}

function shippingForm(req,res,order,filters,error) {
  const states = shippingOptions(order);
  const editable = states.length>0;
  const draft = error?.status === 422 ? req.body || {} : {};
  const fallback = order.fulfillment_status === 'delivered' ? 'delivered' : 'shipped';
  const selected = states.includes(draft.fulfillment_status) ? draft.fulfillment_status : fallback;
  const values = key => e(typeof draft[key] === 'string' ? draft[key] : order[key]);
  const notice = error ? `<p class="checkout-notice admin-shipping-feedback" tabindex="-1" autofocus role="alert">${e(error.message)}</p>` :
    req.query.kargo==='kaydedildi' ? '<p class="admin-shipping-feedback admin-shipping-success" role="status">Kargo bilgileri kaydedildi.</p>' : '';
  const timing = order.tracking_code ? `<dl class="admin-saved-shipping">
    ${field('Kargo firması',e(order.shipping_carrier))}${field('Takip kodu',e(order.tracking_code))}
    ${order.shipped_epoch == null ? '' : field('Kargoya veriliş',time(order.shipped_epoch))}
    ${order.delivered_epoch == null ? '' : field('Teslim tarihi',time(order.delivered_epoch))}</dl>` : '';
  return `<section class="checkout-block admin-shipping" id="kargo-duzenle" tabindex="-1" aria-labelledby="admin-shipping-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('parcel')}</span><h2 id="admin-shipping-title">Kargo ve teslimat</h2></header>
    <div class="checkout-block-body admin-shipping-body">
      ${notice}${timing}
      ${editable ? `<form class="admin-shipping-form" data-admin-shipping method="post" action="${e(url(detailPath(order.reference)+'/kargo',filters))}#kargo-duzenle">
        <input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}"><input type="hidden" name="fulfillment_version" value="${e(order.fulfillment_version)}">
        <label for="admin-ship-status">Gönderi durumu
          <select name="fulfillment_status" id="admin-ship-status">${options(Object.fromEntries(states.map(key=>[key,fulfillmentLabels[key]])),selected)}</select></label>
        <div class="admin-shipping-inputs" data-tracking-fields>
          <label for="admin-ship-carrier">Kargo firması
            <input id="admin-ship-carrier" name="shipping_carrier" maxlength="120" value="${values('shipping_carrier')}" aria-describedby="kargo-yardim"></label>
          <label for="admin-ship-code">Takip kodu
            <input id="admin-ship-code" name="tracking_code" maxlength="128" value="${values('tracking_code')}" aria-describedby="kargo-yardim"></label>
          <p id="kargo-yardim">Kargoya verildi veya Teslim edildi seçildiğinde firma ve takip kodu gerekir.</p>
        </div>
        <button class="checkout-primary" type="submit">Kargo bilgilerini kaydet ${icon('check')}</button>
      </form>` : `<p class="management-empty">${order.payment_status==='pending' ? 'Kargo bilgileri ödeme onaylandıktan sonra girilebilir.' : 'Bu siparişin kargo bilgileri şu anda düzenlenemiyor.'}</p>`}
    </div></section>`;
}

function orderItems(items,order) {
  const label = order.coupon_mode === 'automatic' && order.coupon_code
    ? `Otomatik kampanya (${e(order.coupon_code)})` : discountLabel(order.coupon_mode,order.coupon_code);
  return `<section class="checkout-block" aria-labelledby="admin-order-items-title">
    <header class="checkout-block-heading"><h2 id="admin-order-items-title">Siparişteki ürünler</h2></header>
    <div class="checkout-block-body">${items.length ? `<ul class="admin-order-items">${items.map(item=>`<li>
      <div><strong>${e(item.product_name)}</strong><small>${e(item.color)} · ${e(item.size_label)} numara · ${e(item.quantity)} çift · ${e(item.sku)}</small></div>
      <strong>${amount(item.line_total,order.currency)}</strong>
    </li>`).join('')}</ul>` : '<p class="management-empty">Bu siparişte ürün bilgisi bulunamadı.</p>'}
    <dl class="checkout-review-totals admin-order-totals">
      ${field('Ara toplam',amount(order.subtotal,order.currency))}${field('Kargo',amount(order.shipping_fee,order.currency))}
      ${Number(order.discount)>0 ? field(label,'−'+amount(order.discount,order.currency)) : ''}
      <div class="checkout-review-total"><dt>Toplam</dt><dd>${amount(order.total,order.currency)}</dd></div>
    </dl></div></section>`;
}

function orderDetail(req,res,order,items,returns,filters,error) {
  return `<a class="management-shop" href="${e(url(base,filters))}">Sipariş listesine dön</a>
    <section class="checkout-block admin-order-detail-overview" aria-label="Sipariş bilgileri"><div class="checkout-block-body">
      <dl>${field('Sipariş numarası',e(order.reference))}${field('Sipariş tarihi',time(order.created_epoch))}
        ${field('Müşteri',e(order.customer_name || 'Misafir'))}${field('E-posta',e(order.customer_email))}</dl>${badges(order)}
    </div></section>
    <div class="admin-order-detail-grid">
      ${shippingForm(req,res,order,filters,error)}
      <div>${orderItems(items,order)}
        <section class="checkout-block" aria-labelledby="admin-order-address-title">
          <header class="checkout-block-heading"><h2 id="admin-order-address-title">Teslimat ve fatura</h2></header>
          <dl class="checkout-block-body admin-order-addresses">${field('Teslimat adresi',e(order.shipping_address))}
          ${field('Fatura adresi',order.billing_address===order.shipping_address ? 'Teslimat adresiyle aynı.' : e(order.billing_address))}</dl>
        </section>
      </div>
    </div>${returns}`;
}

function createAdminOrders(router,pool) {
  const render = (req,res,title,body,status=200,head='') => managementLayout(req,res,{title,active:base,body,status,head:styles+head});
  const unavailable = (req,res,message) => render(req,res,'Sipariş bulunamadı',
    `<section class="checkout-block checkout-block-body"><p>${e(message)}</p><a class="management-shop" href="${base}">Sipariş listesine dön</a></section>`,404);

  function withFilters(handler) {
    return async (req,res)=>{
      let filters;
      try { filters = orderFilters(req.query); }
      catch (error) {
        if (!(error instanceof CatalogError)) throw error;
        return unavailable(req,res,error.message);
      }
      return handler(req,res,filters);
    };
  }

  router.get(base,requireManagementAccess,withFilters(async(req,res,filters)=>{
    const {rows,more} = await readAdminOrders(pool,filters);
    return render(req,res,'Siparişler',listContent(filters,rows,more));
  }));

  async function detail(req,res,filters,error) {
    const [[order]] = await pool.execute(`SELECT o.*,u.name AS customer_name,UNIX_TIMESTAMP(o.created_at) AS created_epoch,
      UNIX_TIMESTAMP(o.shipped_at) AS shipped_epoch,UNIX_TIMESTAMP(o.delivered_at) AS delivered_epoch
      FROM orders o LEFT JOIN users u ON u.id=o.user_id WHERE o.reference=?`,[req.params.reference]);
    if (!order) return unavailable(req,res,'Bu sipariş kaydı bulunamadı.');
    const [[items],returns] = await Promise.all([
      pool.execute(`SELECT product_name,sku,color,size_label,quantity,unit_price*quantity AS line_total
        FROM order_items WHERE order_id=? ORDER BY id`,[order.id]),
      orderReturns(pool,order,{admin:true})
    ]);
    return render(req,res,'Sipariş ayrıntısı',orderDetail(req,res,order,items,returns,filters,error),error?.status,
      '<script src="/admin-shipping.js?v=1" defer></script>');
  }

  router.get(base+'/:reference',requireManagementAccess,withFilters(detail));
  router.post(base+'/:reference/kargo',requireManagementAccess,withFilters(async(req,res,filters)=>{
    try {
      await updateShipping(pool,req.params.reference,req.body || {},req.user.id);
      return res.redirect(303,url(detailPath(req.params.reference),filters,true)+'#kargo-duzenle');
    } catch (error) {
      if (!(error instanceof ShippingError)) throw error;
      if (error.status===404) return unavailable(req,res,error.message);
      return detail(req,res,filters,error);
    }
  }));
}

module.exports = { createAdminOrders };
