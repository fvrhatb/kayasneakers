'use strict';

const { CatalogError, catalogFormError, PRODUCT_SELECT, field, id, pageNumber, saveProduct, saveProductSeo, saveVariant } = require('./catalog-data');
const { requireManagementAccess } = require('./auth');
const { activeHeld } = require('./stock');
const { photosForProduct, updateProductPhoto } = require('./product-gallery');
const { loadAdminOverview } = require('./admin-overview-data');
const { managementOverview } = require('./admin-overview');
const { registerLowStock } = require('./admin-low-stock');
const { productsPath,newPath,editPath,statusFilters,renderProductList,renderNewProduct,renderProductEditor } = require('./admin-products-view');
const { catalogPath,registerTaxonomy } = require('./admin-taxonomy');
const { registerStorefront } = require('./admin-storefront');
const { registerShippingSettings } = require('./admin-shipping-settings');
const { registerOrderMail } = require('./admin-order-mail');
const pageSize = 30;

async function productLookups(pool) {
  const [[brands],[categories]] = await Promise.all([
    pool.execute('SELECT id,name FROM brands ORDER BY name'),
    pool.execute('SELECT id,name FROM categories ORDER BY name')
  ]);
  return {brands,categories};
}

async function productList(pool,query) {
  const q = field(query.q,'Ürün araması',120,false);
  const status = typeof query.durum==='string' && Object.hasOwn(statusFilters,query.durum) ? query.durum : '';
  const pageNo = pageNumber(query.sayfa);
  const params = [], where = [];
  if (q) {
    const term = '%'+q.replace(/[!%_]/g,'!$&')+'%';
    where.push(`(p.name LIKE ? ESCAPE '!' OR b.name LIKE ? ESCAPE '!' OR p.slug LIKE ? ESCAPE '!'
      OR EXISTS (SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.sku LIKE ? ESCAPE '!'))`);
    params.push(term,term,term,term);
  }
  if (status) {
    where.push('p.status=?');
    params.push(statusFilters[status]);
  }
  const [matches] = await pool.execute(PRODUCT_SELECT+(where.length?' WHERE '+where.join(' AND '):'')+
    ` ORDER BY p.id DESC LIMIT ${pageSize+1} OFFSET ${(pageNo-1)*pageSize}`,params);
  if (pageNo>1 && !matches.length) throw new CatalogError('Sayfa bulunamadı.',404);
  const rows = matches.slice(0,pageSize);
  if (rows.length) {
    const products = new Map(rows.map(row=>[row.id,row]));
    const [variants] = await pool.execute(`SELECT v.product_id,v.stock,${activeHeld} AS reserved FROM variants v
      WHERE v.product_id IN (${rows.map(()=>'?').join(',')})`,rows.map(row=>row.id));
    for (const row of rows) {
      row.variant_count = 0;
      row.available = 0;
    }
    for (const variant of variants) {
      const row = products.get(variant.product_id);
      row.variant_count++;
      row.available += Math.max(0,Number(variant.stock)-Number(variant.reserved));
    }
  }
  return {rows,pageNo,more:matches.length>pageSize,filters:{q,status}};
}

function createAdmin(router,pool,config) {
  router.use('/yonetim',requireManagementAccess);
  async function newProduct(req,res,error) {
    return renderNewProduct(req,res,{...await productLookups(pool),token:res.locals.csrfToken,values:req.body,error});
  }

  async function editor(req,res,error,scope) {
    const productId = id(req.params.id);
    const [[product]] = await pool.execute(PRODUCT_SELECT+' WHERE p.id=?',[productId]);
    if (!product) throw new CatalogError('Ürün bulunamadı.',404);
    const [{brands,categories},[variants],photos,[moves]] = await Promise.all([
      productLookups(pool),
      pool.execute(`SELECT v.*,${activeHeld} AS reserved FROM variants v WHERE v.product_id=? ORDER BY v.color,v.size_label,v.id`,[productId]),
      photosForProduct(pool,productId),
      pool.execute(`SELECT m.stock_before,m.stock_after,m.reason,m.return_request_id,UNIX_TIMESTAMP(m.created_at) AS created_epoch,
        v.sku,u.name AS actor,o.reference AS order_ref FROM stock_movements m JOIN variants v ON v.id=m.variant_id
        LEFT JOIN users u ON u.id=m.user_id LEFT JOIN orders o ON o.id=m.order_id
        WHERE v.product_id=? ORDER BY m.id DESC LIMIT 25`,[productId])
    ]);
    return renderProductEditor(req,res,{product,brands,categories,variants,photos,moves,token:res.locals.csrfToken,error,scope});
  }

  router.get('/yonetim',async (req,res) => {
    if (typeof req.query.sayfa==='string') return res.redirect(303,productsPath+'?'+new URLSearchParams({sayfa:req.query.sayfa}));
    if (req.query.kaydedildi==='1') return res.redirect(303,catalogPath+'?kaydedildi=1');
    return managementOverview(req,res,await loadAdminOverview(pool));
  });
  registerTaxonomy(router,pool,config);
  registerStorefront(router,pool,config);
  registerShippingSettings(router,pool);
  registerOrderMail(router,pool,config);
  router.get(productsPath,async (req,res)=>renderProductList(req,res,await productList(pool,req.query)));
  router.get(newPath,(req,res)=>newProduct(req,res));
  registerLowStock(router,pool);
  router.get(productsPath+'/:id',(req,res)=>editor(req,res));

  router.post(productsPath,async (req,res)=>{
    let created;
    try { created = await saveProduct(pool,null,req.body || {},config,req.user.id); }
    catch (err) { return newProduct(req,res,catalogFormError(err,'Bu ürün adresi kullanılıyor. Farklı bir kalıcı adres girin.')); }
    const saved = req.body?.status==='archived' ? 'urun' : 'taslak';
    return res.redirect(303,editPath(created)+'?kaydedildi='+saved);
  });
  router.post(productsPath+'/:id',async (req,res)=>{
    const productId = id(req.params.id);
    try { await saveProduct(pool,productId,req.body || {},config,req.user.id); }
    catch (err) { return editor(req,res,catalogFormError(err,'Bu ürün adresi kullanılıyor.'),'product'); }
    return res.redirect(303,editPath(productId)+'?kaydedildi=urun#urun-bilgileri');
  });
  router.post(productsPath+'/:id/seo',async (req,res)=>{
    const productId = id(req.params.id);
    try { await saveProductSeo(pool,productId,req.body || {},config); }
    catch (err) { return editor(req,res,catalogFormError(err),'seo'); }
    return res.redirect(303,editPath(productId)+'?kaydedildi=seo#urun-seo');
  });
  router.post(productsPath+'/:id/fotograflar',async (req,res)=>{
    const productId = id(req.params.id);
    try { await updateProductPhoto(pool,productId,req.body || {},config); }
    catch (err) { return editor(req,res,catalogFormError(err),'photo'); }
    return res.redirect(303,editPath(productId)+'?kaydedildi=foto#fotograflar');
  });
  router.post(productsPath+'/:id/varyantlar',async (req,res)=>{
    const productId = id(req.params.id);
    let saved;
    try { saved = await saveVariant(pool,productId,req.body || {},req.user.id); }
    catch (err) { return editor(req,res,catalogFormError(err,'SKU veya bu renk ve numara zaten kayıtlı.'),'variant'); }
    return res.redirect(303,editPath(productId)+'?varyant='+saved+'&kaydedildi=stok#varyant-'+saved);
  });
}

module.exports = { createAdmin };
