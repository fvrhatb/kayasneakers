'use strict';

const { page, escapeHtml: e, icon } = require('./view');
const { money, productPath } = require('./catalog-view');
const { fulfillmentLabels } = require('./order-shipping');
const { hasManagementAccess } = require('./roles');

const links = [
  ['home','/hesabim','Hesap özeti','grid'],
  ['orders','/hesabim/siparisler','Siparişlerim','parcel'],
  ['favorites','/hesabim/favoriler','Favorilerim','heart'],
  ['addresses','/hesabim/adresler','Adreslerim','pin'],
  ['profile','/hesabim/profil','Profil ve giriş','account'],
  ['sessions','/hesabim/oturumlar','Aktif oturumlar','clock']
];
const date = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeZone:'Europe/Istanbul'});
const style = '<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/account-page.css?v=2"><link rel="stylesheet" href="/account-panel.css?v=1">';
const orderStatuses = {pending:'Ödeme bekliyor',failed:'Ödeme başarısız',refunded:'Ücret iade edildi'};

function csrfField(res) {
  return `<input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">`;
}

function accountFrame(req,res,{section,title,body,status=200,head=''}) {
  const user = req.user;
  const initial = Array.from(user.name.trim())[0]?.toLocaleUpperCase('tr') ?? 'K';
  const nav = links.map(([key,href,label,shape])=>`<li><a href="${href}"${section===key ? ' aria-current="page"' : ''}>${icon(shape)}<span>${label}</span></a></li>`).join('');
  const shell = `<section class="wrap checkout-page customer-panel">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span>
      ${section === 'home' ? '<span aria-current="page">Hesabım</span>' : `<a href="/hesabim">Hesabım</a><span aria-hidden="true">/</span><span aria-current="page">${e(title)}</span>`}</nav>
    <header class="checkout-page-heading"><h1>${e(title)}</h1></header>
    <div class="customer-panel-layout">
      <aside class="checkout-block customer-nav-card">
        <div class="customer-identity"><span class="customer-avatar" aria-hidden="true">${e(initial)}</span><div><strong>${e(user.name)}</strong><small>${e(user.email)}</small></div></div>
        <nav aria-label="Hesap menüsü"><ul>${nav}${user.has_password ? `<li><a href="/hesabim/profil#eposta-degistir">${icon('edit')}<span>E-posta değiştir</span></a></li>
          <li><a href="/hesabim/profil#sifre-degistir">${icon('edit')}<span>Şifre değiştir</span></a></li>` : ''}${hasManagementAccess(user.role) ? `<li><a href="/yonetim">${icon('sliders')}<span>Yönetim paneli</span></a></li>` : ''}</ul></nav>
        <form class="account-signout" method="post" action="/hesabim/cikis">${csrfField(res)}<button type="submit">Çıkış yap ${icon('arrow')}</button></form>
      </aside>
      <div class="customer-panel-content">${body}</div>
    </div>
  </section>`;
  return res.status(status).set('Cache-Control','private, no-store').send(page({title,body:shell,user,path:'/hesabim',noindex:true,
    bodyClass:'shop-checkout-page',head:style+head}));
}

function emptyState(shape,title,message,action='') {
  return `<div class="customer-empty"><span class="checkout-icon">${icon(shape)}</span><strong>${title}</strong><p>${message}</p>${action}</div>`;
}

function orderRow(order) {
  const status = order.payment_status === 'paid' ? fulfillmentLabels[order.fulfillment_status] : orderStatuses[order.payment_status];
  const amount = order.currency === 'TRY' ? money(order.total) : `${e(order.total)} ${e(order.currency)}`;
  return `<li><a href="/hesabim/siparisler/${encodeURIComponent(order.reference)}">
    <span class="checkout-icon">${icon('parcel')}</span><span class="customer-order-detail">
      <strong>${e(date.format(new Date(Number(order.created_epoch)*1000)))}</strong><small>${e(order.reference)}</small></span>
    <span class="customer-order-total"><strong>${amount}</strong><small>${e(status)}</small></span>${icon('arrow')}</a></li>`;
}

function orderList(orders) {
  return orders.length ? `<ul class="customer-order-list">${orders.map(orderRow).join('')}</ul>` :
    emptyState('parcel','Henüz siparişin yok','İlk siparişini verdiğinde durumunu burada görebilirsin.');
}

function overview({user,addressCount,favoriteCount,orders}) {
  const firstName = user.name.trim().split(/\s+/)[0];
  const tiles = [
    ['orders','Siparişlerim',orders.length ? 'Son siparişlerini takip et' : 'Sipariş geçmişine git'],
    ['favorites','Favorilerim',`${favoriteCount} kayıtlı ürün`],
    ['addresses','Adreslerim',`${addressCount} kayıtlı adres`]
  ];
  return `<section class="customer-welcome checkout-block" aria-labelledby="customer-welcome-title">
    <h2 id="customer-welcome-title">Merhaba, ${e(firstName)}</h2>
    <a href="/ayakkabilar">Alışverişe devam et ${icon('arrow')}</a>
  </section>
  <div class="customer-tiles">${tiles.map(([key,label,hint])=>{
    const [,href,,shape] = links.find(([section])=>key === section);
    return `<a class="checkout-block customer-tile" href="${href}"><span class="checkout-icon">${icon(shape)}</span>
      <span><strong>${label}</strong><small>${hint}</small></span>${icon('arrow')}</a>`;
  }).join('')}</div>
  <section class="checkout-block" aria-labelledby="customer-recent-title">
    <header class="checkout-block-heading customer-block-header"><h2 id="customer-recent-title">Son siparişler</h2>
      ${orders.length ? `<a href="/hesabim/siparisler">Tüm siparişler ${icon('arrow')}</a>` : ''}</header>
    ${orderList(orders)}
  </section>`;
}

function favoritesPanel(res,{items,more,pageNumber,removed}) {
  const pageLink = number => '/hesabim/favoriler' + (number > 1 ? '?sayfa='+number : '');
  return `${removed ? '<p class="account-feedback account-success" role="status">Ürün favorilerinden kaldırıldı.</p>' : ''}
    ${items.length ? `<ul class="customer-favorite-list">${items.map(product=>`<li class="checkout-block customer-favorite">
      <a class="customer-favorite-product" href="${e(productPath(product))}">
        <span class="customer-favorite-photo">${product.image_url ? `<img src="${e(product.image_url)}" alt="" loading="lazy" width="320" height="240">` : icon('bag')}</span>
        <span class="customer-favorite-label"><small>${e(product.brand_name)}</small><strong>${e(product.name)}</strong><span>${money(product.price)}</span></span>
      </a><form method="post" action="/hesabim/favoriler/kaldir">${csrfField(res)}
        <input type="hidden" name="product_id" value="${e(product.id)}"><input type="hidden" name="sayfa" value="${pageNumber}">
        <button type="submit" aria-label="${e(product.name)} ürününü favorilerden kaldır">${icon('trash')} Kaldır</button>
      </form></li>`).join('')}</ul>` : `<section class="checkout-block" aria-label="Favori listesi">
      ${emptyState('heart','Favori listen boş','Bir ürünü beğendiğinde ürün sayfasından favorilerine ekleyebilirsin.',
      `<a class="checkout-primary" href="/ayakkabilar">Ayakkabıları keşfet ${icon('arrow')}</a>`)}</section>`}
    ${pageNumber > 1 || more ? `<nav class="customer-pagination" aria-label="Favori sayfaları">${pageNumber>1 ? `<a href="${pageLink(pageNumber-1)}">Önceki sayfa</a>` : ''}
      ${more ? `<a href="${pageLink(pageNumber+1)}">Sonraki sayfa</a>` : ''}</nav>` : ''}`;
}

function addressesPanel(req,res,{addresses,editor,editing,notice,error,addressEditor}) {
  const list = addresses.map(address=>{
    const [first,...lines] = String(address.address_text).split(/\r?\n/);
    const body = first === address.recipient && lines.length ? lines.join('\n') : address.address_text;
    return `<li class="checkout-block customer-address"><span class="checkout-icon">${icon('pin')}</span>
      <h2>${e(address.label)}</h2><strong>${e(address.recipient)}</strong><p>${e(body)}</p>
      <div class="customer-address-actions">
        <a href="/hesabim/adresler/${e(address.id)}/duzenle#checkout-address-editor" aria-label="${e(address.label)} adresini düzenle">${icon('edit')} Düzenle</a>
        <form method="post" action="/hesabim/adresler/kaldir">${csrfField(res)}<input type="hidden" name="address_id" value="${e(address.id)}">
          <button type="submit" aria-label="${e(address.label)} adresini kaldır">${icon('trash')} Kaldır</button>
        </form>
      </div></li>`;
  }).join('');
  const action = editing ? `/hesabim/adresler/${e(editing)}/duzenle` : '/hesabim/adresler';
  return `${notice ? `<p class="account-feedback account-success" role="status">${e(notice)}</p>` : ''}
    ${error ? `<p class="account-feedback" role="alert">${e(error)}</p>` : ''}
    <section class="checkout-block customer-address-editor" aria-label="Adres düzenleyici">
      ${addressEditor(editor,res.locals.csrfToken,req.user.name,{action,edit:Boolean(editing)})}
      ${editing ? '<a class="customer-cancel" href="/hesabim/adresler">Düzenlemekten vazgeç</a>' : ''}
    </section>
    ${list ? `<ul class="customer-address-list">${list}</ul>` : `<section class="checkout-block" aria-label="Adres listesi">
      ${emptyState('pin','Kayıtlı adresin yok','Burada eklediğin adresleri ödeme sırasında seçebilirsin.')}</section>`}`;
}

module.exports = { accountFrame, overview, orderList, favoritesPanel, addressesPanel };
