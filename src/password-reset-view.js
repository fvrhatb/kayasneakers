'use strict';

const { page, escapeHtml: e, icon } = require('./view');

const requestPath = '/hesabim/sifremi-unuttum';
const resetPath = '/hesabim/sifre-sifirla';
const style = '<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/account-page.css?v=4"><link rel="stylesheet" href="/password-reset.css">';

function requestForm({csrf,email,resumeCheckout,loginPath}) {
  return `<p>Hesabında kullandığın e-posta adresini gir. Şifreni yenilemek için bir bağlantı iste.</p>
      <form class="account-fields password-reset-form" method="post" action="${requestPath}">${csrf}
        ${resumeCheckout ? '<input type="hidden" name="devam" value="odeme">' : ''}
        <label for="password-reset-email">E-posta adresi<input id="password-reset-email" type="email" name="email" autocomplete="email" maxlength="254" value="${e(email)}" required></label>
        <button class="checkout-primary" type="submit">Sıfırlama bağlantısı gönder ${icon('arrow')}</button>
      </form>
      <a class="password-reset-link" href="${loginPath}">Giriş ekranına dön</a>`;
}

function resetForm({csrf,token}) {
  const validToken = typeof token === 'string' && /^[0-9a-f]{64}$/.test(token);
  const tokenField = validToken ? `<input type="hidden" name="token" value="${e(token)}">` :
    `<div data-password-reset-code>
          <label for="password-reset-token">Sıfırlama kodu<input id="password-reset-token" name="token" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="64" pattern="[0-9a-f]{64}" aria-describedby="password-reset-code-help" required></label>
          <small id="password-reset-code-help">Bağlantıda # işaretinden sonraki kodu yapıştır.</small>
        </div>`;
  return `<form class="account-fields password-reset-form" method="post" action="${resetPath}">${csrf}
        ${tokenField}
        <label for="password-reset-new">Yeni parola<input id="password-reset-new" type="password" name="password" autocomplete="new-password" minlength="12" maxlength="128" aria-describedby="password-reset-help" required></label>
        <small id="password-reset-help">12–128 karakter kullan.</small>
        <label for="password-reset-confirm">Yeni parola tekrar<input id="password-reset-confirm" type="password" name="password_confirmation" autocomplete="new-password" minlength="12" maxlength="128" required></label>
        <button class="checkout-primary" type="submit">Yeni şifreyi kaydet ${icon('arrow')}</button>
      </form>
      <a class="password-reset-link" href="${requestPath}">Yeni bağlantı iste</a>`;
}

function passwordResetPage(req,res,{stage='request',status=200,error='',email='',resumeCheckout=false,token,security}={}) {
  const csrf = `<input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">`;
  const loginPath = '/hesabim'+(resumeCheckout ? '?devam=odeme' : '');
  const login = `<a class="checkout-primary" href="${loginPath}">Giriş yap ${icon('arrow')}</a>`;
  const resetting = stage==='reset' || stage==='invalid' || stage==='success';
  let title,content,symbol;
  switch (stage) {
    case 'sent':
      title='E-postanı kontrol et';
      symbol='check';
      content=`<p role="status">Bu adresle kayıtlı bir parola hesabı varsa sıfırlama bağlantısını e-posta ile alacaksın. Gelen kutunu ve istenmeyen posta klasörünü kontrol et.</p>${login}`;
      break;
    case 'reset':
      title='Yeni şifre belirle';
      symbol='edit';
      content=resetForm({csrf,token});
      break;
    case 'invalid':
      title='Bağlantı kullanılamıyor';
      symbol='alert';
      content=`${error ? '' : '<p>Bağlantının süresi dolmuş veya bağlantı daha önce kullanılmış olabilir.</p>'}
        <a class="checkout-primary" href="${requestPath}">Yeni bağlantı iste ${icon('arrow')}</a>`;
      break;
    case 'success':
      title='Şifren güncellendi';
      symbol='check';
      content=req.user ? `<p role="status">Yeni şifrenle giriş yapmak için bu tarayıcıdaki açık oturumu kapat.</p>
        <form method="post" action="/hesabim/cikis">${csrf}
          <button class="checkout-primary" type="submit">Oturumu kapat ve giriş yap ${icon('arrow')}</button></form>`
        : `<p role="status">Yeni şifrenle hesabına giriş yapabilirsin.</p>${login}`;
      break;
    default:
      symbol='account';
      if (security==='google') {
        title='Google hesabını güvene al';
        content=`<p>Bu hesapta Google ile giriş kullanılıyor. Şifreni Google hesabının güvenlik ayarlarından değiştir.</p>
          <a class="checkout-primary" href="https://myaccount.google.com/security">Google güvenlik ayarlarını aç ${icon('arrow')}</a>`;
      } else {
        title='Şifremi unuttum';
        content=(security==='oturum' ? '<p role="status">Hesabını korumak için şimdi yeni bir şifre belirleyebilirsin.</p>' : '')+
          requestForm({csrf,email,resumeCheckout,loginPath});
      }
  }
  const body = `<section class="wrap checkout-page account-page">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span><a href="${loginPath}">Hesabım</a><span aria-hidden="true">/</span><span aria-current="page">Şifre sıfırlama</span></nav>
    <section class="checkout-block checkout-status-card password-reset-card">
      <span class="checkout-icon">${icon(symbol)}</span>
      <h1>${title}</h1>
      ${error ? `<p class="account-feedback" role="alert">${e(error)}</p>` : ''}
      ${content}
    </section>
  </section>`;
  return res.status(status).set('Cache-Control','private, no-store').set('Referrer-Policy','same-origin')
    .send(page({title,body,user:req.user,path:resetting ? resetPath : requestPath,noindex:true,bodyClass:'shop-checkout-page',
      head:style+(stage==='reset' ? '<script src="/password-reset.js" defer></script>' : '')}));
}

module.exports = {passwordResetPage};
