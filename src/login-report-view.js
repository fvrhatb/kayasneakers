'use strict';

const { page, escapeHtml: e, icon } = require('./view');
const { verificationStyle } = require('./email-verification-view');

const reportPath='/hesabim/giris-bildirimi';
const sessionsPath='/hesabim/oturumlar';
const resetPath='/hesabim/sifremi-unuttum';
const styles='<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/account-page.css?v=4">';

function confirmation(csrf) {
  return `<p>Onaylayınca bildirimdeki oturum kapanır ve şifre sıfırlama ekranı açılır. Diğer oturumların açık kalır.</p>
    <form class="account-fields email-verification-form" method="post" action="${reportPath}">
      <input type="hidden" name="_csrf" value="${e(csrf)}">
      <div class="email-verification-code" data-verification-code>
        <label for="login-report-token">Onay kodu</label>
        <input id="login-report-token" name="token" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="64"
          pattern="[0-9a-f]{64}" aria-describedby="login-report-code-help" required>
        <small id="login-report-code-help">E-postadaki bağlantının # işaretinden sonraki kodu yapıştır.</small>
      </div>
      <button class="checkout-primary" type="submit">Oturumu kapat ve devam et ${icon('arrow')}</button>
    </form>`;
}

function loginReportPage(req,res,{status=200,invalid=false}={}) {
  const title=invalid ? 'Bu bağlantı kullanılamıyor' : 'Bu giriş bana ait değil';
  const content=invalid ? `<p role="alert">Bağlantı geçersiz, süresi dolmuş veya kullanılmış olabilir.</p>
      <a class="checkout-primary" href="${sessionsPath}">Aktif oturumları kontrol et ${icon('arrow')}</a>
      <a class="email-verification-link" href="${resetPath}">Şifremi unuttum ${icon('arrow')}</a>` : confirmation(res.locals.csrfToken);
  const body=`<section class="wrap checkout-page account-page email-verification-page">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span><a href="/hesabim">Hesabım</a><span aria-hidden="true">/</span><span aria-current="page">Giriş bildirimi</span></nav>
    <section class="checkout-block checkout-status-card email-verification-card" aria-labelledby="login-report-title">
      <span class="checkout-icon">${icon('alert')}</span>
      <h1 id="login-report-title">${title}</h1>
      ${content}
    </section>
  </section>`;
  const script=invalid ? '' : '<script src="/email-verification.js" defer></script>';
  return res.status(status).set('Cache-Control','private, no-store').set('Referrer-Policy','same-origin')
    .send(page({title,body,user:req.user,path:reportPath,noindex:true,bodyClass:'shop-checkout-page',head:styles+verificationStyle+script}));
}

module.exports={loginReportPage};
