'use strict';

const { page, escapeHtml: e, icon } = require('./view');
const { currency, priceCents, decimal, maxPaymentCents } = require('./money');
const { couponAllocationKey } = require('./coupon-pricing');
const { discountLabel,lineDiscountLabel } = require('./discount-view');

const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const addressFormId = 'checkout-address-form';
const valueFor = value => typeof value === 'string' ? e(value) : '';
const addressLevels = [
  {level:'province',label:'İl',autocomplete:'address-level1'},
  {level:'district',label:'İlçe',autocomplete:'address-level2'},
  {level:'neighborhood',label:'Mahalle / köy',autocomplete:'address-level3'},
  {level:'street',label:'Cadde / sokak',autocomplete:'address-line1'},
  {level:'door',label:'Kapı numarası'}
];

function fieldState(name, errors) {
  return errors[name] ? ` aria-invalid="true" aria-describedby="checkout-${name}-error"` : '';
}

function fieldError(name, errors) {
  return errors[name] ? `<small class="checkout-field-error" id="checkout-${name}-error">${e(errors[name])}</small>` : '';
}

function formField({name,label,limit,autocomplete='off',inputMode,required,type='text',multiline=false,full=false,form}, values, errors) {
  const value = valueFor(values[name]);
  const attributes = `name="${name}" id="checkout-${name}" autocomplete="${autocomplete}" maxlength="${limit}"
    ${form ? `form="${form}"` : ''}${inputMode ? ` inputmode="${inputMode}"` : ''}${required ? ' required' : ''}${fieldState(name,errors)}`;
  return `<div class="checkout-field${full?' checkout-field-wide':''}">
    <label for="checkout-${name}">${label}${!required ? ' <small>(isteğe bağlı)</small>' : ''}</label>
    ${multiline ? `<textarea ${attributes} rows="3">${value}</textarea>` : `<input ${attributes} type="${type}" value="${value}">`}
    ${fieldError(name,errors)}</div>`;
}

function locationFields(values, errors) {
  return addressLevels.map(({level,label},index)=>{
    const name = level + '_id';
    const placeholder = index === 0 ? 'İl seçin' : 'Önce üst alanı seçin';
    return `<div class="checkout-field"${level === 'door' ? ' data-door-picker hidden' : ''}>
      <label for="checkout-${name}">${level === 'door' ? 'Listedeki kapı numaraları' : label}</label>
      <select id="checkout-${name}" name="${name}" data-location-level="${level}" data-location-label="${label}" data-selected="${valueFor(values[name])}" disabled${level === 'door' ? '' : ' required'}${fieldState(name,errors)}>
        <option value="">${placeholder}</option>
      </select>
      ${fieldError(name,errors)}
    </div>`;
  }).join('');
}

function addressLocationFields(values, errors, edit) {
  const manualFields = addressLevels.slice(0,-1).map(({level,label,autocomplete}) =>
    formField({name:level+'_text',label,autocomplete,limit:180,required:true}, values, errors)
  ).join('');
  const manual = values.manual === '1' || values.manual === 'fallback';
  return `<input type="hidden" name="manual" value="${edit && values.manual !== '1' ? 'fallback' : '1'}" data-initial-manual="${manual ? '1' : '0'}">
      <fieldset class="checkout-editor-location" data-location-pickers hidden disabled>
        <legend class="shop-visually-hidden">Listeden adres seçimi</legend>
        <div class="checkout-field-grid checkout-fields-location">${locationFields(values, errors)}</div>
        <div class="checkout-location-feedback">
          <p class="checkout-note" data-location-status role="status" tabindex="-1"></p>
          <button type="button" class="checkout-text-button" data-location-retry hidden>Tekrar dene</button>
        </div>
      </fieldset>
      <fieldset class="checkout-editor-location" id="checkout-manual-location">
        <legend class="shop-visually-hidden">Elle girilen adres</legend>
        <div class="checkout-field-grid checkout-fields-location">${manualFields}</div>
      </fieldset>
      <button type="button" class="checkout-text-button checkout-location-toggle" data-location-toggle aria-controls="checkout-manual-location" aria-expanded="true" hidden>Adresimi listeden seç</button>
      <div class="checkout-field-grid">
        <div class="checkout-field-door-number" data-door-number>
          ${formField({name:'door_number',label:'Kapı numarası',limit:30,required:true},values,errors)}
        </div>
        ${formField({name:'apartment',label:'Daire numarası',limit:30},values,errors)}
        ${formField({name:'postal_code',label:'Posta kodu',autocomplete:'shipping postal-code',inputMode:'numeric',limit:5},values,errors)}
        ${formField({name:'details',label:'Adres tarifi',autocomplete:'shipping address-line2',limit:500,multiline:true,full:true},values,errors)}
      </div>`;
}

function addressEditor(editor, token, defaultRecipient, {action = '/odeme/adresler', edit = false} = {}) {
  const values = editor?.values || {recipient:defaultRecipient};
  const errors = editor?.errors || {};
  const address = edit && values.legacy === '1'
    ? formField({name:'address_text',label:'Açık adres',autocomplete:'shipping street-address',limit:2000,multiline:true,required:true},values,errors)
    : addressLocationFields(values, errors, edit);
  return `<details class="checkout-address-editor" id="checkout-address-editor"${editor ? ' open' : ''}>
    <summary class="checkout-editor-trigger">
      <span class="checkout-editor-open-icon">${icon('plus')}</span><span class="checkout-editor-close-icon">${icon('minus')}</span>
      <span>${edit ? 'Kayıtlı adresi düzenle' : 'Kayıtlı adres ekle'}</span>
    </summary>
    <form method="post" action="${e(action)}" class="checkout-editor-form" data-address-editor-form>
      <input type="hidden" name="_csrf" value="${e(token)}">
      ${editor?.message ? `<p class="checkout-notice" role="alert">${e(editor.message)}</p>` : ''}
      <div class="checkout-field-grid checkout-fields-identity">
        ${formField({name:'label',label:'Adres başlığı (Ev, İş vb.)',limit:60,required:true},values,errors)}
        ${formField({name:'recipient',label:'Alıcı adı soyadı',autocomplete:'shipping name',limit:120,required:true},values,errors)}
      </div>
      ${address}
      <button type="submit" class="checkout-primary checkout-save-address" data-address-save>${edit ? 'Değişiklikleri kaydet' : 'Adresi kaydet'} ${icon('arrow')}</button>
    </form>
  </details>`;
}

function savedAddressCards(addresses, selectedId, errors, token) {
  if (!addresses.length) return `<div class="checkout-address-empty">
    <strong>Kayıtlı adresin yok</strong><p>Teslimat için adres ekleyebilirsin.</p>
  </div>`;
  return `<fieldset class="checkout-saved-addresses">
    <legend>Teslimat adresi</legend>
    <div class="checkout-address-cards">${addresses.map(address=>{
      const lines = String(address.address_text || '').split(/\r?\n/);
      const firstLineIsRecipient = lines[0] === address.recipient;
      const streetAddress = firstLineIsRecipient ? lines.slice(1).join('\n') : address.address_text;
      return `<div class="checkout-address-card">
        <label class="checkout-address-choice">
          <input type="radio" form="${addressFormId}" name="shipping_address_id" value="${e(address.id)}" required${String(address.id) === selectedId ? ' checked' : ''}${fieldState('shipping_address_id',errors)}>
          <span class="checkout-address-copy">
            <strong class="checkout-address-label">${e(address.label)}</strong>
            <span class="checkout-address-recipient">${e(address.recipient)}</span>
            <span class="checkout-address-lines">${e(streetAddress)}</span>
          </span>
        </label>
        <form method="post" action="/odeme/adresler/kaldir" class="checkout-address-remove">
          <input type="hidden" name="_csrf" value="${e(token)}">
          <input type="hidden" name="address_id" value="${e(address.id)}">
          <button type="submit" class="checkout-text-button" aria-label="${e(address.label)} adresini kaldır">Kaldır</button>
        </form>
      </div>`;
    }).join('')}</div>
    ${fieldError('shipping_address_id',errors)}
  </fieldset>`;
}

function checkoutDetails({values,errors,token,quote,expiresAt,addresses,editor,selectedId,defaultRecipient}) {
  const same = values.same_billing === '1';
  const billing = values.billing_address_id;
  const couponCode = quote.discount > 0n ? quote.couponCode : '';
  const couponMode = quote.discount > 0n ? (quote.couponMode ?? 'code') : '';
  return `<div class="checkout-details">
    <form method="post" action="/odeme" id="${addressFormId}">
      <input type="hidden" name="_csrf" value="${e(token)}">
      <input type="hidden" name="address_format" value="saved">
      <input type="hidden" name="expected_total" value="${e(decimal(quote.total))}"><input type="hidden" name="currency" value="TRY">
      <input type="hidden" name="expected_discount" value="${e(decimal(quote.discount))}">
      <input type="hidden" name="expected_coupon_code" value="${e(couponCode)}">
      <input type="hidden" name="expected_coupon_mode" value="${e(couponMode)}">
      <input type="hidden" name="expected_allocation" value="${e(couponAllocationKey(quote.lineDiscounts))}">
      <input type="hidden" name="expires_at" value="${e(expiresAt)}">
    </form>
    <section class="checkout-block" id="teslimat-adresleri" aria-labelledby="checkout-shipping-title">
      <header class="checkout-block-heading"><span class="checkout-icon">${icon('parcel')}</span><h2 id="checkout-shipping-title">Teslimat bilgileri</h2></header>
      <div class="checkout-block-body checkout-shipping-body">
        ${savedAddressCards(addresses,selectedId,errors,token)}
        ${addressEditor(editor,token,defaultRecipient)}
        <div class="checkout-contact">
          ${formField({name:'email',label:'E-posta adresi',type:'email',autocomplete:'email',limit:254,required:true,form:addressFormId},values,errors)}
        </div>
      </div>
    </section>
    ${addresses.length ? `<section class="checkout-block" aria-labelledby="checkout-billing-title">
      <header class="checkout-block-heading"><span class="checkout-icon">${icon('invoice')}</span><h2 id="checkout-billing-title">Fatura bilgileri</h2></header>
      <div class="checkout-block-body">
        <label class="checkout-same-billing"><input type="checkbox" form="${addressFormId}" name="same_billing" value="1" aria-controls="checkout-billing-address"${same ? ' checked' : ''}>
        <span>Fatura adresim teslimat adresimle aynı</span></label>
        <div class="checkout-field checkout-billing-address" id="checkout-billing-address">
          <label for="checkout-billing_address_id">Fatura adresi</label>
          <select name="billing_address_id" id="checkout-billing_address_id" form="${addressFormId}"${fieldState('billing_address_id',errors)}>
            <option value="">Adres seçin</option>
            ${addresses.map(address=>`<option value="${e(address.id)}"${String(address.id) === String(billing) ? ' selected' : ''}>${e(address.label)} · ${e(address.recipient)}</option>`).join('')}
          </select>
          ${fieldError('billing_address_id',errors)}
        </div>
      </div>
    </section>` : ''}
  </div>`;
}

function orderSummary(items, {subtotal,fee,total,discount,couponCode,couponMode,couponError,rejectedCouponCode,lineDiscounts}, expiresAt, showSubmit, addressRequired) {
  const count = items.reduce((sum,item)=>sum+Number(item.quantity),0);
  const errorCode = rejectedCouponCode ?? (couponMode === 'automatic' ? null : couponCode);
  const lines = items.map(item=>{
    const cents = priceCents(item.price)*BigInt(item.quantity);
    const savings = lineDiscounts?.get(Number(item.variant_id)) ?? 0n;
    const photo = item.image_url && item.status==='published'
      ? `<img src="${e(item.image_url)}" alt="" width="64" height="58" loading="lazy">` : icon('bag');
    return `<li><div class="checkout-line-photo">${photo}</div>
      <div><strong>${e(item.name)}</strong><small>${e(item.color)} · ${e(item.size_label)} numara · ${e(item.quantity)} çift</small>
        ${savings > 0n ? `<small class="checkout-line-coupon">${lineDiscountLabel(couponMode)} <span>−${currency(savings)}</span></small>` : ''}</div>
      <span class="checkout-line-total">${currency(cents)}</span></li>`;
  }).join('');
  return `<aside class="checkout-order-summary checkout-block" aria-labelledby="checkout-order-title" id="checkout-summary" tabindex="-1">
    <header class="checkout-block-heading"><h2 id="checkout-order-title">Sipariş özeti</h2><small>${count} çift</small></header>
    <div class="checkout-block-body">
      <ul class="checkout-order-lines">${lines}</ul>
      <dl class="checkout-review-totals">
        <div><dt>Ara toplam</dt><dd>${currency(subtotal)}</dd></div>
        <div><dt>Kargo</dt><dd>${fee===0n?'Ücretsiz':currency(fee)}</dd></div>
        ${discount > 0n ? `<div><dt>${discountLabel(couponMode,couponCode)}</dt><dd>−${currency(discount)}</dd></div>` : ''}
        <div class="checkout-review-total"><dt>Ödenecek toplam</dt><dd>${currency(total)}</dd></div>
      </dl>
      ${couponError ? `<p class="checkout-notice" role="alert">${errorCode ? `<strong>${e(errorCode)}</strong> · ` : ''}${e(couponError)}</p>` : ''}
      ${expiresAt ? `<p class="checkout-hold">${icon('clock')}<span>Rezervasyon bitişi <time datetime="${e(expiresAt)}">${e(dateTime.format(new Date(expiresAt)))}</time> (İstanbul)</span></p>` : ''}
      ${showSubmit ? `<button class="checkout-primary" type="submit" form="${addressFormId}" data-checkout-submit${addressRequired ? ' disabled' : ''}><span>Test ödemesini başlat</span> ${icon('arrow')}</button>
        <p class="checkout-note">${addressRequired ? 'Ödemeye geçmek için önce adres ekle.' : 'Bu işlemde gerçek ücret alınmaz.'}</p>` : ''}
    </div>
  </aside>`;
}

function paymentHistory(entries, paymentLabels, amount, statusPath) {
  if (!entries.length) return '';
  return `<details class="checkout-history checkout-block"><summary>Son ödemeler</summary>
    <ul>${entries.map(entry=>`<li><a href="${e(statusPath(entry.reference))}">${e(entry.reference)}</a>
    <span>${e(paymentLabels[entry.status])} · ${amount(entry.total,entry.currency)}</span></li>`).join('')}</ul></details>`;
}

function checkoutPage({req,res,siteUrl,cart,recent,pending,pendingItems,error,gateway,paymentLabels,amount,statusPath,quote,
  addresses=[],addressEditor:editor=null,selectedAddressId}) {
  const {items,expiresAt} = cart;
  const summaryItems = pending ? pendingItems.map(item=>({...item,name:item.product_name,price:item.unit_price})) : items;
  if (pending) {
    const total = priceCents(pending.total), fee = priceCents(pending.shipping_fee);
    const discount = priceCents(pending.discount ?? '0.00');
    const lineDiscounts = new Map(pendingItems.filter(item=>item.discount != null)
      .map(item=>[Number(item.variant_id),priceCents(item.discount)]));
    quote = {subtotal:total-fee+discount,fee,total,discount,couponCode:pending.coupon_code,couponMode:pending.coupon_mode,lineDiscounts};
  }
  const overLimit = quote?.total > maxPaymentCents || quote?.subtotal > maxPaymentCents;
  const canSubmit = Boolean(gateway && items.length && expiresAt && !pending && !overLimit);
  const initial = {email:req.user?.email || '',same_billing:'1'};
  const paymentPost = req.method === 'POST' && (req.path === '/odeme' || req.body?.address_format === 'saved');
  const values = paymentPost ? req.body || {} : initial;
  const selectedId = values === initial
    ? String(addresses.find(address=>String(address.id) === String(selectedAddressId))?.id ?? addresses[0]?.id ?? '')
    : values.shipping_address_id;
  const statusCard = (title,copy,href,label,shape='bag') => `<section class="checkout-block checkout-status-card">
    <span class="checkout-icon">${icon(shape)}</span><h2>${title}</h2><p>${copy}</p>
    <a class="checkout-primary" href="${e(href)}">${label} ${icon('arrow')}</a></section>`;
  let main;
  if (canSubmit) main = checkoutDetails({values,errors:error?.fields || {},token:res.locals.csrfToken,addresses,editor,selectedId,
    quote,expiresAt,defaultRecipient:req.user?.name});
  else if (pending) main = statusCard('Ödeme onayı bekleniyor',
    `Bu rezervasyon için ${amount(pending.total,pending.currency)} tutarında ödeme başlatıldı.`,statusPath(pending.reference),'Başlatılan ödemeyi aç','clock');
  else if (!gateway) main = statusCard('Ödeme henüz açılmadı',
    'Mağazanın ödeme sağlayıcısı etkinleştirildiğinde burada ödemeye geçebilirsiniz.','/sepet','Sepete dön');
  else if (overLimit) main = statusCard('Sepet toplamı ödeme sınırını aşıyor',
    'Sepetteki adetleri kontrol edin. Bu tutar için ödeme başlatılamıyor.','/sepet','Sepete dön','alert');
  else if (items.length) main = statusCard('Sepette stok ayırın','Teslimat bilgilerine geçmek için sepette stok rezervasyonu başlatın.','/sepet','Sepete dön','clock');
  else main = statusCard('Sepetiniz boş','Ödemeye geçmek için önce bir ürün ekleyin.','/ayakkabilar','Ayakkabılara göz at');

  const body = `<section class="wrap checkout-page">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span><a href="/sepet">Sepetim</a><span aria-hidden="true">/</span><span aria-current="page">Ödeme</span></nav>
    <header class="checkout-page-heading"><h1>Ödeme</h1>${canSubmit ? `<a class="checkout-summary-jump" href="#checkout-summary">Sipariş özeti ${currency(quote.total)} ${icon('down')}</a>` : ''}</header>
    ${error && (!editor || !canSubmit) ? `<p class="checkout-notice" role="alert">${e(error.message)}</p>` : ''}
    ${quote ? `<div class="checkout-page-layout">${main}${orderSummary(summaryItems,quote,expiresAt,canSubmit,!addresses.length)}</div>` : main}
    ${paymentHistory(recent,paymentLabels,amount,statusPath)}
  </section>`;
  return res.status(error?.status || 200).set('Cache-Control','private, no-store').send(page({title:'Ödeme',path:'/odeme',
    body,siteUrl,noindex:true,user:req.user,bodyClass:'shop-checkout-page',
    head:'<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=4"><script src="/checkout-page.js?v=4" defer></script>'}));
}

module.exports = { checkoutPage, addressEditor };
