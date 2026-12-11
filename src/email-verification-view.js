'use strict';

const { page, escapeHtml: e, icon } = require('./view');

const path = '/hesabim/eposta-dogrula';
const verificationStyle = '<link rel="stylesheet" href="/email-verification.css">';
const statusMessages = {
  queued:'Doğrulama e-postası gönderim sırasında. Birkaç dakika içinde gelen kutunu kontrol et.',
  sent:'Doğrulama bağlantısı e-posta adresine gönderildi. Gelen kutunu ve istenmeyen posta klasörünü kontrol et.',
  previewed:'Doğrulama e-postası yerel önizlemeye hazır.',
  failed:'Doğrulama e-postası gönderilemedi. Yeni bir bağlantı isteyebilirsin.',
  disabled:'Doğrulama e-postası şu anda gönderilemiyor.',
  missing:'Stok bildirimi alabilmek için e-posta adresini doğrula.',
  expired:'Doğrulama bağlantısının süresi doldu. Yeni bir bağlantı isteyebilirsin.'
};

function emailVerificationCard({user,csrf,verification={}}) {
  if (user.email_verified === undefined && !verification.status) return '';
  const verified = Boolean(user.email_verified);
  const {status='missing',previewUrl,notice,error} = verification;
  return `<section class="checkout-block" id="eposta-dogrulama" aria-labelledby="account-verification-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon(verified?'check':'invoice')}</span><h2 id="account-verification-title">E-posta doğrulama</h2></header>
    <div class="checkout-block-body account-fields email-verification-content">
      ${notice ? `<p class="account-feedback${error ? '' : ' account-success'}" role="${error?'alert':'status'}">${e(notice)}</p>` : ''}
      ${verified ? `<p class="account-connected">${icon('check')} E-posta adresin doğrulandı</p>` : `
        <p>${e(statusMessages[status] ?? statusMessages.missing)}</p>
        ${status==='disabled' ? '' : `<form method="post" action="${path}/yeniden-gonder">${csrf}
          <button class="checkout-primary" type="submit">${status==='missing'?'Doğrulama e-postası gönder':'Yeni bağlantı gönder'}</button></form>`}
        ${previewUrl && status==='previewed' ? `<a class="email-verification-link" href="${e(previewUrl)}">Yerel doğrulama bağlantısını aç ${icon('arrow')}</a>` : ''}`}
    </div>
  </section>`;
}

function verificationPage(req,res,{status=200,stage='confirm',message='',returnPath=null}={}) {
  const verified = stage==='verified';
  const invalid = stage==='invalid';
  const title = verified ? 'E-posta doğrulandı' : 'E-posta adresini doğrula';
  const csrf = `<input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">`;
  const content = verified ? `<p role="status">Bu hesapla stok bildirimi isteyebilirsin.</p>
      <a class="checkout-primary" href="${e(returnPath || '/hesabim/profil#eposta-dogrulama')}">${returnPath?'Ürüne dön':'Profilime dön'} ${icon('arrow')}</a>`
    : !req.user ? `<p>Bağlantının gönderildiği Kaya hesabına giriş yap, ardından e-postadaki bağlantıyı tekrar aç.</p>
      <a class="checkout-primary" href="/hesabim">Giriş yap ${icon('arrow')}</a>`
    : `<p><strong>${e(req.user.email)}</strong> adresini hesabın için doğrula.</p>
      <form class="account-fields email-verification-form" method="post" action="${path}">${csrf}
        <div class="email-verification-code" data-verification-code>
          <label for="email-verification-token">Doğrulama kodu</label>
          <input id="email-verification-token" name="token" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="64"
            pattern="[0-9a-f]{64}" aria-describedby="email-verification-help" required>
          <small id="email-verification-help">Bağlantının sonundaki # işaretinden sonraki kodu yapıştır.</small>
        </div>
        <button class="checkout-primary" type="submit">E-postayı doğrula ${icon('arrow')}</button>
      </form>
      <a class="email-verification-link" href="/hesabim/profil#eposta-dogrulama">Yeni bağlantı iste ${icon('arrow')}</a>`;
  const body = `<section class="wrap checkout-page account-page email-verification-page">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span><a href="/hesabim">Hesabım</a><span aria-hidden="true">/</span><span aria-current="page">E-posta doğrulama</span></nav>
    <section class="checkout-block checkout-status-card email-verification-card">
      <span class="checkout-icon">${icon(verified?'check':invalid?'alert':'invoice')}</span><h1>${title}</h1>
      ${message ? `<p class="account-feedback" role="${verified?'status':'alert'}">${e(message)}</p>` : ''}
      ${content}
    </section>
  </section>`;
  const styles = '<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/account-page.css?v=3">';
  return res.status(status).set('Cache-Control','private, no-store').set('Referrer-Policy','same-origin')
    .send(page({title,body,user:req.user,path,noindex:true,bodyClass:'shop-checkout-page',
      head:styles+verificationStyle+'<script src="/email-verification.js" defer></script>'}));
}

module.exports = {verificationPage,emailVerificationCard,verificationStyle};
