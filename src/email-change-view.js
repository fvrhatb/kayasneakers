'use strict';

const { page, escapeHtml: e, icon } = require('./view');
const { verificationStyle } = require('./email-verification-view');

const profilePath = '/hesabim/profil#eposta-degistir';
const requestPath = '/hesabim/profil/eposta#eposta-degistir';
const confirmPath = '/hesabim/eposta-degistir/onay';
const statuses = {
  queued:'Doğrulama e-postası gönderim sırasında.',
  sent:'Doğrulama bağlantısı gönderildi. Yeni adresinin gelen kutusunu kontrol et.',
  previewed:'Doğrulama e-postası yerel önizlemeye hazır.',
  failed:'E-posta gönderilemedi. Doğrulama bağlantısını tekrar isteyebilirsin.'
};

function pendingChange(pending) {
  if (!pending || !statuses[pending.status]) return '';
  const {email,status,previewUrl}=pending;
  const localLink=status==='previewed' && typeof previewUrl==='string' &&
    /^\/hesabim\/eposta-degistir\/onay#[a-f0-9]{64}$/.test(previewUrl)
    ? `<a class="email-verification-link" href="${e(previewUrl)}">Yerel e-posta değişikliği bağlantısını aç ${icon('arrow')}</a>` : '';
  return `<div class="account-email"><span>Doğrulanacak adres</span><strong>${e(email)}</strong></div>
    <p role="status">${statuses[status]}</p>${localLink}`;
}

function emailChangeCard({user,csrf,emailChange={}}) {
  if (user.has_password===undefined) return '';
  const {error,saved,email='',pending,enabled=true}=emailChange;
  const feedback=error ? `<p class="account-feedback" role="alert">${e(error)}</p>` : saved
    ? '<p class="account-feedback account-success" role="status">E-posta adresin güncellendi.</p>' : '';
  const content=!user.has_password ? `${feedback || '<p>Kaya Sneakers hesabında e-posta değiştirmek için mevcut şifren gerekir.</p>'}`
    : user.email_otp_enabled ? `${feedback || '<p>E-posta değiştirmek için önce iki adımlı doğrulamayı mevcut e-posta koduyla kapat.</p>'}
      <a class="email-verification-link" href="/hesabim/profil#iki-adimli-dogrulama">İki adımlı doğrulamayı yönet</a>`
    : `${feedback}${pendingChange(pending)}${enabled ? `<p>Yeni adresine gönderilen bağlantıyı onaylayınca hesap e-posta adresin değişir.</p>
      <form class="account-fields" method="post" action="${requestPath}">${csrf}
        <label for="account-new-email">Yeni e-posta adresi<input id="account-new-email" type="email" name="email" autocomplete="email" maxlength="254" value="${e(email)}" required></label>
        <label for="account-email-current-password">Mevcut şifre<input id="account-email-current-password" type="password" name="current_password" autocomplete="current-password" maxlength="128" required></label>
        <button class="checkout-primary" type="submit">Doğrulama bağlantısı gönder</button>
      </form>` : '<p>E-posta değişikliği şu anda kullanılamıyor.</p>'}`;
  return `<section class="checkout-block" id="eposta-degistir" tabindex="-1" aria-labelledby="account-email-change-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon('edit')}</span><h2 id="account-email-change-title">E-posta değiştir</h2></header>
    <div class="checkout-block-body account-fields email-verification-content">${content}</div>
  </section>`;
}

function emailChangePage(req,res,{stage='confirm',status=200,error=''}={}) {
  const guest=!req.user;
  const invalid=stage==='invalid';
  const verified=stage==='verified';
  const title=verified ? 'E-posta adresin güncellendi' : invalid ? 'Bağlantı kullanılamıyor' : 'E-posta değişikliğini onayla';
  const csrf=`<input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">`;
  const content=guest ? `<p>E-posta değişikliğini istediğin Kaya hesabına giriş yap ve e-postadaki bağlantıyı tekrar aç.</p>
      <a class="checkout-primary" href="/hesabim">Giriş yap ${icon('arrow')}</a>`
    : invalid || verified ? `${invalid && !error ? '<p>Bağlantının süresi dolmuş veya bağlantı daha önce kullanılmış olabilir.</p>' : ''}
      <a class="checkout-primary" href="${profilePath}">${invalid?'Yeni bağlantı iste':'Profilime dön'} ${icon('arrow')}</a>`
    : `<p>Onayladığında, giriş ve bildirimler için yeni e-posta adresin kullanılacak.</p>
      <form class="account-fields email-verification-form" method="post" action="${confirmPath}">${csrf}
        <div class="email-verification-code" data-verification-code>
          <label for="email-change-token">Doğrulama kodu</label>
          <input id="email-change-token" name="token" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="64"
            pattern="[0-9a-f]{64}" aria-describedby="email-change-code-help" required>
          <small id="email-change-code-help">Bağlantıda # işaretinden sonraki kodu yapıştır.</small>
        </div>
        <button class="checkout-primary" type="submit">E-posta değişikliğini onayla ${icon('arrow')}</button>
      </form>
      <a class="email-verification-link" href="${profilePath}">Profilime dön ${icon('arrow')}</a>`;
  const body=`<section class="wrap checkout-page account-page email-verification-page">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span><a href="/hesabim">Hesabım</a><span aria-hidden="true">/</span><span aria-current="page">E-posta değişikliği</span></nav>
    <section class="checkout-block checkout-status-card email-verification-card">
      <span class="checkout-icon">${icon(verified?'check':invalid?'alert':'invoice')}</span><h1>${title}</h1>
      ${error ? `<p class="account-feedback" role="alert">${e(error)}</p>` : ''}
      ${content}
    </section>
  </section>`;
  const styles='<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/account-page.css?v=4">';
  const script=guest || invalid || verified ? '' : '<script src="/email-verification.js" defer></script>';
  return res.status(status).set('Cache-Control','private, no-store').set('Referrer-Policy','same-origin')
    .send(page({title,body,user:req.user,path:confirmPath,noindex:true,bodyClass:'shop-checkout-page',head:styles+verificationStyle+script}));
}

module.exports = {emailChangePage,emailChangeCard};
