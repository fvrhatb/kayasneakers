'use strict';

const express = require('express');
const { randomBytes } = require('node:crypto');
const { escapeHtml: e, icon } = require('./view');
const { currency, priceCents } = require('./cart');
const { requireManagementAccess } = require('./auth');
const { CatalogError, pageNumber } = require('./catalog-data');
const { managementLayout } = require('./admin-overview');
const { ReturnError, loadReturnOptions, getOrderReturns, updateReturn, listReturns, getReturn } = require('./return-service');

const adminPath = '/yonetim/iadeler';
const kindLabels = {refund:'Ücret iadesi', exchange:'Numara değişimi'};
const statusLabels = {requested:'Talep alındı', approved:'Onaylandı', received:'Ürün teslim alındı', rejected:'Reddedildi', completed:'Tamamlandı'};
const actionLabels = {approve:'Talep onaylandı', reject:'Talep reddedildi', receive:'Ürün teslim alındı',
  restock:'Stoğa eklendi', refund:'Ücret iadesi kaydedildi', dispatch:'Değişim gönderildi'};
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const link = (path,label) => `<a href="${e(path)}">${e(label)}</a>`;
const hidden = (name,value) => `<input type="hidden" name="${name}" value="${e(value)}">`;
const detailPath = id => adminPath+'/'+encodeURIComponent(id);
const itemLabel = row => `${e(row.product_name)} · ${e(row.color)} · Numara ${e(row.size_label)}`;
const money = (value,code) => code === 'TRY' ? currency(priceCents(value)) : `${e(value)} ${e(code)}`;
const time = epoch => epoch == null ? '' : e(dateTime.format(new Date(Number(epoch)*1000)));
const draftValue = (draft,key) => typeof draft[key] === 'string' ? draft[key] : '';

function requestDetails(row, orderCurrency, showStatus = true) {
  return `<dl class="shipping-details">${showStatus ? `<dt>Durum</dt><dd>${e(statusLabels[row.status])}</dd>` : ''}
    <dt>Adet</dt><dd>${e(row.quantity)}</dd><dt>Talep nedeni</dt><dd class="ks-description">${e(row.reason)}</dd>
    ${row.replacement_size ? `<dt>İstenen numara</dt><dd>${e(row.replacement_size)}</dd>` : ''}
    ${row.admin_note ? `<dt>Mağaza notu</dt><dd class="ks-description">${e(row.admin_note)}</dd>` : ''}
    ${row.refund_amount == null ? '' : `<dt>Kaydedilen iade tutarı</dt><dd>${money(row.refund_amount,orderCurrency)}</dd>`}
    ${row.tracking_code ? `<dt>Değişim kargo firması</dt><dd>${e(row.shipping_carrier)}</dd><dt>Değişim takip kodu</dt><dd>${e(row.tracking_code)}</dd>` : ''}</dl>`;
}

function customerForm(item, kind, action, token, draft, account = false) {
  const exchange = kind === 'exchange';
  const active = draft.kind === kind && draft.item_id === String(item.id);
  const values = active ? draft : {};
  const available = exchange ? Math.min(item.remaining,Math.max(0,...item.replacements.map(row => Number(row.stock)))) : item.remaining;
  const unavailable = available <= 0;
  const key = /^[a-f0-9]{32}$/.test(draftValue(values,'request_key')) ? values.request_key : randomBytes(16).toString('hex');
  const label = exchange ? 'Numara değişimi iste' : 'Ücret iadesi iste';
  return `<details${account ? ' class="account-return-action"' : ''}${active ? ' open' : ''}><summary>${label}</summary>
    <form class="stack return-form" method="post" action="${e(action)}">
    ${hidden('_csrf',token)}${hidden('request_key',key)}${hidden('item_id',item.id)}${hidden('kind',kind)}
    ${exchange ? `<label>İstenen numara<select name="replacement_variant_id"${unavailable ? ' disabled' : ''} required><option value="">Numara seçin</option>${item.replacements.map(replacement =>
      `<option value="${e(replacement.id)}"${String(replacement.id) === values.replacement_variant_id ? ' selected' : ''}>${e(replacement.size_label)} · ${e(replacement.stock)} adet</option>`).join('')}</select></label>` : ''}
    <label>Adet<input type="number" name="quantity" min="1"${unavailable ? ' disabled' : ` max="${e(available)}"`} step="1" required value="${e(draftValue(values,'quantity') || 1)}"></label>
    <label>Talep nedeni<textarea name="reason" maxlength="1000" required${unavailable ? ' readonly' : ''}>${e(draftValue(values,'reason'))}</textarea></label>
    <button type="submit"${account ? ' class="checkout-primary"' : ''}${unavailable ? ' disabled' : ''}>${label}</button></form></details>`;
}

const noReplacement = 'Değişim için stokta başka numara bulunmuyor.';

function accountReturnOption(item, action, token, draft) {
  const draftKind = draft.item_id === String(item.id) ? draft.kind : '';
  return `<li class="account-return-card"><h4>${e(item.product_name)}</h4>
    <p class="account-return-meta">${e(item.color)} · Numara ${e(item.size_label)} · Talep açılabilecek adet ${e(item.remaining)}</p>
    ${item.remaining > 0 || draftKind === 'refund' ? customerForm(item,'refund',action,token,draft,true) : ''}
    ${item.replacements.length || draftKind === 'exchange' ? customerForm(item,'exchange',action,token,draft,true) : ''}
    ${item.remaining > 0 && !item.replacements.length ? `<p class="account-return-meta">${noReplacement}</p>` : ''}</li>`;
}

function accountReturnRequest(row, orderCurrency) {
  return `<li class="account-return-card"><div class="account-return-request-heading">
    <h4>${e(kindLabels[row.kind])}</h4><span class="account-return-status" data-status="${e(row.status)}">${e(statusLabels[row.status])}</span></div>
    <p class="account-return-meta">${itemLabel(row)}${row.created_epoch == null ? '' : ` · ${time(row.created_epoch)}`}</p>
    ${requestDetails(row,orderCurrency,false)}</li>`;
}

function accountOrderReturns(order, requests, items, {action, token, draft, saved, errorMessage}) {
  const available = items.some(item => item.remaining > 0);
  const draftItem = Object.hasOwn(kindLabels,draft.kind) ? draft.item_id : '';
  const options = items.filter(item => item.remaining > 0 || String(item.id) === draftItem);
  let note = '';
  if (order.payment_status !== 'paid') note = 'Ödeme tamamlanmadan iade veya değişim talebi açamazsınız.';
  else if (order.fulfillment_status !== 'delivered') note = 'Siparişiniz teslim edildikten sonra iade veya değişim talebi açabilirsiniz.';
  else if (!available) note = 'Talep açılabilecek ürün kalmadı.';
  return `<section class="checkout-block account-order-returns" id="iadeler" aria-labelledby="iade-basligi">
    <div class="checkout-block-heading"><span class="checkout-icon">${icon('refresh')}</span><h2 id="iade-basligi">İade ve değişim</h2></div>
    <div class="checkout-block-body account-return-body">
      ${errorMessage ? `<p class="account-return-notice account-return-error" tabindex="-1" autofocus role="alert">${e(errorMessage)}</p>` :
        saved ? '<p class="account-return-notice account-return-success" role="status">Talebiniz alındı.</p>' : ''}
      ${note ? `<p class="account-return-note">${note}</p>` : ''}
      ${options.length ? `<div><h3>Yeni talep</h3><ul class="account-return-list" role="list">${options.map(item => accountReturnOption(item,action,token,draft)).join('')}</ul></div>` : ''}
      <div><h3>Önceki talepler</h3>${requests.length ? `<ul class="account-return-list" role="list">${requests.map(row => accountReturnRequest(row,order.currency)).join('')}</ul>` :
        '<p class="account-return-meta">Bu sipariş için henüz talep yok.</p>'}</div>
    </div></section>`;
}

async function orderReturns(pool, order, {action, token, draft = {}, saved, admin, account, errorMessage} = {}) {
  const eligible = order.payment_status === 'paid' && order.fulfillment_status === 'delivered';
  const requests = await getOrderReturns(pool,order.id);
  if (!account && !admin && !eligible && !requests.length) return '';
  const items = !admin && eligible ? await loadReturnOptions(pool,order.id) : [];
  if (account && !admin) return accountOrderReturns(order,requests,items,{action,token,draft,saved,errorMessage});
  const options = items.filter(item => item.remaining > 0);
  const requestList = requests.length ? `<ul class="return-list">${requests.map(row => `<li><h3>${itemLabel(row)}</h3>
    <p>${admin ? link(detailPath(row.id),kindLabels[row.kind]) : e(kindLabels[row.kind])}</p>${requestDetails(row,order.currency)}</li>`).join('')}</ul>` : '';
  const forms = options.length ? `<ul class="return-list">${options.map(item => `<li><h3>${itemLabel(item)}</h3>
    <p>Talep açılabilecek adet · ${e(item.remaining)}</p>${customerForm(item,'refund',action,token,draft)}
    ${item.replacements.length ? customerForm(item,'exchange',action,token,draft) : `<p>${noReplacement}</p>`}</li>`).join('')}</ul>` : '';
  return `<section class="panel" id="iadeler"><h2>İade ve değişim</h2>
    ${saved ? '<p class="notice" role="status">Talebiniz alındı.</p>' : ''}
    ${admin ? `<p>${link(adminPath,'Tüm iade ve değişim taleplerini aç')}</p>` : ''}
    ${requests.length ? requestList : '<p>Bu sipariş için henüz talep yok.</p>'}
    ${forms || (eligible && !admin ? '<p>Talep açılabilecek ürün kalmadı.</p>' : '')}</section>`;
}

const adminActions = {
  approve: {label:'Talebi onayla',button:'Onayı kaydet',shape:'check'},
  reject: {label:'Talebi reddet',button:'Ret kararını kaydet',shape:'cross'},
  receive: {label:'Ürünü teslim al',button:'Teslim alındı olarak kaydet',shape:'parcel'},
  restock: {label:'Stoğa geri ekle',button:'Stok girişini kaydet',shape:'plus',help:'Yeniden satılabilir iade ürününü stoğa ekler.'},
  refund: {label:'Ücret iadesini kaydet',button:'İade tutarını kaydet',shape:'invoice'},
  dispatch: {label:'Değişim gönderisini kaydet',button:'Gönderiyi kaydet',shape:'parcel',help:'Seçilen yeni numaranın adedi stoktan düşülür.'}
};

const filterLabels = {open:'Açık talepler', all:'Tüm talepler', ...statusLabels, requested:'Onay bekleyen'};
const styles = '<link rel="stylesheet" href="/admin-returns.css?v=1">';

function readFilters(query) {
  const status = query.durum ?? 'open';
  if (typeof status !== 'string' || !Object.hasOwn(filterLabels,status) ||
      (query.sayfa !== undefined && typeof query.sayfa !== 'string')) return null;
  try {
    return {status,page:pageNumber(query.sayfa)};
  } catch (error) {
    if (!(error instanceof CatalogError)) throw error;
    return null;
  }
}

function returnUrl(path,{status,page},saved=false) {
  const params = new URLSearchParams();
  if (status!=='open') params.set('durum',status);
  if (page>1) params.set('sayfa',page);
  if (saved) params.set('kaydedildi','1');
  return path+(params.size?'?'+params:'');
}

function badge(status) {
  return `<span class="admin-return-badge" data-state="${e(status)}">${e(status==='requested'?'Onay bekliyor':statusLabels[status])}</span>`;
}

function managementForm(row, action, token, draft, target) {
  const {label,button,shape,help} = adminActions[action];
  const active = draft.action === action;
  const values = active ? draft : {};
  const entered = key => e(draftValue(values,key));
  const zeroRefund = action==='refund' && row.refund_limit==='0.00';
  const refundField = zeroRefund
    ? `<p class="admin-return-help">Bu talep için ödenecek iade tutarı ${money(row.refund_limit,row.currency)}. İade kaydını tamamlayabilirsiniz.</p>${hidden('refund_amount','0')}`
    : action==='refund' ? `<p class="admin-return-help" id="refund-amount-help">Bu talep için en fazla
      <strong>${money(row.refund_limit,row.currency)}</strong> iade edilebilir. Sağlayıcınızda iade işlemini tamamladıktan sonra tutarı kaydedin.</p>
      <label>İade tutarı (${e(row.currency)})<input inputmode="decimal" name="refund_amount" maxlength="13" required
        aria-describedby="refund-amount-help" value="${entered('refund_amount')}"></label>` : '';
  return `<details class="admin-return-action" data-action="${action}"${active ? ' open' : ''}>
    <summary>${icon(shape)}<span>${label}</span>${icon('chevron')}</summary>
    <form class="admin-return-form" method="post" action="${e(target)}">
    ${hidden('_csrf',token)}${hidden('action',action)}${hidden('version',row.version)}
    ${help ? `<p class="admin-return-help">${help}</p>` : ''}
    ${refundField}
    ${action === 'dispatch' ? `<label>Kargo firması<input name="shipping_carrier" maxlength="120" required value="${entered('shipping_carrier')}"></label>
      <label>Takip kodu<input name="tracking_code" maxlength="128" required value="${entered('tracking_code')}"></label>` : ''}
    <label>${action === 'reject' ? 'Ret nedeni' : 'Mağaza notu <small>(isteğe bağlı)</small>'}
      <textarea name="admin_note" rows="3" maxlength="1000" aria-describedby="iade-notu-${action}"${action === 'reject' ? ' required' : ''}>${entered('admin_note')}</textarea>
    </label>
    <small class="admin-return-help" id="iade-notu-${action}">Bu notu müşteri de görür.</small>
    <button class="checkout-primary" type="submit">${zeroRefund?'İadeyi tamamla':button}</button></form></details>`;
}

function actionsFor(row) {
  if (row.status === 'requested') return ['approve','reject'];
  if (row.status === 'approved') return ['receive','reject'];
  if (row.status !== 'received' && row.status !== 'completed') return [];
  const actions = row.restocked_at ? [] : ['restock'];
  if (row.status === 'received') {
    actions.push(row.kind === 'refund' ? 'refund' : 'dispatch');
    if (!row.restocked_at) actions.push('reject');
  }
  return actions;
}

function render(req, res, title, body, status = 200) {
  return managementLayout(req,res,{title,active:adminPath,body,status,head:styles});
}

function listContent(rows, filters, more) {
  const pageLink = (pageNo,label) => link(returnUrl(adminPath,{...filters,page:pageNo}),label);
  return `<section class="checkout-block" aria-labelledby="admin-return-list-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('refresh')}</span><h2 id="admin-return-list-title">Talepler</h2></header>
    <form class="admin-return-filters checkout-block-body" method="get" action="${adminPath}">
      <div><label for="admin-return-status">Talep durumu</label><select id="admin-return-status" name="durum">
        ${Object.entries(filterLabels).map(([value,label])=>`<option value="${value}"${value===filters.status?' selected':''}>${e(label)}</option>`).join('')}
      </select></div>
      <button class="checkout-primary" type="submit">${icon('sliders')} Filtrele</button>
      ${filters.status!=='open' ? `<a class="admin-return-link" href="${adminPath}">Açık taleplere dön</a>` : ''}
    </form>
    ${rows.length ? `<div class="admin-return-columns" aria-hidden="true"><span>Talep</span><span>Ürün</span><span>Müşteri</span><span>Durum</span></div>
    <ul class="admin-return-list" role="list">${rows.map(row=>`<li><a class="admin-return-row" href="${e(returnUrl(detailPath(row.id),filters))}">
      <span><strong>${e(kindLabels[row.kind])} · #${e(row.id)}</strong><small>${time(row.created_epoch)}</small></span>
      <span><strong>${e(row.product_name)}</strong><small>${e(row.color)} · ${e(row.size_label)} numara · ${e(row.quantity)} adet</small></span>
      <span class="admin-return-customer"><small>${e(row.customer_email)}</small></span>
      <span class="admin-return-row-state">${badge(row.status)}${icon('arrow')}</span>
    </a></li>`).join('')}</ul>` : `<div class="checkout-block-body admin-return-empty">
      <span class="checkout-icon">${icon('parcel')}</span><div><strong>${filters.status==='all'?'Henüz talep yok.':filters.status==='open'?'Açık talep yok.':'Bu durumda talep yok.'}</strong>
      ${filters.status!=='all' ? `<a class="admin-return-link" href="${adminPath}?durum=all">Tüm talepleri göster ${icon('arrow')}</a>` : ''}
    </div></div>`}
  </section>
  ${filters.page>1 || more ? `<nav class="management-pagination" aria-label="Talep sayfaları">
    ${filters.page>1?pageLink(filters.page-1,'Önceki sayfa'):''}${more?pageLink(filters.page+1,'Sonraki sayfa'):''}</nav>` : ''}`;
}

function detailContent(req,res,row,filters,error) {
  const draft = error ? req.body || {} : {};
  const actions = actionsFor(row);
  const notice = error ? `<p class="admin-return-feedback" role="alert" tabindex="-1" autofocus>${e(error.message)}</p>` :
    req.query.kaydedildi==='1' ? '<p class="admin-return-feedback is-saved" role="status">İşlem kaydedildi.</p>' : '';
  return `<div class="admin-return-toolbar">
    <a class="admin-return-link" href="${e(returnUrl(adminPath,filters))}">← Taleplere dön</a>
    <a class="admin-return-link" href="/yonetim/siparisler/${e(encodeURIComponent(row.order_reference))}">Siparişi aç ${icon('arrow')}</a>
  </div>
  ${notice}
  <section class="checkout-block admin-return-overview" aria-label="Talep özeti">
    <span class="checkout-icon">${icon(row.kind==='exchange'?'refresh':'invoice')}</span>
    <div><strong>${e(row.product_name)}</strong><small>${e(row.color)} · ${e(row.size_label)} numara · ${e(row.sku)}</small></div>
    ${badge(row.status)}
  </section>
  <div class="admin-return-detail-grid">
    <section class="checkout-block" aria-labelledby="admin-return-detail-title">
      <header class="checkout-block-heading"><span class="checkout-icon">${icon('parcel')}</span><h2 id="admin-return-detail-title">Talep bilgileri</h2></header>
      <div class="checkout-block-body admin-return-details">
        <dl><dt>Müşteri</dt><dd>${e(row.customer_email)}</dd>
          <dt>Talep tarihi</dt><dd>${time(row.created_epoch)}</dd>
          <dt>Birim fiyat</dt><dd>${money(row.unit_price,row.currency)}</dd>
          ${row.replacement_sku ? `<dt>Yeni numara SKU</dt><dd>${e(row.replacement_sku)}</dd>` : ''}
          ${row.restocked_at ? `<dt>Stoğa giriş</dt><dd>${time(row.restocked_epoch)}</dd>` : ''}</dl>
        ${requestDetails(row,row.currency,false)}
      </div>
    </section>
    <section class="checkout-block" aria-labelledby="admin-return-actions-title">
      <header class="checkout-block-heading"><span class="checkout-icon">${icon('sliders')}</span><h2 id="admin-return-actions-title">Talep işlemleri</h2></header>
      <div class="checkout-block-body admin-return-actions">
        ${actions.length ? actions.map(action=>managementForm(row,action,res.locals.csrfToken,draft,returnUrl(detailPath(row.id),filters))).join('') :
          '<p class="admin-return-help">Bu talep için yapılabilecek işlem kalmadı.</p>'}
      </div>
    </section>
  </div>
  ${row.events.length ? `<section class="checkout-block" aria-labelledby="admin-return-history-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('clock')}</span><h2 id="admin-return-history-title">İşlem geçmişi</h2></header>
    <ol class="admin-return-history" role="list">${row.events.map(event=>`<li>
      <div><strong>${e(actionLabels[event.action]||event.action)}</strong>
        <small>${time(event.created_epoch)}${event.actor?' · '+e(event.actor):''}</small></div>
      ${event.notes?`<p>${e(event.notes)}</p>`:''}
    </li>`).join('')}</ol>
  </section>` : ''}`;
}

function createAdminReturns(pool) {
  const router = express.Router();
  const missing = (req,res,filters) => render(req,res,'Talep bulunamadı',`<section class="checkout-block checkout-block-body admin-return-empty">
    <span class="checkout-icon">${icon('alert')}</span><div><p>Talebi veya seçtiğin filtreyi kontrol et.</p>
      <a class="admin-return-link" href="${e(filters?returnUrl(adminPath,filters):adminPath)}">← Taleplere dön</a></div>
  </section>`,404);
  const withFilters = handler => (req,res) => {
    const filters = readFilters(req.query);
    return filters ? handler(req,res,filters) : missing(req,res);
  };

  router.get(adminPath,requireManagementAccess,withFilters(async (req,res,filters) => {
    const {rows,more} = await listReturns(pool,filters.status,filters.page);
    if (filters.page>1 && !rows.length) return res.redirect(303,returnUrl(adminPath,{...filters,page:1}));
    return render(req,res,'İade ve değişim',listContent(rows,filters,more));
  }));

  async function detail(req,res,filters,error) {
    if (!/^[1-9]\d{0,9}$/.test(req.params.id) || Number(req.params.id)>4294967295) return missing(req,res,filters);
    const row = await getReturn(pool,req.params.id);
    if (!row) return missing(req,res,filters);
    return render(req,res,`${kindLabels[row.kind]} #${row.id}`,detailContent(req,res,row,filters,error),error?.status);
  }

  router.get(adminPath+'/:id',requireManagementAccess,withFilters(detail));
  router.post(adminPath+'/:id',requireManagementAccess,withFilters(async (req,res,filters) => {
    try {
      await updateReturn(pool,req.params.id,req.user.id,req.body || {});
      return res.redirect(303,returnUrl(detailPath(req.params.id),filters,true));
    } catch (error) {
      if (!(error instanceof ReturnError)) throw error;
      if (error.status===404) return missing(req,res,filters);
      return detail(req,res,filters,error);
    }
  }));
  return router;
}

module.exports = { createAdminReturns, orderReturns, kindLabels, statusLabels };
