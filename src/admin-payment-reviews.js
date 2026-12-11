'use strict';

const { escapeHtml:e,icon } = require('./view');
const { requireManagementAccess } = require('./auth');
const { currency,priceCents } = require('./cart');
const { CartError } = require('./cart-service');
const { CatalogError,pageNumber } = require('./catalog-data');
const { managementLayout } = require('./admin-overview');
const { approveTestPayment,rejectTestPayment,TEST_REJECTION_REASON_LIMIT } = require('./payment-service');

const base = '/yonetim/odeme-incelemeleri';
const defaultStatus = 'review';
const pageSize = 30;
const styles = '<link rel="stylesheet" href="/admin-payment-reviews.css?v=4">';
const localHosts = new Set(['localhost','127.0.0.1','::1','[::1]']);
const localAddresses = new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const statuses = {
  review:'İncelemede',
  pending:'Onay bekliyor',
  paid:'Ödendi',
  failed:'Reddedildi',
  cancelled:'İptal edildi'
};
const filterLabels = {all:'Tüm durumlar',...statuses};
const outcomeLabels = {success:'Başarılı',failed:'Reddedildi'};
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const time = value => e(dateTime.format(new Date(value)));
const summaryFields = 'a.reference,a.status,a.total,a.currency,a.customer_email,UNIX_TIMESTAMP(a.created_at) AS created_epoch';

function amount(cents,code) {
  if (code==='TRY') return currency(cents);
  const formatted = (cents/100n).toLocaleString('tr-TR')+','+String(cents%100n).padStart(2,'0');
  return code ? formatted+' '+e(code) : formatted;
}

function canApproveLocalTest(config,gateway,req) {
  if (gateway?.mode!=='local-test' || config?.production!==false ||
      !localAddresses.has(req.ip) || (config.db && !localHosts.has(config.db.host))) return false;
  try {
    const site=new URL(config.siteUrl);
    return ['http:','https:'].includes(site.protocol) && localHosts.has(site.hostname);
  } catch {
    return false;
  }
}

function paymentFilters(query) {
  const status = query.durum ?? defaultStatus;
  if (typeof status!=='string' || !Object.hasOwn(filterLabels,status) ||
    (query.sayfa!==undefined && typeof query.sayfa!=='string')) return null;
  try {
    return {status,page:pageNumber(query.sayfa)};
  } catch (error) {
    if (!(error instanceof CatalogError)) throw error;
    return null;
  }
}

function filterUrl(path,{status,page},approval) {
  const params = new URLSearchParams();
  if (status!==defaultStatus) params.set('durum',status);
  if (page>1) params.set('sayfa',page);
  if (approval) params.set('onay',approval);
  return path+(params.size?'?'+params:'');
}

const detailPath = reference => base+'/'+encodeURIComponent(reference);
const badge = status => `<span class="admin-payment-badge" data-state="${e(status)}">${e(statuses[status])}</span>`;
const field = (label,value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

function render(req,res,{title,body,status}) {
  return managementLayout(req,res,{title,active:base,body,status,head:styles});
}

function listBody(rows,filters,more,allowTestApproval) {
  const pageLink = (page,label) => `<a href="${e(filterUrl(base,{...filters,page}))}">${label}</a>`;
  const showReviewShortcut=filters.status!==defaultStatus;
  const showPendingShortcut=allowTestApproval && filters.status!=='pending';
  const empty = filters.status==='review' ? 'İnceleme bekleyen ödeme yok.' :
    filters.status==='all' ? 'Henüz ödeme kaydı yok.' : 'Bu durumda ödeme kaydı yok.';
  return `<section class="checkout-block" aria-labelledby="admin-payment-list-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('invoice')}</span><h2 id="admin-payment-list-title">Ödeme kayıtları</h2></header>
    <form class="checkout-block-body admin-payment-filters" method="get" action="${base}">
      <div><label for="admin-payment-status">Ödeme durumu</label><select id="admin-payment-status" name="durum">
        ${Object.entries(filterLabels).map(([value,label])=>`<option value="${value}"${value===filters.status?' selected':''}>${e(label)}</option>`).join('')}
      </select></div>
      <button class="checkout-primary" type="submit">${icon('sliders')} Filtrele</button>
      ${showReviewShortcut || showPendingShortcut ? `<div class="admin-payment-shortcuts">
        ${showReviewShortcut ? `<a class="admin-payment-link" href="${base}">İncelemedekilere dön</a>` : ''}
        ${showPendingShortcut ? `<a class="admin-payment-link" href="${base}?durum=pending">Onay bekleyen test ödemeleri</a>` : ''}
      </div>` : ''}
    </form>
    ${rows.length ? `<div class="admin-payment-columns" aria-hidden="true"><span>Ödeme numarası</span><span>Müşteri</span><span>Beklenen tutar</span><span>Durum</span></div>
      <ul class="admin-payment-list" role="list">${rows.map(row=>`<li><a class="admin-payment-row" href="${e(filterUrl(detailPath(row.reference),filters))}">
        <span><small class="admin-payment-mobile-label">Ödeme numarası</small><strong class="admin-payment-reference">${e(row.reference)}</strong>
          <small><span class="shop-visually-hidden">Kayıt tarihi </span>${time(Number(row.created_epoch)*1000)}</small></span>
        <span class="admin-payment-email"><small class="admin-payment-mobile-label">Müşteri e-postası</small>${e(row.customer_email)}</span>
        <span><small class="admin-payment-mobile-label">Beklenen tutar</small><strong>${amount(priceCents(row.total),row.currency)}</strong></span>
        <span class="admin-payment-row-status"><span class="shop-visually-hidden">Ödeme durumu </span>${badge(row.status)}${icon('arrow')}</span>
      </a></li>`).join('')}</ul>` : `<div class="checkout-block-body admin-payment-empty">
        <span class="checkout-icon">${icon('invoice')}</span><div><strong>${empty}</strong>
          ${filters.status!=='all' ? `<a class="admin-payment-link" href="${base}?durum=all">Tüm ödemeleri göster ${icon('arrow')}</a>` : ''}
        </div>
      </div>`}
  </section>
  ${filters.page>1 || more ? `<nav class="management-pagination" aria-label="Ödeme sayfaları">
    ${filters.page>1?pageLink(filters.page-1,'Önceki sayfa'):''}${more?pageLink(filters.page+1,'Sonraki sayfa'):''}</nav>` : ''}`;
}

function paymentComparison(attempt) {
  const expected = priceCents(attempt.total);
  const received = attempt.received_amount_cents==null ? null : BigInt(attempt.received_amount_cents);
  const currencyMismatch = attempt.received_currency != null && attempt.received_currency!==attempt.currency;
  const amountMismatch = received!==null && expected!==received;
  const hasNotification = received!==null || attempt.received_currency!=null || attempt.received_outcome!=null;
  return `<section class="checkout-block" aria-labelledby="admin-payment-compare-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('sliders')}</span><h2 id="admin-payment-compare-title">Ödeme karşılaştırması</h2></header>
    <div class="checkout-block-body admin-payment-compare">
      <div class="admin-payment-fact-card"><h3>Beklenen ödeme</h3>
        <p class="admin-payment-amount">${amount(expected,attempt.currency)}</p>
        <dl>${field('Para birimi',e(attempt.currency))}</dl>
      </div>
      <div class="admin-payment-fact-card${amountMismatch||currencyMismatch?' has-mismatch':''}"><h3>Ödeme bildirimi</h3>
        ${hasNotification ? `<p class="admin-payment-amount">${received===null?'Tutar kaydı yok':amount(received,attempt.received_currency)}</p>
          <dl>${field('Para birimi',e(attempt.received_currency||'Kayıt yok'))}
            ${field('Bildirim sonucu',e(outcomeLabels[attempt.received_outcome]||'Kayıt yok'))}</dl>
          <div class="admin-payment-differences">${amountMismatch?'<span>Tutar farklı</span>':''}${currencyMismatch?'<span>Para birimi farklı</span>':''}</div>`
          : '<p class="admin-payment-help">Bildirim kaydı yok.</p>'}
      </div>
    </div>
  </section>`;
}

function testDecisionForms(attempt,filters,csrfToken,{reasonDraft='',reasonInvalid=false}={}) {
  const path=action=>filterUrl(detailPath(attempt.reference)+'/'+action,filters);
  return `<section class="checkout-block admin-payment-decisions" aria-labelledby="admin-payment-decisions-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('check')}</span><h2 id="admin-payment-decisions-title">Test ödemesi işlemleri</h2></header>
    <div class="checkout-block-body admin-payment-decision-grid">
    <form method="post" action="${e(path('onayla'))}">
      <input type="hidden" name="_csrf" value="${e(csrfToken)}">
      <p>Onaylandığında sipariş oluşur ve stok güncellenir. Gerçek tahsilat yapılmaz.</p>
      <label class="admin-payment-decision-confirm"><input type="checkbox" name="confirm" value="1" required> Bu test ödemesini siparişe dönüştürmeyi onaylıyorum.</label>
      <button class="checkout-primary" type="submit">Test ödemesini onayla</button>
    </form>
    <form method="post" action="${e(path('reddet'))}">
      <input type="hidden" name="_csrf" value="${e(csrfToken)}">
      <div>
        <p>Reddedildiğinde rezervasyon kalkar ve ürünler müşterinin sepetinde kalır.</p>
        <div class="checkout-field admin-payment-rejection-field">
          <label for="payment-rejection-reason">Ret nedeni <small>(isteğe bağlı)</small></label>
          <textarea id="payment-rejection-reason" name="reason" rows="3" maxlength="${TEST_REJECTION_REASON_LIMIT}"
            aria-describedby="payment-rejection-hint${reasonInvalid?' payment-decision-feedback':''}"${reasonInvalid?' aria-invalid="true"':''}>
${e(reasonDraft)}</textarea>
          <small id="payment-rejection-hint">Müşteri bu metni ödeme durumu sayfasında görür.</small>
        </div>
      </div>
      <label class="admin-payment-decision-confirm"><input type="checkbox" name="confirm" value="1" required> Bu test ödemesini reddetmeyi onaylıyorum.</label>
      <button class="checkout-primary admin-payment-reject" type="submit">Test ödemesini reddet</button>
    </form>
    </div>
  </section>`;
}

function detailBody(attempt,items,filters,{csrfToken,allowTestApproval,feedback}) {
  const review = attempt.status==='review';
  return `<div class="admin-payment-toolbar">
      <a class="admin-payment-link" href="${e(filterUrl(base,filters))}">← Ödeme listesine dön</a>
      ${attempt.order_reference ? `<a class="admin-payment-link" href="/yonetim/siparisler/${e(encodeURIComponent(attempt.order_reference))}">Siparişi aç ${icon('arrow')}</a>` : ''}
    </div>
    ${feedback ? `<p id="payment-decision-feedback" class="checkout-block checkout-block-body admin-payment-feedback" role="${feedback.error?'alert':'status'}">${e(feedback.message)}</p>` : ''}
    ${allowTestApproval && attempt.status==='pending' ? testDecisionForms(attempt,filters,csrfToken,feedback) : ''}
    ${review ? `<section class="checkout-block admin-payment-reason" aria-labelledby="admin-payment-reason-title">
      <div class="checkout-icon">${icon('alert')}</div><div><h2 id="admin-payment-reason-title">İnceleme nedeni</h2>
        <p>${e(attempt.review_reason || 'Bu inceleme için neden kaydedilmemiş.')}</p></div>
      ${badge(attempt.status)}
    </section>` : ''}
    ${paymentComparison(attempt)}
    <section class="checkout-block" aria-labelledby="admin-payment-summary-title">
      <header class="checkout-block-heading admin-payment-summary-head"><span class="checkout-icon">${icon('invoice')}</span><h2 id="admin-payment-summary-title">Ödeme bilgileri</h2>
        ${review?'':badge(attempt.status)}</header>
      <dl class="checkout-block-body admin-payment-summary">
        ${field('Ödeme numarası',e(attempt.reference))}
        ${field('Müşteri e-postası',e(attempt.customer_email))}
        ${field('Kayıt tarihi',time(Number(attempt.created_epoch)*1000))}
        ${field('Rezervasyon bitişi',time(attempt.reserved_until_utc))}
        ${attempt.rejection_reason ? `<div class="admin-payment-rejection-note"><dt>Ret nedeni</dt><dd>${e(attempt.rejection_reason)}</dd></div>` : ''}
      </dl>
    </section>
    <section class="checkout-block" aria-labelledby="admin-payment-items-title">
      <header class="checkout-block-heading"><span class="checkout-icon">${icon('parcel')}</span><h2 id="admin-payment-items-title">Ödeme kalemleri</h2></header>
      ${items.length ? `<ul class="admin-payment-items" role="list">${items.map(item=>`<li>
        <span><strong>${e(item.product_name)}</strong><small>${e(item.color)} · ${e(item.size_label)} numara · ${e(item.sku)}</small></span>
        <span><strong>${amount(priceCents(item.unit_price)*BigInt(item.quantity),attempt.currency)}</strong><small>${e(item.quantity)} × ${amount(priceCents(item.unit_price),attempt.currency)}</small></span>
      </li>`).join('')}</ul>` : '<p class="checkout-block-body admin-payment-help">Ödeme kalemi kaydedilmemiş.</p>'}
    </section>`;
}

function createAdminPaymentReviews(router,pool,{config,gateway}={}) {
  function missing(req,res,filters) {
    return render(req,res,{title:'Ödeme kaydı bulunamadı',status:404,body:`<section class="checkout-block checkout-block-body admin-payment-empty">
      <span class="checkout-icon">${icon('alert')}</span><div><strong>Ödeme numarasını veya seçtiğin filtreyi kontrol et.</strong>
        <a class="admin-payment-link" href="${e(filters?filterUrl(base,filters):base)}">← Ödeme listesine dön</a>
      </div></section>`});
  }

  router.get(base,requireManagementAccess,async (req,res)=>{
    const filters = paymentFilters(req.query);
    if (!filters) return missing(req,res);
    const all = filters.status==='all';
    const [rows] = await pool.execute(`SELECT ${summaryFields} FROM payment_attempts a
      ${all?'':'WHERE a.status=?'} ORDER BY a.created_at DESC,a.reference DESC LIMIT ${pageSize+1} OFFSET ${(filters.page-1)*pageSize}`,
      all?[]:[filters.status]);
    if (filters.page>1 && !rows.length) return missing(req,res,{...filters,page:1});
    return render(req,res,{title:'Ödeme incelemeleri',
      body:listBody(rows.slice(0,pageSize),filters,rows.length>pageSize,canApproveLocalTest(config,gateway,req))});
  });

  async function showDetail(req,res,filters,feedback) {
    if (!filters || !/^[a-f0-9]{32}$/.test(req.params.reference)) return missing(req,res,filters);
    const [[attempt]] = await pool.execute(`SELECT ${summaryFields},a.review_reason,a.rejection_reason,
      CAST(a.received_amount_cents AS CHAR) AS received_amount_cents,a.received_currency,a.received_outcome,
      DATE_FORMAT(a.reserved_until,'%Y-%m-%dT%H:%i:%sZ') AS reserved_until_utc,o.reference AS order_reference
      FROM payment_attempts a LEFT JOIN orders o ON o.id=a.order_id WHERE a.reference=?`,[req.params.reference]);
    if (!attempt) return missing(req,res,filters);
    const [items] = await pool.execute(`SELECT product_name,sku,color,size_label,unit_price,quantity FROM payment_items
      WHERE reference=? ORDER BY variant_id`,[attempt.reference]);
    const allowTestApproval=canApproveLocalTest(config,gateway,req);
    if (!feedback && allowTestApproval) {
      if (req.query.onay==='kaydedildi' && attempt.status==='paid') {
        feedback={message:'Test ödemesi onaylandı. Sipariş kaydı oluşturuldu.'};
      }
      if (req.query.onay==='incele' && attempt.status==='review') {
        feedback={message:'Test ödemesi incelemeye alındı. İnceleme nedenini aşağıda görebilirsiniz.'};
      }
      if (req.query.onay==='reddedildi' && attempt.status==='failed') {
        feedback={message:'Test ödemesi reddedildi. Stok rezervasyonu kaldırıldı.'};
      }
    }
    return render(req,res,{title:attempt.status==='review'?'Ödeme incelemesi':'Ödeme ayrıntısı',status:feedback?.status,
      body:detailBody(attempt,items,filters,{csrfToken:res.locals.csrfToken,allowTestApproval,feedback})});
  }

  router.get(base+'/:reference',requireManagementAccess,(req,res)=>showDetail(req,res,paymentFilters(req.query)));

  const testDecision = reject => async (req,res)=>{
    if (!canApproveLocalTest(config,gateway,req)) return res.sendStatus(404);
    const filters=paymentFilters(req.query);
    const {reference}=req.params;
    if (!filters || !/^[a-f0-9]{32}$/.test(reference)) return missing(req,res,filters);
    const reasonDraft=reject && typeof req.body?.reason==='string' ? req.body.reason.slice(0,TEST_REJECTION_REASON_LIMIT) : '';
    if (req.body?.confirm!=='1') {
      return showDetail(req,res,filters,{error:true,status:422,reasonDraft,message:reject ?
        'Test ödemesini reddetmek için kutuyu işaretleyin.' : 'Test ödemesini onaylamak için kutuyu işaretleyin.'});
    }
    try {
      const payment=reject ? await rejectTestPayment(pool,reference,req.user.id,req.body.reason) :
        await approveTestPayment(pool,reference,req.user.id);
      if (reject ? payment.status==='failed' : ['paid','review'].includes(payment.status)) {
        const feedback=reject ? 'reddedildi' : payment.status==='paid' ? 'kaydedildi' : 'incele';
        return res.redirect(303,filterUrl(detailPath(reference),filters,feedback));
      }
      return showDetail(req,res,filters,{error:true,status:409,message:reject ?
        'Yalnızca onay bekleyen test ödemeleri reddedilebilir.' : 'Yalnızca onay bekleyen test ödemeleri onaylanabilir.'});
    } catch (error) {
      if (!(error instanceof CartError)) throw error;
      if (error.status===404) return missing(req,res,filters);
      if (error.status===403) return res.sendStatus(403);
      if (reject && error.status===422) {
        return showDetail(req,res,filters,{error:true,status:422,reasonDraft,reasonInvalid:true,message:error.message});
      }
      throw error;
    }
  };
  router.post(base+'/:reference/onayla',requireManagementAccess,testDecision(false));
  router.post(base+'/:reference/reddet',requireManagementAccess,testDecision(true));
}

module.exports = { createAdminPaymentReviews,canApproveLocalTest };
