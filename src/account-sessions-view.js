'use strict';

const { accountFrame } = require('./account-panel');
const { escapeHtml: e, icon } = require('./view');

const sessionsPath='/hesabim/oturumlar';
const timestamp=new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const pageLink=page=>sessionsPath+(page>1 ? '?sayfa='+page : '');

function time(value) {
  if (value==null || value==='') return 'Bilgi yok';
  const date=new Date(Number(value)*1000);
  if (Number.isNaN(date.getTime())) return 'Bilgi yok';
  return `<time datetime="${date.toISOString()}">${e(timestamp.format(date))}</time>`;
}

function sessionRow(session,csrf,pageNumber) {
  const device=session.deviceLabel || 'Cihaz bilgisi yok';
  const close=session.current ? 'Bu oturumu kapat' : 'Oturumu kapat';
  return `<li class="account-session-row${session.current?' account-session-current':''}">
    <div class="account-session-details">
      <div class="account-session-heading"><span class="checkout-icon">${icon('account')}</span>
        <h2>${e(device)}</h2>${session.current ? '<span class="account-session-badge">Bu cihaz</span>' : ''}</div>
      <dl class="account-session-dates">
        <div><dt>Giriş zamanı</dt><dd>${time(session.createdEpoch)}</dd></div>
        <div><dt>Son etkinlik</dt><dd>${time(session.lastSeenEpoch)}</dd></div>
        <div><dt>Bitiş zamanı</dt><dd>${time(session.expiresEpoch)}</dd></div>
      </dl>
    </div>
    <form class="account-session-action" method="post" action="${sessionsPath}/kapat">
      <input type="hidden" name="_csrf" value="${e(csrf)}">
      <input type="hidden" name="id" value="${e(session.id)}">
      <input type="hidden" name="sayfa" value="${e(pageNumber)}">
      <button class="account-session-terminate" type="submit" aria-label="${close} (${e(device)})">${close}</button>
    </form>
  </li>`;
}

function accountSessionsPage(req,res,{sessions=[],pageNumber=1,more=false,notice='',error='',status=200}={}) {
  const feedback=error ? `<p class="account-feedback" role="alert">${e(error)}</p>` : notice
    ? `<p class="account-feedback account-success" role="status">${e(notice)}</p>` : '';
  const hasOthers=more || sessions.some(session=>!session.current);
  const bulkAction=`<form class="account-session-bulk" method="post" action="${sessionsPath}/digerlerini-kapat">
      <input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">
      <button class="account-session-terminate" type="submit" aria-describedby="account-session-bulk-help"${hasOthers?'':' disabled'}>Diğer tüm oturumları kapat</button>
      <p id="account-session-bulk-help">${hasOthers?'Bu cihazdaki oturumun açık kalır.':'Kapatabileceğin başka bir oturum yok.'}</p>
    </form>`;
  const body=`${feedback}<section class="checkout-block" aria-label="Açık cihazlar">
    ${sessions.length ? bulkAction : ''}
    ${sessions.length ? `<ul class="account-session-list">${sessions.map(session=>sessionRow(session,res.locals.csrfToken,pageNumber)).join('')}</ul>`
      : `<div class="customer-empty">${error ? `<a class="checkout-primary" href="${pageLink(pageNumber)}">Tekrar dene</a>`
        : `<span class="checkout-icon">${icon('clock')}</span><strong>Görüntülenecek aktif oturum yok.</strong>`}</div>`}
    </section>
    ${pageNumber>1 || more ? `<nav class="customer-pagination" aria-label="Oturum sayfaları">
      ${pageNumber>1 ? `<a href="${pageLink(pageNumber-1)}">Önceki sayfa</a>` : ''}
      ${more ? `<a href="${pageLink(pageNumber+1)}">Sonraki sayfa</a>` : ''}</nav>` : ''}`;
  return accountFrame(req,res,{section:'sessions',title:'Aktif oturumlar',body,status,
    head:'<link rel="stylesheet" href="/account-sessions.css?v=2">'});
}

module.exports={accountSessionsPage};
