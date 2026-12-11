'use strict';

const { escapeHtml: e, icon } = require('./view');
const { money, productPath } = require('./catalog-view');

function gallery(photos) {
  const [first] = photos;
  const interactive = photos.length > 1 || Boolean(first?.color);
  return `<section class="pdp-gallery" aria-label="Ürün fotoğrafları">
    <div class="pdp-stage" data-pdp-stage>
      ${first ? `<img class="pdp-stage-image" src="${e(first.url)}" alt="${e(first.alt)}" fetchpriority="high">
        <p class="pdp-photo-empty" data-pdp-photo-error hidden>Bu fotoğraf yüklenemedi.</p>` :
        '<p class="pdp-photo-empty">Bu ürünün fotoğrafı hazırlanıyor.</p>'}
      ${interactive ? `<div class="pdp-photo-controls" hidden>
        <button type="button" class="pdp-photo-prev" aria-label="Önceki fotoğraf">${icon('arrow')}</button>
        <button type="button" class="pdp-photo-next" aria-label="Sonraki fotoğraf">${icon('arrow')}</button>
      </div><span class="pdp-photo-count" aria-hidden="true" hidden></span>` : ''}
    </div>
    ${interactive ? `<ul class="pdp-photo-list" aria-label="Fotoğraf seç">
      ${photos.map((photo,index)=>`<li><a class="pdp-thumb" href="${e(photo.url)}" data-pdp-thumb data-photo-color="${e(photo.color)}"
        data-photo-alt="${e(photo.alt)}" aria-label="${e(photo.alt)}"${index===0?' aria-current="true"':''}>
        <img src="${e(photo.url)}" alt="" width="88" height="68" loading="lazy"></a></li>`).join('')}
    </ul><span class="shop-visually-hidden" data-pdp-photo-status role="status"></span>` : ''}
  </section>`;
}

function purchase(variants, token) {
  const groups = new Map();
  for (const variant of variants) {
    if (!groups.has(variant.color)) groups.set(variant.color,[]);
    groups.get(variant.color).push(variant);
  }
  const colors = [...groups.keys()];
  const initial = variants.find(variant=>Number(variant.stock)>0)?.color || colors[0];
  const available = variants.some(variant=>Number(variant.stock)>0);
  return `<form class="pdp-purchase" method="post" action="/sepet/ekle" data-pdp-purchase>
    <input type="hidden" name="_csrf" value="${e(token)}"><input type="hidden" name="quantity" value="1">
    ${colors.length ? `<p class="pdp-color-label"${colors.length>1?' hidden':''}>Renk <strong data-pdp-current-color>${e(initial)}</strong></p>` : ''}
    ${colors.length > 1 ? `<fieldset class="pdp-colors" hidden>
      <legend class="shop-visually-hidden">Renk seç</legend>
      <div class="pdp-option-row">${colors.map(color=>`<label class="pdp-option pdp-color-option">
        <input type="radio" name="renk" value="${e(color)}"${color===initial?' checked':''}>
        <span>${e(color)}</span></label>`).join('')}</div></fieldset>` : ''}
    ${colors.length ? `<fieldset class="pdp-sizes"><legend>Numara</legend>
      ${[...groups].map(([color,sizes])=>`<div class="pdp-size-group" data-pdp-size-color="${e(color)}">
        ${colors.length>1?`<p class="pdp-size-color">${e(color)}</p>`:''}
        <div class="pdp-option-row">${sizes.map(v=>`<label id="sku-${e(v.id)}" class="pdp-option pdp-size-option">
          <input type="radio" name="variant_id" value="${e(v.id)}" ${v.stock>0?'required':'disabled'}
            aria-label="${e(v.color)}, ${e(v.size_label)} numara${v.stock>0?'':', tükendi'}" data-size-label="${e(v.size_label)}">
          <span>${e(v.size_label)}</span></label>`).join('')}</div>
      </div>`).join('')}
    </fieldset>` : ''}
    <p class="pdp-stock-message" data-pdp-stock-message role="status">${available?'Bir numara seç.':variants.length?'Bu ürün şu anda tükendi.':'Bu modelin numaraları henüz satışa açılmadı.'}</p>
    <button class="pdp-add" type="submit"${available?'':' disabled'}>${icon('bag')} <span>${available?'Sepete ekle':variants.length?'Tükendi':'Stokta yok'}</span></button>
  </form>`;
}

function favoriteAction(product, token, saved) {
  const label = saved ? 'Favorilerden çıkar' : 'Favorilere ekle';
  const contents = `${icon('heart')} <span>${label}</span>`;
  return `<form class="pdp-favorite-form" method="post" action="${e(productPath(product))}/favori">
    <input type="hidden" name="_csrf" value="${e(token)}">
    <button class="pdp-favorite${saved ? ' pdp-favorite-saved' : ''}" type="submit" name="action" value="${saved ? 'remove' : 'add'}">${contents}</button>
  </form>`;
}

function stockAlert(product,variants,token,{signedIn=false,emailVerified=false,subscribedIds=new Set(),selectedId=null,notice=null}={}) {
  const subscribed = signedIn ? variants.filter(variant=>subscribedIds.has(Number(variant.id))) : [];
  const choices = Number(product.price)>0 ? variants.filter(variant=>Number(variant.stock)<=0 &&
    (!signedIn || !subscribedIds.has(Number(variant.id)))) : [];
  if (!choices.length && !subscribed.length && !notice) return '';

  const selected = Number(selectedId);
  const opened = Boolean(notice || subscribed.length || variants.some(variant=>Number(variant.id)===selected));
  const selectedChoice = choices.some(variant=>Number(variant.id)===selected);
  const action = `${e(productPath(product))}/stok-bildirimi`;
  const csrf = `<input type="hidden" name="_csrf" value="${e(token)}">`;
  const variantLabel = variant=>e(`${variant.color} · ${variant.size_label} numara`);
  const [description,buttonLabel] = !signedIn
    ? ['Giriş yaptıktan sonra seçtiğin renk ve numara için e-posta bildirimi isteyebilirsin.','Giriş yap ve devam et']
    : emailVerified
      ? ['Seçtiğin renk ve numara stoğa girdiğinde hesabındaki adrese bir e-posta göndeririz.','Bildirim iste']
      : ['Stok bildirimi isteyebilmek için önce e-posta adresini doğrula.','E-postamı doğrula'];
  return `<details id="stok-bildirimi" class="pdp-stock-alert"${opened?' open':''}>
    <summary>${icon('clock')} <span>Stoğa gelince haber ver</span>${icon('chevron')}</summary>
    <div class="pdp-stock-alert-body">
      ${notice ? `<p class="pdp-stock-alert-notice" role="${notice.error?'alert':'status'}">${e(notice.message)}</p>` : ''}
      ${choices.length ? `<form class="pdp-stock-alert-form" method="post" action="${action}">
        ${csrf}
        <p id="stok-bildirimi-aciklama">${description}</p>
        <label for="stok-bildirimi-varyant">Renk ve numara</label>
        <select id="stok-bildirimi-varyant" name="variant_id" aria-describedby="stok-bildirimi-aciklama" required>
          <option value="" disabled${selectedChoice?'':' selected'}>Renk ve numara seç</option>
          ${choices.map(variant=>`<option value="${e(variant.id)}"${Number(variant.id)===selected?' selected':''}>${variantLabel(variant)}</option>`).join('')}
        </select>
        <button type="submit" name="action" value="subscribe">${buttonLabel}</button>
      </form>` : ''}
      ${subscribed.length ? `<ul class="pdp-stock-alert-list" aria-label="Bekleyen stok bildirimleri">${subscribed.map(variant=>`<li>
        <form method="post" action="${action}">${csrf}<input type="hidden" name="variant_id" value="${e(variant.id)}">
          <span><strong>${variantLabel(variant)}</strong>${emailVerified ? `<small>${icon('check')} Bildirim açık</small>` :
            '<small><a href="/hesabim/profil#eposta-dogrulama">E-posta doğrulaması bekleniyor</a></small>'}</span>
          <button type="submit" name="action" value="cancel" aria-label="${variantLabel(variant)} için bildirimi iptal et">İptal et</button>
        </form></li>`).join('')}</ul>` : ''}
    </div>
  </details>`;
}

function productDetail(product, variants, photos, token, favorite = false, stockNotice, reviewSection = '') {
  const category = product.category_slug && product.category_name
    ? `<span aria-hidden="true">/</span><a href="/ayakkabilar?kategori=${encodeURIComponent(product.category_slug)}">${e(product.category_name)}</a>` : '';
  return `<article class="wrap pdp">
    <nav class="pdp-breadcrumb" aria-label="Sayfa yolu">
      <a href="/">Ana sayfa</a><span aria-hidden="true">/</span><a href="/ayakkabilar">Ayakkabılar</a>${category}
      <span aria-hidden="true">/</span><span aria-current="page">${e(product.name)}</span>
    </nav>
    <div class="pdp-layout">
      <header class="pdp-intro">
        <a class="pdp-brand" href="/ayakkabilar?marka=${encodeURIComponent(product.brand_name)}">${e(product.brand_name)}</a>
        <h1>${e(product.name)}</h1>
        <p class="pdp-price">${money(product.price)}</p>
        ${reviewSection ? '<a class="pdp-reviews-jump" href="#degerlendirmeler">Ürün değerlendirmeleri</a>' : ''}
      </header>
      ${gallery(photos)}
      <div class="pdp-actions">
        ${purchase(variants, token)}
        ${stockAlert(product,variants,token,stockNotice)}
        ${favoriteAction(product, token, favorite)}
      </div>
      <div class="pdp-info">
        ${product.description ? `<details open><summary>Ürün bilgileri</summary><p>${e(product.description)}</p></details>` : ''}
        <nav class="pdp-help" aria-label="Teslimat ve iade">
          <a href="/kargo-ve-teslimat">${icon('parcel')} Kargo ve teslimat ${icon('arrow')}</a>
          <a href="/iade-ve-degisim">İade ve değişim ${icon('arrow')}</a>
        </nav>
      </div>
    </div>${reviewSection}
  </article>`;
}

module.exports = { productDetail };
