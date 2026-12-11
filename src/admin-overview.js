'use strict';

const { page, escapeHtml: e, icon } = require('./view');
const { money } = require('./catalog-view');
const { fulfillmentLabels } = require('./order-shipping');

const number = new Intl.NumberFormat('tr-TR');
const date = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeZone:'Europe/Istanbul'});
const links = [
  ['/yonetim','Genel bakış','grid'],
  ['/yonetim/siparisler','Siparişler','parcel'],
  ['/yonetim/musteriler','Müşteriler','account'],
  ['/yonetim/kargo','Kargo ve teslimat','parcel'],
  ['/yonetim/kuponlar','Kupon ve kampanyalar','sliders'],
  ['/yonetim/e-postalar','Sipariş e-postaları','invoice'],
  ['/yonetim/iadeler','İade ve değişim','refresh'],
  ['/yonetim/odeme-incelemeleri','Ödeme incelemeleri','invoice'],
  ['/yonetim/raporlar','Satış ve stok raporları','chart'],
  ['/yonetim/islem-gecmisi','İşlem geçmişi','clock'],
  ['/yonetim/stok','Düşük stok','alert'],
  ['/yonetim/stok-bildirimleri','Stok bildirimleri','invoice'],
  ['/yonetim/urunler','Ürünler','bag'],
  ['/yonetim/yorumlar','Ürün yorumları','invoice'],
  ['/yonetim/katalog','Marka ve kategori','sliders'],
  ['/yonetim/vitrin','Vitrin ayarları','grid'],
  ['/yonetim/magaza-sayfalari','Mağaza sayfaları','invoice'],
  ['/yonetim/medya','Medya','plus'],
  ['/yonetim/onbellek','Önbellek durumu','refresh']
];

function managementLayout(req,res,{title,active,body,head='',status=200}) {
  const visibleLinks = req.user?.role==='owner' ? [...links,['/yonetim/yoneticiler','Yöneticiler','account']] : links;
  const nav = visibleLinks.map(([url,text,shape])=>`<li><a href="${url}"${url===active ? ' aria-current="page"' : ''}>${icon(shape)}<span>${text}</span></a></li>`).join('');
  return res.status(status).set('Cache-Control','private, no-store').send(page({title,noindex:true,user:req.user,navigationPath:active,
    bodyClass:'shop-checkout-page',head:'<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/admin-overview.css?v=1">'+head,
    body:`<section class="wrap checkout-page management-page">
      <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Mağaza</a><span aria-hidden="true">/</span>
        ${active==='/yonetim' ? '<span aria-current="page">Yönetim</span>' : `<a href="/yonetim">Yönetim</a><span aria-hidden="true">/</span><span aria-current="page">${e(title)}</span>`}</nav>
      <header class="checkout-page-heading"><h1>${e(title)}</h1><a class="management-shop" href="/">Vitrini aç ${icon('arrow')}</a></header>
      <div class="management-layout">
        <nav class="management-sidebar" aria-label="Yönetim menüsü"><ul>${nav}</ul></nav>
        <div class="management-content">${body}</div>
      </div>
    </section>`}));
}

function metricCards(counts) {
  const cards = [
    ['orders','Hazırlanacak sipariş','parcel','/yonetim/siparisler'],
    ['returns','Açık iade ve değişim','refresh','/yonetim/iadeler'],
    ['reviews','Ödeme incelemesi','invoice','/yonetim/odeme-incelemeleri'],
    ['lowStock','Düşük stoklu numara','alert','/yonetim/stok']
  ];
  return `<ul class="management-metrics" aria-label="Mağaza özeti">${cards.map(([key,name,shape,href])=>`<li>
    <a class="checkout-block management-metric" href="${href}" data-metric="${key}">
      <span class="checkout-icon">${icon(shape)}</span><strong>${number.format(counts[key])}</strong><span>${name}</span>${icon('arrow')}
    </a></li>`).join('')}</ul>`;
}

function orderQueue(orders) {
  return `<section class="checkout-block" aria-labelledby="management-orders-heading">
    <header class="checkout-block-heading management-card-head"><h2 id="management-orders-heading">Hazırlanacak siparişler</h2>
      <a href="/yonetim/siparisler">Tüm siparişler ${icon('arrow')}</a></header>
    ${orders.length ? `<ul class="management-order-list">${orders.map(order=>{
      const dateTime = new Date(Number(order.created_epoch)*1000);
      const total = order.currency === 'TRY' ? money(order.total) : `${e(order.total)} ${e(order.currency)}`;
      return `<li><a href="/yonetim/siparisler/${encodeURIComponent(order.reference)}">
        <span class="checkout-icon">${icon('parcel')}</span>
        <span><strong><time datetime="${dateTime.toISOString()}">${e(date.format(dateTime))}</time></strong><small>${e(order.reference)}</small></span>
        <span class="management-order-status"><strong>${total}</strong><small>${e(fulfillmentLabels[order.fulfillment_status])}</small></span>${icon('arrow')}
      </a></li>`;
    }).join('')}</ul>` : '<p class="checkout-block-body management-empty">Hazırlanmayı bekleyen sipariş yok.</p>'}
  </section>`;
}

function stockList(rows) {
  if (!rows.length) return '<p class="checkout-block-body management-empty">Düşük stoklu numara yok.</p>';
  return `<ul class="management-stock-list">${rows.map(row=>{
    const variant = encodeURIComponent(row.id);
    const href = '/yonetim/urunler/'+encodeURIComponent(row.product_id)+'?varyant='+variant+'#varyant-'+variant;
    const stock = number.format(row.stock), reserved = number.format(row.reserved), available = number.format(row.available);
    return `<li><a href="${href}">
      <span class="management-stock-product"><strong>${e(row.product_name)}</strong><small>${e(row.color)} · ${e(row.size_label)} numara · ${e(row.sku)}</small></span>
      <dl class="management-stock-values">
        <div><dt>Fiziksel</dt><dd>${stock}</dd></div><div><dt>Ayrılan</dt><dd>${reserved}</dd></div>
        <div><dt>Satılabilir</dt><dd class="management-stock-available">${available}</dd></div>
      </dl>${icon('arrow')}
    </a></li>`;
  }).join('')}</ul>`;
}

function managementOverview(req,res,{counts,orders,lowStock}) {
  return managementLayout(req,res,{title:'Yönetim paneli',active:'/yonetim',body:`${metricCards(counts)}${orderQueue(orders)}
    <section class="checkout-block" aria-labelledby="management-stock-heading">
      <header class="checkout-block-heading management-card-head"><h2 id="management-stock-heading">Düşük stok uyarıları</h2>
        <a href="/yonetim/stok">Stok listesini aç ${icon('arrow')}</a></header>
      ${stockList(lowStock)}
    </section>`});
}

module.exports = { managementLayout, managementOverview };
