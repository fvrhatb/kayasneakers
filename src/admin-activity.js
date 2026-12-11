'use strict';

const express = require('express');
const { requireManagementAccess } = require('./auth');
const { managementLayout } = require('./admin-overview');
const { readManagementActivity } = require('./admin-activity-data');
const { orderPaymentLabels } = require('./admin-order-data');
const { fulfillmentLabels } = require('./order-shipping');
const { money } = require('./catalog-view');
const { escapeHtml: e, icon } = require('./view');
const { dateEpoch,istanbulMidnight,DAY_SECONDS } = require('./report-calendar');

const base = '/yonetim/islem-gecmisi';
const title = 'İşlem geçmişi';
const head = '<link rel="stylesheet" href="/admin-activity.css?v=2">';
const maxPage = 10000;
const searchLimit = 120;
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const number = new Intl.NumberFormat('tr-TR');
const filtersByKind = {all:'Tüm işlemler',price:'Fiyat',stock:'Stok',order:'Sipariş',cache:'Önbellek temizleme',staff:'Yönetici yetkisi'};
const kindLabels = {price:'Fiyat',stock:'Stok',fulfillment:'Gönderi durumu',payment:'Ödeme durumu',cache_clear:'Önbellek temizleme',
  staff_role:'Yönetici yetkisi'};
const staffRoles = {customer:'Müşteri',admin:'Yönetici'};

function readActivityDate(value) {
  if (value===undefined || value==='') return {value:'',epoch:null};
  return {value:typeof value==='string' ? value.slice(0,32) : '',epoch:dateEpoch(value)};
}

function activityFilters({q,tur,sayfa,baslangic,bitis},includeStaff) {
  const start=readActivityDate(baslangic),end=readActivityDate(bitis);
  const errors={};
  if (Number.isNaN(start.epoch)) errors.start='Geçerli bir başlangıç tarihi girin.';
  if (Number.isNaN(end.epoch)) errors.end='Geçerli bir bitiş tarihi girin.';
  if (start.epoch!==null && end.epoch!==null && end.epoch<start.epoch) {
    errors.end='Bitiş tarihi başlangıç tarihinden önce olamaz.';
  }
  return {
    q:typeof q==='string' ? q.trim().slice(0,searchLimit).trimEnd() : '',
    kind:typeof tur==='string' && Object.hasOwn(filtersByKind,tur) && (includeStaff || tur!=='staff') ? tur : 'all',
    page:sayfa===undefined ? 1 : typeof sayfa==='string' && /^[1-9]\d{0,4}$/.test(sayfa) ? Number(sayfa) : 0,
    start:start.value,end:end.value,errors,includeStaff,
    startEpoch:Number.isFinite(start.epoch) ? istanbulMidnight(start.epoch) : null,
    endEpoch:Number.isFinite(end.epoch) ? istanbulMidnight(end.epoch+DAY_SECONDS) : null
  };
}

function activityUrl({q,kind,page,start,end}) {
  const params = new URLSearchParams();
  if (q) params.set('q',q);
  if (kind!=='all') params.set('tur',kind);
  if (start) params.set('baslangic',start);
  if (end) params.set('bitis',end);
  if (page>1) params.set('sayfa',page);
  return base+(params.size?'?'+params:'');
}

function activityDateField(key,name,label,value,error) {
  const id='admin-activity-'+key;
  const errorId=id+'-error';
  return `<div class="checkout-field"><label for="${id}">${label}</label>
    <input type="date" id="${id}" name="${name}" value="${e(value)}"
      aria-describedby="admin-activity-period-help${error?' '+errorId:''}"${error?' aria-invalid="true"':''}>
    ${error ? `<p id="${errorId}" class="checkout-field-error" role="alert">${e(error)}</p>` : ''}</div>`;
}

function filterForm({q,kind,start,end,errors,includeStaff}) {
  return `<form class="checkout-block-body admin-activity-filters" method="get" action="${base}" role="search" aria-label="İşlem geçmişinde ara">
    <div class="checkout-field"><label for="admin-activity-query">İşlem ara</label>
      <input id="admin-activity-query" name="q" type="search" maxlength="${searchLimit}" value="${e(q)}" placeholder="Kişi, ürün, SKU veya sipariş numarası"></div>
    <div class="checkout-field"><label for="admin-activity-kind">İşlem türü</label>
      <select id="admin-activity-kind" name="tur">${Object.entries(filtersByKind).filter(([value]) => includeStaff || value!=='staff').map(([value,label])=>
        `<option value="${value}"${kind===value?' selected':''}>${label}</option>`).join('')}</select></div>
    ${activityDateField('start','baslangic','Başlangıç tarihi',start,errors.start)}
    ${activityDateField('end','bitis','Bitiş tarihi',end,errors.end)}
    <div class="admin-activity-actions"><button class="checkout-primary" type="submit">${icon('search')} Filtrele</button>
      ${q || kind!=='all' || start || end || Object.keys(errors).length ? `<a class="management-shop" href="${base}">Temizle</a>` : ''}</div>
    <p id="admin-activity-period-help">Başlangıç ve bitiş günleri İstanbul saatine göre dahil edilir.</p>
  </form>`;
}

function activityTime(epoch) {
  const date = new Date(Number(epoch)*1000);
  if (epoch==null || Number.isNaN(date.getTime())) return '—';
  return `<time datetime="${date.toISOString()}">${e(dateTime.format(date))}</time>`;
}

function changeValue(kind,value) {
  if (value==null || value==='') return 'Yok';
  if (kind==='price') return money(value);
  if (kind==='stock') return number.format(value);
  const labels = kind==='staff_role' ? staffRoles : kind==='payment' ? orderPaymentLabels : fulfillmentLabels;
  return Object.hasOwn(labels,value) ? labels[value] : value;
}

function activitySubject(row) {
  const isOrder = row.kind==='payment' || row.kind==='fulfillment';
  const label = isOrder ? row.subject_reference || row.subject_label : row.subject_label || row.subject_reference;
  const url = row.kind==='staff_role' ? '/yonetim/yoneticiler' : row.kind==='cache_clear' ? '/yonetim/onbellek' : isOrder
    ? row.subject_reference && '/yonetim/siparisler/'+encodeURIComponent(row.subject_reference)
    : row.subject_id && '/yonetim/urunler/'+encodeURIComponent(row.subject_id);
  const detail = [!isOrder && row.subject_reference!==label && row.subject_reference,row.subject_detail].filter(Boolean).map(e).join(' · ');
  return `<div class="admin-activity-subject">
    <span class="admin-activity-kind">${kindLabels[row.kind]}</span>
    <strong>${url ? `<a href="${e(url)}">${e(label)}</a>` : e(label)}</strong>
    ${detail ? `<small>${detail}</small>` : ''}
  </div>`;
}

function activityRow(row) {
  return `<li class="admin-activity-row">
    ${activitySubject(row)}
    <div class="admin-activity-change">
      ${row.kind==='cache_clear' ? '<p>Katalog önbelleği temizlendi.</p>' : `<dl class="admin-activity-values">
        <div><dt>Önceki</dt><dd>${e(changeValue(row.kind,row.before_value))}</dd></div>
        <div><dt>Yeni</dt><dd><span aria-hidden="true">→</span>${e(changeValue(row.kind,row.after_value))}</dd></div>
      </dl>`}
      ${row.reason ? `<p>${e(row.reason)}</p>` : ''}
    </div>
    <dl class="admin-activity-meta">
      <div><dt>İşlemi yapan</dt><dd>${e(row.actor_name || 'Sistem')}</dd></div>
      <div><dt>İstanbul saati</dt><dd>${activityTime(row.created_epoch)}</dd></div>
    </dl>
  </li>`;
}

function pagination(filters,more) {
  const {page} = filters;
  const prev = page>1;
  const next = more && page<maxPage;
  if (!prev && !next) return '';
  const pageUrl = target => e(activityUrl({...filters,page:target}));
  return `<nav class="management-pagination admin-activity-pages" aria-label="İşlem geçmişi sayfaları">
    ${prev ? `<a href="${pageUrl(page-1)}" rel="prev">Önceki sayfa</a>` : ''}
    <span>Sayfa ${number.format(page)}</span>
    ${next ? `<a href="${pageUrl(page+1)}" rel="next">Sonraki sayfa</a>` : ''}
  </nav>`;
}

function render(req,res,filters,content,{status=200,more=false}={}) {
  const body = `<section class="checkout-block" aria-labelledby="admin-activity-heading">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('clock')}</span>
      <h2 id="admin-activity-heading">Son işlemler</h2></header>
    ${filterForm(filters)}
    ${content}
  </section>${status===200 ? pagination(filters,more) : ''}`;
  return managementLayout(req,res,{title,active:base,head,body,status});
}

function activityMessage(title,text,link) {
  return `<div class="checkout-block-body admin-activity-message"><strong>${title}</strong>
    ${text ? `<p>${text}</p>` : ''}
    ${link ? `<a class="management-shop" href="${e(link.url)}">${link.label}</a>` : ''}</div>`;
}

function createAdminActivity({pool}) {
  const router = express.Router();
  router.get(base,requireManagementAccess,async (req,res)=>{
    const filters = activityFilters(req.query,req.user.role==='owner');
    const firstPage = activityUrl({...filters,page:1});
    const missingPage = () => render(req,res,filters,
      activityMessage('Bu sayfa bulunamadı.','',{url:firstPage,label:'İlk sayfaya dön'}),{status:404});
    if (!filters.page || filters.page>maxPage) return missingPage();
    if (Object.keys(filters.errors).length) return render(req,res,filters,'',{status:422});

    let result;
    try {
      result = await readManagementActivity(pool,filters);
    } catch (error) {
      console.error('Kaya işlem geçmişi:',String(error.code || 'SERVER_ERROR').replace(/[^A-Z0-9_]/gi,'').slice(0,64));
      res.set('Retry-After','30');
      return render(req,res,filters,activityMessage('İşlem geçmişi yüklenemedi.','Biraz sonra yeniden deneyin.',
        {url:activityUrl(filters),label:'Yeniden dene'}),{status:503});
    }

    const {rows,more} = result;
    if (filters.page>1 && !rows.length) return missingPage();
    const content = rows.length
      ? `<ol class="admin-activity-list" role="list">${rows.map(activityRow).join('')}</ol>`
      : filters.q || filters.kind!=='all' || filters.start || filters.end
        ? activityMessage('Filtrelere uyan işlem bulunamadı.')
        : activityMessage('Henüz işlem kaydı yok.');
    return render(req,res,filters,content,{more});
  });
  return router;
}

module.exports = { createAdminActivity,activityTime };
