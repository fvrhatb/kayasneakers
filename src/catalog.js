'use strict';

const express = require('express');
const { availableStock } = require('./stock');
const { page, escapeHtml: e } = require('./view');
const { CatalogError, CampaignUnavailable, PRODUCT_SELECT, searchProducts, loadFacets, quantityCampaignBadges } = require('./catalog-data');
const { home, collection, productStructuredData, productPath } = require('./catalog-view');
const { productDetail } = require('./product-detail');
const { parseProductReview,readProductReviews,saveProductReview,readProductReviewPhoto } = require('./product-reviews');
const { productReviewsSection } = require('./product-reviews-view');
const { reviewEditPath, rememberOrder } = require('./order-login');
const { photosForProduct, galleryPhotos } = require('./product-gallery');
const { isFavorite, setFavorite, isGuestFavorite, setGuestFavorite } = require('./favorites');
const { guestIdentity } = require('./cart');
const {orderMailAddress} = require('./order-mail-transport');
const {stockAlertVariant,stockAlertLocation,rememberStockAlert,readStockAlertIds,subscribeStockAlert,cancelStockAlert} = require('./stock-alerts');
const { listing, brandDirectory, categoryDirectory, campaignUnavailable } = require('./shop-listing');
const { shopHelpPages } = require('./shop-help');
const { createAdmin } = require('./catalog-admin');
const { readStorefront,featuredProducts,storefrontCategories } = require('./storefront-data');
const { createCatalogCache } = require('./catalog-cache');

const brandGroups = `SELECT b.name,b.logo_url,COUNT(p.id) AS count
  FROM brands b LEFT JOIN products p ON p.brand_id=b.id AND p.status='published'
  GROUP BY b.id,b.name,b.logo_url HAVING COUNT(p.id)>0 OR b.logo_url IS NOT NULL
  ORDER BY b.logo_url IS NULL,b.name`;
const categoryGroups = `SELECT c.id,c.name,c.slug,COUNT(*) AS count,
  (SELECT p2.image_url FROM products p2 WHERE p2.category_id=c.id AND p2.status='published' AND p2.image_url IS NOT NULL
    ORDER BY p2.published_at DESC,p2.id DESC LIMIT 1) AS image_url
  FROM categories c JOIN products p ON p.category_id=c.id WHERE p.status='published'
  GROUP BY c.id,c.name,c.slug ORDER BY c.name`;
const visibleCategories = `SELECT c.name,c.slug FROM categories c
  WHERE EXISTS (SELECT 1 FROM products p WHERE p.category_id=c.id AND p.status='published') ORDER BY c.name`;
const headingFont = '<link rel="stylesheet" href="/font/sora.css">';
const catalogStyles = headingFont + '<link rel="stylesheet" href="/shop-catalog.css?v=5">';
const productCards = rows => rows.map(({id,name,slug,image_url,price,brand_name})=>({id,name,slug,image_url,price,brand_name}));

function createCatalog({ pool, config, cache:catalogCache = createCatalogCache(pool) }) {
  const router = express.Router();
  const siteUrl = config.siteUrl;
  const cachedCatalog = catalogCache.read;
  const readRows = async sql => (await pool.execute(sql))[0];
  const getCategories = cache => cache('categories',()=>readRows(categoryGroups));
  router.get('/', async (req,res) => {
    const cache = await cachedCatalog();
    const [items,categories,brands,{settings}] = await Promise.all([
      cache('arrivals',async()=>productCards(await readRows(PRODUCT_SELECT + " WHERE p.status='published' ORDER BY p.published_at DESC,p.id DESC LIMIT 8"))),
      getCategories(cache),
      cache('home-brands',()=>readRows(brandGroups + ' LIMIT 6')),
      readStorefront(pool)
    ]);
    const featured = await featuredProducts(pool,settings.featured);
    const badges = await quantityCampaignBadges(pool,[...items,...featured]);
    return res.send(page({ title:'Kaya Sneakers', description:'Yeni sneaker modellerini, ayakkabı kategorilerini ve markaları keşfet.',
      body:home({items,categories:storefrontCategories([...categories],settings.categories),brands,banners:settings.banners,featured,badges}),path:'/',siteUrl,user:req.user,
      bodyClass:'shop-home-page',head:'<meta name="theme-color" content="#f2f2f2">' + headingFont + '<link rel="stylesheet" href="/shop-home.css?v=6">' }));
  });
  router.get('/ayakkabilar', async (req,res) => {
    const baseListing = Object.keys(req.query).length === 0;
    const cache = baseListing ? await cachedCatalog() : null;
    let result;
    try {
      result = cache ? await cache('base-listing',async()=>{
        const listing = await searchProducts(pool,{});
        return {...listing,items:productCards(listing.items)};
      }) : await searchProducts(pool,req.query);
    } catch (error) {
      if (!(error instanceof CampaignUnavailable)) throw error;
      return res.status(error.status).send(page({title:error.message,body:campaignUnavailable(),siteUrl,user:req.user,
        path:'/ayakkabilar',noindex:true,bodyClass:'shop-catalog-page',head:catalogStyles}));
    }
    let category;
    if (result.filters.kategori) {
      [[category]] = await pool.execute('SELECT name FROM categories WHERE slug=?',[result.filters.kategori]);
      if (!category) throw new CatalogError('Kategori bulunamadı.',404);
    }
    const brandSearch = result.filters.marka || [];
    let brand;
    if (brandSearch.length === 1) {
      [[brand]] = await pool.execute('SELECT name,logo_url FROM brands WHERE name=?', brandSearch);
    }
    const filtered = Object.keys(result.filters).length > 0 || result.sort !== 'yeni';
    const canonical = '/ayakkabilar' + (result.page > 1 ? '?sayfa=' + result.page : '');
    const listingTitle = result.campaign ? result.campaign.label+' kampanyası' : brand?.name || category?.name || 'Ayakkabılar';
    const title = listingTitle + (result.page > 1 ? ' · Sayfa ' + result.page : '');
    const [facets,[categories],badges] = await Promise.all([
      loadFacets(pool,result.filters),pool.execute(visibleCategories),quantityCampaignBadges(pool,result.items,result.campaign?.id)
    ]);
    return res.send(page({ title, description: result.campaign ? 'Kampanyaya dahil ayakkabıları keşfet ve stoktaki numaraları bul.' :
      'Ayakkabıları marka, renk, numara ve fiyata göre incele. Stoktaki numaraları bul.',
      body: listing({...result,categoryName:category?.name,brand,categories},facets,items=>collection(items,'h2',badges)), path: canonical, noindex: filtered,
      query:result.filters.q, campaignSearch:result.filters.kampanya, brandSearch, brandName:brand?.name, navigationPath:req.originalUrl, user: req.user, siteUrl,
      bodyClass:'shop-catalog-page',head:catalogStyles + '<script src="/catalog-filter.js?v=2" defer></script>' }));
  });
  router.get('/markalar', async (req,res) => {
    const cache = await cachedCatalog();
    const brands = await cache('brands',()=>readRows(brandGroups));
    return res.send(page({title:'Markalar',path:'/markalar',siteUrl,user:req.user,
      head:catalogStyles,body:brandDirectory(brands.map(brand=>({...brand,value:brand.name})))}));
  });
  router.get('/kategoriler', async (req,res) => {
    const categories = await getCategories(await cachedCatalog());
    return res.send(page({title:'Kategoriler',path:'/kategoriler',siteUrl,user:req.user,
      head:catalogStyles,body:categoryDirectory(categories)}));
  });
  async function showProduct(req,res,next,problem,reviewProblem) {
    res.set('Cache-Control','private, no-store');
    const [[p]] = await pool.execute(PRODUCT_SELECT + " WHERE p.slug=? AND p.status='published'", [req.params.slug]);
    if (!p) return next();
    if (req.params.slug !== p.slug) return res.redirect(301,productPath(p));
    const reviewPage=req.query['yorum-sayfa'];
    const pageNumber=typeof reviewPage==='string' && /^[1-9]\d{0,3}$/.test(reviewPage) ? Number(reviewPage) : 1;
    const [[rows],photoRows,favorite,subscribedIds,reviews] = await Promise.all([
      pool.execute(`SELECT v.id,v.sku,v.color,v.size_label,${availableStock} AS stock FROM variants v WHERE v.product_id=? ORDER BY v.color,v.size_label,v.id`, [p.id]),
      photosForProduct(pool,p.id),
      req.user ? isFavorite(pool,req.user.id,p.id) : isGuestFavorite(pool,guestIdentity(req,res,config),p.id),
      req.user ? readStockAlertIds(pool,req.user.id,p.id) : new Set(),
      readProductReviews(pool,{productId:p.id,userId:req.user?.role==='customer' ? req.user.id : null,page:pageNumber})
    ]);
    if (pageNumber>1 && !reviews.rows.length && !problem && !reviewProblem) return res.redirect(303,productPath(p)+'#degerlendirmeler');
    const photos = galleryPhotos(p,photoRows,rows);
    const selectedId = problem?.variant ?? stockAlertVariant(req.query['stok-varyant']);
    const flag = req.query['stok-bildirim'];
    const notice = problem ? {message:problem.message,error:true} : req.user && flag==='saved'
      ? {message:'Stok bildirimi isteğin kaydedildi.'} : req.user && flag==='cancelled'
        ? {message:'Stok bildirimi iptal edildi.'} : null;
    const stockNotice = {signedIn:Boolean(req.user),emailVerified:Boolean(req.user?.email_verified),subscribedIds,selectedId,notice};
    const reviewNotice=reviews.own && req.query.yorum==='kaydedildi' ? 'Değerlendirmen kaydedildi.' : '';
    const reviewSection=productReviewsSection({...reviews,path:productPath(p),csrfToken:res.locals.csrfToken,
      notice:reviewNotice,error:reviewProblem?.error,draft:reviewProblem?.draft});
    return res.status(reviewProblem?.status ?? problem?.status ?? 200).send(page({ title: `${p.brand_name} ${p.name}`, seoTitle: p.seo_title,
      description: p.seo_description || p.description.slice(0,180), imageUrl: p.seo_image_url || photos[0]?.url,
      ogType:'product',
      body: productDetail(p,rows,photos,res.locals.csrfToken,favorite,stockNotice,reviewSection),
      head: headingFont + '<link rel="stylesheet" href="/product-detail.css?v=4"><link rel="stylesheet" href="/product-reviews.css?v=3"><script src="/product-detail.js?v=2" defer></script>' + productStructuredData(p,rows,siteUrl,photos,reviews.summary),
      path: productPath(p), bodyClass:'shop-product-page', user: req.user, siteUrl }));
  }
  router.get('/yorum-fotograflari/:id',async(req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    const photo=await readProductReviewPhoto(pool,req.params.id,req.user);
    if (!photo) return next();
    return res.type(photo.content_type).set('Content-Disposition','inline').send(photo.image_data);
  });
  router.get('/yorumlar/:id/duzenle',async(req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    const path=reviewEditPath(req.params.id);
    if (!path || req.originalUrl!==path) return next();
    if (!req.user) {
      rememberOrder(req,res,config.production);
      return res.redirect(303,'/hesabim');
    }
    const [[product]]=await pool.execute(`SELECT p.slug FROM product_reviews r JOIN products p ON p.id=r.product_id
      WHERE r.id=CAST(? AS UNSIGNED) AND r.user_id=? AND p.status='published'`,[req.params.id,req.user.id]);
    if (!product) return next();
    return res.redirect(303,productPath(product)+'#yorum-form-baslik');
  });
  router.get('/urun/:slug',(req,res,next)=>showProduct(req,res,next));
  router.post('/urun/:slug/yorum',async(req,res,next)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    const {draft,error}=parseProductReview(req.body);
    const problem=error || req.reviewPhotoError;
    if (problem) return showProduct(req,res,next,null,{status:422,error:problem,draft});
    const photo=req.reviewPhoto ?? (req.body?.remove_photo==='1' ? null : undefined);
    const result=await saveProductReview(pool,{slug:req.params.slug,userId:req.user.id,...draft,photo});
    if (result.status==='missing') return next();
    if (result.status==='ineligible') return showProduct(req,res,next,null,{status:403,
      error:'Değerlendirme yazmak için bu ürünü hesabından satın alıp teslim almış olman gerekir.'});
    if (result.status==='unchanged-rejected') return showProduct(req,res,next,null,{status:422,draft,
      error:'Tekrar onaya göndermek için değerlendirmeni düzenle.'});
    return res.redirect(303,productPath(result.product)+'?yorum=kaydedildi#degerlendirmeler');
  });
  router.post('/urun/:slug/stok-bildirimi',async(req,res,next)=>{
    const variant = stockAlertVariant(req.body?.variant_id);
    const action = req.body?.action;
    if (!variant || !['subscribe','cancel'].includes(action)) {
      return showProduct(req,res,next,{status:422,message:'Renk ve numara seçimini kontrol et.'});
    }
    const [[product]] = await pool.execute(`SELECT id,slug FROM products WHERE slug=? AND status='published'`,[req.params.slug]);
    if (!product) return next();
    if (!req.user) {
      rememberStockAlert(res,config.production,product.slug,variant);
      return res.redirect(303,'/hesabim');
    }
    if (action==='cancel') {
      await cancelStockAlert(pool,req.user.id,product.id,variant);
      return res.redirect(303,stockAlertLocation(product.slug,variant,'cancelled'));
    }
    if (!orderMailAddress(req.user.email)) {
      return showProduct(req,res,next,{variant,status:422,message:'Hesabında geçerli bir e-posta adresi bulunamadı.'});
    }
    const result = await subscribeStockAlert(pool,req.user.id,product.id,variant);
    if (result==='unverified') {
      rememberStockAlert(res,config.production,product.slug,variant);
      return res.redirect(303,'/hesabim/profil#eposta-dogrulama');
    }
    if (result==='missing') return showProduct(req,res,next,{variant,status:404,message:'Bu renk ve numara artık satışta görünmüyor.'});
    if (result==='available') return showProduct(req,res,next,{variant,status:409,message:'Seçtiğin renk ve numara stokta. Sepete ekleyebilirsin.'});
    return res.redirect(303,stockAlertLocation(product.slug,variant,'saved'));
  });
  router.post('/urun/:slug/favori', async (req,res,next) => {
    const action = req.body?.action;
    if (action !== 'add' && action !== 'remove') throw new CatalogError('Favori işlemini kontrol edin.');
    const [[product]] = await pool.execute("SELECT id,slug FROM products WHERE slug=? AND status='published'", [req.params.slug]);
    if (!product) return next();
    const saved = action === 'add';
    const changed = req.user ? await setFavorite(pool,req.user.id,product.id,saved) :
      await setGuestFavorite(pool,guestIdentity(req,res,config,saved),product.id,saved);
    if (!changed) return next();
    return res.redirect(303,productPath(product));
  });
  router.get('/sitemap.xml', async (req,res) => {
    const [rows] = await pool.execute("SELECT slug FROM products WHERE status='published' ORDER BY id");
    const urls = ['/', '/ayakkabilar', '/markalar', '/kategoriler', ...shopHelpPages, ...rows.map(productPath)];
    return res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?>' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + urls.map(path =>
        `<url><loc>${e(new URL(path,siteUrl).href)}</loc></url>`).join('') + '</urlset>');
  });
  createAdmin(router,pool,config);
  router.use((err,req,res,next) => {
    if (!(err instanceof CatalogError) || res.headersSent) return next(err);
    const destination = req.path.startsWith('/yonetim') ? '/yonetim' : '/ayakkabilar';
    const title = err.status === 404 ? 'Sayfa bulunamadı' : 'Bilgileri kontrol edin';
    return res.status(err.status).send(page({ title, siteUrl, user: req.user, noindex: true,
      body: `<section class="wrap state"><h1>${title}</h1><p>${e(err.message)}</p><a class="button" href="${destination}">${destination === '/yonetim' ? 'Kataloğu yönet' : 'Ayakkabılara dön'}</a></section>` }));
  });
  return router;
}

module.exports = { createCatalog };
