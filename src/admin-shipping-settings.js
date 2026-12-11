'use strict';

const { escapeHtml:e,icon } = require('./view');
const { managementLayout } = require('./admin-overview');
const { currency,priceCents,maxPaymentCents } = require('./money');
const { readShippingSettings,saveShippingSettings,shippingSettingsVersion,ShippingSettingsConflict } = require('./shipping-settings');

const path = '/yonetim/kargo';

function registerShippingSettings(router,pool) {
  async function show(req,res,errors={},draft,conflict=false) {
    const settings = await readShippingSettings(pool);
    const invalid = Object.keys(errors).length > 0;
    const values = draft ?? settings;
    const field = (name,label,hint,required) => `
      <div class="checkout-field">
        <label for="shipping-${name}">${label}${required?'':' <small>(isteğe bağlı)</small>'}</label>
        <input id="shipping-${name}" name="${name}" inputmode="decimal" maxlength="13" value="${e(values[name]?.replace('.',','))}"
          aria-describedby="shipping-${name}-help${errors[name]?' shipping-'+name+'-error':''}"${required?' required':''}${errors[name]?' aria-invalid="true"':''}>
        <p class="checkout-note" id="shipping-${name}-help">${hint}</p>
        ${errors[name]?`<span id="shipping-${name}-error" class="checkout-field-error">${errors[name]}</span>`:''}
      </div>`;
    const warning = conflict ? 'Bu ayarlar başka bir oturumda güncellendi. Güncel tutarları kontrol edin.' :
      invalid ? 'İşaretli tutarları kontrol edin.' : '';
    const notice = warning ? `<p class="checkout-notice" role="alert">${warning}</p>` :
      req.query.kaydedildi === '1' ? `<p class="shipping-settings-saved" role="status">${icon('check')} Kargo ayarları kaydedildi.</p>` : '';
    return managementLayout(req,res,{title:'Kargo ve teslimat',active:path,status:conflict?409:invalid?422:200,
      head:'<link rel="stylesheet" href="/admin-shipping-settings.css?v=1">',
      body:`${notice}<div class="shipping-settings-layout">
        <section class="checkout-block" aria-labelledby="shipping-settings-title">
          <header class="checkout-block-heading"><span class="checkout-icon">${icon('parcel')}</span><h2 id="shipping-settings-title">Teslimat ücretleri</h2></header>
          <form class="checkout-block-body shipping-settings-form" method="post" action="${path}">
            <input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">
            <input type="hidden" name="version" value="${e(invalid?req.body?.version:shippingSettingsVersion(settings))}">
            ${field('flat_fee','Standart kargo ücreti (TL)','Tüm sepetlerde kargoyu ücretsiz yapmak için 0 girin.',true)}
            ${field('free_threshold','Ücretsiz kargo limiti (TL)','Limit kullanmak istemiyorsanız bu alanı boş bırakın. Limit, ürünlerin ara toplamına uygulanır.',false)}
            <button type="submit" class="checkout-primary">Ayarları kaydet ${icon('check')}</button>
          </form>
        </section>
        <aside class="checkout-block shipping-settings-live" aria-labelledby="shipping-settings-live-title">
          <header class="checkout-block-heading"><h2 id="shipping-settings-live-title">Geçerli kargo kuralı</h2></header>
          <div class="checkout-block-body">
            <dl class="checkout-review-totals">
              <div><dt>Standart kargo</dt><dd>${priceCents(settings.flat_fee)===0n?'Ücretsiz':currency(priceCents(settings.flat_fee))}</dd></div>
              <div><dt>Ücretsiz kargo limiti</dt><dd>${settings.free_threshold===null?'Limit yok':currency(priceCents(settings.free_threshold))}</dd></div>
            </dl>
            <p class="checkout-note">Yeni ayarlar sepete hemen yansır. Başlatılmış ödemelerde kayıtlı ücret geçerlidir.</p>
          </div>
        </aside>
      </div>`});
  }

  router.get(path,(req,res)=>show(req,res));
  router.post(path,async (req,res)=>{
    const values = {}, normalized = {}, errors = {};
    for (const name of ['flat_fee','free_threshold']) {
      const field = req.body?.[name];
      const raw = typeof field === 'string' ? field.trim() : '';
      values[name] = raw.slice(0,13);
      const value = raw.replace(',','.');
      if (name === 'free_threshold' && typeof field === 'string' && !raw) normalized[name] = null;
      else if (typeof field !== 'string' || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value) ||
          (name === 'free_threshold' && priceCents(value) === 0n)) {
        errors[name] = name === 'flat_fee'
          ? '0 veya daha büyük bir tutar girin. En fazla iki ondalık basamak kullanın.'
          : '0’dan büyük bir tutar girin veya alanı boş bırakın.';
      } else if (name === 'flat_fee' && priceCents(value) === maxPaymentCents) {
        errors[name] = 'Kargo ücreti ödeme tutarı üst sınırına ulaşıyor. Daha düşük bir ücret girin.';
      } else normalized[name] = value;
    }
    if (Object.keys(errors).length) return show(req,res,errors,values);
    try {
      await saveShippingSettings(pool,normalized.flat_fee,normalized.free_threshold,req.body?.version);
    } catch (error) {
      if (!(error instanceof ShippingSettingsConflict)) throw error;
      return show(req,res,{},undefined,true);
    }
    return res.redirect(303,path+'?kaydedildi=1');
  });
}

module.exports = { registerShippingSettings };
