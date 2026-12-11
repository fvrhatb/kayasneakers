'use strict';
const path = require('node:path');
const express = require('express');
const { page } = require('./view');
const { createAuth } = require('./auth');
const { createCustomerPanel } = require('./customer-panel');
const { createCatalog } = require('./catalog');
const { createCatalogRedis } = require('./catalog-redis');
const { createCatalogCache } = require('./catalog-cache');
const { createCatalogCacheStats } = require('./catalog-cache-stats');
const { createAdminCatalogCache } = require('./admin-catalog-cache');
const { createAdminStaff } = require('./admin-staff');
const { createShopHelp } = require('./shop-help');
const { createAdminShopPages } = require('./admin-shop-pages');
const { createAdminCoupons } = require('./admin-coupons');
const { createAdminReports } = require('./admin-reports');
const { createAdminCustomers } = require('./admin-customers');
const { createAdminActivity } = require('./admin-activity');
const { createAdminProductReviews } = require('./admin-product-reviews');
const { createAdminStockAlerts } = require('./admin-stock-alerts');
const { createCart } = require('./cart');
const { createCheckout } = require('./checkout');
const { createAdminReturns } = require('./returns');
const { settlePayment } = require('./payment-service');
const { createGateway, createNotificationRouter } = require('./payment-gateway');
const { createMedia } = require('./media');
const { reviewMultipart } = require('./review-photo-multipart');

const publicDir = path.resolve(__dirname, '..', 'public');
const unavailable = new Set(['ECONNREFUSED','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','PROTOCOL_CONNECTION_LOST','ER_ACCESS_DENIED_ERROR','ER_BAD_DB_ERROR','ER_NO_SUCH_TABLE','ER_CON_COUNT_ERROR','ER_USER_LIMIT_REACHED','HANDSHAKE_SSL_ERROR']);
function createApp({pool,config}) {
  const app = express();
  const catalogRedis = createCatalogRedis(config);
  const catalogCacheStats = createCatalogCacheStats(pool);
  const catalogCache = createCatalogCache(pool,catalogRedis,catalogCacheStats.record);
  app.locals.closeCatalogRedis = ()=>catalogRedis?.close();
  app.locals.closeCatalogStats = catalogCacheStats.close;
  const gateway = createGateway(config.payment);
  app.disable('x-powered-by');
  if (config.trustLoopback) app.set('trust proxy','loopback');
  app.use((req,res,next) => {
    const accountForm = /^\/hesabim(?:\/(?:giris|kayit|profil(?:\/(?:sifre|eposta))?|google|iki-adimli\/ayar))?\/?$/i.test(req.path);
    const formAction = config.google && accountForm ? "'self' https://accounts.google.com" : "'self'";
    res.set({
      'X-Content-Type-Options':'nosniff',
      'Referrer-Policy':'strict-origin-when-cross-origin',
      'X-Frame-Options':'DENY',
      'Content-Security-Policy':`default-src 'self'; script-src 'self'; img-src 'self' https:; style-src 'self'; font-src 'self'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'; object-src 'none'`
    });
    next();
  });
  app.get('/healthz', (req,res) => res.set('Cache-Control','no-store').json({status:'ok'}));
  app.get('/readyz', async (req,res) => {
    res.set('Cache-Control','no-store');
    try {
      const [rows] = await pool.query('SELECT version FROM schema_migrations WHERE version = ?', ['049_staff_roles']);
      res.status(rows.length ? 200 : 503).json({ready: rows.length > 0});
    } catch { res.status(503).json({ready:false}); }
  });
  app.get('/robots.txt', (req,res) => res.type('text/plain').send('User-agent: *\nDisallow: /hesabim\nDisallow: /yonetim\nDisallow: /sepet\nDisallow: /odeme\nSitemap: ' + config.siteUrl + '/sitemap.xml\n'));
  const lexendDir = path.dirname(require.resolve('@fontsource-variable/lexend/package.json'));
  app.use('/font/lexend',express.static(path.join(lexendDir,'files'),{index:false,maxAge:'7d',redirect:false}));
  app.use(express.static(publicDir,{index:false, redirect:false, maxAge:'1h', dotfiles:'ignore'}));
  app.get(/^\/media\/([\da-f-]{36}\.(?:jpg|png|webp))$/, (req, res, next) => {
    res.sendFile(req.params[0], {root:config.mediaDir,maxAge:'30d',dotfiles:'deny'}, err => {
      if (err && err.status !== 404) return next(err);
      if (err) next();
    });
  });
  app.use((req,res,next) => { res.set('Cache-Control','private, no-store'); next(); });
  // Only this server-to-server route bypasses browser CSRF. It verifies the signed raw bytes.
  app.use(createNotificationRouter({gateway,pool,settle:settlePayment}));
  app.use('/yonetim/kuponlar',express.urlencoded({extended:false,limit:'64kb',parameterLimit:1000}));
  app.use(express.urlencoded({extended:false,limit:'64kb',parameterLimit:200}));
  app.post('/urun/:slug/yorum',reviewMultipart);
  app.use(createAuth({pool,config}));
  app.use(createCustomerPanel({pool}));
  app.use(createCheckout({pool,config,gateway}));
  app.use(createAdminReturns(pool));
  app.use(createCart({pool,config}));
  app.use(createMedia({config,pool}));
  app.use(createShopHelp(config,pool));
  app.use(createAdminShopPages({pool,config}));
  app.use(createAdminCoupons({pool,config}));
  app.use(createAdminReports({pool}));
  app.use(createAdminCustomers({pool}));
  app.use(createAdminActivity({pool}));
  app.use(createAdminProductReviews({pool}));
  app.use(createAdminStockAlerts({pool}));
  app.use(createAdminStaff({pool}));
  app.use(createAdminCatalogCache({pool,config,redis:catalogRedis,stats:catalogCacheStats}));
  app.use(createCatalog({pool,config,cache:catalogCache}));
  function statusPage(req,res,status,title,detail) {
    return res.status(status).send(page({title, noindex:true, user:req.user,siteUrl:config.siteUrl,
      body:'<section class="wrap state"><h1>'+title+'</h1><p>'+detail+'</p><a class="button" href="/">Ana sayfaya dön</a></section>'}));
  }
  app.use((req,res) => statusPage(req,res,404,'Sayfa bulunamadı','Bu bağlantının adresi değişmiş olabilir.'));
  app.use((err,req,res,next) => {
    if (res.headersSent) return next(err);
    const status = unavailable.has(err.code) ? 503 : Number(err.status || err.statusCode || 500);
    if (status >= 500) console.error('Kaya istek hatası:', String(err.code || 'SERVER_ERROR').replace(/[^A-Z0-9_]/gi,'').slice(0,64));
    if (status === 503) {
      res.set('Retry-After','30');
      return statusPage(req,res,503,'Mağazaya şu an ulaşılamıyor','Lütfen biraz sonra yeniden deneyin.');
    }
    if (status===413 && err.code==='REVIEW_PHOTO_REQUEST_TOO_LARGE') {
      return statusPage(req,res,413,'Fotoğraf çok büyük','En fazla 2 MB boyutunda bir fotoğraf seçin.');
    }
    if (status >= 400 && status < 500) return statusPage(req,res,status,'İstek tamamlanamadı','Bilgileri kontrol edip yeniden deneyin.');
    return statusPage(req,res,500,'Bir sorun oluştu','Lütfen biraz sonra yeniden deneyin.');
  });
  return app;
}
module.exports = { createApp };
