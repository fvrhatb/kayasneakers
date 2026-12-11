'use strict';

const {page,escapeHtml:e,icon}=require('./view');
const {verificationStyle}=require('./email-verification-view');

const challengePath='/hesabim/iki-adimli';
const profilePath='/hesabim/profil#iki-adimli-dogrulama';
const styles='<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/checkout-page.css?v=3"><link rel="stylesheet" href="/account-page.css?v=4">';
const savedMessages={enabled:'İki adımlı doğrulama açıldı.',disabled:'İki adımlı doğrulama kapatıldı.'};

function emailOtpCard({user,csrf,twoStep={}}) {
  if (user.email_otp_enabled===undefined) return '';
  const {available=false,error,saved}=twoStep;
  const enabled=Boolean(user.email_otp_enabled);
  const feedback=error ? `<p class="account-feedback" role="alert">${e(error)}</p>` : Object.hasOwn(savedMessages,saved)
    ? `<p class="account-feedback account-success" role="status">${savedMessages[saved]}</p>` : '';
  let action;
  if (!user.email_verified) {
    action='<p>Bu ayarı kullanabilmek için önce e-posta adresini doğrula.</p><a class="email-verification-link" href="/hesabim/profil#eposta-dogrulama">E-posta adresini doğrula</a>';
  } else if (!available) {
    action='<p>Doğrulama kodu şu anda gönderilemiyor. Biraz sonra yeniden dene.</p>';
  } else {
    action=`<form class="account-fields" method="post" action="${challengePath}/ayar">${csrf}
      <input type="hidden" name="action" value="${enabled?'disable':'enable'}">
      <button class="checkout-primary" type="submit">İki adımlı doğrulamayı ${enabled?'kapat':'aç'} ${icon('arrow')}</button>
    </form>`;
  }
  return `<section class="checkout-block" id="iki-adimli-dogrulama" tabindex="-1" aria-labelledby="account-otp-title">
    <header class="checkout-block-heading"><span class="checkout-icon">${icon(enabled?'check':'account')}</span><h2 id="account-otp-title">İki adımlı doğrulama</h2></header>
    <div class="checkout-block-body account-fields email-verification-content">
      ${feedback}
      <p${enabled?' class="account-connected"':''}><strong>${enabled?'Açık':'Kapalı'}</strong></p>
      <p>${enabled?'Hesaba girişte e-postana tek kullanımlık kod gönderilir.':'Açtığında girişini e-postana gelen tek kullanımlık kodla tamamlarsın.'}</p>
      ${action}
    </div>
  </section>`;
}

function challengeForm({csrf,error,previewCode,mailStatus,purpose,resumeCheckout}) {
  const queued=mailStatus==='queued';
  const preview=typeof previewCode==='string' && /^[0-9]{6}$/.test(previewCode) && mailStatus==='previewed';
  const submit={login:'Doğrula ve giriş yap',enable:'Doğrula ve aç',disable:'Doğrula ve kapat'}[purpose];
  const path=challengePath+(purpose==='login' && resumeCheckout?'?devam=odeme':'');
  return `${queued?'<p role="status">Kod gönderim sırasına alındı. E-posta geldikten sonra kodu gir.</p>':''}
    ${preview?`<p class="account-feedback"><span>Yerel test kodu</span> <strong>${e(previewCode)}</strong></p>`:''}
    <form class="account-fields email-verification-form" method="post" action="${path}">
      <input type="hidden" name="_csrf" value="${e(csrf)}">
      <div class="email-verification-code">
        <label for="email-otp-code">Doğrulama kodu</label>
        <input id="email-otp-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code"
          pattern="[0-9]{6}" minlength="6" maxlength="6" required aria-describedby="email-otp-help${error?' email-otp-error':''}"${error?' aria-invalid="true"':''}>
        <small id="email-otp-help">E-postadaki 6 haneli kodu gir. Gelen kutunda bulamazsan istenmeyen postaları kontrol et.</small>
      </div>
      <button class="checkout-primary" type="submit">${submit} ${icon('arrow')}</button>
    </form>
    ${queued||mailStatus==='previewed'?`<a class="email-verification-link" href="${path}">Gönderim durumunu yenile</a>`:''}`;
}

function emailOtpPage(req,res,{status=200,purpose='login',error='',expired=false,previewCode,mailStatus,resumeCheckout=false}={}) {
  const setting=purpose==='enable'||purpose==='disable';
  const title=purpose==='enable' ? 'İki adımlı doğrulamayı aç' : purpose==='disable' ? 'İki adımlı doğrulamayı kapat' : 'Girişini doğrula';
  const backPath=setting ? profilePath : '/hesabim'+(resumeCheckout?'?devam=odeme':'');
  const backLabel=setting ? 'Profiline dön' : 'Giriş ekranına dön';
  const unavailable=expired||mailStatus==='failed';
  const message=error || (expired ? 'Kodun süresi doldu. Yeni bir kod iste.' : mailStatus==='failed' ? 'Kod gönderilemedi. Yeni bir kod iste.' : '');
  const body=`<section class="wrap checkout-page account-page email-verification-page">
    <nav class="checkout-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span><a href="/hesabim">Hesabım</a><span aria-hidden="true">/</span><span aria-current="page">İki adımlı doğrulama</span></nav>
    <section class="checkout-block checkout-status-card email-verification-card" aria-labelledby="email-otp-title">
      <span class="checkout-icon">${icon(unavailable?'alert':'invoice')}</span>
      <h1 id="email-otp-title">${title}</h1>
      ${message?`<p class="account-feedback" id="email-otp-error" role="alert">${e(message)}</p>`:''}
      ${unavailable?'':challengeForm({csrf:res.locals.csrfToken,error,previewCode,mailStatus,resumeCheckout,purpose:setting?purpose:'login'})}
      <a class="${unavailable?'checkout-primary':'email-verification-link'}" href="${backPath}">${backLabel} ${icon('arrow')}</a>
    </section>
  </section>`;
  return res.status(status).set('Cache-Control','private, no-store').set('Referrer-Policy','same-origin')
    .send(page({title,body,user:req.user,path:challengePath,noindex:true,bodyClass:'shop-checkout-page',head:styles+verificationStyle}));
}

module.exports={emailOtpCard,emailOtpPage};
