'use strict';

const { escapeHtml: e, icon } = require('./view');
const { money, productPath } = require('./catalog-view');
const { imageUrl, productVersion, productSeoVersion, variantVersion } = require('./catalog-data');
const { managementLayout } = require('./admin-overview');

const productsPath = '/yonetim/urunler';
const newPath = productsPath + '/yeni';
const catalogPath = '/yonetim/katalog';
const editPath = id => productsPath + '/' + id;
const csrf = token => `<input type="hidden" name="_csrf" value="${e(token)}">`;
const statuses = { draft:'Taslak', published:'Yayında', archived:'Arşivde' };
const statusFilters = { taslak:'draft', yayinda:'published', arsiv:'archived' };
const quantity = new Intl.NumberFormat('tr-TR');
const date = new Intl.DateTimeFormat('tr-TR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Istanbul'});
const number = value => quantity.format(Number(value) || 0);
const head = '<link rel="stylesheet" href="/admin-products.css?v=1">';

function productsPage(req,res,{title,body,status,active=productsPath}) {
  return managementLayout(req,res,{title,body,status,active,head});
}

function productListUrl(filters, pageNo=1) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q',filters.q);
  if (filters.status) params.set('durum',filters.status);
  if (pageNo>1) params.set('sayfa',pageNo);
  return productsPath + (params.size ? '?'+params : '');
}

function state(status) {
  return `<span class="admin-product-state" data-state="${e(status)}">${e(statuses[status])}</span>`;
}

function preview(url, label, attrs='') {
  let source;
  try { source = imageUrl(url); } catch { source = null; }
  return `<img ${source ? `src="${e(source)}"` : 'hidden'} alt="${e(label)}" ${attrs}>`;
}

function cardHeading(id, title, shape) {
  return `<header class="checkout-block-heading"><span class="checkout-icon">${icon(shape)}</span><h2 id="${id}">${title}</h2></header>`;
}

function message(error, saved) {
  if (error) return `<p class="admin-product-feedback" role="alert">${e(error.message)}</p>`;
  return saved ? `<p class="admin-product-feedback is-saved" role="status">${e(saved)}</p>` : '';
}

function renderProductList(req,res,{rows,filters,pageNo,more}) {
  const filtered = filters.q || filters.status;
  const body = `<section class="checkout-block" aria-labelledby="admin-products-heading">
    <header class="checkout-block-heading admin-product-list-head">
      <span class="checkout-icon">${icon('bag')}</span><h2 id="admin-products-heading">Ürün listesi</h2>
      <a class="checkout-primary" href="${newPath}">${icon('plus')} Yeni ürün</a>
    </header>
    <form class="admin-product-filter checkout-block-body" method="get" action="${productsPath}">
      <label>Ürün ara<input type="search" name="q" maxlength="120" value="${e(filters.q)}" placeholder="Model, marka veya SKU"></label>
      <div><label for="admin-product-filter-status">Yayın durumu</label><select id="admin-product-filter-status" name="durum"><option value="">Tümü</option>${Object.entries(statusFilters).map(([key,value])=>
        `<option value="${key}"${filters.status===key?' selected':''}>${statuses[value]}</option>`).join('')}</select></div>
      <div class="admin-product-actions"><button class="checkout-primary" type="submit">Filtrele</button>${filtered ? `<a class="admin-product-link" href="${productsPath}">Temizle</a>` : ''}</div>
    </form>
    ${rows.length ? `<div class="admin-product-columns" aria-hidden="true"><span>Ürün</span><span>Fiyat</span><span>Satılabilir stok</span><span>Durum</span></div>
      <ul class="admin-product-list">${rows.map(row=>`<li>
        <a class="admin-product-row" href="${editPath(row.id)}">
          <span class="admin-product-cell"><span class="admin-product-thumb">${row.image_url ? preview(row.image_url,'','loading="lazy"') : icon('bag')}</span>
          <span><strong>${e(row.name)}</strong><small>${e(row.brand_name)}${row.category_name ? ' · '+e(row.category_name) : ''}</small></span></span>
          <span><strong>${money(row.price)}</strong><small class="admin-mobile-label">Fiyat</small></span>
          <span><strong>${number(row.available)} çift</strong><small>${number(row.variant_count)} varyant</small></span>
          <span class="admin-product-row-status">${state(row.status)}${icon('arrow')}</span>
        </a>
      </li>`).join('')}</ul>`
      : `<div class="checkout-block-body admin-product-empty">
        <strong>${filtered ? 'Aramana uygun ürün bulunamadı.' : 'Henüz ürün eklenmedi.'}</strong>
        <a class="admin-product-link" href="${filtered ? productsPath : newPath}">${filtered ? 'Tüm ürünleri göster' : 'İlk ürünü ekle'} ${icon('arrow')}</a>
      </div>`}
  </section>
  ${pageNo>1 || more ? `<nav class="management-pagination" aria-label="Ürün sayfaları">
    ${pageNo>1 ? `<a href="${e(productListUrl(filters,pageNo-1))}">Önceki sayfa</a>` : ''}${more ? `<a href="${e(productListUrl(filters,pageNo+1))}">Sonraki sayfa</a>` : ''}
  </nav>` : ''}`;
  return productsPage(req,res,{title:'Ürünler',body});
}

function photoPicker(value, mode, required=false) {
  const gallery = mode === 'gallery';
  const seo = mode === 'seo';
  const address = `<label>${seo ? 'Sosyal paylaşım görseli adresi' : 'Görsel adresi'}<input name="${seo ? 'seo_image_url' : 'image_url'}" maxlength="2048" value="${e(value)}" placeholder="https://…"${seo ? ' data-photo-url dir="ltr" spellcheck="false" aria-describedby="admin-seo-defaults"' : ''}${required ? ' required' : ''}></label>`;
  const label = seo ? 'Sosyal paylaşım görseli' : gallery ? 'Galeri fotoğrafı' : 'Kapak fotoğrafı';
  return `<div class="admin-photo-picker">
    <div class="admin-photo-preview">
      ${preview(value,label+' önizlemesi','data-photo-preview')}
      <span aria-hidden="true">${icon('bag')}</span>
    </div>
    <div class="admin-photo-fields">
      <label>${gallery ? 'Yeni görsel seç' : label}<input type="file" data-product-photo="${mode}" accept="image/jpeg,image/png,image/webp"${seo ? ' aria-describedby="admin-seo-file-help"' : ''}></label>
      <p class="admin-product-help"${seo ? ' id="admin-seo-file-help"' : ''}>JPEG, PNG veya WebP · En fazla 5 MB.</p>
      <p class="admin-product-upload" data-upload-feedback role="status"></p>
      ${required || seo ? address : `<details><summary>Görsel adresi</summary>${address}</details>`}
    </div>
  </div>`;
}

function productForm(product,brands,categories,token,version) {
  const editing = Boolean(product.id);
  return `<form class="checkout-block-body admin-product-form" method="post" action="${editing ? editPath(product.id) : productsPath}">
    ${csrf(token)}${editing ? `<input type="hidden" name="version" value="${e(version)}">` : ''}
    <div class="admin-product-fields">
      <label class="admin-product-wide">Model adı<input name="name" maxlength="180" value="${e(product.name)}" required></label>
      <div><label for="admin-product-brand">Marka</label><select id="admin-product-brand" name="brand_id" required><option value="">Marka seçin</option>${brands.map(b=>`<option value="${b.id}"${String(b.id)===String(product.brand_id)?' selected':''}>${e(b.name)}</option>`).join('')}</select></div>
      <div><label for="admin-product-category">Kategori</label><select id="admin-product-category" name="category_id"><option value="">Kategorisiz</option>${categories.map(c=>`<option value="${c.id}"${String(c.id)===String(product.category_id)?' selected':''}>${e(c.name)}</option>`).join('')}</select></div>
      <label>Satış fiyatı (₺)<input inputmode="decimal" name="price" maxlength="13" value="${e(product.price)}" placeholder="2499,90" required></label>
      ${editing ? `<div><label for="admin-product-status">Yayın durumu</label><select id="admin-product-status" name="status">${Object.entries(statuses).map(([key,label])=>`<option value="${key}"${product.status===key?' selected':''}>${label}</option>`).join('')}</select></div>` : ''}
      <details class="admin-product-wide"${product.slug && !editing?' open':''}><summary>Kalıcı ürün adresi</summary>
        <label>Adres kısaltması<input name="slug" maxlength="180" value="${e(product.slug)}" placeholder="model-adi" ${editing?'readonly':''}></label>
        ${editing ? '' : '<p class="admin-product-help">Boş bırakırsan model adından oluşturulur.</p>'}
      </details>
      <label class="admin-product-wide">Açıklama<textarea name="description" maxlength="6000" rows="4">${e(product.description)}</textarea></label>
    </div>
    ${photoPicker(product.image_url,'cover')}
    <div class="admin-product-actions"><button class="checkout-primary" type="submit">${editing ? 'Ürünü kaydet' : 'Taslak oluştur'} ${icon('arrow')}</button>
      ${editing ? '' : '<span>Sonraki adımda renk, numara ve stok ekleyebilirsin.</span>'}</div>
  </form>`;
}

function renderNewProduct(req,res,{brands,categories,token,values={},error}) {
  return productsPage(req,res,{title:'Yeni ürün',status:error?.status,body:`
    <a class="admin-product-link admin-product-back" href="${productsPath}">← Ürünlere dön</a>
    ${message(error)}
    <section class="checkout-block" aria-labelledby="admin-new-product">
      ${cardHeading('admin-new-product','Ürün bilgileri','bag')}
      ${brands.length ? productForm(values,brands,categories,token) : `<div class="checkout-block-body admin-product-empty">
        <strong>Ürün eklemek için önce bir marka oluştur.</strong>
        <a class="checkout-primary" href="${catalogPath}#marka-ekle">${icon('plus')} Marka ekle</a>
      </div>`}
    </section>`});
}

function seoForm(product, values, token, version, conflict) {
  return `<form class="checkout-block-body admin-product-form" method="post" action="${editPath(product.id)}/seo">
    ${csrf(token)}<input type="hidden" name="version" value="${e(version)}">
    <div class="admin-product-fields">
      <p id="admin-seo-defaults" class="admin-product-help admin-product-wide">Arama sonuçları ve sosyal paylaşımlar için kullanılır. Bir alanı boş bırakıp kaydettiğinde ürünün kendi bilgisi kullanılır.</p>
      <label class="admin-product-wide">SEO başlığı <small>(en fazla 120 karakter)</small>
        <input name="seo_title" maxlength="120" value="${e(values.seo_title)}" aria-describedby="admin-seo-defaults"></label>
      <label class="admin-product-wide">SEO açıklaması <small>(en fazla 320 karakter)</small>
        <textarea name="seo_description" maxlength="320" rows="4" aria-describedby="admin-seo-defaults">${e(values.seo_description)}</textarea></label>
    </div>
    ${photoPicker(values.seo_image_url,'seo')}
    <div class="admin-product-actions"><button class="checkout-primary" type="submit">SEO bilgilerini kaydet</button>
      ${conflict ? `<a class="admin-product-link" href="${editPath(product.id)}#urun-seo">Güncel SEO bilgilerini aç ${icon('refresh')}</a>` : ''}</div>
  </form>`;
}

function galleryForm(photo, productId, colors, token) {
  const imageId = photo.image_id || photo.id;
  const colorId = 'admin-photo-color-'+e(imageId || 'new');
  return `<form class="admin-product-form admin-subform" method="post" action="${editPath(productId)}/fotograflar">
    ${csrf(token)}${imageId ? `<input type="hidden" name="image_id" value="${e(imageId)}">` : ''}
    ${photoPicker(photo.image_url,'gallery',true)}
    <div class="admin-product-fields">
      <label class="admin-product-wide">Fotoğraf açıklaması<input name="alt_text" maxlength="240" value="${e(photo.alt_text)}" placeholder="Yan açı, taban detayı…"></label>
      <div><label for="${colorId}">Renk</label><select id="${colorId}" name="color"><option value="">Tüm renkler</option>${[...new Set([...colors,photo.color].filter(Boolean))].map(color=>
        `<option value="${e(color)}"${color===photo.color?' selected':''}>${e(color)}</option>`).join('')}</select></div>
      <label>Görüntülenme sırası<input name="sort_order" type="number" min="0" max="9999" value="${e(photo.sort_order ?? 0)}"></label>
    </div>
    <div class="admin-product-actions"><button class="checkout-primary" type="submit">${imageId?'Fotoğrafı kaydet':'Fotoğraf ekle'}</button>
      ${imageId?'<button class="admin-product-secondary" type="submit" name="action" value="remove" formnovalidate>Galeriden kaldır</button>':''}</div>
  </form>`;
}

function variantForm(row,productId,token,version) {
  const editing = Boolean(row.variant_id);
  return `<form class="admin-product-form admin-subform" method="post" action="${editPath(productId)}/varyantlar">
    ${csrf(token)}${editing ? `<input type="hidden" name="variant_id" value="${e(row.variant_id)}"><input type="hidden" name="version" value="${e(version)}">` : ''}
    <div class="admin-product-fields">
      <label>Renk<input name="color" list="admin-product-colors" maxlength="80" required value="${e(row.color)}" placeholder="Örn. Krem"></label>
      <label>Numara<input name="size_label" maxlength="32" required value="${e(row.size_label)}" placeholder="Örn. 42⅔"></label>
      <label>SKU<input name="sku" maxlength="100" required value="${e(row.sku)}" placeholder="Örn. MODEL-KREM-42"></label>
      <label>Fiziksel stok (çift)<input name="stock" type="number" step="1" min="0" max="4294967295" required value="${e(row.stock ?? 0)}"></label>
      <label class="admin-product-wide">Stok değişikliği nedeni <small>${editing ? '(adet değişirse zorunlu)' : '(isteğe bağlı)'}</small>
        <input name="reason" maxlength="255" value="${e(row.reason)}" placeholder="Örn. Yeni ürün girişi"></label>
    </div>
    <div class="admin-product-actions"><button class="checkout-primary" type="submit">${editing ? 'Varyantı kaydet' : 'Renk ve numara ekle'}</button></div>
  </form>`;
}

function renderProductEditor(req,res,{product,brands,categories,variants,photos,moves,token,error,scope}) {
  const p = product;
  const draft = req.body || {};
  const variantDraft = scope === 'variant' ? draft : {};
  const photoDraft = scope === 'photo' ? draft : {};
  const seoError = scope === 'seo' ? error : null;
  const colors = [...new Set(variants.map(v=>v.color))];
  const available = v => Math.max(0,Number(v.stock)-Number(v.reserved));
  const saved = req.query.kaydedildi;
  const body = `<div class="admin-product-toolbar"><a class="admin-product-link" href="${productsPath}">← Ürünlere dön</a>
      ${p.status==='published' ? `<a class="admin-product-link" href="${e(productPath(p))}">Vitrinde gör ${icon('arrow')}</a>` : ''}</div>
    <section class="checkout-block admin-product-overview" aria-label="Ürün özeti">
      <span class="admin-product-thumb">${p.image_url ? preview(p.image_url,'') : icon('bag')}</span>
      <div><small>${e(p.brand_name)}${p.category_name ? ' · '+e(p.category_name) : ''}</small><strong>${money(p.price)}</strong></div>
      <div><small>Satılabilir stok</small><strong>${number(variants.reduce((sum,v)=>sum+available(v),0))} çift</strong></div>
      ${state(p.status)}
    </section>
    <nav class="admin-product-jumps" aria-label="Ürün düzenleme bölümleri">
      <a href="#urun-bilgileri">${icon('edit')} Ürün ve fiyat</a><a href="#fotograflar">${icon('grid')} Fotoğraflar</a><a href="#urun-seo">${icon('search')} SEO ve paylaşım</a><a href="#renk-numara">${icon('parcel')} Renk, numara ve stok</a>
    </nav>
    ${message(seoError ? null : error,saved==='taslak'?'Taslak oluşturuldu. Ürünü yayımlamadan önce renk ve numara ekle.':saved==='1'?'Değişiklik kaydedildi.':'')}
    ${error?.status===409 && !seoError ? `<a class="admin-product-link" href="${editPath(p.id)}">Güncel kaydı aç ${icon('refresh')}</a>` : ''}
    <section class="checkout-block admin-product-section" id="urun-bilgileri" tabindex="-1" aria-labelledby="admin-product-fields-title">
      ${cardHeading('admin-product-fields-title','Ürün ve fiyat','edit')}
      ${message(null,saved==='urun'?'Ürün bilgileri kaydedildi.':'')}
      ${productForm(scope==='product'?{...p,...draft,id:p.id,slug:p.slug}:p,brands,categories,token,scope==='product'?draft.version:productVersion(p))}
    </section>
    <section class="checkout-block admin-product-section" id="fotograflar" tabindex="-1" aria-labelledby="admin-photo-title">
      ${cardHeading('admin-photo-title','Fotoğraf galerisi','grid')}
      ${message(null,saved==='foto'?'Galeri güncellendi.':'')}
      <div class="checkout-block-body admin-product-stack">
        <p class="admin-product-help">Vitrinde önce kapak fotoğrafı, ardından galeri görselleri gösterilir.</p>
        ${photos.map(photo=>{
          const open = String(photo.id)===photoDraft.image_id;
          return `<details class="admin-gallery-row"${open?' open':''}>
            <summary><span class="admin-product-thumb">${preview(photo.image_url,'','loading="lazy"')}</span>
              <span><strong>${e(photo.alt_text||'Fotoğraf')}</strong><small>${e(photo.color||'Tüm renkler')} · Sıra ${e(photo.sort_order)}</small></span>${icon('chevron')}</summary>
            ${galleryForm(open?photoDraft:photo,p.id,colors,token)}
          </details>`;
        }).join('')}
        <h3>Yeni galeri fotoğrafı</h3>${galleryForm(photoDraft.image_id?{}:photoDraft,p.id,colors,token)}
      </div>
    </section>
    <section class="checkout-block admin-product-section" id="urun-seo" tabindex="-1" aria-labelledby="admin-product-seo-title"${seoError ? ' autofocus' : ''}>
      ${cardHeading('admin-product-seo-title','SEO ve paylaşım','search')}
      ${message(seoError,saved==='seo'?'SEO bilgileri kaydedildi.':'')}
      ${seoForm(p,seoError ? draft : p,token,seoError ? draft.version : productSeoVersion(p),seoError?.status===409)}
    </section>
    <section class="checkout-block admin-product-section" id="renk-numara" tabindex="-1" aria-labelledby="admin-stock-title">
      ${cardHeading('admin-stock-title','Renk, numara ve stok','parcel')}
      <div class="checkout-block-body admin-product-stack">
        ${message(null,saved==='stok'?'Renk, numara ve stok kaydedildi.':'')}
        <datalist id="admin-product-colors">${colors.map(color=>`<option value="${e(color)}"></option>`).join('')}</datalist>
        ${variants.length ? `<a class="admin-product-link" href="#numara-ekle">${icon('plus')} Renk ve numara ekle</a>
          <div class="admin-variant-columns" aria-hidden="true"><span>Renk ve numara</span><span>Fiziksel</span><span>Ayrılan</span><span>Satılabilir</span></div>
          ${variants.map(v=>{
            const active = String(v.id)===variantDraft.variant_id;
            const open = active || String(v.id)===req.query.varyant;
            return `<details class="admin-variant-row" id="varyant-${e(v.id)}"${open?' open':''}>
              <summary><span><strong>${e(v.color)} · ${e(v.size_label)}</strong><small>${e(v.sku)}</small></span>
                <span><small class="admin-mobile-label">Fiziksel</small><strong>${number(v.stock)}</strong></span>
                <span><small class="admin-mobile-label">Ayrılan</small><strong>${number(v.reserved)}</strong></span>
                <span><small class="admin-mobile-label">Satılabilir</small><strong>${number(available(v))}</strong></span>${icon('chevron')}</summary>
              ${variantForm(active?variantDraft:{...v,variant_id:v.id},p.id,token,active?variantDraft.version:variantVersion(v))}
            </details>`;
          }).join('')}` : '<p class="admin-product-help">Bu ürün için henüz renk ve numara eklenmedi.</p>'}
        <h3 id="numara-ekle" tabindex="-1">Yeni renk ve numara</h3>${variantForm(variantDraft.variant_id?{}:variantDraft,p.id,token)}
      </div>
    </section>
    ${moves.length ? `<section class="checkout-block" aria-labelledby="admin-stock-history">
      ${cardHeading('admin-stock-history','Son stok hareketleri','refresh')}
      <ul class="admin-stock-history">${moves.map(move=>{
        const source = move.return_request_id ? `<a href="/yonetim/iadeler/${e(move.return_request_id)}">Talep #${e(move.return_request_id)}</a>` :
          move.order_ref ? `<a href="/yonetim/siparisler/${e(encodeURIComponent(move.order_ref))}">Sipariş ${e(move.order_ref)}</a>` : e(move.actor);
        return `<li><span><strong>${e(move.sku)} · ${number(move.stock_before)} → ${number(move.stock_after)}</strong><small>${e(move.reason)}</small></span>
          <span><small>${e(date.format(new Date(Number(move.created_epoch)*1000)))}</small>${source}</span></li>`;
      }).join('')}</ul>
    </section>` : ''}`;
  return productsPage(req,res,{title:p.name,body,status:error?.status});
}

module.exports = { productsPath,newPath,editPath,statusFilters,renderProductList,renderNewProduct,renderProductEditor };
