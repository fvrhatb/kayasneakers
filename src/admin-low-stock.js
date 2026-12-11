'use strict';

const { escapeHtml: e, icon } = require('./view');
const { CatalogError, field, id, pageNumber, updateVariantStock, variantVersion } = require('./catalog-data');
const { LOW_STOCK_LIMIT, loadLowStock } = require('./admin-overview-data');
const { managementLayout } = require('./admin-overview');

const base = '/yonetim/stok';
const number = new Intl.NumberFormat('tr-TR');
const styles = '<link rel="stylesheet" href="/admin-low-stock.css?v=1">';

function stockFilters(query) {
  return {
    q:field(query.q,'Ürün araması',120,false),
    size:field(query.numara,'Numara',32,false),
    page:pageNumber(query.sayfa)
  };
}

function stockUrl(path,filters,saved=false) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q',filters.q);
  if (filters.size) params.set('numara',filters.size);
  if (filters.page>1) params.set('sayfa',filters.page);
  if (saved) params.set('kaydedildi','1');
  return path+(params.size?'?'+params:'');
}

const productUrl = (productId,variantId) => `/yonetim/urunler/${productId}?varyant=${variantId}#varyant-${variantId}`;
const hidden = (name,value) => `<input type="hidden" name="${name}" value="${e(value)}">`;

function filterForm(filters,sizes) {
  const choices = filters.size && !sizes.includes(filters.size) ? [...sizes,filters.size] : sizes;
  return `<form class="checkout-block-body admin-stock-filters" method="get" action="${base}" role="search" aria-label="Düşük stok arama ve filtreleme">
    <div><label for="admin-stock-query">Ürün ara</label>
      <input type="search" id="admin-stock-query" name="q" maxlength="120" value="${e(filters.q)}" placeholder="Model adı veya SKU"></div>
    <div><label for="admin-stock-size">Numara</label><select id="admin-stock-size" name="numara">
      <option value="">Tüm numaralar</option>${choices.map(size=>`<option value="${e(size)}"${size===filters.size?' selected':''}>${e(size)}</option>`).join('')}
    </select></div>
    <div class="admin-stock-filter-actions"><button class="checkout-primary" type="submit">${icon('sliders')} Filtrele</button>
      ${filters.q || filters.size ? `<a class="admin-stock-link" href="${base}">Temizle</a>` : ''}</div>
  </form>`;
}

function stockRow(row,filters,token,attempt) {
  const active = attempt?.variantId===row.id && attempt.productId===row.product_id;
  const version = variantVersion(row);
  const draft = active && attempt.form.version===version ? attempt.form : {};
  const target = stockUrl(base+'/'+row.product_id+'/'+row.id,filters);
  const label = 'admin-stock-quantity-'+row.id;
  return `<li class="admin-stock-item">
    <details class="admin-stock-row" name="admin-stock-edit"${active?' open':''}>
      <summary>
        <span class="admin-stock-product"><strong>${e(row.product_name)}</strong><small>${e(row.color)} · ${e(row.size_label)} numara · ${e(row.sku)}</small></span>
        <span class="admin-stock-value"><small>Fiziksel</small><strong>${number.format(row.stock)}</strong></span>
        <span class="admin-stock-value"><small>Ayrılan</small><strong>${number.format(row.reserved)}</strong></span>
        <span class="admin-stock-value is-available" data-empty="${Number(row.available)===0}"><small>Satılabilir</small><strong>${number.format(row.available)}</strong></span>
        <span class="admin-stock-edit-label">Düzenle ${icon('chevron')}</span>
      </summary>
      <form class="admin-stock-form" method="post" action="${e(target)}">
        ${hidden('_csrf',token)}${hidden('version',version)}
        <div><label for="${label}">Yeni fiziksel stok (çift)</label>
          <input type="number" id="${label}" name="stock" inputmode="numeric" min="0" max="4294967295" step="1" required
            value="${e(typeof draft.stock==='string'?draft.stock:row.stock)}"></div>
        <div><label for="admin-stock-reason-${row.id}">Değişiklik nedeni</label>
          <input id="admin-stock-reason-${row.id}" name="reason" maxlength="255" required value="${e(typeof draft.reason==='string'?draft.reason:'')}" placeholder="Örn. Yeni teslimat"></div>
        <button class="checkout-primary" type="submit">Stoğu kaydet</button>
        <a class="admin-stock-link" href="${e(productUrl(row.product_id,row.id))}">Ürün detayını aç ${icon('arrow')}</a>
      </form>
    </details>
  </li>`;
}

function stockContent({rows,more,sizes},filters,token,attempt,saved) {
  const active = attempt && rows.some(row=>row.id===attempt.variantId && row.product_id===attempt.productId);
  const filtered = filters.q || filters.size;
  const pageLink = pageNo => e(stockUrl(base,{...filters,page:pageNo}));
  return `${attempt ? `<div class="admin-stock-feedback" role="alert" tabindex="-1" autofocus>${e(attempt.error.message)}
    ${!active && attempt.error.status!==404 ? `<a href="${e(productUrl(attempt.productId,attempt.variantId))}">Ürün detayını aç</a>` : ''}
  </div>` : saved ? '<p class="admin-stock-feedback is-saved" role="status">Stok güncellendi.</p>' : ''}
  <section class="checkout-block" aria-labelledby="admin-stock-heading">
    <header class="checkout-block-heading admin-stock-head"><span class="checkout-icon">${icon('parcel')}</span><h2 id="admin-stock-heading">Stok uyarıları</h2>
      <span class="admin-stock-threshold">${number.format(LOW_STOCK_LIMIT)} çift ve altı</span>
    </header>
    ${filterForm(filters,sizes)}
    ${rows.length ? `<div class="admin-stock-columns" aria-hidden="true"><span>Ürün ve numara</span><span>Fiziksel</span><span>Ayrılan</span><span>Satılabilir</span></div>
      <ul class="admin-stock-list" role="list">${rows.map(row=>stockRow(row,filters,token,attempt)).join('')}</ul>` :
      `<div class="checkout-block-body admin-stock-empty"><strong>${filtered?'Filtrelere uyan düşük stoklu numara yok.':'Düşük stoklu numara yok.'}</strong>
        ${filtered ? `<a class="admin-stock-link" href="${base}">Filtreleri temizle ${icon('arrow')}</a>` :
          '<a class="admin-stock-link" href="/yonetim/urunler">Ürünlere git</a>'}
      </div>`}
  </section>
  ${filters.page>1 || more ? `<nav class="management-pagination" aria-label="Düşük stok sayfaları">
    ${filters.page>1?`<a href="${pageLink(filters.page-1)}">Önceki sayfa</a>`:''}
    ${more?`<a href="${pageLink(filters.page+1)}">Sonraki sayfa</a>`:''}</nav>` : ''}`;
}

// Registered inside the catalog management router.
function registerLowStock(router,pool) {
  async function render(req,res,filters,attempt) {
    const saved = req.query.kaydedildi==='1';
    const result = await loadLowStock(pool,filters.page,filters);
    if (!attempt && filters.page>1 && !result.rows.length) {
      if (saved) return res.redirect(303,stockUrl(base,{...filters,page:1},true));
      throw new CatalogError('Sayfa bulunamadı.',404);
    }
    const body = stockContent(result,filters,res.locals.csrfToken,attempt,saved);
    return managementLayout(req,res,{title:'Düşük stok',active:base,body,head:styles,status:attempt?.error.status});
  }
  router.get(base,(req,res)=>render(req,res,stockFilters(req.query)));
  router.post(base+'/:product/:variant',async (req,res)=>{
    const filters = stockFilters(req.query);
    const productId = id(req.params.product), variantId = id(req.params.variant);
    const form = req.body || {};
    try {
      await updateVariantStock(pool,productId,variantId,form,req.user.id);
    } catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      return render(req,res,filters,{productId,variantId,form,error});
    }
    return res.redirect(303,stockUrl(base,filters,true));
  });
}

module.exports = { registerLowStock };
