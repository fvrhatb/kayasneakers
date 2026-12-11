'use strict';

const { page, escapeHtml: e, icon } = require('./view');
const { accountFrame } = require('./account-panel');
const { emailVerificationCard, verificationStyle } = require('./email-verification-view');
const { emailChangeCard } = require('./email-change-view');
const { emailOtpCard } = require('./email-otp-view');

const messages = new Map([
  ['kapali','Google ile giriş şu anda kullanılamıyor. E-posta ile giriş yapabilirsin.'],
  ['oturum','Google girişinin süresi doldu. Lütfen tekrar başlat.'],
  ['iptal','Google ile giriş iptal edildi.'],
  ['hata','Google girişi tamamlanamadı. Lütfen yeniden dene.'],
  ['eslesmedi','Bu Google hesabı bağlanamadı. Kaya hesabınla aynı e-posta adresine sahip Google hesabını seç.'],
  ['kayitli','Bu e-posta zaten kayıtlı. Parolanla giriş yapıp Google hesabını profilinden bağlayabilirsin.']
]);
const style = '<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/account-page.css?v=4">';
const googleMark = `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.91 2.38 30.49 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.17 5.48-4.63 7.18l7.73 6c4.52-4.18 6.94-10.34 6.94-17.65z"/>
  <path fill="#FBBC05" d="M10.53 28.59C10.05 27.14 9.77 25.6 9.77 24s.28-3.14.77-4.59l-7.98-6.19C.93 16.46 0 20.12 0 24s.93 7.54 2.56 10.78l7.97-6.19z"/>
  <path fill="#34A853" d="M24 48c6.48 0 11.94-2.13 15.93-5.8l-7.73-6C30.05 37.66 27.28 38.5 24 38.5c-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
</svg>`;

function googleButton(fields,label,enabled) {
  return `<form class="account-google" method="post" action="/hesabim/google">${fields}
    <button type="submit"${enabled ? '' : ' disabled aria-describedby="google-availability"'}>${googleMark}<span>${label}</span></button>
    ${enabled ? '' : '<small id="google-availability">Google girişi şu anda kullanılamıyor.</small>'}</form>`;
}

function formPanel({csrf,active,values,alert,googleAvailable,resumeCheckout}) {
  const registration = active === 'kayit';
  const text = field => e(typeof values[field] === 'string' ? values[field] : '');
  const title = registration ? 'Hesap oluştur' : 'Giriş yap';
  const current = ' aria-current="page"';
  const fields = csrf + (resumeCheckout ? '<input type="hidden" name="devam" value="odeme">' : '');
  return `<div class="account-access checkout-block">
    <section class="account-access-body" aria-labelledby="account-access-title">
      <nav class="account-switch" aria-label="Hesap işlemi">
        <a href="/hesabim${resumeCheckout ? '?devam=odeme' : ''}"${registration ? '' : current}>Giriş yap</a>
        <a href="/hesabim?mod=kayit${resumeCheckout ? '&amp;devam=odeme' : ''}"${registration ? current : ''}>Hesap oluştur</a>
      </nav>
      <h2 id="account-access-title">${title}</h2>
      ${resumeCheckout ? '<p class="account-checkout-note">Ödemeye devam etmek için giriş yap veya hesap oluştur. Sepetin ve favorilerin hesabına aktarılacak.</p>' : ''}
      ${alert}
      ${googleButton(fields,'Google ile giriş yap',googleAvailable)}
      <p class="account-divider">veya e-posta ile</p>
      <form class="account-fields" method="post" action="/hesabim/${active}">${fields}
        ${registration ? `<label for="account-name">Ad soyad<input id="account-name" name="name" autocomplete="name" maxlength="120" value="${text('name')}" required></label>` : ''}
        <label for="account-email">E-posta adresi<input id="account-email" type="email" name="email" autocomplete="${registration ? 'email' : 'username'}" maxlength="254" value="${text('email')}" required></label>
        <label for="account-password">Parola<input id="account-password" type="password" name="password" autocomplete="${registration ? 'new-password' : 'current-password'}" maxlength="128" required${registration ? ' minlength="12" aria-describedby="parola-yardim"' : ''}></label>
        ${registration ? '<small id="parola-yardim">12–128 karakter kullan.</small>' : `<a class="account-forgot-link" href="/hesabim/sifremi-unuttum${resumeCheckout ? '?devam=odeme' : ''}">Şifremi unuttum</a>`}
        <button class="checkout-primary" type="submit">${title} ${icon('arrow')}</button>
      </form>
    </section>
    <div class="account-photo">
      <img src="/storefront/kaya-court-editorial.jpg" alt="" width="1672" height="941">
      <a href="/ayakkabilar">Ayakkabıları keşfet ${icon('arrow')}</a>
    </div>
  </div>`;
}

function passwordCard({user,csrf,passwordChange={}}) {
  if (user.has_password===undefined) return '';
  const {error,saved}=passwordChange;
  const feedback=error ? `<p class="account-feedback" role="alert">${e(error)}</p>` : saved
    ? '<p class="account-feedback account-success" role="status">Şifren güncellendi. Diğer oturumlar kapatıldı.</p>' : '';
  return `<section class="checkout-block" id="sifre-degistir" tabindex="-1" aria-labelledby="account-password-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('edit')}</span><h2 id="account-password-title">Şifre değiştir</h2></header>
    ${user.has_password ? `<form class="checkout-block-body account-fields" method="post" action="/hesabim/profil/sifre#sifre-degistir">${csrf}
      ${feedback}
      <label for="account-current-password">Mevcut şifre<input id="account-current-password" type="password" name="current_password" autocomplete="current-password" maxlength="128" required></label>
      <label for="account-new-password">Yeni şifre<input id="account-new-password" type="password" name="password" autocomplete="new-password" minlength="12" maxlength="128" aria-describedby="account-new-password-help" required></label>
      <small id="account-new-password-help">12–128 karakter kullan.</small>
      <label for="account-repeat-password">Yeni şifre tekrar<input id="account-repeat-password" type="password" name="password_confirmation" autocomplete="new-password" minlength="12" maxlength="128" required></label>
      <button class="checkout-primary" type="submit">Şifreyi güncelle</button>
    </form>` : `<div class="checkout-block-body account-fields">${feedback || '<p>Bu hesaba Google ile giriş yapıyorsun. Şifreni Google hesabından yönetebilirsin.</p>'}</div>`}
  </section>`;
}

function profile({user,csrf,alert,saved,googleStatus,googleAvailable,verification,passwordChange,emailChange,twoStep}) {
  const googleConnected = user.google_connected;
  return `<section class="checkout-block" aria-labelledby="account-profile-title">
        <header class="checkout-block-heading"><span class="checkout-icon">${icon('account')}</span><h2 id="account-profile-title">Profil bilgileri</h2></header>
        <form class="checkout-block-body account-fields" method="post" action="/hesabim/profil">${csrf}
          ${alert}${saved ? '<p class="account-feedback account-success" role="status">Profilin güncellendi.</p>' : ''}
          <label for="account-profile-name">Ad soyad<input id="account-profile-name" name="name" autocomplete="name" required maxlength="120" value="${e(user.name)}"></label>
          <div class="account-email"><span>E-posta adresi</span><strong>${e(user.email)}</strong></div>
          <button class="checkout-primary" type="submit">Değişiklikleri kaydet</button>
        </form>
      </section>
      ${emailChangeCard({user,csrf,emailChange})}
      ${passwordCard({user,csrf,passwordChange})}
      ${emailOtpCard({user,csrf,twoStep})}
      ${emailVerificationCard({user,csrf,verification})}
      ${googleConnected || (user.role === 'customer' && googleAvailable) ? `<section class="checkout-block" aria-labelledby="account-signin-title">
        <header class="checkout-block-heading"><span class="checkout-icon">${icon('check')}</span><h2 id="account-signin-title">Giriş yöntemleri</h2></header>
        <div class="checkout-block-body account-method">
          ${googleConnected ? `<p class="account-connected"${googleStatus === 'baglandi' ? ' role="status"' : ''}>${icon('check')} Google hesabı bağlı</p>` : googleButton(csrf,'Google hesabını bağla',googleAvailable)}
        </div>
      </section>` : ''}`;
}

function accountPage(req,res,{status=200,error='',values={},active='giris',saved=false,googleStatus,verification,passwordChange,emailChange,twoStep} = {}) {
  const user = req.user;
  const csrf = `<input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">`;
  const message = error || messages.get(googleStatus);
  const alert = message ? `<p class="account-feedback" role="alert">${e(message)}</p>` : '';
  const options = {csrf,alert,googleAvailable:res.locals.googleAvailable};
  if (user) return accountFrame(req,res,{title:'Profil ve giriş',section:'profile',status,head:verificationStyle,
    body:profile({...options,user,saved,googleStatus,verification,passwordChange,emailChange,twoStep})});
  const body = `<section class="wrap checkout-page account-page">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span><span aria-current="page">Hesabım</span></nav>
    <header class="checkout-page-heading"><h1>Hesabım</h1></header>
    ${formPanel({...options,active,values,resumeCheckout:req.body?.devam === 'odeme' || req.query.devam === 'odeme'})}
  </section>`;
  return res.status(status).set('Cache-Control','private, no-store').send(page({title:'Hesabım',body,user,path:'/hesabim',noindex:true,
    bodyClass:'shop-checkout-page',head:style}));
}

function forbidden(req,res,message) {
  const body = `<section class="wrap checkout-page account-page"><section class="checkout-block checkout-status-card">
    <h1>İşlem tamamlanamadı</h1><p role="alert">${e(message)}</p><a class="checkout-primary" href="/hesabim">Hesabıma dön ${icon('arrow')}</a>
  </section></section>`;
  return res.status(403).send(page({title:'İşlem tamamlanamadı',body,user:req.user,noindex:true,bodyClass:'shop-checkout-page',head:style}));
}

module.exports = {accountPage,forbidden};
