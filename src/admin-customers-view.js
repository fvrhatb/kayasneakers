'use strict';

const { managementLayout } = require('./admin-overview');
const { escapeHtml:e,icon } = require('./view');
const { money } = require('./catalog-view');
const { fulfillmentLabels } = require('./order-shipping');
const { orderPaymentLabels } = require('./admin-order-data');
const { kindLabels: returnKind, statusLabels: returnStatus } = require('./returns');

const base = '/yonetim/musteriler';
const styles = '<link rel="stylesheet" href="/admin-customers.css?v=3">';
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const detailKeys = {orders:'siparis',returns:'iade',notes:'notlar'};
const notePaths = {edit:'duzenle',delete:'sil',pin:'sabitleme'};
const noteMessages = {edited:'Destek notu güncellendi.',deleted:'Destek notu silindi.',
  pinned:'Destek notu sabitlendi.',unpinned:'Sabitleme kaldırıldı.'};

function filtersQuery({q='',page=1}={}) {
  const query = new URLSearchParams();
  if (q) query.set('q',q);
  if (page>1) query.set('sayfa',page);
  return query;
}

function customerListUrl(filters) {
  const query = filtersQuery(filters);
  return base+(query.size ? '?'+query : '');
}

function customerDetailUrl(customerId,filters,pages={},{saved=false,section='',noteAction=false,noteId,mode,result}={}) {
  const query = filtersQuery(filters);
  for (const [key,param] of Object.entries(detailKeys)) {
    if (pages[key]>1) query.set(param,pages[key]);
  }
  if (saved) query.set('kaydedildi','1');
  if (Object.hasOwn(noteMessages,result)) query.set('notSonuc',result);
  const operation = Object.hasOwn(notePaths,mode) ? notePaths[mode] : '';
  const notePath = operation && noteId!=null ? `/notlar/${encodeURIComponent(noteId)}/${operation}` : noteAction ? '/notlar' : '';
  return `${base}/${encodeURIComponent(customerId)}${notePath}${query.size?'?'+query:''}${section?'#'+section:''}`;
}

function time(epoch) {
  if (epoch==null) return '—';
  const date = new Date(Number(epoch)*1000);
  if (Number.isNaN(date.getTime())) return '—';
  return `<time datetime="${date.toISOString()}">${e(dateTime.format(date))}</time>`;
}

const sectionHead = (id,title,shape) => `<header class="checkout-block-heading"><span class="checkout-icon">${icon(shape)}</span><h2 id="${id}">${title}</h2></header>`;
const verification = customer => Number(customer.email_verified) ? 'E-posta doğrulandı' : 'E-posta doğrulanmadı';
const detailLink = (href,label) => `<a href="${e(href)}">${label}</a>`;
const empty = text => `<p class="checkout-block-body management-empty">${text}</p>`;

function pagination({page,more,label,href}) {
  if (page<=1 && !more) return '';
  return `<nav class="management-pagination customer-management-pages" aria-label="${label}">
    ${page>1 ? detailLink(href(page-1),'Önceki sayfa') : ''}
    ${more ? detailLink(href(page+1),'Sonraki sayfa') : ''}</nav>`;
}

function adminCustomersPage(req,res,{filters,rows,more,status=200,error=''}) {
  const {q,page} = filters;
  const results = rows.length ? `<ul class="customer-management-list" aria-label="Müşteriler">${rows.map(customer=>{
    const href = customerDetailUrl(customer.id,filters);
    return `<li><a class="customer-management-row" href="${e(href)}"><span class="checkout-icon">${icon('account')}</span>
      <span class="customer-management-identity"><strong>${e(customer.name)}</strong><small>${e(customer.email)}</small></span>
      <span class="customer-management-meta"><small>Kayıt tarihi</small>${time(customer.created_epoch)}</span>${icon('arrow')}
    </a></li>`;
  }).join('')}</ul>` : empty(q ? 'Aramana uyan müşteri bulunamadı.' : 'Henüz kayıtlı müşteri yok.');
  const body = `<form class="checkout-block checkout-block-body customer-management-search" method="get" action="${base}" role="search" aria-label="Müşteri arama">
    <label class="checkout-field" for="customer-management-q">Müşteri ara
      <input id="customer-management-q" name="q" type="search" maxlength="254" value="${e(q)}" placeholder="Ad veya e-posta adresi">
    </label>
    <div><button class="checkout-primary" type="submit">${icon('search')} Ara</button>
      ${q ? `<a class="management-shop" href="${base}">Temizle</a>` : ''}</div></form>
    <section class="checkout-block" aria-labelledby="customer-management-list-title">
      ${sectionHead('customer-management-list-title','Müşteri listesi','account')}
      ${error ? `<p class="checkout-block-body management-empty" role="alert">${e(error)}</p>` : results}
    </section>${pagination({page,more,label:'Müşteri sayfaları',href:next=>customerListUrl({...filters,page:next})})}`;
  return managementLayout(req,res,{title:'Müşteriler',active:base,body,head:styles,status});
}

function historyCard({section,title,shape,rows,row,emptyText,nav}) {
  return `<section class="checkout-block customer-management-section" id="${section}" tabindex="-1" aria-labelledby="${section}-title">
    ${sectionHead(section+'-title',title,shape)}
    ${rows.length ? `<ul class="customer-management-history">${rows.map(row).join('')}</ul>` : empty(emptyText)}
    ${nav}</section>`;
}

function orderRow(order) {
  const total = order.currency==='TRY' ? money(order.total) : `${e(order.total)} ${e(order.currency)}`;
  return `<li><div class="customer-management-record"><strong>${detailLink('/yonetim/siparisler/'+encodeURIComponent(order.reference),e(order.reference))}</strong>
    <small>${time(order.created_epoch)}</small></div><div class="customer-management-record">
    <strong>${total}</strong><small>${e(orderPaymentLabels[order.payment_status])} · ${e(fulfillmentLabels[order.fulfillment_status])}</small></div></li>`;
}

function returnRow(item) {
  return `<li><div class="customer-management-record"><strong>${detailLink('/yonetim/iadeler/'+encodeURIComponent(item.id),`${e(returnKind[item.kind])} #${e(item.id)}`)}</strong>
    <small>${e(item.product_name)} · ${e(item.quantity)} çift</small>
    <small>${detailLink('/yonetim/siparisler/'+encodeURIComponent(item.order_reference),'Siparişi aç')}</small></div>
    <div class="customer-management-record"><strong>${e(returnStatus[item.status])}</strong><small>${time(item.created_epoch)}</small></div></li>`;
}

function noteFeedback(error,message) {
  if (error) return `<p id="customer-management-note-error" class="customer-management-feedback" role="alert">${e(error)}</p>`;
  return message ? `<p class="customer-management-feedback is-saved" role="status">${e(message)}</p>` : '';
}

function noteField(draft,error) {
  return `<div class="checkout-field">
        <label for="customer-management-note">Destek notu</label>
        <textarea id="customer-management-note" name="note" maxlength="1000" rows="4" required
          aria-describedby="customer-management-note-help${error?' customer-management-note-error':''}"${error?' aria-invalid="true"':''}>${e(draft)}</textarea>
        <p id="customer-management-note-help">Bu notları yalnızca yönetim panelinde görebilirsin.</p>
      </div>`;
}

function noteOperationForm({csrf,url,cancel,operation}) {
  const {mode,note,error=''} = operation;
  const deleting = mode==='delete';
  const draft = operation.draft ?? note.body;
  return `<form class="checkout-block-body customer-management-note-form" method="post" action="${e(url({noteId:note.id,mode}))}" aria-labelledby="customer-management-note-operation">
    <h3 id="customer-management-note-operation">${deleting?'Destek notunu sil':'Destek notunu düzenle'}</h3>
    <input type="hidden" name="_csrf" value="${e(csrf)}">
    <input type="hidden" name="version" value="${e(note.version)}">
    ${noteFeedback(error)}
    ${deleting ? `<p>Bu destek notu kalıcı olarak silinecek.</p>
      <blockquote class="customer-management-note-preview">${e(note.body)}</blockquote>` :
      `${operation.stale ? `<p>Güncel not</p><blockquote class="customer-management-note-preview">${e(note.body)}</blockquote>` : ''}${noteField(draft,error)}`}
    <div class="customer-management-note-actions">
      <a class="management-shop" href="${e(cancel)}">Vazgeç</a>
      ${deleting ? '<button class="checkout-primary" type="submit" name="confirm" value="1">Notu sil</button>' :
        '<button class="checkout-primary" type="submit">Notu kaydet</button>'}
    </div>
  </form>`;
}

function noteRow(note,url,csrf) {
  const identifier = e(note.id);
  const pinLabel=note.pinned_at ? 'Sabitlemeyi kaldır' : 'Sabitle';
  return `<li${note.pinned_at?' class="customer-management-pinned-note"':''}>
    ${note.pinned_at?'<span class="customer-management-pin-badge">Sabitlendi</span>':''}
    <p>${e(note.body)}</p><small>${e(note.author_name || 'Mağaza yönetimi')} · ${time(note.created_epoch)}</small>
    <div class="customer-management-note-actions">
      <form method="post" action="${e(url({noteId:note.id,mode:'pin'}))}">
        <input type="hidden" name="_csrf" value="${e(csrf)}">
        <input type="hidden" name="version" value="${e(note.version)}">
        <button class="management-shop customer-management-pin-action" type="submit" name="pinned" value="${note.pinned_at?'0':'1'}"
          aria-label="${pinLabel}, destek notu ${identifier}">${pinLabel}</button>
      </form>
      <a class="management-shop" href="${e(url({noteId:note.id,mode:'edit'}))}" aria-label="Düzenle, destek notu ${identifier}">${icon('edit')} Düzenle</a>
      <a class="management-shop" href="${e(url({noteId:note.id,mode:'delete'}))}" aria-label="Sil, destek notu ${identifier}">${icon('trash')} Sil</a>
    </div>
  </li>`;
}

function noteCard({csrf,url,notes,nav,requestKey,error,draft,saved,noteOperation,result}) {
  const message = Object.hasOwn(noteMessages,result) ? noteMessages[result] : saved ? 'Destek notu eklendi.' : '';
  const form = noteOperation ? noteOperationForm({csrf,url,cancel:url(),operation:noteOperation}) :
    `<form class="checkout-block-body customer-management-note-form" method="post" action="${e(url({noteAction:true}))}">
      <input type="hidden" name="_csrf" value="${e(csrf)}">
      <input type="hidden" name="request_key" value="${e(requestKey)}">
      ${noteFeedback(error,message)}${noteField(draft,error)}
      <button class="checkout-primary" type="submit">Notu ekle</button>
    </form>`;
  return `<section class="checkout-block customer-management-section" id="destek-notlari" tabindex="-1" aria-labelledby="customer-management-notes-title">
    ${sectionHead('customer-management-notes-title','Destek notları','invoice')}${form}
    ${notes.length ? `<ul class="customer-management-notes">${notes.map(note=>noteRow(note,url,csrf)).join('')}</ul>` : empty('Henüz destek notu yok.')}
    ${nav}</section>`;
}

function adminCustomerPage(req,res,{data,filters,pages,requestKey,status=200,error='',draft='',saved=false,noteOperation,result}) {
  const {customer,orders,returns,notes,more} = data;
  const url = (nextPages,options) => customerDetailUrl(customer.id,filters,nextPages,options);
  const nav = (key,section,label) => pagination({page:pages[key],more:more[key],label,
    href:page=>url({...pages,[key]:page},{section})});
  const body = `<section class="checkout-block customer-management-profile" aria-labelledby="customer-management-profile-title">
      <header class="checkout-block-heading management-card-head"><span class="checkout-icon">${icon('account')}</span>
        <h2 id="customer-management-profile-title">${e(customer.name)}</h2>
        <a href="${e(customerListUrl(filters))}">Müşteri listesine dön</a></header>
      <div class="checkout-block-body"><dl><div><dt>E-posta adresi</dt><dd>${e(customer.email)}</dd></div>
        <div><dt>Doğrulama</dt><dd>${verification(customer)}</dd></div><div><dt>Kayıt tarihi</dt><dd>${time(customer.created_epoch)}</dd></div></dl>
        <nav aria-label="Müşteri detay bölümleri"><a href="#siparis-gecmisi">Sipariş geçmişi</a>
          <a href="#iade-gecmisi">İade ve değişimler</a><a href="#destek-notlari">Destek notları</a></nav></div>
    </section>
    <div class="customer-management-detail"><div class="customer-management-history-stack">
      ${historyCard({section:'siparis-gecmisi',title:'Sipariş geçmişi',shape:'parcel',rows:orders,row:orderRow,
        emptyText:'Bu müşterinin henüz bir siparişi yok.',nav:nav('orders','siparis-gecmisi','Müşteri sipariş sayfaları')})}
      ${historyCard({section:'iade-gecmisi',title:'İade ve değişimler',shape:'refresh',rows:returns,row:returnRow,
        emptyText:'Bu müşterinin henüz iade veya değişim talebi yok.',nav:nav('returns','iade-gecmisi','Müşteri iade sayfaları')})}</div>
      ${noteCard({csrf:res.locals.csrfToken,url:options=>url(pages,{...options,section:'destek-notlari'}),notes,
        nav:nav('notes','destek-notlari','Müşteri destek notu sayfaları'),requestKey,error,draft,saved,noteOperation,result})}</div>`;
  return managementLayout(req,res,{title:'Müşteri detayı',active:base,body,head:styles,status});
}

module.exports = { adminCustomersPage,adminCustomerPage,customerListUrl,customerDetailUrl };
