'use strict';

const { escapeHtml:e,icon } = require('./view');
const { CatalogError,catalogFormError,categoryVersion,field,id,imageUrl,saveCategory,updateCategory,transactionOn } = require('./catalog-data');
const { catalogChanged } = require('./catalog-cache');
const { managementLayout } = require('./admin-overview');
const { withMediaReference } = require('./media-files');

const catalogPath = '/yonetim/katalog';
const productsPath = '/yonetim/urunler';
const brandsPath = '/yonetim/markalar';
const categoriesPath = '/yonetim/kategoriler';
const logos = [
  ['adidas','/brand/catalog/adidas.svg'], ['Vans','/brand/catalog/vans.svg'], ['Nike','/brand/catalog/nike.svg']
];
const library = new Set(logos.map(([,url])=>url));
const count = new Intl.NumberFormat('tr-TR');
const savedMessages = {marka:'Marka eklendi.',logo:'Marka logosu güncellendi.',kategori:'Kategori eklendi.',duzenlendi:'Kategori güncellendi.',1:'Değişiklik kaydedildi.'};
const categoryDuplicate = 'Bu kategori adı veya adresi zaten kullanılıyor.';
const csrf = token => `<input type="hidden" name="_csrf" value="${e(token)}">`;
const heading = (id,title,shape,total) => `<header class="checkout-block-heading admin-taxonomy-head">
  <span class="checkout-icon">${icon(shape)}</span><h2 id="${id}">${title}</h2><span class="admin-taxonomy-count">${count.format(total)}</span>
</header>`;

function logoUrl(value) {
  const source = field(value,'Logo adresi',2048,false);
  return library.has(source) ? source : imageUrl(source);
}

function previewSource(value) {
  try { return logoUrl(value); }
  catch (error) {
    if (!(error instanceof CatalogError)) throw error;
    return null;
  }
}

function logoPicker(value, slot) {
  const src = previewSource(value);
  const fileId = 'brand-logo-file-'+slot;
  const urlId = 'brand-logo-url-'+slot;
  return `<div class="admin-taxonomy-logo-field">
    <span class="admin-taxonomy-preview">
      <img data-photo-preview ${src ? `src="${e(src)}"` : 'hidden'} alt="Logo önizlemesi" referrerpolicy="no-referrer">
      <span aria-hidden="true">${icon('bag')}</span>
    </span>
    <div class="admin-taxonomy-upload">
      <label for="${fileId}">Logo yükle</label>
      <input id="${fileId}" type="file" data-product-photo="logo" accept="image/jpeg,image/png,image/webp" aria-describedby="${fileId}-types">
      <small id="${fileId}-types" class="admin-taxonomy-note">JPEG, PNG veya WebP · En fazla 5 MB.</small>
      <p class="admin-taxonomy-note" data-upload-feedback role="status"></p>
      <details class="admin-taxonomy-source"${value&&!src?' open':''}>
        <summary>Logo adresi veya hazır logo</summary>
        <label for="${urlId}">Logo adresi</label>
        <input id="${urlId}" name="image_url" data-logo-address list="brand-logo-options" maxlength="2048" value="${e(value)}" placeholder="https://…">
      </details>
    </div>
  </div>`;
}

function brandForm(token,brand,values) {
  const editing = Boolean(brand);
  const logo = values.image_url ?? brand?.logo_url;
  return `<form class="admin-taxonomy-form" method="post" action="${editing ? brandsPath+'/'+brand.id+'/logo' : brandsPath}">
    ${csrf(token)}
    ${editing?'':`<div><label for="taxonomy-brand-name">Marka adı</label><input id="taxonomy-brand-name" name="name" maxlength="120" required value="${e(values.name)}"></div>`}
    ${logoPicker(logo,brand?.id || 'new')}
    <div class="admin-taxonomy-actions"><button class="checkout-primary" type="submit">${editing?'Logoyu kaydet':'Marka ekle'}</button>
      ${brand?.logo_url?'<button class="admin-taxonomy-link" type="submit" name="action" value="remove">Logoyu kaldır</button>':''}
    </div></form>`;
}

function categoryForm(token,category,values) {
  const slot = category?.id || 'new';
  const version = category && categoryVersion(category);
  const draft = !category || values.version===version ? values : {};
  return `<form class="admin-taxonomy-form" method="post" action="${category?categoriesPath+'/'+category.id:categoriesPath}">
    ${csrf(token)}${version?`<input type="hidden" name="version" value="${e(version)}">`:''}
    <div><label for="taxonomy-category-name-${slot}">Kategori adı</label>
      <input id="taxonomy-category-name-${slot}" name="name" maxlength="120" required value="${e(draft.name ?? category?.name)}"></div>
    <div><label for="taxonomy-category-slug-${slot}">Kalıcı kategori adresi</label>
      <input id="taxonomy-category-slug-${slot}" name="slug" maxlength="120" aria-describedby="taxonomy-category-help-${slot}"
        value="${e(category?.slug ?? draft.slug)}" ${category?'readonly':'placeholder="ornek-kategori"'}>
      <small class="admin-taxonomy-note" id="taxonomy-category-help-${slot}">${category?'Kategori adı değişince bağlantı aynı kalır.':'Boş bırakırsan kategori adından oluşturulur.'}</small></div>
    <div class="admin-taxonomy-actions"><button class="checkout-primary" type="submit">${category?'Kategoriyi kaydet':'Kategori ekle'}</button></div>
  </form>`;
}

function createSection(id,label,group,open,form) {
  return `<details id="${id}" class="admin-taxonomy-create" name="${group}"${open?' open':''}>
    <summary>${icon('plus')}<span>${label}</span>${icon('chevron')}</summary>${form}
  </details>`;
}

function directory(req,res,{brands,categories,error,scope}) {
  const token = res.locals.csrfToken;
  const values = req.body || {};
  const saved = req.query.kaydedildi;
  const message = typeof saved==='string' ? savedMessages[saved] : '';
  const feedback = error ? `<p class="admin-taxonomy-feedback" role="alert" tabindex="-1" autofocus>${e(error.message)}</p>` :
    message && Object.hasOwn(savedMessages,saved) ? `<p class="admin-taxonomy-feedback is-saved" role="status">${e(message)}</p>` : '';
  const body = `<div class="admin-taxonomy-toolbar"><a class="admin-taxonomy-link" href="${productsPath}">← Ürünlere dön</a></div>
    ${feedback}
    <div class="admin-taxonomy-grid">
      <section class="checkout-block" id="markalar" aria-labelledby="admin-taxonomy-brands">
        ${heading('admin-taxonomy-brands','Markalar','bag',brands.length)}
        <div class="checkout-block-body admin-taxonomy-body">
          <datalist id="brand-logo-options">${logos.map(([name,url])=>`<option value="${e(url)}">${e(name)}</option>`).join('')}</datalist>
          ${createSection('marka-ekle','Marka ekle','taxonomy-brands',scope==='brand' || !brands.length,brandForm(token,null,scope==='brand'?values:{}))}
          ${brands.length ? `<ul class="admin-taxonomy-list" role="list">${brands.map(brand=>{
            const active = scope==='logo' && String(brand.id)===req.params.id;
            const src = previewSource(brand.logo_url);
            return `<li><details class="admin-taxonomy-row" name="taxonomy-brands"${active?' open':''}>
              <summary>
                <span class="admin-taxonomy-logo">${src?`<img src="${e(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:icon('bag')}</span>
                <span class="admin-taxonomy-row-copy"><strong>${e(brand.name)}</strong><small>${count.format(brand.product_count)} ürün</small></span>
                <span class="admin-taxonomy-edit">Logo düzenle ${icon('chevron')}</span>
              </summary>
              ${brandForm(token,brand,active?values:{})}
            </details></li>`;
          }).join('')}</ul>` : '<p class="admin-taxonomy-empty">Henüz marka eklenmedi.</p>'}
        </div>
      </section>
      <section class="checkout-block" id="kategoriler" aria-labelledby="admin-taxonomy-categories">
        ${heading('admin-taxonomy-categories','Kategoriler','grid',categories.length)}
        <div class="checkout-block-body admin-taxonomy-body">
          ${createSection('kategori-ekle','Kategori ekle','taxonomy-categories',scope==='category' || !categories.length,categoryForm(token,null,scope==='category'?values:{}))}
          ${categories.length ? `<ul class="admin-taxonomy-list" role="list">${categories.map(category=>{
            const active = scope==='category-edit' && String(category.id)===req.params.id;
            return `<li><details class="admin-taxonomy-row" name="taxonomy-categories"${active?' open':''}>
              <summary>
                <span class="admin-taxonomy-logo">${icon('grid')}</span>
                <span class="admin-taxonomy-row-copy"><strong>${e(category.name)}</strong><small>${count.format(category.product_count)} ürün</small></span>
                <span class="admin-taxonomy-edit">Düzenle ${icon('chevron')}</span>
              </summary>
              ${categoryForm(token,category,active?values:{})}
            </details></li>`;
          }).join('')}</ul>` : '<p class="admin-taxonomy-empty">Henüz kategori eklenmedi.</p>'}
        </div>
      </section>
    </div>`;
  return managementLayout(req,res,{title:'Marka ve kategori',active:catalogPath,body,status:error?.status,
    head:'<link rel="stylesheet" href="/admin-taxonomy.css?v=1">'});
}

// The catalog router checks management access before these routes.
function registerTaxonomy(router,pool,config) {
  async function show(req,res,error,scope) {
    const [[brands],[categories]] = await Promise.all([
      pool.execute(`SELECT b.id,b.name,b.logo_url,(SELECT COUNT(*) FROM products p WHERE p.brand_id=b.id) AS product_count
        FROM brands b ORDER BY b.name`),
      pool.execute(`SELECT c.id,c.name,c.slug,(SELECT COUNT(*) FROM products p WHERE p.category_id=c.id) AS product_count
        FROM categories c ORDER BY c.name`)
    ]);
    return directory(req,res,{brands,categories,error,scope});
  }
  const saved = (res,key,section) => res.redirect(303,catalogPath+'?kaydedildi='+key+'#'+section);

  router.get(catalogPath,(req,res)=>{
    if (typeof req.query.sayfa==='string') return res.redirect(303,productsPath+'?'+new URLSearchParams({sayfa:req.query.sayfa}));
    return show(req,res);
  });
  router.post(brandsPath,async (req,res)=>{
    try {
      const name = field(req.body?.name,'Marka adı',120);
      const url = logoUrl(req.body?.image_url);
      await withMediaReference(pool,config,url,db=>transactionOn(db,async conn=>{
        await conn.execute('INSERT INTO brands (name,logo_url) VALUES (?,?)',[name,url]);
        await catalogChanged(conn);
      }));
    } catch (error) { return show(req,res,catalogFormError(error,'Bu marka zaten kayıtlı.'),'brand'); }
    return saved(res,'marka','markalar');
  });
  router.post(brandsPath+'/:id/logo',async (req,res)=>{
    const brandId = id(req.params.id);
    try {
      const remove = req.body?.action==='remove';
      if (!remove && typeof req.body?.image_url!=='string') throw new CatalogError('Logo adresi alanı eksik.');
      const url = remove?null:logoUrl(req.body.image_url);
      await withMediaReference(pool,config,url,db=>transactionOn(db,async conn=>{
        const [updated] = await conn.execute('UPDATE brands SET logo_url=? WHERE id=?',[url,brandId]);
        if (!updated.affectedRows) {
          const [[brand]] = await conn.execute('SELECT id FROM brands WHERE id=?',[brandId]);
          if (!brand) throw new CatalogError('Marka bulunamadı.',404);
        }
        await catalogChanged(conn);
      }));
    } catch (error) { return show(req,res,catalogFormError(error),'logo'); }
    return saved(res,'logo','markalar');
  });
  router.post(categoriesPath,async (req,res)=>{
    try { await saveCategory(pool,req.body || {}); }
    catch (error) { return show(req,res,catalogFormError(error,categoryDuplicate),'category'); }
    return saved(res,'kategori','kategoriler');
  });
  router.post(categoriesPath+'/:id',async (req,res)=>{
    const categoryId = id(req.params.id);
    try { await updateCategory(pool,categoryId,req.body || {}); }
    catch (error) { return show(req,res,catalogFormError(error,categoryDuplicate),'category-edit'); }
    return saved(res,'duzenlendi','kategoriler');
  });
}

module.exports = { catalogPath,registerTaxonomy };
