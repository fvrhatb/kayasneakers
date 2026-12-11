'use strict';

const { hasManagementAccess } = require('./roles');

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => escapes[char]);

const catalogLinks = [
  ['/ayakkabilar', 'Tüm Ayakkabılar'],
  ['/ayakkabilar?sirala=yeni', 'Yeni Gelenler'],
  ['/markalar', 'Markalar'],
  ['/ayakkabilar?stok=1', 'Stoktakiler']
];

const helpLinks = [
  ['/siparis-takibi', 'Sipariş Takibi'],
  ['/kargo-ve-teslimat', 'Kargo ve Teslimat'],
  ['/iade-ve-degisim', 'İade ve Değişim'],
  ['/iletisim', 'İletişim']
];

const iconShapes = {
  search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.4 15.4 4.1 4.1"/>',
  account: '<circle cx="12" cy="8" r="3.2"/><path d="M5 20v-1a7 7 0 0 1 14 0v1"/>',
  heart: '<path d="M20.5 8.9c0 4.5-8.5 9.7-8.5 9.7s-8.5-5.2-8.5-9.7a4.5 4.5 0 0 1 8.5-2 4.5 4.5 0 0 1 8.5 2Z"/>',
  pin: '<path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.3"/>',
  edit: '<path d="m4 16 11-11a2.8 2.8 0 0 1 4 4L8 20H4zm9.7-9.7 4 4"/>',
  bag: '<path d="M5 8.5h14l1 12H4l1-12Z"/><path d="M9 10.5V6a3 3 0 1 1 6 0v4.5"/>',
  parcel: '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5Z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9m-4.25-15.75 8.5 4.5"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  sliders: '<path d="M4 7h10m4 0h2M4 17h2m4 0h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  arrow: '<path d="M4.5 12h14m-5.5-5.5 5.5 5.5-5.5 5.5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  down: '<path d="M12 4.5v14M6.5 13l5.5 5.5 5.5-5.5"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14m-7-7v14"/>',
  trash: '<path d="M4 6h16m-14 0 1 14h10l1-14M9 6V4h6v2M10 10v6m4-6v6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  cross: '<path d="m6.5 6.5 11 11m0-11-11 11"/>',
  refresh: '<path d="M20 9a8 8 0 1 0 .3 5.7M20 4v5h-5"/>',
  alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v4.5m0 3.5h.01"/>',
  chart: '<path d="M4 4v16h16M8 16v-4m5 4V8m5 8V5"/>',
  invoice: '<path d="M6 3h9l3 3v15H6zM14 3v4h4M9 11h6m-6 4h6"/>'
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${iconShapes[name]}</svg>`;
}

function navLink(href, label, current, className = '') {
  const isCurrent = current === href ? ' aria-current="page"' : '';
  const style = className ? ` class="${className}"` : '';
  return `<a href="${href}"${isCurrent}${style}>${label}</a>`;
}

function activeShopPath(path) {
  if (path?.startsWith('/ayakkabilar?') && !catalogLinks.some(([href]) => href === path)) return '/ayakkabilar';
  return path;
}

function shopBrand() {
  return `<a class="shop-brand" href="/" aria-label="Kaya Sneakers ana sayfa">
    <img src="/brand/kaya-maskot.png" alt="" width="64" height="64">
    <span class="shop-wordmark">KAYA<span>SNEAKERS</span></span>
  </a>`;
}

function brandLogo(brand) {
  return brand.logo_url ? `<img class="shop-brand-logo" src="${escapeHtml(brand.logo_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
}

function accountAction(user, current) {
  const label = `${icon('account')}<span>Hesabım</span>`;
  if (!hasManagementAccess(user?.role)) return navLink('/hesabim', label, current, 'shop-action shop-action-account');
  return `<details class="shop-account">
          <summary class="shop-action shop-action-account">${label}${icon('chevron')}</summary>
          <div class="shop-account-links">
            ${navLink('/hesabim/profil', `${icon('account')}<span>Profilim</span>`, current)}
            ${navLink('/yonetim', `${icon('grid')}<span>Yönetim Paneli</span>`, current)}
          </div>
        </details>`;
}

function shopHeader({user, query, current, brandSearch = [], brandName, campaignSearch}) {
  const searchLabel = campaignSearch ? 'Kampanyalı ürünlerde ara' : brandName ? `${brandName} modellerinde ara` :
    brandSearch.length ? 'Seçili markalarda ara' : 'Ayakkabı, marka veya model ara';
  return `<header class="shop-header">
    <div class="wrap shop-header-main">
      ${shopBrand()}
      <form class="shop-search" role="search" aria-label="Katalog araması" action="/ayakkabilar" method="get">
        <label class="shop-visually-hidden" for="shop-search-query">${escapeHtml(searchLabel)}</label>
        <input type="search" id="shop-search-query" name="q" placeholder="${escapeHtml(searchLabel)}" value="${escapeHtml(query)}" maxlength="100">
        ${campaignSearch ? `<input type="hidden" name="kampanya" value="${escapeHtml(campaignSearch)}">` : ''}
        ${brandSearch.map(name => `<input type="hidden" name="marka" value="${escapeHtml(name)}">`).join('')}
        <button type="submit" aria-label="Ara">${icon('search')}</button>
      </form>
      <nav class="shop-actions" aria-label="Hesap ve sepet">
        ${accountAction(user, current)}
        ${navLink('/sepet', `${icon('bag')}<span>Sepetim</span>`, current, 'shop-action shop-action-bag')}
      </nav>
    </div>
    <div class="shop-header-bar">
      <div class="wrap shop-header-bar-inner">
        <nav class="shop-catalog-nav" aria-label="Katalog">${catalogLinks.map(([href, label]) => navLink(href, label, current)).join('')}</nav>
        <nav class="shop-utilities" aria-label="Mağaza işlemleri">
          ${navLink('/siparis-takibi', `${icon('parcel')}<span>Sipariş Takibi</span>`, current, 'shop-track')}
        </nav>
      </div>
    </div>
  </header>`;
}

function shopFooter(user, current) {
  const groups = [
    ['Katalog', catalogLinks],
    ['Müşteri Hizmetleri', helpLinks],
    ['Mağaza', [['/', 'Ana Sayfa'], ['/hesabim', 'Hesabım'], ['/sepet', 'Sepetim'],
      ...(hasManagementAccess(user?.role) ? [['/yonetim', 'Yönetim']] : [])]]
  ];
  return `<footer class="shop-footer">
    <div class="wrap">
      <div class="shop-footer-main">
        <div class="shop-footer-brand">${shopBrand()}<p>Çok markalı sneaker mağazası.</p></div>
        <nav class="shop-footer-nav" aria-label="Alt menü">${groups.map(([heading, links]) =>
          `<div><h2>${heading}</h2><ul>${links.map(([href, label]) => `<li>${navLink(href, label, current)}</li>`).join('')}</ul></div>`).join('')}</nav>
      </div>
      <div class="shop-footer-end"><small>© ${new Date().getUTCFullYear()} Kaya Sneakers</small></div>
    </div>
  </footer>`;
}

function page({title, seoTitle, body, user, path, description, noindex, siteUrl, imageUrl, ogType = 'website',
  head = '', query, navigationPath = path, bodyClass, brandSearch, brandName, campaignSearch}) {
  const e = escapeHtml;
  const name = seoTitle || (title === 'Kaya Sneakers' ? title : title + ' · Kaya Sneakers');
  const canonical = siteUrl && path && path.startsWith('/') && !path.startsWith('//') ? siteUrl + path : '';
  const desc = description || 'Kaya Sneakers ayakkabı mağazası.';
  const socialImage = siteUrl ? new URL(imageUrl || '/twitter-image.jpg', siteUrl).href : '/twitter-image.jpg';
  const current = activeShopPath(navigationPath);
  return `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(name)}</title><meta name="description" content="${e(desc)}">
${noindex ? '<meta name="robots" content="noindex, nofollow">' : ''}
${canonical ? `<link rel="canonical" href="${e(canonical)}"><meta property="og:url" content="${e(canonical)}">` : ''}
<meta property="og:type" content="${e(ogType)}">
<meta property="og:title" content="${e(name)}"><meta property="og:description" content="${e(desc)}">
<meta property="og:image" content="${e(socialImage)}"><meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${e(name)}"><meta name="twitter:description" content="${e(desc)}"><meta name="twitter:image" content="${e(socialImage)}">
<link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/catalog.css?v=3"><link rel="stylesheet" href="/shop-shell.css?v=2">${hasManagementAccess(user?.role) ? '<script src="/photo.js?v=6" defer></script><script src="/shop-account.js" defer></script>' : ''}${head}
</head><body${bodyClass ? ' class="'+e(bodyClass)+'"' : ''}><a class="skip" href="#icerik">İçeriğe geç</a>
${shopHeader({user, query, current, brandSearch, brandName, campaignSearch})}
<main id="icerik" tabindex="-1">${body}</main>
${shopFooter(user, current)}</body></html>`;
}
module.exports = { page, escapeHtml, icon, brandLogo };
