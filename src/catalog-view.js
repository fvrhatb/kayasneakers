'use strict';

const { escapeHtml: e, icon, brandLogo } = require('./view');
const { defaultBanner } = require('./storefront-data');

const currency = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const money = amount => currency.format(Number(amount));
const productPath = row => '/urun/' + encodeURIComponent(row.slug);

function collection(items, heading = 'h2', badges) {
  return `<div class="ks-cards">${items.map(row => {
    const campaign = badges?.get(Number(row.id));
    return `<div class="ks-card-shell"><a class="ks-card" href="${e(productPath(row))}">
    <div class="ks-photo">${row.image_url ? `<img loading="lazy" src="${e(row.image_url)}" alt="">` : ''}
      <span class="ks-card-arrow" aria-hidden="true">↗</span></div>
    <div class="ks-card-info"><div><small>${e(row.brand_name)}</small><${heading}>${e(row.name)}</${heading}></div><strong>${money(row.price)}</strong></div></a>
    ${campaign ? `<a class="ks-campaign-badge" href="/ayakkabilar?kampanya=${encodeURIComponent(campaign.id)}" aria-label="${e(campaign.label)} kampanyasına dahil ürünleri göster">
      <span>${e(campaign.label)}</span>${icon('arrow')}</a>` : ''}</div>`;
  }).join('')}</div>`;
}

function homeSection(id, title, href, linkText, content, className) {
  return `<section class="home-section ${className}" id="${id}" aria-labelledby="${id}-baslik">
    <header class="home-section-heading"><h2 id="${id}-baslik">${title}</h2>
      ${href ? `<a class="home-text-link" href="${href}">${linkText} ${icon('arrow')}</a>` : ''}</header>
    ${content}</section>`;
}

function bannerLink(banner, className) {
  return banner.button_label && banner.button_url
    ? `<a class="${className}" href="${e(banner.button_url)}">${e(banner.button_label)} ${icon('arrow')}</a>`
    : '';
}

function homeHero(banner) {
  const custom = banner && Object.entries(defaultBanner).some(([field,value])=>banner[field]!==value);
  const current = custom ? banner : defaultBanner;
  const image = `<img src="${e(current.image_url)}"${custom?'':' width="1536" height="1024"'} alt="" fetchpriority="high">`;
  const actions = bannerLink(current,'home-primary') + (custom ? '' :
    `<a class="home-hero-link" href="#yeni-gelenler">Yeni gelenler ${icon('down')}</a>`);
  return `<section class="home-hero${custom ? ' home-hero-custom' : ''}" aria-labelledby="vitrin-baslik">
      <div class="home-hero-media">
        ${image}
      </div>
      <div class="wrap home-hero-inner"><div class="home-hero-copy">
        <h1 id="vitrin-baslik">${e(current.title)}</h1>
        ${current.description ? `<p>${e(current.description)}</p>` : ''}
        ${actions ? `<div class="home-hero-actions">${actions}</div>` : ''}
      </div></div>
    </section>`;
}

function bannerCard(banner) {
  return `<article class="home-banner">
    <div class="home-banner-media"><img src="${e(banner.image_url)}" alt="" loading="lazy"></div>
    <div class="home-banner-copy">
      <h2>${e(banner.title)}</h2>
      ${banner.description ? `<p>${e(banner.description)}</p>` : ''}
      ${bannerLink(banner, 'home-text-link')}
    </div>
  </article>`;
}

function home({items,categories,brands,banners = [],featured = [],badges}) {
  const [heroBanner, ...extraBanners] = banners;
  const categoryCards = categories.map(category => `<a class="home-category" href="/ayakkabilar?kategori=${encodeURIComponent(category.slug)}">
    <span class="home-category-photo">${category.image_url ? `<img src="${e(category.image_url)}" alt="" loading="lazy">` : icon('grid')}</span>
    <span class="home-category-label"><span><strong>${e(category.name)}</strong><small>${e(category.count)} model</small></span>
      <span class="home-card-arrow">${icon('arrow')}</span></span></a>`).join('');
  const brandCards = brands.map(brand => `<a class="home-brand" href="/ayakkabilar?marka=${encodeURIComponent(brand.name)}">
    <span class="home-brand-mark">${brandLogo(brand)}${!brand.logo_url ? `<strong>${e(brand.name)}</strong>` : ''}</span>
    <span class="home-brand-meta"><span>${brand.logo_url ? e(brand.name) : ''}${Number(brand.count) ? `<small>${e(brand.count)} model</small>` : ''}</span>${icon('arrow')}</span></a>`).join('');
  const arrivals = items.length ? collection(items,'h3',badges) :
    '<div class="ks-empty"><h3>Yeni modeller hazırlanıyor.</h3><p>Yayımlanan ayakkabıları burada görebilirsin.</p></div>';
  return `<div class="shop-home">
    ${homeHero(heroBanner)}
    <div class="wrap home-shop-content">
      ${extraBanners.length ? `<div class="home-banner-grid">${extraBanners.map(bannerCard).join('')}</div>` : ''}
      ${featured.length ? homeSection('one-cikanlar','Öne çıkanlar','','',collection(featured,'h3',badges),'home-featured') : ''}
      ${homeSection('yeni-gelenler','Yeni gelenler','/ayakkabilar?sirala=yeni','Tüm yeni ürünler',arrivals,'home-arrivals')}
      ${categories.length ? homeSection('kategoriler','Kategoriye göre alışveriş','/kategoriler','Tüm kategoriler',`<div class="home-category-grid">${categoryCards}</div>`,'home-categories') : ''}
      ${brands.length ? homeSection('markalar','Markalar','/markalar','Tüm markalar',`<div class="home-brand-grid">${brandCards}</div>`,'home-brands') : ''}
    </div>
  </div>`;
}

function productStructuredData(p, variants, siteUrl, photos, reviews) {
  const url = new URL(productPath(p), siteUrl).href;
  const images = [...new Set(photos.map(photo => new URL(photo.url,siteUrl).href))];
  const colorImages = new Map();
  for (const photo of photos) {
    if (photo.color && !colorImages.has(photo.color)) colorImages.set(photo.color, new URL(photo.url,siteUrl).href);
  }
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [{
      '@type': 'ProductGroup', '@id': url + '#model', name: p.name, description: p.description, image: images.length ? images : undefined,
      productGroupID: String(p.id), brand: { '@type': 'Brand', name: p.brand_name }, url,
      aggregateRating: reviews?.count ? {'@type':'AggregateRating',ratingValue:reviews.average,reviewCount:reviews.count} : undefined,
      variesBy: ['https://schema.org/color', 'https://schema.org/size'],
      hasVariant: variants.map(v => ({
        '@type': 'Product', name: `${p.name} · ${v.color} · ${v.size_label}`, sku: v.sku,
        color: v.color, size: v.size_label, image: colorImages.get(v.color) || images[0], isVariantOf: { '@id': url + '#model' },
        offers: { '@type': 'Offer', url: `${url}#sku-${v.id}`, price: String(p.price), priceCurrency: 'TRY',
          availability: 'https://schema.org/' + (v.stock > 0 ? 'InStock' : 'OutOfStock') }
      }))
    }, {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Ayakkabılar', item: new URL('/ayakkabilar',siteUrl).href },
        { '@type': 'ListItem', position: 2, name: p.name, item: url }
      ]
    }]
  };
  return `<script type="application/ld+json">${JSON.stringify(schema).replace(/</g, '\\u003c')}</script>`;
}

module.exports = { home, collection, productStructuredData, productPath, money };
