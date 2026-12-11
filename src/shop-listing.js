'use strict';

const { escapeHtml: e, brandLogo, icon } = require('./view');

const labels = { numara:'Numara', marka:'Marka', renk:'Renk', kategori:'Kategori', q:'Arama', enaz:'En düşük fiyat', encok:'En yüksek fiyat', stok:'Stoktakiler' };
const sortOptions = { yeni:'Yeni gelenler', artan:'Fiyat artan', azalan:'Fiyat azalan' };
const multi = ['numara','marka','renk'];
const hidden = (name,value) => `<input type="hidden" name="${name}" value="${e(value)}">`;
const values = value => Array.isArray(value) ? value : value ? [value] : [];
const otherFilters = filters => Object.keys(filters).some(name=>name !== 'kampanya');
const clearedFilters = filters => filters.kampanya ? {kampanya:filters.kampanya} : {};

function catalogUrl(filters, sort, number=1) {
  const params = new URLSearchParams();
  for (const [name,value] of Object.entries(filters)) {
    for (const item of values(value)) params.append(name,item);
  }
  if (sort && sort !== 'yeni') params.set('sirala',sort);
  if (number > 1) params.set('sayfa',String(number));
  return '/ayakkabilar'+(params.size ? '?'+params : '');
}

function activeFilters(filters, sort, categoryName, campaign) {
  const chips = [];
  for (const [name,value] of Object.entries(filters)) {
    if (name === 'kampanya') continue;
    for (const selected of values(value)) {
      const others = {...filters};
      if (multi.includes(name)) others[name] = values(value).filter(item => item !== selected);
      else delete others[name];
      const label = name === 'stok' ? labels[name] : labels[name]+' · '+(name === 'kategori' ? categoryName || selected : selected);
      chips.push(`<li><a href="${e(catalogUrl(others,sort))}" aria-label="${e(label)} filtresini kaldır">${e(label)} <span aria-hidden="true">×</span></a></li>`);
    }
  }
  return chips.length ? `<div class="catalog-applied"><ul aria-label="Uygulanan filtreler">${chips.join('')}</ul>
    <a class="catalog-clear" href="${e(catalogUrl(clearedFilters(filters),sort))}">${campaign ? 'Filtreleri temizle' : 'Tümünü temizle'}</a></div>` : '';
}

function filterGroup(name, entries, filters) {
  const selected = values(filters[name]);
  const known = new Map(entries.map(row => [row.value,row.count]));
  for (const value of selected) if (!known.has(value)) known.set(value,0);
  if (!known.size) return '';
  const entriesHtml = [...known].map(([value,count])=>{
    const size = name === 'numara';
    const checked = selected.includes(value);
    const disabled = !checked && count === 0;
    const label = size ? value+' numara' : value;
    return `<label class="facet-option${size ? ' facet-size' : ''}"><input type="checkbox" name="${name}" value="${e(value)}"
      ${checked?'checked':''} ${disabled?'disabled':''} aria-label="${e(label)} · ${e(count)} model">
      <span>${e(value)}${size ? '' : ` <small>${e(count)}</small>`}</span></label>`;
  }).join('');
  return `<details class="facet-group" open><summary>${labels[name]}<span aria-hidden="true"></span></summary>
    <div class="facet-values${name==='numara'?' facet-sizes':''}" role="group" aria-label="${labels[name]} seçenekleri">${entriesHtml}</div></details>`;
}

function filterSidebar(filters, facets, sort) {
  return `<aside id="filtreler" class="catalog-sidebar" aria-label="Ayakkabı filtreleri">
    <div class="catalog-filter-heading"><h2>${icon('sliders')} Filtreler</h2></div>
    <form id="catalog-filter-form" method="get" action="/ayakkabilar">
    ${filters.kampanya ? hidden('kampanya',filters.kampanya) : ''}${filters.q ? hidden('q',filters.q) : ''}${filters.kategori ? hidden('kategori',filters.kategori) : ''}${sort !== 'yeni' ? hidden('sirala',sort) : ''}
    ${filterGroup('numara',facets.sizes,filters)}
    ${filterGroup('marka',facets.brands,filters)}
    ${filterGroup('renk',facets.colors,filters)}
    <details class="facet-group" open><summary>Fiyat<span aria-hidden="true"></span></summary>
      <div class="facet-price"><label>En az (₺)<input inputmode="decimal" name="enaz" maxlength="13" value="${e(filters.enaz)}"></label>
      <label>En çok (₺)<input inputmode="decimal" name="encok" maxlength="13" value="${e(filters.encok)}"></label></div></details>
    <div class="facet-stock"><label class="facet-option"><input type="checkbox" name="stok" value="1"${filters.stok ? ' checked' : ''}> <span>Stoktakiler</span></label></div>
    </form><div class="catalog-filter-actions"><button type="submit" form="catalog-filter-form">Sonuçları göster</button>
    ${otherFilters(filters) ? `<a href="${e(catalogUrl(clearedFilters(filters),sort))}">Temizle</a>` : ''}</div></aside>`;
}

function sorting(filters, sort) {
  return `<form id="catalog-sort" class="catalog-sort" action="/ayakkabilar" method="get">
    ${Object.entries(filters).flatMap(([name,value])=>values(value).map(item=>hidden(name,item))).join('')}
    <label for="catalog-sort-select">Sırala</label><select name="sirala" id="catalog-sort-select">${Object.entries(sortOptions).map(([name,label])=>
      `<option value="${name}"${name===sort?' selected':''}>${label}</option>`).join('')}</select>
    <button type="submit">Uygula</button></form>`;
}

function pagination(filters, sort, page, pages) {
  if (pages < 2) return '';
  const numbers = [...new Set([1,page-1,page,page+1,pages])].filter(n=>n>=1 && n<=pages).sort((a,b)=>a-b);
  return `<nav class="ks-pagination ks-catalog-pages" aria-label="Katalog sayfaları">
    ${page > 1 ? `<a class="catalog-page-prev" href="${e(catalogUrl(filters,sort,page-1))}" aria-label="Önceki sayfa">${icon('arrow')}</a>` : ''}
    ${numbers.map((number,index) =>
      `${index && number-numbers[index-1]>1 ? '<span aria-hidden="true">…</span>' : ''}<a href="${e(catalogUrl(filters,sort,number))}" aria-label="Sayfa ${number}"${number===page ? ' aria-current="page"' : ''}>${number}</a>`).join('')}
    ${page < pages ? `<a href="${e(catalogUrl(filters,sort,page+1))}" aria-label="Sonraki sayfa">${icon('arrow')}</a>` : ''}</nav>`;
}

function categoryNavigation(categories, filters, sort, categoryName) {
  const selected = filters.kategori || '';
  const options = [{name:'Tümü',slug:''},...categories];
  if (selected && categoryName && !categories.some(category=>category.slug===selected)) {
    options.push({name:categoryName,slug:selected});
  }
  if (options.length === 1) return '';
  return `<nav class="catalog-categories" aria-label="Ayakkabı kategorileri">
    ${options.map(({name,slug})=>{
      const next = {...filters,kategori:slug};
      return `<a href="${e(catalogUrl(next,sort))}"${slug===selected ? ' aria-current="page"' : ''}>${e(name)}</a>`;
    }).join('')}</nav>`;
}

function listing({items,total,page,pages,filters,categoryName,brand,categories=[],sort='yeni',campaign}, facets, collection) {
  const filtered = otherFilters(filters);
  const title = campaign ? campaign.label+' kampanyası' : brand?.name || (filters.q ? 'Arama sonuçları' : categoryName || 'Ayakkabılar');
  const active = activeFilters(filters,sort,categoryName,campaign);
  const empty = campaign && !filtered ? '<h2>Şu anda kampanyada stokta ürün yok.</h2><p>Alışverişe diğer ürünlerle devam edebilirsin.</p>' :
    brand && !campaign && Object.keys(filters).length === 1 ? '<h2>Bu markada henüz ayakkabı yok.</h2><p>Diğer markalara veya tüm ayakkabılara göz atabilirsin.</p>' :
    filtered ? '<h2>Bu seçimde ayakkabı bulunamadı.</h2><p>Bir filtreyi kaldırarak sonuçları genişletebilirsin.</p>' :
    '<h2>Yeni modeller hazırlanıyor.</h2><p>Yayımlanan ayakkabılar burada görünecek.</p>';
  return `<section class="wrap shop-catalog catalog-index"><header class="catalog-heading">
    <nav aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span>${campaign ? '<a href="/ayakkabilar">Ayakkabılar</a><span aria-hidden="true">/</span>' : ''}<span aria-current="page">${e(title)}</span></nav>
    <div class="catalog-cover${brand ? ' catalog-cover-brand' : ''}">
      ${brand ? '' : '<img class="catalog-cover-image" src="/storefront/kaya-catalog-cover.jpg" width="1536" height="1024" alt="" fetchpriority="high">'}
      <div class="catalog-cover-copy">
        <div class="catalog-title">${brand ? brandLogo(brand) : ''}<h1>${e(title)}</h1></div>
        ${filters.q ? `<p>“${e(filters.q)}” için sonuçlar</p>` : campaign ? '<p>Kampanyaya dahil ayakkabılar</p>' :
          !categoryName && !brand ? '<p>Günlük sneaker, runner ve kaykay modelleri.</p>' : ''}
      </div>
    </div>
    ${categoryNavigation(categories,filters,sort,categoryName)}
    </header>
    <div class="catalog-layout">
      <div class="catalog-side-slot">${filterSidebar(filters,facets,sort)}</div>
      <div class="catalog-results">
        <div class="catalog-toolbar"><span class="catalog-total"><strong>${total}</strong> model</span>
          <button type="button" class="catalog-filter-toggle" aria-controls="catalog-filter-dialog" aria-haspopup="dialog" hidden>${icon('sliders')} Filtrele</button>
          ${sorting(filters,sort)}</div>
        ${active}
        ${items.length ? collection(items) : `<div class="ks-empty catalog-empty">
          <span class="catalog-empty-icon">${icon('search')}</span>${empty}
          ${filtered ? `<a href="${e(catalogUrl(clearedFilters(filters),sort))}">${campaign ? 'Kampanyadaki tüm ürünleri göster' : 'Tüm ayakkabıları göster'} ${icon('arrow')}</a>` :
            campaign ? `<a href="/ayakkabilar">Tüm ayakkabıları gör ${icon('arrow')}</a>` : ''}</div>`}
        ${pagination(filters,sort,page,pages)}
      </div>
    </div>
    <dialog class="catalog-filter-dialog" id="catalog-filter-dialog" aria-labelledby="catalog-dialog-title">
      <div class="catalog-dialog-header"><strong id="catalog-dialog-title">${icon('sliders')} Ayakkabı filtreleri</strong><button type="button" aria-label="Filtreleri kapat" autofocus>×</button></div>
      <div class="catalog-dialog-content"></div>
    </dialog></section>`;
}

function campaignUnavailable() {
  return `<section class="wrap shop-catalog">
    <div class="ks-empty catalog-empty catalog-campaign-unavailable"><span class="catalog-empty-icon">${icon('search')}</span>
      <h1>Kampanya şu anda kullanılamıyor.</h1><a href="/ayakkabilar">Tüm ayakkabıları gör ${icon('arrow')}</a>
    </div></section>`;
}

function directory(title, rows, filter, empty) {
  return `<section class="wrap shop-catalog"><header class="catalog-heading"><nav aria-label="Sayfa yolu">
    <a href="/">Ana sayfa</a><span aria-hidden="true">/</span><span aria-current="page">${title}</span>
    </nav><h1>${title}</h1></header><div class="catalog-brand-list">${rows.length ?
      rows.map(row=>`<a href="${e(catalogUrl({[filter]:row.value}))}">${brandLogo(row)}<strong>${e(row.name)}</strong>${Number(row.count) ? `<span>${e(row.count)} model ↗</span>` : ''}</a>`).join('') :
      `<p>${empty}</p>`}</div></section>`;
}

const brandDirectory = rows => directory('Markalar',rows,'marka','Kataloğa eklenen markalar burada görünecek.');
const categoryDirectory = rows => directory('Kategoriler',rows.map(row=>({...row,value:row.slug})),'kategori','Yayımlanan ürünlerin kategorileri burada görünecek.');

module.exports = { listing, brandDirectory, categoryDirectory, campaignUnavailable };
