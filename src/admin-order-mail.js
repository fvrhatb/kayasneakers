'use strict';

const { escapeHtml:e,icon } = require('./view');
const { CatalogError,id,pageNumber } = require('./catalog-data');
const { managementLayout } = require('./admin-overview');
const { renderOrderEmail } = require('./order-mail-message');
const { mailSource,mailReference,mailContentFields,testPaymentRejectionKind,productReviewRejectionKind } = require('./order-mail-outbox');

const base = '/yonetim/e-postalar';
const title = 'Sipariş e-postaları';
const head = '<link rel="stylesheet" href="/admin-order-mail.css?v=1">';
const pageSize = 40;
const kindLabels = {
  order_confirmed:'Sipariş onayı',
  order_shipped:'Kargoya verildi',
  return_outcome:'İade veya değişim sonucu',
  [testPaymentRejectionKind]:'Test ödemesi reddi',
  [productReviewRejectionKind]:'Ürün yorumu reddi'
};
const statusLabels = { queued:'Kuyrukta',sent:'Gönderildi',failed:'Başarısız',previewed:'Önizlendi' };
const filterLabels = { all:'Tüm durumlar',...statusLabels };
const errorLabels = {
  ETIMEDOUT:'SMTP bağlantısı zaman aşımına uğradı.',
  EAUTH:'SMTP oturumu açılamadı.',
  ECONNECTION:'SMTP sunucusuna bağlanılamadı.',
  ESOCKET:'SMTP bağlantısı kesildi.',
  EENVELOPE:'Gönderici veya alıcı adresi SMTP sunucusu tarafından reddedildi.',
  SMTP_RECIPIENT_REJECTED:'SMTP sunucusu alıcı adresini reddetti.',
  MAIL_SEND_FAILED:'E-posta gönderimi tamamlanamadı.',
  MAIL_MESSAGE_INVALID:'E-posta içeriği hazırlanamadı.',
  MAIL_SUPERSEDED:'Bu bildirim, daha güncel bir durum nedeniyle kapatıldı.'
};
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const summaryFields = `m.id,m.kind,m.status,m.attempts,m.last_error,${mailReference},
  UNIX_TIMESTAMP(m.created_at) AS created_epoch,TIMESTAMPDIFF(SECOND,'1970-01-01 00:00:00',m.available_at) AS available_epoch,
  UNIX_TIMESTAMP(m.sent_at) AS sent_epoch`;

function readFilters(query) {
  const status = query.durum ?? 'all';
  if (typeof status!=='string' || !Object.hasOwn(filterLabels,status) ||
    (query.sayfa!==undefined && typeof query.sayfa!=='string')) throw new CatalogError('Geçersiz filtre.',400);
  return {status,page:pageNumber(query.sayfa)};
}

function filterUrl(path,{status,page},requeued=false) {
  const params = new URLSearchParams();
  if (status!=='all') params.set('durum',status);
  if (page>1) params.set('sayfa',page);
  if (requeued) params.set('kuyruga-alindi','1');
  return path+(params.size?'?'+params:'');
}

function time(epoch) {
  const date = new Date(Number(epoch)*1000);
  return `<time datetime="${date.toISOString()}">${e(dateTime.format(date))}</time>`;
}

function modeBanner(mode) {
  const info = mode==='preview' ? ['Önizleme modu','E-postalar yalnızca yönetim panelinde önizleme olarak kaydedilir.'] :
    mode==='local-smtp' ? ['Yerel SMTP testi','Test adresine ait bildirimler e-posta olarak gönderilir. Diğer bildirimler panelde önizlenir.'] :
    mode==='smtp' ? ['SMTP gönderimi açık','Kuyruktaki e-postalar zamanlanmış görev çalıştığında SMTP sunucusuna iletilir.'] :
      ['E-posta gönderimi kapalı','Kuyruktaki e-postalar gönderim etkinleştirilene kadar bekler.'];
  return `<section class="checkout-block checkout-block-body admin-order-mail-banner" aria-labelledby="admin-order-mail-mode">
    <span class="checkout-icon">${icon('invoice')}</span><div><h2 id="admin-order-mail-mode">${info[0]}</h2><p>${info[1]}</p></div>
  </section>`;
}

function rowBody(row,filters,mode,token) {
  const detail = base+'/'+encodeURIComponent(row.id);
  const kind = e(kindLabels[row.kind]);
  const reference = e(row.reference);
  const payment = row.kind===testPaymentRejectionKind;
  const review = row.kind===productReviewRejectionKind;
  const target = review ? '/yonetim/yorumlar?durum=rejected' :
    (payment?'/yonetim/odeme-incelemeleri/':'/yonetim/siparisler/')+encodeURIComponent(row.reference);
  const label = `${kind}, ${review?'yorum':payment?'ödeme':'sipariş'} ${reference}`;
  const linkLabel = review ? `Reddedilen yorumları aç, yorum ${reference}` :
    `${payment?'Ödemeyi':'Siparişi'} aç ${reference}`;
  const superseded = row.last_error==='MAIL_SUPERSEDED';
  const canRetry = row.status==='failed' && !superseded;
  const canPreview = mode==='preview' || mode==='local-smtp';
  const error = Object.hasOwn(errorLabels,row.last_error) ? errorLabels[row.last_error] : 'E-posta işlemi tamamlanamadı.';
  return `<li class="admin-order-mail-row">
    <div><h3>${kind}</h3><a class="admin-order-mail-order" href="${target}"
      aria-label="${linkLabel}">${reference}</a><small>Kayıt tarihi ${time(row.created_epoch)}</small></div>
    <div><span class="admin-order-mail-badge" data-state="${e(row.status)}">${superseded?'Güncellendi':e(statusLabels[row.status])}</span>
      <small>Deneme sayısı ${e(row.attempts)}</small>
      ${row.status==='queued' && row.attempts>0 ? `<small>Sonraki deneme ${time(row.available_epoch)}</small>` : ''}
      ${row.sent_epoch!=null ? `<small>${row.status==='previewed'?'Önizleme tarihi':'Gönderim tarihi'} ${time(row.sent_epoch)}</small>` : ''}
      ${row.last_error || row.status==='failed' ? `<small class="admin-order-mail-error">${error}</small>` : ''}
    </div>
    ${canPreview || canRetry ? `<div class="admin-order-mail-actions">
      ${canPreview ? `<a class="admin-order-mail-link" href="${e(filterUrl(detail,filters))}" aria-label="Önizle ${label}">Önizle</a>` : ''}
      ${canRetry ? `<form method="post" action="${e(filterUrl(detail+'/yeniden-dene',filters))}">
        <input type="hidden" name="_csrf" value="${e(token)}">
        <button class="admin-order-mail-retry" type="submit" aria-label="Yeniden dene ${label}">${icon('refresh')} Yeniden dene</button>
      </form>` : ''}
    </div>` : ''}
  </li>`;
}

function listBody(rows,filters,more,mode,token) {
  const pageLink = (page,label) => `<a href="${e(filterUrl(base,{...filters,page}))}">${label}</a>`;
  return `<section class="checkout-block" aria-labelledby="admin-order-mail-list-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('clock')}</span><h2 id="admin-order-mail-list-title">E-posta kuyruğu</h2></header>
    <form class="checkout-block-body admin-order-mail-filters" method="get" action="${base}">
      <div><label for="admin-order-mail-status">Gönderim durumu</label>
        <select id="admin-order-mail-status" name="durum">
          ${Object.entries(filterLabels).map(([value,label])=>`<option value="${value}"${value===filters.status?' selected':''}>${label}</option>`).join('')}
        </select>
      </div>
      <button class="checkout-primary" type="submit">${icon('sliders')} Filtrele</button>
      ${filters.status==='all'?'':`<a class="admin-order-mail-link" href="${base}">Tüm durumları göster</a>`}
    </form>
    ${rows.length ? `<ul class="admin-order-mail-list" role="list">${rows.map(row=>rowBody(row,filters,mode,token)).join('')}</ul>` :
      `<div class="checkout-block-body admin-order-mail-empty"><p>${filters.status==='all'?'Henüz e-posta kaydı yok.':'Bu durumda e-posta kaydı yok.'}</p>
        ${filters.status==='all'?'<p>Ödeme, sipariş, kargo, iade, değişim ve ürün yorumu bildirimleri burada görünür.</p>':''}
      </div>`}
  </section>
  ${filters.page>1 || more ? `<nav class="management-pagination" aria-label="E-posta sayfaları">
    ${filters.page>1?pageLink(filters.page-1,'Önceki sayfa'):''}${more?pageLink(filters.page+1,'Sonraki sayfa'):''}</nav>` : ''}`;
}

function registerOrderMail(router,pool,config) {
  const mode = config.mail?.mode;
  const render = (req,res,body,status=200,pageTitle=title) => managementLayout(req,res,{title:pageTitle,active:base,head,body,status});
  const problem = (req,res,status,message,url=base) => render(req,res,`<section class="checkout-block checkout-block-body admin-order-mail-empty">
    <p>${message}</p><a class="admin-order-mail-link" href="${e(url)}">← E-posta listesine dön</a>
  </section>`,status);

  router.get(base,async (req,res)=>{
    let filters;
    try { filters = readFilters(req.query); }
    catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      return problem(req,res,error.status,'Filtreyi veya sayfa numarasını kontrol edin.');
    }
    const all = filters.status==='all';
    const [rows] = await pool.execute(`SELECT ${summaryFields} ${mailSource}
      ${all?'':'WHERE m.status=?'} ORDER BY m.created_at DESC,m.id DESC LIMIT ${pageSize+1} OFFSET ${(filters.page-1)*pageSize}`,
      all?[]:[filters.status]);
    if (filters.page>1 && !rows.length) return problem(req,res,404,'Bu sayfada e-posta kaydı yok.',filterUrl(base,{...filters,page:1}));
    const flash = req.query['kuyruga-alindi']==='1' ?
      '<p class="checkout-block checkout-block-body admin-order-mail-flash" role="status">E-posta yeniden deneme kuyruğuna alındı.</p>' : '';
    return render(req,res,modeBanner(mode)+flash+listBody(rows.slice(0,pageSize),filters,rows.length>pageSize,mode,res.locals.csrfToken));
  });

  router.get(base+'/:id',async (req,res)=>{
    if (mode!=='preview' && mode!=='local-smtp') return problem(req,res,404,'E-posta önizlemesi yerel test modunda kullanılabilir.');
    let mailId, filters;
    try { mailId = id(req.params.id); filters = readFilters(req.query); }
    catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      return problem(req,res,error.status,'E-posta önizleme bağlantısını kontrol edin.');
    }
    const [[row]] = await pool.execute(`SELECT ${mailContentFields} ${mailSource} WHERE m.id=?`,[mailId]);
    const back = filterUrl(base,filters);
    if (!row) return problem(req,res,404,'E-posta kaydı bulunamadı.',back);
    let message;
    try { message = renderOrderEmail(row,config.siteUrl); }
    catch { return problem(req,res,422,'E-posta içeriği hazırlanamadı.',back); }
    return render(req,res,`<a class="admin-order-mail-link" href="${e(back)}">← E-posta listesine dön</a>
      <section class="checkout-block" aria-labelledby="admin-order-mail-preview-title">
        <header class="checkout-block-heading"><span class="checkout-icon">${icon('invoice')}</span><h2 id="admin-order-mail-preview-title">${e(message.subject)}</h2></header>
        <div class="checkout-block-body">
          <div class="admin-order-mail-preview">${e(message.text)}</div>
          <a class="admin-order-mail-link" href="${e(message.url)}">${e(message.action)} ${icon('arrow')}</a>
        </div>
      </section>`,200,'E-posta önizlemesi');
  });

  router.post(base+'/:id/yeniden-dene',async (req,res)=>{
    let mailId, filters;
    try { mailId = id(req.params.id); filters = readFilters(req.query); }
    catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      return problem(req,res,error.status,'Yeniden deneme bağlantısını kontrol edin.');
    }
    const [result] = await pool.execute(`UPDATE order_emails SET status='queued', attempts=0, last_error=NULL, available_at=UTC_TIMESTAMP(6)
      WHERE id=? AND status='failed' AND NOT (last_error <=> 'MAIL_SUPERSEDED')`,[mailId]);
    if (!result.affectedRows) return problem(req,res,409,'Yeniden denemek için listedeki güncel gönderim durumunu kontrol edin.',filterUrl(base,filters));
    return res.redirect(303,filterUrl(base,{...filters,page:1},true));
  });
}

module.exports = { registerOrderMail };
