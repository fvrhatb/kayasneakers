'use strict';

const express = require('express');
const { requireManagementAccess } = require('./auth');
const { CatalogError, id, pageNumber } = require('./catalog-data');
const { managementLayout } = require('./admin-overview');
const { escapeHtml: e, icon } = require('./view');

const base = '/yonetim/stok-bildirimleri';
const pageSize = 40;
const states = {waiting:'Bekliyor',sent:'Gönderildi',previewed:'Önizlendi',failed:'Başarısız'};
const options = {all:'Tüm durumlar',...states};
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});

function time(epoch) {
  const date = new Date(Number(epoch)*1000);
  return `<time datetime="${date.toISOString()}">${e(dateTime.format(date))}</time>`;
}

function url({status='all',page=1,requeued=false}={}) {
  const query = new URLSearchParams();
  if (status!=='all') query.set('durum',status);
  if (page>1) query.set('sayfa',String(page));
  if (requeued) query.set('yeniden','1');
  return base+(query.size ? '?'+query : '');
}

function render(req,res,body,status=200) {
  return managementLayout(req,res,{title:'Stok bildirimleri',active:base,body,status,
    head:'<link rel="stylesheet" href="/admin-order-mail.css?v=1">'});
}

function problem(req,res,status,message) {
  return render(req,res,`<section class="checkout-block checkout-block-body admin-order-mail-empty">
    <p role="alert">${e(message)}</p><a class="admin-order-mail-link" href="${base}">Stok bildirimlerine dön</a>
  </section>`,status);
}

function item(row,token) {
  const variant = `${row.wanted_color} · ${row.wanted_size} numara · ${row.sku}`;
  return `<li class="admin-order-mail-row">
    <div><h3><a href="/yonetim/urunler/${encodeURIComponent(row.product_id)}">${e(row.product_name)}</a></h3>
      <small>${e(variant)}</small><small>Talep tarihi ${time(row.created_epoch)}</small></div>
    <div><span class="admin-order-mail-badge" data-state="${e(row.status)}">${e(states[row.status])}</span>
      ${row.attempts>0 ? `<small>Deneme sayısı ${e(row.attempts)}</small>` : ''}
      ${row.status==='waiting' && row.attempts>0 ? `<small>Sonraki deneme ${time(row.available_epoch)}</small>` : ''}
      ${row.sent_epoch!=null ? `<small>${row.status==='previewed' ? 'Önizleme tarihi' : 'Gönderim tarihi'} ${time(row.sent_epoch)}</small>` : ''}
      ${row.status==='failed' ? '<small class="admin-order-mail-error">E-posta gönderilemedi.</small>' : ''}
    </div>
    ${row.status==='failed' ? `<form class="admin-order-mail-actions" method="post" action="${base}/${encodeURIComponent(row.id)}/yeniden-dene">
      <input type="hidden" name="_csrf" value="${e(token)}">
      <button class="admin-order-mail-retry" type="submit" aria-label="Yeniden dene ${e(row.product_name)} ${e(variant)}">${icon('refresh')} Yeniden dene</button>
    </form>` : ''}
  </li>`;
}

function list(rows,token,{status,page,requeued}) {
  const more = rows.length>pageSize;
  const link = (number,label)=>`<a href="${e(url({status,page:number}))}">${label}</a>`;
  return `${requeued ? '<p class="checkout-block checkout-block-body admin-order-mail-flash" role="status">Bildirim yeniden sıraya alındı.</p>' : ''}
    <section class="checkout-block" aria-labelledby="stock-alert-list-title">
      <header class="checkout-block-heading"><span class="checkout-icon">${icon('invoice')}</span><h2 id="stock-alert-list-title">Renk ve numara talepleri</h2></header>
      <form class="checkout-block-body admin-order-mail-filters" method="get" action="${base}">
        <div><label for="stock-alert-status">Gönderim durumu</label><select id="stock-alert-status" name="durum">
          ${Object.entries(options).map(([value,label])=>`<option value="${value}"${status===value ? ' selected' : ''}>${label}</option>`).join('')}
        </select></div>
        <button class="checkout-primary" type="submit">${icon('sliders')} Filtrele</button>
        ${status==='all' ? '' : `<a class="admin-order-mail-link" href="${base}">Tüm durumları göster</a>`}
      </form>
      ${rows.length ? `<ul class="admin-order-mail-list" role="list">${rows.slice(0,pageSize).map(row=>item(row,token)).join('')}</ul>` :
        `<p class="checkout-block-body management-empty">${status==='all' ? 'Henüz stok bildirimi talebi yok.' : 'Bu durumda stok bildirimi bulunamadı.'}</p>`}
    </section>
    ${page>1 || more ? `<nav class="management-pagination" aria-label="Stok bildirimi sayfaları">
      ${page>1 ? link(page-1,'Önceki sayfa') : ''}${more ? link(page+1,'Sonraki sayfa') : ''}</nav>` : ''}`;
}

function createAdminStockAlerts({pool}) {
  const router = express.Router();
  router.get(base,requireManagementAccess,async(req,res)=>{
    const status = req.query.durum ?? 'all';
    if (typeof status!=='string' || !Object.hasOwn(options,status) ||
      (req.query.sayfa!==undefined && typeof req.query.sayfa!=='string')) return problem(req,res,400,'Filtreyi veya sayfa numarasını kontrol edin.');
    let page;
    try { page = pageNumber(req.query.sayfa); }
    catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      return problem(req,res,error.status,'Sayfa bulunamadı.');
    }
    const [rows] = await pool.execute(`SELECT a.id,a.wanted_color,a.wanted_size,a.status,a.attempts,v.sku,p.id AS product_id,p.name AS product_name,
        TIMESTAMPDIFF(SECOND,'1970-01-01 00:00:00',a.created_at) AS created_epoch,
        TIMESTAMPDIFF(SECOND,'1970-01-01 00:00:00',a.available_at) AS available_epoch,
        TIMESTAMPDIFF(SECOND,'1970-01-01 00:00:00',a.sent_at) AS sent_epoch
      FROM stock_alerts a JOIN variants v ON v.id=a.variant_id JOIN products p ON p.id=v.product_id
      ${status==='all' ? '' : 'WHERE a.status=?'} ORDER BY a.created_at DESC,a.id DESC LIMIT ${pageSize+1} OFFSET ${(page-1)*pageSize}`,
    status==='all' ? [] : [status]);
    return render(req,res,list(rows,res.locals.csrfToken,{status,page,requeued:req.query.yeniden==='1'}));
  });

  router.post(base+'/:id/yeniden-dene',requireManagementAccess,async(req,res)=>{
    let alertId;
    try { alertId = id(req.params.id); }
    catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      return problem(req,res,error.status,'Stok bildirimi bulunamadı.');
    }
    const [result] = await pool.execute(`UPDATE stock_alerts SET status='waiting',attempts=0,last_error=NULL,
      available_at=UTC_TIMESTAMP(6),sent_at=NULL WHERE id=? AND status='failed'`,[alertId]);
    if (!result.affectedRows) return problem(req,res,409,'Yeniden denemek için bildirimin güncel durumunu kontrol edin.');
    return res.redirect(303,url({status:'waiting',requeued:true}));
  });
  return router;
}

module.exports = { createAdminStockAlerts };
