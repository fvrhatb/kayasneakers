'use strict';

const express = require('express');
const { requireManagementAccess } = require('./auth');
const { managementLayout } = require('./admin-overview');
const { couponProductPicker } = require('./admin-coupon-product-picker');
const { transaction } = require('./cart-service');
const { normalizeCouponCode } = require('./coupon-service');
const { currency, decimal, priceCents } = require('./money');
const { escapeHtml: e, icon } = require('./view');

const base = '/yonetim/kuponlar';
const head = '<link rel="stylesheet" href="/admin-coupons.css?v=6">';
const editorHead = head+'<script src="/admin-coupon-products.js?v=1" defer></script><script src="/admin-coupon-rules.js?v=1" defer></script>';
const istanbul = 'Europe/Istanbul';
const wallTime = new Intl.DateTimeFormat('en-CA',{
  timeZone:istanbul,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
});
const displayTime = new Intl.DateTimeFormat('tr-TR',{timeZone:istanbul,dateStyle:'medium',timeStyle:'short'});
const percent = new Intl.NumberFormat('tr-TR',{style:'percent',maximumFractionDigits:2});
const countFormat = new Intl.NumberFormat('tr-TR');
const statusLabels = {live:'Aktif',scheduled:'Planlandı',ended:'Süresi doldu',paused:'Duraklatıldı'};
const applicationModes = {code:'Kupon koduyla',automatic:'Otomatik kampanya'};
const quantityKind = 'buy_x_pay_y';
const selectOptions = {application_mode:applicationModes,kind:{fixed:'Sabit tutar (TL)',percent:'Yüzde (%)',[quantityKind]:'Adet bazlı (X al Y öde)'}};
const invalidScopeMessage = 'Katalogda bulunan seçenekleri işaretleyin.';
const fieldLabels = {
  application_mode:'Uygulama şekli',code:'Kupon kodu',kind:'İndirim türü',value:'İndirim değeri',minimum_subtotal:'En düşük ürün ara toplamı (TL)',
  buy_quantity:'Alınan adet',pay_quantity:'Ödenen adet',
  starts_at:'Başlangıç',ends_at:'Bitiş',total_usage_limit:'Toplam kullanım limiti',
  per_user_usage_limit:'Kişi başı kullanım limiti',brand_ids:'Markalar',category_ids:'Kategoriler',product_ids:'Ürünler',
  active:'Kuponu etkinleştir'
};
const scopes = [
  {field:'brand_ids',table:'brands',junction:'coupon_brands',column:'brand_id',label:'Marka',all:'Tüm markalar',empty:'Kataloğa henüz marka eklenmemiş.'},
  {field:'category_ids',table:'categories',junction:'coupon_categories',column:'category_id',label:'Kategori',all:'Tüm kategoriler',empty:'Kataloğa henüz kategori eklenmemiş.'}
];
const allScopes = [...scopes,{field:'product_ids',table:'products',junction:'coupon_products',column:'product_id',label:'Ürün',all:'Tüm ürünler'}];
const pickerProducts = 'SELECT p.id,p.name,b.name AS brand,p.status FROM products p JOIN brands b ON b.id=p.brand_id';
const couponColumns = `c.id,code,kind,value,buy_quantity,pay_quantity,minimum_subtotal,active,revision,total_usage_limit,per_user_usage_limit,application_mode,
  DATE_FORMAT(starts_at,'%Y-%m-%dT%H:%i:%sZ') AS starts_at,
  DATE_FORMAT(ends_at,'%Y-%m-%dT%H:%i:%sZ') AS ends_at,
  CASE WHEN active=0 THEN 'paused' WHEN starts_at>UTC_TIMESTAMP(6) THEN 'scheduled'
    WHEN ends_at<=UTC_TIMESTAMP(6) THEN 'ended' ELSE 'live' END AS effective_status,
  (SELECT COUNT(*) FROM payment_attempts a WHERE a.coupon_id=c.id AND a.status='paid') AS usage_count`;

function istanbulParts(instant) {
  return Object.fromEntries(wallTime.formatToParts(instant).map(({type,value})=>[type,value]));
}

function istanbulWallTime(instant) {
  const {year,month,day,hour,minute,second} = istanbulParts(instant);
  return `${year}-${month}-${day}T${hour}:${minute}:${second}`;
}

function istanbulOffset(instant) {
  const {year,month,day,hour,minute,second} = istanbulParts(instant);
  return Date.UTC(year,Number(month)-1,day,hour,minute,second) - instant;
}

function utcFromIstanbul(value) {
  if (!/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(value)) return null;
  const local = value.length === 16 ? value + ':00' : value;
  const nominal = new Date(local+'Z');
  if (!Number.isFinite(+nominal) || nominal.toISOString().slice(0,19) !== local) return null;
  let instant = new Date(+nominal - istanbulOffset(nominal));
  // Near a historical clock change the valid offset may be the previous day's.
  if (istanbulWallTime(instant) !== local) instant = new Date(+nominal - istanbulOffset(+nominal - 86400000));
  if (instant.getUTCFullYear() < 1000 || istanbulWallTime(instant) !== local) return null;
  return instant.toISOString().slice(0,19).replace('T',' ');
}

function couponId(value) {
  return /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 4294967295 ? Number(value) : null;
}

function scopeInput(body,field) {
  const submitted = body?.[field];
  const inputs = submitted === undefined ? [] : Array.isArray(submitted) ? submitted : [submitted];
  return inputs.map(value=>typeof value === 'string' ? couponId(value) : null);
}

async function productOptions(db,productIds) {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return [];
  const [products] = await db.execute(`${pickerProducts} WHERE p.id IN (${ids.map(()=>'?').join(',')}) ORDER BY p.name,p.id`,ids);
  return products;
}

async function scopeOptions(db,productIds=[]) {
  const rows = await Promise.all(scopes.map(async scope=>{
    const [options] = await db.execute(`SELECT id,name FROM ${scope.table} ORDER BY name,id`);
    return [scope.field,options];
  }));
  return {...Object.fromEntries(rows),product_ids:await productOptions(db,productIds)};
}

async function couponScopes(db,id) {
  const rows = await Promise.all(allScopes.map(async scope=>{
    const includeProductDetails = id != null && scope.field === 'product_ids';
    const [entries] = await db.execute(`SELECT s.coupon_id,t.id,t.name${includeProductDetails ? ',b.name AS brand,t.status' : ''} FROM ${scope.junction} s
      JOIN ${scope.table} t ON t.id=s.${scope.column}${includeProductDetails ? ' JOIN brands b ON b.id=t.brand_id' : ''}
      ${id == null ? '' : ' WHERE s.coupon_id=?'} ORDER BY t.name,t.id`,
    id == null ? [] : [id]);
    return [scope.field,entries];
  }));
  return Object.fromEntries(rows);
}

class InvalidScope extends Error {
  constructor(field) {
    super(invalidScopeMessage);
    this.field = field;
  }
}

async function replaceScope(db,id,scope,ids,editing) {
  if (editing) await db.execute(`DELETE FROM ${scope.junction} WHERE coupon_id=?`,[id]);
  if (!ids.length) return;
  try {
    await db.execute(`INSERT INTO ${scope.junction}(coupon_id,${scope.column}) VALUES ${ids.map(()=>'(?,?)').join(',')}`,
      ids.flatMap(value=>[id,value]));
  } catch (error) {
    if (error.code === 'ER_NO_REFERENCED_ROW_2') throw new InvalidScope(scope.field);
    throw error;
  }
}

function readForm(body,editing,options) {
  const text = name => typeof body?.[name] === 'string' ? body[name].trim() : '';
  const values = {
    application_mode:body?.application_mode === undefined ? 'code' : text('application_mode'),
    code:text('code').slice(0,32),kind:text('kind'),value:text('value').slice(0,13),
    buy_quantity:text('buy_quantity').slice(0,10),pay_quantity:text('pay_quantity').slice(0,10),
    minimum_subtotal:text('minimum_subtotal').slice(0,13),starts_at:text('starts_at').slice(0,19),
    ends_at:text('ends_at').slice(0,19),total_usage_limit:text('total_usage_limit').slice(0,10),
    per_user_usage_limit:text('per_user_usage_limit').slice(0,10),active:body?.active === '1',revision:couponId(text('revision'))
  };
  const errors = {};
  const mode = values.application_mode;
  if (mode !== 'code' && mode !== 'automatic') errors.application_mode = 'İndirimin nasıl uygulanacağını seçin.';
  const code = normalizeCouponCode(text('code'));
  if (!code) errors.code = '3–32 karakter kullanın. Kod harf veya rakamla başlamalı. Tire ve alt çizgi kullanabilirsiniz.';
  const {kind} = values;
  const quantityRule = kind === quantityKind;
  if (!Object.hasOwn(selectOptions.kind,kind)) errors.kind = 'Bir indirim türü seçin.';
  if (quantityRule && mode === 'code') errors.application_mode = 'Adet bazlı indirimler otomatik kampanya olarak uygulanır.';

  const amount = (name,optional=false) => {
    const value = text(name).replace(',','.');
    if (optional && !value && (body?.[name] === undefined || typeof body[name] === 'string')) return 0n;
    return /^\d{1,10}(?:\.\d{1,2})?$/.test(value) ? priceCents(value) : null;
  };
  const value = quantityRule ? null : amount('value');
  const buyQuantity = quantityRule ? couponId(text('buy_quantity')) : null;
  const payQuantity = quantityRule ? couponId(text('pay_quantity')) : null;
  if (!quantityRule && (value === null || value === 0n || (kind === 'percent' && value >= 10000n))) {
    errors.value = kind === 'percent'
      ? '0’dan büyük ve 100’den küçük bir yüzde girin. En fazla iki ondalık basamak kullanın.'
      : '0’dan büyük bir tutar girin. En fazla iki ondalık basamak kullanın.';
  }
  if (quantityRule) {
    if (buyQuantity === null || buyQuantity < 2) errors.buy_quantity = '2 ile 4.294.967.295 arasında bir tam sayı girin.';
    if (payQuantity === null || (buyQuantity >= 2 && payQuantity >= buyQuantity)) {
      errors.pay_quantity = 'En az 1 ve alınan adetten küçük bir tam sayı girin.';
    }
  }
  const minimum = amount('minimum_subtotal',true);
  if (minimum === null) errors.minimum_subtotal = '0 veya daha büyük bir tutar girin. En fazla iki ondalık basamak kullanın.';
  const starts = utcFromIstanbul(text('starts_at'));
  const ends = utcFromIstanbul(text('ends_at'));
  if (!starts) errors.starts_at = 'Geçerli bir başlangıç tarihi ve saati girin.';
  if (!ends) errors.ends_at = 'Geçerli bir bitiş tarihi ve saati girin.';
  else if (starts && ends <= starts) errors.ends_at = 'Bitiş, başlangıçtan sonra olmalı.';
  const usageLimit = name => {
    const value = text(name);
    if (!value && (body?.[name] === undefined || typeof body[name] === 'string')) return null;
    const limit = couponId(value);
    if (limit === null) errors[name] = '1 ile 4.294.967.295 arasında bir tam sayı girin veya alanı boş bırakın.';
    return limit;
  };
  const totalLimit = usageLimit('total_usage_limit');
  const perUserLimit = usageLimit('per_user_usage_limit');
  for (const {field} of allScopes) {
    const existing = new Set(options[field].map(item=>item.id));
    const ids = scopeInput(body,field);
    const selected = ids.filter(id=>existing.has(id));
    values[field] = [...new Set(selected)].sort((a,b)=>a-b);
    if (selected.length !== ids.length) errors[field] = invalidScopeMessage;
  }
  if (body?.active !== undefined && !values.active) errors.active = 'Etkinlik seçimini yeniden yapın.';
  if (editing && !values.revision) errors.revision = 'Kuponun güncel sürümünü açın.';
  const params = Object.keys(errors).length ? null : [code,kind,quantityRule ? null : decimal(value),decimal(minimum),starts,ends,
    Number(values.active),totalLimit,perUserLimit,mode,buyQuantity,payQuantity];
  return {values,errors,params};
}

function list(req,res,coupons,selected) {
  const status = req.query.kaydedildi === '1' ? '<p class="coupon-saved" role="status">'+icon('check')+
    (req.query.tur === 'otomatik' ? ' Kampanya kaydedildi.</p>' : ' Kupon kaydedildi.</p>') : '';
  const datetime = stamp => `<time datetime="${e(stamp)}">${e(displayTime.format(new Date(stamp)))}</time>`;
  const limit = value => value == null ? 'Sınırsız' : countFormat.format(value);
  const byCoupon = new Map();
  for (const {field} of allScopes) {
    for (const {coupon_id,name} of selected[field]) {
      if (!byCoupon.has(coupon_id)) byCoupon.set(coupon_id,{});
      (byCoupon.get(coupon_id)[field] ??= []).push(name);
    }
  }
  const rows = coupons.map(coupon=>{
    const href = base+'/'+encodeURIComponent(coupon.id);
    const automatic = coupon.application_mode === 'automatic';
    const value = coupon.kind === quantityKind ? `${countFormat.format(coupon.buy_quantity)} al ${countFormat.format(coupon.pay_quantity)} öde` :
      coupon.kind === 'percent' ? percent.format(Number(coupon.value)/100) : currency(priceCents(coupon.value));
    const minimum = priceCents(coupon.minimum_subtotal);
    return `<li class="coupon-row">
      <div class="coupon-identity"><strong>${e(coupon.code)}</strong>
        <span class="coupon-mode">${automatic ? applicationModes.automatic : applicationModes.code}</span>
        <span class="coupon-status" data-status="${e(coupon.effective_status)}">${e(statusLabels[coupon.effective_status])}</span></div>
      <dl class="coupon-data"><div><dt>İndirim</dt><dd>${e(value)}</dd></div>
        <div><dt>En düşük ara toplam</dt><dd>${minimum === 0n ? 'Alt sınır yok' : e(currency(minimum))}</dd></div></dl>
      <dl class="coupon-data"><div><dt>Başlangıç</dt><dd>${datetime(coupon.starts_at)}</dd></div>
        <div><dt>Bitiş</dt><dd>${datetime(coupon.ends_at)}</dd></div></dl>
      <dl class="coupon-data coupon-usage"><div><dt>Kullanıldı</dt><dd>${countFormat.format(coupon.usage_count)} kez</dd></div>
        <div><dt>Toplam limit</dt><dd>${limit(coupon.total_usage_limit)}</dd></div>
        <div><dt>Kişi başı limit</dt><dd>${limit(coupon.per_user_usage_limit)}</dd></div></dl>
      <a class="management-shop coupon-edit-link" href="${href}" aria-label="${e(coupon.code)} ${automatic ? 'kampanyasını' : 'kuponunu'} düzenle">Düzenle ${icon('edit')}</a>
      <dl class="coupon-scope-summary">${allScopes.map(({field,label,all})=>{
        const names = byCoupon.get(coupon.id)?.[field] ?? [];
        const preview = names.slice(0,3).join(', ')+(names.length > 3 ? ` +${names.length-3}` : '');
        return `<div><dt>${label}</dt><dd>${e(preview || all)}</dd></div>`;
      }).join('')}</dl>
    </li>`;
  }).join('');
  const body = `${status}<section class="checkout-block" aria-labelledby="coupon-list-title">
    <header class="checkout-block-heading management-card-head">
      <h2 id="coupon-list-title">Kupon ve kampanyalar</h2>
      <div class="coupon-create-actions">
        <a class="coupon-create-code" href="${base}/yeni">Yeni kupon</a>
        <a class="checkout-primary coupon-create" href="${base}/yeni?tur=otomatik">${icon('plus')} Yeni kampanya</a>
      </div>
    </header>
    ${coupons.length ? `<ul class="coupon-list">${rows}</ul>` : '<p class="checkout-block-body management-empty">Henüz kupon veya kampanya yok.</p>'}
  </section>`;
  return managementLayout(req,res,{title:'Kuponlar',active:base,body,head});
}

function editor(req,res,values,{id=null,errors={},status=200,options}={}) {
  const action = id ? base+'/'+id : base;
  const automatic = values.application_mode === 'automatic';
  const errorFields = Object.keys(fieldLabels).filter(name=>errors[name]);
  const stale = status === 409 || errors.revision;
  const report = stale ? `<div class="checkout-notice coupon-report" role="alert" tabindex="-1" autofocus>
    <p>${status === 409 ? 'İndirim siz düzenlerken güncellendi. Değişiklikleriniz kaydedilmedi.' : e(errors.revision)}</p>
    <a href="${action}" target="_blank" rel="noopener">Güncel kuralı yeni sekmede aç ${icon('arrow')}</a>
  </div>` : errorFields.length ? `<div class="checkout-notice coupon-report" role="alert" tabindex="-1" autofocus>
    <p>İndirimi kaydetmek için işaretli alanları kontrol edin.</p>
    <ul>${errorFields.map(name=>`<li><a href="#coupon-${name}">${fieldLabels[name]}</a></li>`).join('')}</ul>
  </div>` : '';
  const field = (name,{type='text',attrs='',hint='',optional=false,required=!optional}={})=>{
    const key = 'coupon-'+name;
    const error = errors[name];
    const described = [hint && key+'-hint',error && key+'-error'].filter(Boolean).join(' ');
    const controls = `id="${key}" name="${name}"${described ? ` aria-describedby="${described}"` : ''}${error ? ' aria-invalid="true"' : ''}`;
    const requirement = required ? ' required' : '';
    const choices = selectOptions[name];
    const input = choices ? `<select ${controls}${requirement}>
      ${error && !Object.hasOwn(choices,values[name]) ? '<option value="" selected disabled>Seçim yapın</option>' : ''}
      ${Object.entries(choices).map(([value,label])=>`<option value="${value}"${values[name] === value ? ' selected' : ''}>${label}</option>`).join('')}
      </select>` : `<input type="${type}" ${controls} value="${e(values[name])}"${requirement}${attrs}>`;
    return `<div class="checkout-field"><label for="${key}">${fieldLabels[name]}${optional ? ' <small>(isteğe bağlı)</small>' : ''}</label>
      ${input}${hint ? `<p class="checkout-note coupon-hint" id="${key}-hint">${hint}</p>` : ''}
      ${error ? `<p class="checkout-field-error" id="${key}-error">${e(error)}</p>` : ''}</div>`;
  };
  const scopeFields = scopes.map(({field,empty})=>{
    const key = 'coupon-'+field;
    const error = errors[field];
    const selected = new Set(values[field]);
    return `<fieldset class="coupon-scope" id="${key}" tabindex="-1"${error ? ` aria-invalid="true" aria-describedby="${key}-error"` : ''}>
      <legend>${fieldLabels[field]}</legend>
      ${options[field].length ? `<div class="coupon-scope-options">${options[field].map(({id,name})=>{
        const optionKey = key+'-'+id;
        return `<label for="${optionKey}"><input id="${optionKey}" type="checkbox" name="${field}" value="${id}"${selected.has(id) ? ' checked' : ''}><span>${e(name)}</span></label>`;
      }).join('')}</div>` : `<p class="checkout-note coupon-hint">${empty}</p>`}
      ${error ? `<p class="checkout-field-error" id="${key}-error">${e(error)}</p>` : ''}
    </fieldset>`;
  }).join('');
  const body = `<div class="coupon-editor">
    <a class="management-shop" href="${base}">Kupon listesine dön</a>
    ${report}
    <section class="checkout-block" aria-labelledby="coupon-form-title">
      <header class="checkout-block-heading"><h2 id="coupon-form-title">İndirim kuralı</h2></header>
      <form class="checkout-block-body coupon-form" method="post" action="${action}">
        <input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">
        ${id ? `<input type="hidden" name="revision" value="${e(values.revision)}">` : ''}
        ${field('application_mode',{hint:'Otomatik kampanya koşulları sağlandığında sepete uygulanır.'})}
        ${field('code',{attrs:' maxlength="32" autocapitalize="characters" autocomplete="off" spellcheck="false"',hint:'Örneğin KAYA10. Otomatik kampanyada bu kod panelde takip için kullanılır.'})}
        ${field('kind',{hint:'Adet bazlı indirim otomatik kampanya olarak uygulanır.'})}
        <div data-coupon-rule-value>
          ${field('value',{required:false,attrs:' inputmode="decimal" maxlength="13"',hint:'Sabit tutar için TL, yüzde için oranı girin.'})}
        </div>
        ${field('minimum_subtotal',{attrs:' inputmode="decimal" maxlength="13"',optional:true,hint:'Kupona uygun ürünlerin ara toplamı. Alt sınır olmadan kullanmak için boş bırakın.'})}
        <fieldset class="coupon-form-group" data-coupon-rule-quantity>
          <legend>Kampanya adetleri</legend>
          <p class="checkout-note coupon-usage-summary">Adet bazlı kampanyada her tamamlanan grup için en ucuz uygun ürünler ücretsiz olur.</p>
          ${field('buy_quantity',{required:false,attrs:' inputmode="numeric" maxlength="10"',hint:'Kampanyaya katılmak için gereken ürün adedi.'})}
          ${field('pay_quantity',{required:false,attrs:' inputmode="numeric" maxlength="10"',hint:'Her grupta ücreti alınan ürün adedi.'})}
        </fieldset>
        <fieldset class="coupon-form-group" aria-describedby="coupon-scope-hint">
          <legend>Ürün kapsamı</legend>
          <p id="coupon-scope-hint" class="checkout-note coupon-usage-summary">Boş bırakılan grupta kısıtlama olmaz. İndirim, seçim yaptığınız her gruba uyan ürünlerde geçerlidir.</p>
          ${scopeFields}
          ${couponProductPicker({products:options.product_ids,error:errors.product_ids})}
        </fieldset>
        <fieldset class="coupon-form-group">
          <legend>Geçerlilik süresi</legend>
          ${field('starts_at',{type:'datetime-local',attrs:' step="1"',hint:'İstanbul saati. Kupon bu saatte kullanılabilir.'})}
          ${field('ends_at',{type:'datetime-local',attrs:' step="1"',hint:'İstanbul saati. Kupon bu saatte sona erer.'})}
        </fieldset>
        <fieldset class="coupon-form-group">
          <legend>Kullanım limitleri</legend>
          ${values.usage_count == null ? '' : `<p class="checkout-note coupon-usage-summary">Bu kupon <strong>${countFormat.format(values.usage_count)}</strong> kez kullanıldı.</p>`}
          ${field('total_usage_limit',{attrs:' inputmode="numeric" maxlength="10"',optional:true,hint:'Tüm hesaplar için ortak limit. Sınırsız kullanım için boş bırakın.'})}
          ${field('per_user_usage_limit',{attrs:' inputmode="numeric" maxlength="10"',optional:true,hint:'Bir müşteri hesabına uygulanır. Sınırsız kullanım için boş bırakın.'})}
        </fieldset>
        <div class="coupon-active">
          <label class="checkout-same-billing" for="coupon-active">
            <input id="coupon-active" type="checkbox" name="active" value="1" aria-describedby="coupon-active-hint${errors.active ? ' coupon-active-error' : ''}"${errors.active ? ' aria-invalid="true"' : ''}${values.active ? ' checked' : ''}>
            ${fieldLabels.active}
          </label>
          <p class="checkout-note coupon-hint" id="coupon-active-hint">Kuponu duraklatmak için işareti kaldırıp kaydedin.</p>
          ${errors.active ? `<p class="checkout-field-error" id="coupon-active-error">${e(errors.active)}</p>` : ''}
        </div>
        ${stale ? '' : `<button class="checkout-primary" type="submit">${automatic ? 'Kampanyayı kaydet' : 'Kuponu kaydet'} ${icon('check')}</button>`}
      </form>
    </section>
  </div>`;
  const title = automatic ? (id ? 'Kampanyayı düzenle' : 'Yeni kampanya') : (id ? 'Kuponu düzenle' : 'Yeni kupon');
  return managementLayout(req,res,{title,active:base,body,head:editorHead,status});
}

function notFound(req,res) {
  const body = `<div class="checkout-block checkout-block-body"><p>Bu kupon bulunamadı.</p>
    <a class="management-shop" href="${base}">Kupon listesine dön</a></div>`;
  return managementLayout(req,res,{title:'Kupon bulunamadı',active:base,body,head,status:404});
}

function createAdminCoupons({pool}) {
  const router = express.Router();
  async function save(req,res,id=null) {
    const productIds = scopeInput(req.body,'product_ids');
    const options = await scopeOptions(pool,productIds);
    const editing = id !== null;
    const {values,errors,params} = readForm(req.body,editing,options);
    if (!params) return editor(req,res,values,{id,options,errors,status:422});
    try {
      const saved = await transaction(pool,async db=>{
        let coupon = id;
        if (editing) {
          const [result] = await db.execute(`UPDATE coupons SET code=?,kind=?,value=?,minimum_subtotal=?,starts_at=?,ends_at=?,active=?,
            total_usage_limit=?,per_user_usage_limit=?,application_mode=?,buy_quantity=?,pay_quantity=?,revision=revision+1 WHERE id=? AND revision=?`,[...params,id,values.revision]);
          if (!result.affectedRows) return false;
        } else {
          const [result] = await db.execute(`INSERT INTO coupons(code,kind,value,minimum_subtotal,starts_at,ends_at,active,total_usage_limit,per_user_usage_limit,application_mode,buy_quantity,pay_quantity)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,params);
          coupon = result.insertId;
        }
        for (const scope of allScopes) await replaceScope(db,coupon,scope,values[scope.field],editing);
        return true;
      });
      if (!saved) return editor(req,res,values,{id,options,status:409});
    } catch (error) {
      if (error instanceof InvalidScope) {
        return editor(req,res,values,{id,options:await scopeOptions(pool,productIds),errors:{[error.field]:error.message},status:422});
      }
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      return editor(req,res,values,{id,options,errors:{code:'Bu kodu kullanan bir kupon zaten var.'},status:422});
    }
    return res.redirect(303,base+'?kaydedildi=1'+(values.application_mode === 'automatic' ? '&tur=otomatik' : ''));
  }
  router.get(base,requireManagementAccess,async (req,res)=>{
    const [[rows],selected] = await Promise.all([
      pool.execute(`SELECT ${couponColumns} FROM coupons c ORDER BY c.id DESC`),couponScopes(pool)
    ]);
    return list(req,res,rows,selected);
  });
  router.get(base+'/yeni',requireManagementAccess,async (req,res)=>editor(req,res,{
    kind:req.query.tur === 'otomatik' && req.query.kural === 'adet' ? quantityKind : 'fixed',active:true,
    application_mode:req.query.tur === 'otomatik' ? 'automatic' : 'code'
  },{options:await scopeOptions(pool)}));
  router.get(base+'/urun-ara',requireManagementAccess,async (req,res)=>{
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (query.length < 2 || query.length > 100) return res.json({items:[]});
    const like = `%${query.replace(/[!%_]/g,'!$&')}%`;
    const [items] = await pool.execute(`${pickerProducts}
      WHERE p.name LIKE ? ESCAPE '!' OR b.name LIKE ? ESCAPE '!'
        OR EXISTS (SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.sku LIKE ? ESCAPE '!')
      ORDER BY p.status='published' DESC,p.name,p.id LIMIT 25`,[like,like,like]);
    return res.json({items});
  });
  router.post(base,requireManagementAccess,(req,res)=>save(req,res));
  router.get(base+'/:id',requireManagementAccess,async (req,res)=>{
    const id = couponId(req.params.id);
    if (!id) return notFound(req,res);
    const coupon = await transaction(pool,async db=>{
      const [[row]] = await db.execute(`SELECT ${couponColumns} FROM coupons c WHERE c.id=? LOCK IN SHARE MODE`,[id]);
      if (!row) return null;
      const selected = await couponScopes(db,id);
      for (const {field} of scopes) row[field] = selected[field].map(item=>item.id);
      row.products = selected.product_ids;
      return row;
    });
    if (!coupon) return notFound(req,res);
    const instantField = value => istanbulWallTime(new Date(value)).replace(/:00$/,'');
    return editor(req,res,{
      ...coupon,starts_at:instantField(coupon.starts_at),ends_at:instantField(coupon.ends_at)
    },{id,options:{...await scopeOptions(pool),product_ids:coupon.products}});
  });
  router.post(base+'/:id',requireManagementAccess,(req,res)=>{
    const id = couponId(req.params.id);
    return id ? save(req,res,id) : notFound(req,res);
  });
  return router;
}

module.exports = { createAdminCoupons };
