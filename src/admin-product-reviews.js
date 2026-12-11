'use strict';

const express = require('express');
const { requireManagementAccess } = require('./auth');
const { transaction } = require('./cart-service');
const { enqueueProductReviewRejectionEmail } = require('./order-mail-outbox');
const { CatalogError, pageNumber } = require('./catalog-data');
const { managementLayout } = require('./admin-overview');
const { escapeHtml: e, icon } = require('./view');

const base = '/yonetim/yorumlar';
const pageSize = 30;
const reasonLimit = 500;
const maxReviewId = 18446744073709551615n;
const maxReviewVersion = 4294967295;
const visibilityLabels = {all:'Tüm yorumlar',pending:'Onay bekleyen',rejected:'Reddedilen',visible:'Yayımlanan',hidden:'Gizli'};
const visibilityClauses = {
  all:'',
  pending:"WHERE r.moderation_status='pending'",
  rejected:"WHERE r.moderation_status='rejected'",
  visible:"WHERE r.hidden_at IS NULL AND r.moderation_status IN ('not_required','approved')",
  hidden:"WHERE r.hidden_at IS NOT NULL AND r.moderation_status IN ('not_required','approved')"
};
const emptyLabels = {all:'Henüz ürün yorumu yok.',pending:'Onay bekleyen yorum bulunamadı.',
  rejected:'Reddedilen yorum bulunamadı.',visible:'Yayımlanmış yorum bulunamadı.',hidden:'Gizli yorum bulunamadı.'};
const feedback = {gizlendi:'Yorum vitrinden gizlendi.',yayinlandi:'Yorum yeniden yayımlandı.',
  onaylandi:'Fotoğraflı yorum onaylandı.',reddedildi:'Fotoğraflı yorum reddedildi.'};
const fitLabels = {small:'Dar kalıp',true:'Tam kalıp',large:'Geniş kalıp'};
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const reviewSelect = `SELECT CAST(r.id AS CHAR) AS id,r.product_id,p.name AS product_name,r.rating,r.fit,r.body,
    r.moderation_status,r.review_version,r.rejection_reason,
    TIMESTAMPDIFF(SECOND,'1970-01-01 00:00:00',r.created_at) AS created_epoch,r.hidden_at IS NOT NULL AS hidden,
    photo.review_id IS NOT NULL AS has_photo
  FROM product_reviews r JOIN products p ON p.id=r.product_id
  LEFT JOIN product_review_photos photo ON photo.review_id=r.id`;

function filtersFor(query) {
  const visibility = query.durum ?? 'all';
  if (typeof visibility!=='string' || !Object.hasOwn(visibilityLabels,visibility) ||
    (query.sayfa!==undefined && typeof query.sayfa!=='string')) return null;
  try {
    return {visibility,page:pageNumber(query.sayfa)};
  } catch (error) {
    if (!(error instanceof CatalogError)) throw error;
    return null;
  }
}

function listUrl({visibility,page},notice,path=base) {
  const query = new URLSearchParams();
  if (visibility!=='all') query.set('durum',visibility);
  if (page>1) query.set('sayfa',page);
  if (notice) query.set('islem',notice);
  return path+(query.size?'?'+query:'');
}

function render(req,res,body,status=200) {
  return managementLayout(req,res,{title:'Ürün yorumları',active:base,body,status,
    head:'<link rel="stylesheet" href="/admin-product-reviews.css?v=4">'});
}

function problem(req,res,status,message,back=base) {
  return render(req,res,`<section class="checkout-block checkout-block-body admin-review-problem">
    <p role="alert">${e(message)}</p><a class="admin-review-link" href="${e(back)}">Yorum listesine dön</a>
  </section>`,status);
}

function canChangeVisibility(status) {
  return status==='not_required' || status==='approved';
}

function moderationControls(row,filters,token,rejectionError) {
  const {moderation_status:status,hidden} = row;
  const csrf = `<input type="hidden" name="_csrf" value="${e(token)}">`;
  const rowPath = base+'/'+encodeURIComponent(row.id);
  const hiddenBadge = '<span class="admin-review-badge" data-state="hidden">Gizli</span>';
  if (status==='pending') {
    const action=e(listUrl(filters,null,rowPath+'/karar'));
    const fields=`${csrf}<input type="hidden" name="version" value="${e(row.review_version)}">`;
    const reasonId='ret-nedeni-'+e(row.id);
    return `<div class="admin-review-badges">
        <span class="admin-review-badge" data-state="pending">Onay bekliyor</span>${hidden?hiddenBadge:''}
      </div>
      <div class="admin-review-decisions">
        <form method="post" action="${action}">${fields}
          <button class="admin-review-action admin-review-approve" type="submit" name="decision" value="approve" aria-label="Onayla · ${e(row.product_name)}">Onayla</button>
        </form>
        <details class="admin-review-rejection"${rejectionError?' open':''}>
          <summary class="admin-review-action">Ret nedeni yaz</summary>
          <form method="post" action="${action}">${fields}
            <div class="checkout-field"><label for="${reasonId}">Ret nedeni</label>
              <textarea id="${reasonId}" name="reason" rows="3" maxlength="${reasonLimit}" required
                aria-describedby="${reasonId}-help${rejectionError?' '+reasonId+'-error':''}"${rejectionError?' aria-invalid="true"':''}>${e(rejectionError?.draft)}</textarea>
              <small id="${reasonId}-help">Bu nedeni müşteri görecek.</small>
              ${rejectionError?`<p class="checkout-field-error" role="alert" id="${reasonId}-error">${e(rejectionError.message)}</p>`:''}
            </div>
            <button class="admin-review-action" type="submit" name="decision" value="reject" aria-label="Reddet · ${e(row.product_name)}">Reddet</button>
          </form>
        </details>
      </div>`;
  }
  if (status==='rejected') {
    return `<div class="admin-review-badges">
      <span class="admin-review-badge" data-state="rejected">Reddedildi</span>${hidden?hiddenBadge:''}
    </div>${row.rejection_reason?`<dl class="admin-review-reason"><dt>Ret nedeni</dt><dd>${e(row.rejection_reason)}</dd></dl>`:''}`;
  }
  const action = hidden?'Yeniden yayımla':'Gizle';
  return `${hidden?hiddenBadge:'<span class="admin-review-badge" data-state="visible">Yayında</span>'}
    <form method="post" action="${e(listUrl(filters,null,rowPath+'/gorunurluk'))}">
      ${csrf}
      <input type="hidden" name="visible" value="${hidden?'1':'0'}">
      <button class="admin-review-action" type="submit" aria-label="${action} · ${e(row.product_name)}">${action}</button>
    </form>`;
}

function reviewRow(row,filters,token,rejectionError) {
  const date = new Date(Number(row.created_epoch)*1000);
  const productLink = '/yonetim/urunler/'+encodeURIComponent(row.product_id);
  const photoLink = '/yorum-fotograflari/'+encodeURIComponent(row.id);
  const pending = row.moderation_status==='pending';
  const photoSize = pending?144:80;
  return `<li class="admin-review-row">
    <div class="admin-review-content">
      <h3><a href="${e(productLink)}">${e(row.product_name)}</a></h3>
      <p class="admin-review-meta">
        <strong><span class="shop-visually-hidden">Puan </span>${e(row.rating)}/5</strong>
        <span>${e(fitLabels[row.fit])}</span>
        <time datetime="${date.toISOString()}">${e(dateTime.format(date))}</time>
      </p>
      ${row.body?`<p class="admin-review-comment">${e(row.body)}</p>`:''}
      ${row.has_photo?`<a class="admin-review-photo${pending?' admin-review-photo-preview':''}" href="${e(photoLink)}">
        <img src="${e(photoLink)}" alt="Yorum fotoğrafını aç · ${e(row.product_name)}" width="${photoSize}" height="${photoSize}" loading="lazy" decoding="async">
      </a>`:''}
    </div>
    <div class="admin-review-moderation">${moderationControls(row,filters,token,rejectionError)}</div>
  </li>`;
}

function reviewList(rows,filters,token,notice) {
  const {visibility,page} = filters;
  const more = rows.length>pageSize;
  const link = (number,label)=>`<a href="${e(listUrl({...filters,page:number}))}">${label}</a>`;
  return `${notice?`<p class="checkout-block checkout-block-body admin-review-flash" role="status">${feedback[notice]}</p>`:''}
    <section class="checkout-block" aria-labelledby="admin-review-list-title">
      <header class="checkout-block-heading"><span class="checkout-icon">${icon('invoice')}</span><h2 id="admin-review-list-title">Yorum listesi</h2></header>
      <form class="checkout-block-body admin-review-filters" method="get" action="${base}">
        <div class="checkout-field"><label for="admin-review-visibility">Yorum durumu</label>
          <select id="admin-review-visibility" name="durum">
            ${Object.entries(visibilityLabels).map(([value,label])=>`<option value="${value}"${value===visibility?' selected':''}>${label}</option>`).join('')}
          </select>
        </div>
        <button class="checkout-primary" type="submit">${icon('sliders')} Filtrele</button>
        ${visibility==='pending'?'':`<a class="admin-review-link" href="${base}?durum=pending">Onay bekleyen yorumlar</a>`}
        ${visibility==='all'?'':`<a class="admin-review-link" href="${base}">Tüm yorumları göster</a>`}
      </form>
      ${rows.length?`<ul class="admin-review-list" role="list">${rows.slice(0,pageSize).map(row=>reviewRow(row,filters,token)).join('')}</ul>`:
        `<p class="checkout-block-body management-empty">${emptyLabels[visibility]}</p>`}
    </section>
    ${page>1||more?`<nav class="management-pagination" aria-label="Yorum sayfaları">
      ${page>1?link(page-1,'Önceki sayfa'):''}${more?link(page+1,'Sonraki sayfa'):''}
    </nav>`:''}`;
}

function validReviewId(id) {
  return /^[1-9]\d{0,19}$/.test(id) && BigInt(id)<=maxReviewId;
}

async function existingReview(pool,id) {
  const [[review]] = await pool.execute(`SELECT moderation_status,hidden_at IS NOT NULL AS hidden
    FROM product_reviews WHERE id=CAST(? AS UNSIGNED)`,[id]);
  return review;
}

function createAdminProductReviews({pool}) {
  const router = express.Router();
  router.get(base,requireManagementAccess,async(req,res)=>{
    const filters = filtersFor(req.query);
    if (!filters) return problem(req,res,400,'Yorum durumu filtresini veya sayfa numarasını kontrol edin.');
    const {visibility,page} = filters;
    const notice = typeof req.query.islem==='string' && Object.hasOwn(feedback,req.query.islem) ? req.query.islem : null;
    const [rows] = await pool.execute(`${reviewSelect}
      ${visibilityClauses[visibility]} ORDER BY r.created_at DESC,r.id DESC LIMIT ${pageSize+1} OFFSET ${(page-1)*pageSize}`,[]);
    if (page>1 && !rows.length) return res.redirect(303,listUrl({...filters,page:1},notice));
    return render(req,res,reviewList(rows,filters,res.locals.csrfToken,notice));
  });
  // The app mounts this router after createAuth, which verifies CSRF for every POST.
  router.post(base+'/:id/karar',requireManagementAccess,async(req,res)=>{
    const filters = filtersFor(req.query);
    if (!filters) return problem(req,res,400,'Yorum durumu filtresini veya sayfa numarasını kontrol edin.');
    const back = listUrl(filters);
    const {id} = req.params;
    if (!validReviewId(id)) return problem(req,res,404,'Yorum bulunamadı.',back);
    const {decision,version,reason:value} = req.body ?? {};
    if (decision!=='approve' && decision!=='reject') return problem(req,res,422,'Geçerli bir yorum kararı seçin.',back);
    if (typeof version!=='string' || !/^(?:0|[1-9]\d{0,9})$/.test(version) || Number(version)>maxReviewVersion) {
      return problem(req,res,422,'Yorum sürümü geçersiz. Yorumu yeniden inceleyin.',back);
    }
    const approved = decision==='approve';
    const reason = !approved && typeof value==='string' ? value.replace(/\r\n?/g,'\n').trim() : '';
    const versionNumber=Number(version);
    if (!approved && (!reason || reason.length>reasonLimit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(reason))) {
      const [[row]]=await pool.execute(`${reviewSelect} WHERE r.id=CAST(? AS UNSIGNED)`,[id]);
      if (!row) return problem(req,res,404,'Yorum bulunamadı.',back);
      if (row.moderation_status!=='pending' || row.review_version!==versionNumber) {
        return problem(req,res,409,'Yorum değişti veya hakkında karar verildi. Yorumu yeniden inceleyin.',back);
      }
      const rejectionError={message:'Ret nedenini 1–500 karakter arasında yazın.',draft:reason.slice(0,reasonLimit)};
      return render(req,res,`<a class="admin-review-link" href="${e(back)}">Yorum listesine dön</a>
        <ul class="checkout-block admin-review-list" role="list">${reviewRow(row,filters,res.locals.csrfToken,rejectionError)}</ul>`,422);
    }
    const decide=async db=>{
      const [result]=await db.execute(`UPDATE product_reviews SET moderation_status=?,rejection_reason=?
        WHERE id=CAST(? AS UNSIGNED) AND moderation_status='pending' AND review_version=?`,
      [approved?'approved':'rejected',approved?null:reason,id,versionNumber]);
      if (result.affectedRows && !approved) await enqueueProductReviewRejectionEmail(db,{id,version:versionNumber,reason});
      return result;
    };
    const result=approved ? await decide(pool) : await transaction(pool,decide);
    if (!result.affectedRows) {
      if (!await existingReview(pool,id)) return problem(req,res,404,'Yorum bulunamadı.',back);
      return problem(req,res,409,'Yorum değişti veya hakkında karar verildi. Yorumu yeniden inceleyin.',back);
    }
    return res.redirect(303,listUrl(filters,approved?'onaylandi':'reddedildi'));
  });
  router.post(base+'/:id/gorunurluk',requireManagementAccess,async(req,res)=>{
    const filters = filtersFor(req.query);
    if (!filters) return problem(req,res,400,'Yorum durumu filtresini veya sayfa numarasını kontrol edin.');
    const back = listUrl(filters);
    const {id} = req.params;
    if (!validReviewId(id)) return problem(req,res,404,'Yorum bulunamadı.',back);
    const visible = req.body?.visible;
    if (visible!=='0' && visible!=='1') return problem(req,res,422,'Geçerli bir görünürlük işlemi seçin.',back);
    const [result] = await pool.execute(`UPDATE product_reviews
      SET hidden_at=IF(?,NULL,COALESCE(hidden_at,UTC_TIMESTAMP(6)))
      WHERE id=CAST(? AS UNSIGNED) AND moderation_status IN ('not_required','approved')`,[Number(visible),id]);
    if (!result.affectedRows) {
      const existing = await existingReview(pool,id);
      if (!existing) return problem(req,res,404,'Yorum bulunamadı.',back);
      if (!canChangeVisibility(existing.moderation_status)) {
        return problem(req,res,409,'Fotoğraflı yorumun görünürlüğü yalnızca onaylandıktan sonra değiştirilebilir.',back);
      }
      if (Boolean(existing.hidden)!==(visible==='0')) {
        return problem(req,res,409,'Yorumun durumu değişti. Yorumu yeniden inceleyin.',back);
      }
    }
    return res.redirect(303,listUrl(filters,visible==='1'?'yayinlandi':'gizlendi'));
  });
  return router;
}

module.exports = { createAdminProductReviews };
