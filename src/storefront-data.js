'use strict';

const { CatalogError,PRODUCT_SELECT,field,id,imageUrl } = require('./catalog-data');
const { withMediaReferences } = require('./media-files');

const defaultBanner = Object.freeze({
  title:'Sokak senin.',
  description:'Günlük sneaker, runner ve kaykay ayakkabıları. Sıradaki çiftini keşfet.',
  image_url:'/storefront/kaya-court-campaign.jpg',
  button_label:'Ayakkabıları keşfet',
  button_url:'/ayakkabilar'
});
const bannerFields = {
  title:['Başlık',100],
  description:['Açıklama',240],
  image_url:['Görsel adresi',2048],
  button_label:['Bağlantı metni',60],
  button_url:['Bağlantı adresi',500]
};
const bannerSlots = [1,2,3];
const array = value => Array.isArray(value) ? value : value == null ? [] : [value];
const storedArray = value => Array.isArray(value) ? value : [];
const rawBanner = (form,slot) => Object.fromEntries(Object.keys(bannerFields).map(key=>[key,form[`banner_${slot}_${key}`] ?? '']));
const revisionConflict = () => new CatalogError('Vitrin başka bir işlemle güncellendi. Güncel ayarları kontrol edip tekrar kaydet.',409);

function storefrontDraft(form) {
  return {
    banners:bannerSlots.map(slot=>Object.fromEntries(Object.entries(rawBanner(form,slot)).map(([key,value])=>[key,typeof value==='string'?value:'']))),
    featured:array(form.featured_id).filter(value=>typeof value==='string').slice(0,8),
    categories:array(form.category_id).filter(value=>typeof value==='string').slice(0,6)
  };
}

function bannerInput(form,slot) {
  const raw = rawBanner(form,slot);
  const banner = Object.fromEntries(Object.entries(bannerFields).map(([key,[label,max]])=>
    [key,field(raw[key],`Banner ${slot}: ${label}`,max,false)]));
  if (!Object.values(banner).some(Boolean)) return null;
  if (!banner.title || !banner.image_url) throw new CatalogError(`Banner ${slot} için başlık ve görsel ekle.`);
  if (Boolean(banner.button_label)!==Boolean(banner.button_url)) {
    throw new CatalogError(`Banner ${slot} için bağlantı metni ve adresini birlikte gir.`);
  }
  if (banner.button_url && (!/^\/(?!\/)/.test(banner.button_url) || /[\s\\\u0000-\u001f]/u.test(banner.button_url))) {
    throw new CatalogError(`Banner ${slot} için /ayakkabilar gibi mağaza içi bir adres gir.`);
  }
  banner.image_url = imageUrl(banner.image_url);
  return banner;
}

function choices(value,limit,label) {
  const slots = array(value);
  if (slots.length>limit) throw new CatalogError(`En fazla ${limit} ${label} seçebilirsin.`);
  const selected = slots.filter(value=>value!=='').map(value=>id(value,`${label} seçimi geçersiz.`));
  if (new Set(selected).size!==selected.length) throw new CatalogError(`Aynı ${label} iki kez seçilemez.`);
  return selected;
}

async function readStorefront(pool) {
  const [[row]] = await pool.execute('SELECT revision,settings FROM storefront_settings WHERE id=1');
  const stored = row?.settings;
  const values = (typeof stored==='string' || Buffer.isBuffer(stored) ? JSON.parse(stored) : stored) || {};
  return {
    revision:Number(row?.revision ?? 0),
    settings:{banners:storedArray(values.banners),featured:storedArray(values.featured),categories:storedArray(values.categories)}
  };
}

async function storefrontChoices(pool) {
  const [[products],[categories]] = await Promise.all([
    pool.execute(`SELECT p.id,p.name,b.name AS brand_name FROM products p JOIN brands b ON b.id=p.brand_id
      WHERE p.status='published' ORDER BY p.name,b.name,p.id`),
    pool.execute('SELECT id,name FROM categories ORDER BY name')
  ]);
  return {products,categories};
}

const placeholders = ids => ids.map(()=>'?').join(',');

async function saveStorefront(pool,config,form) {
  if (typeof form.revision!=='string' || !/^\d{1,10}$/.test(form.revision) || Number(form.revision)>=4294967295) {
    throw new CatalogError('Vitrin formunu yenileyip tekrar dene.',409);
  }
  const revision = Number(form.revision);
  const settings = {
    banners:bannerSlots.map(slot=>bannerInput(form,slot)).filter(Boolean),
    featured:choices(form.featured_id,8,'ürün'),
    categories:choices(form.category_id,6,'kategori')
  };
  return withMediaReferences(pool,config,settings.banners.map(banner=>banner.image_url),async db=>{
    if (settings.featured.length) {
      const [rows] = await db.execute(`SELECT id FROM products WHERE status='published' AND id IN (${placeholders(settings.featured)})`,settings.featured);
      if (rows.length!==settings.featured.length) throw new CatalogError('Öne çıkanlar için yalnızca yayındaki ürünleri seç.');
    }
    if (settings.categories.length) {
      const [rows] = await db.execute(`SELECT id FROM categories WHERE id IN (${placeholders(settings.categories)})`,settings.categories);
      if (rows.length!==settings.categories.length) throw new CatalogError('Kategorilerden biri bulunamadı. Listeden yeniden seç.');
    }
    const document = JSON.stringify(settings);
    if (!revision) {
      try { await db.execute('INSERT INTO storefront_settings (id,revision,settings) VALUES (1,1,?)',[document]); }
      catch (error) {
        if (error.code==='ER_DUP_ENTRY') throw revisionConflict();
        throw error;
      }
      return;
    }
    const [updated] = await db.execute('UPDATE storefront_settings SET settings=?,revision=revision+1 WHERE id=1 AND revision=?',
      [document,revision]);
    if (!updated.affectedRows) throw revisionConflict();
  });
}

async function featuredProducts(pool,ids) {
  if (!ids.length) return [];
  const [rows] = await pool.execute(PRODUCT_SELECT+` WHERE p.status='published' AND p.id IN (${placeholders(ids)})`,ids);
  const products = new Map(rows.map(row=>[Number(row.id),row]));
  return ids.map(id=>products.get(id)).filter(Boolean);
}

function storefrontCategories(rows,ids) {
  const order = new Map(ids.map((id,index)=>[id,index]));
  return rows.sort((a,b)=>(order.get(Number(a.id)) ?? ids.length)-(order.get(Number(b.id)) ?? ids.length)).slice(0,6);
}

module.exports = { defaultBanner,storefrontDraft,readStorefront,storefrontChoices,saveStorefront,featuredProducts,storefrontCategories };
