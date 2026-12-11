'use strict';

const { catalogFormError } = require('./catalog-data');
const { defaultBanner,storefrontDraft,readStorefront,storefrontChoices,saveStorefront } = require('./storefront-data');
const { renderStorefront } = require('./admin-storefront-view');

const base = '/yonetim/vitrin';

// The catalog router checks management access before these routes.
function registerStorefront(router,pool,config) {
  async function show(req,res,error) {
    const [{revision,settings},options] = await Promise.all([readStorefront(pool),storefrontChoices(pool)]);
    const preserveDraft = error && req.body?.revision===String(revision);
    const currentSettings = settings.banners.length ? settings : {...settings,banners:[defaultBanner]};
    return renderStorefront(req,res,{...options,revision,settings:preserveDraft?storefrontDraft(req.body):currentSettings,
      error:error?.message,status:error?.status,saved:!error && req.query.kaydedildi==='1'});
  }
  router.get(base,(req,res)=>show(req,res));
  router.post(base,async (req,res)=>{
    try { await saveStorefront(pool,config,req.body || {}); }
    catch (error) { return show(req,res,catalogFormError(error)); }
    return res.redirect(303,base+'?kaydedildi=1');
  });
}

module.exports = { registerStorefront };
