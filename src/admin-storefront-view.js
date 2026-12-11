'use strict';

const { escapeHtml: e, icon } = require('./view');
const { imageUrl } = require('./catalog-data');
const { managementLayout } = require('./admin-overview');

const path = '/yonetim/vitrin';
const head = '<link rel="stylesheet" href="/admin-storefront.css?v=1"><script src="/admin-storefront.js?v=1" defer></script>';

function cardHeading(id, title, shape) {
  return `<header class="checkout-block-heading"><span class="checkout-icon">${icon(shape)}</span><h2 id="${id}">${title}</h2></header>`;
}

function bannerField(name, label, value, limit, attributes = '') {
  return `<div class="checkout-field">
    <label for="${name}">${label}</label>
    <input id="${name}" name="${name}" value="${e(value)}" maxlength="${limit}"${attributes}>
  </div>`;
}

function bannerEditor(banner, index, expand) {
  const field = 'banner_' + (index + 1);
  const label = `Banner ${index + 1}`;
  let source;
  try { source = imageUrl(banner.image_url); } catch { source = null; }
  return `<details class="admin-storefront-banner" data-photo-group${expand ? ' open' : ''}>
    <summary>
      <span>${label}</span>
      <span class="admin-storefront-banner-title" data-banner-title>${e(banner.title || 'Boş')}</span>
      ${icon('chevron')}
    </summary>
    <div class="admin-storefront-banner-body">
      <div class="admin-storefront-photo">
        <div class="admin-storefront-preview">
          <img ${source ? `src="${e(source)}"` : 'hidden'} alt="${label} görsel önizlemesi" width="360" height="200" referrerpolicy="no-referrer" data-photo-preview>
          <span aria-hidden="true">Görsel önizlemesi</span>
        </div>
        <div class="admin-storefront-fields">
          <div class="checkout-field">
            <label for="${field}_file">Fotoğraf yükle</label>
            <input id="${field}_file" type="file" data-product-photo="banner" accept="image/jpeg,image/png,image/webp" aria-describedby="${field}_file_help">
            <p class="admin-storefront-help" id="${field}_file_help">JPEG, PNG veya WebP · En fazla 5 MB.</p>
          </div>
          ${bannerField(field + '_image_url', 'Görsel adresi', banner.image_url, 2048, ' dir="ltr" spellcheck="false" placeholder="/media/… veya https://…" data-photo-url')}
          <p class="admin-storefront-upload-status" role="status" data-upload-feedback></p>
        </div>
      </div>
      ${bannerField(field + '_title', 'Başlık', banner.title, 100, ' data-banner-title-input')}
      <div class="checkout-field">
        <label for="${field}_description">Açıklama <small>(isteğe bağlı)</small></label>
        <textarea id="${field}_description" name="${field}_description" maxlength="240" rows="2">${e(banner.description)}</textarea>
      </div>
      <div class="admin-storefront-button-fields">
        ${bannerField(field + '_button_label', 'Düğme metni', banner.button_label, 60, ' aria-describedby="admin-storefront-cta-help"')}
        ${bannerField(field + '_button_url', 'Düğme bağlantısı', banner.button_url, 500, ' dir="ltr" spellcheck="false" placeholder="/ayakkabilar" aria-describedby="admin-storefront-cta-help"')}
      </div>
      <button class="admin-storefront-clear" type="button" data-clear-banner aria-label="Alanları temizle (${label})" hidden>Alanları temizle</button>
    </div>
  </details>`;
}

function bannerSection(banners, error) {
  return `<section class="checkout-block" aria-labelledby="admin-storefront-banners">
    ${cardHeading('admin-storefront-banners', 'Ana sayfa bannerları', 'grid')}
    <div class="checkout-block-body admin-storefront-fields">
      <p class="admin-storefront-help">Bannerlar burada verilen sırayla görünür. Banner eklemek için başlık ve görsel girin. Üç bannerın alanları boşsa varsayılan ana sayfa bannerı gösterilir.</p>
      <p class="admin-storefront-help" id="admin-storefront-cta-help">Düğme eklemek için metni ve / ile başlayan mağaza bağlantısını birlikte girin.</p>
      <noscript><p class="admin-storefront-help">Yükleme için JavaScript’i etkinleştirin. Medya bölümünden bir görsel adresi kopyalayıp kullanabilirsiniz.</p></noscript>
      ${Array.from({length: 3}, (_, index) => bannerEditor(banners[index] || {}, index, index === 0 || (Boolean(error) && Boolean(banners[index])))).join('')}
    </div>
  </section>`;
}

function orderedSection({ suffix, title, shape, help, field, count, itemLabel, options, ids, empty }) {
  const id = 'admin-storefront-' + suffix;
  return `<section class="checkout-block" aria-labelledby="${id}">
    ${cardHeading(id, title, shape)}
    <div class="checkout-block-body admin-storefront-fields">
      <p class="admin-storefront-help" id="${id}-help">${help}</p>
      ${options.length ? '' : `<p class="admin-storefront-empty">${empty}</p>`}
      <div class="admin-storefront-selects"${options.length ? '' : ' hidden'}>
        ${Array.from({length: count}, (_, index) => {
          const control = `${id}-${index + 1}`;
          const selected = String(ids[index] ?? '');
          return `<div class="checkout-field">
            <label for="${control}">${index + 1}. ${itemLabel}</label>
            <select id="${control}" name="${field}" aria-describedby="${id}-help">
              <option value="">Seçilmedi</option>
              ${options.map(({id, label}) => `<option value="${e(id)}"${String(id) === selected ? ' selected' : ''}>${e(label)}</option>`).join('')}
            </select>
          </div>`;
        }).join('')}
      </div>
    </div>
  </section>`;
}

function renderStorefront(req, res, { settings, revision, products, categories, error, status = 200, saved }) {
  const notice = error ? `<p class="admin-storefront-notice" role="alert">${e(error.message ?? error)}</p>` :
    saved ? '<p class="admin-storefront-notice is-saved" role="status">Vitrin ayarları kaydedildi.</p>' : '';
  return managementLayout(req, res, { title: 'Vitrin ayarları', active: path, head, status, body: `
    ${notice}
    <form class="admin-storefront-form" method="post" action="${path}">
      <input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">
      <input type="hidden" name="revision" value="${e(revision)}">
      ${bannerSection(settings.banners, error)}
      ${orderedSection({ suffix: 'featured', title: 'Öne çıkan ürünler', shape: 'bag', field: 'featured_id', count: 8, itemLabel: 'ürün',
        help: 'Yayındaki ürünleri vitrinde görünecek sırayla birer kez seçin. Hepsini boş bırakırsanız ana sayfada öne çıkan ürünler bölümü gizlenir.',
        options: products.map(({id, name, brand_name}) => ({ id, label: brand_name ? brand_name + ' · ' + name : name })), ids: settings.featured,
        empty: 'Yayında ürün yok. <a href="/yonetim/urunler">Ürünleri yönet</a>' })}
      ${orderedSection({ suffix: 'categories', title: 'Kategori sırası', shape: 'sliders', field: 'category_id', count: 6, itemLabel: 'kategori',
        help: 'Ana sayfada öncelik vermek istediğiniz kategorileri sırayla birer kez seçin. Diğer uygun kategoriler alfabetik sırayla eklenir.',
        options: categories.map(({id, name}) => ({ id, label: name })), ids: settings.categories,
        empty: 'Henüz kategori yok. <a href="/yonetim/katalog#kategoriler">Kategorileri yönet</a>' })}
      <div class="admin-storefront-actions">
        <p class="admin-storefront-help">Kaydettiğiniz değişiklikler ana sayfada yayınlanır.</p>
        <button class="checkout-primary" type="submit">Vitrin ayarlarını kaydet</button>
      </div>
    </form>` });
}

module.exports = { renderStorefront };
