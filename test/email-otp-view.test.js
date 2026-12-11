'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');

function response() {
  return {
    headers:{},locals:{csrfToken:'csrf-value'},
    set(name,value) { this.headers[name]=value; return this; },
    status(code) { this.code=code; return this; },
    send(html) { this.html=html; return this; }
  };
}

test('iki adımlı doğrulama ayarı doğrulanmış adres ister ve iki işlemi ayrı gönderir',()=>{
  const {accountPage}=require('../src/auth-view');
  const profile=(user,options={})=>accountPage({query:{},user:{id:1,name:'Kaya Müşterisi',email:'kaya@example.test',...user}},
    response(),{twoStep:{available:true,...options}}).html;
  const disabled=profile({email_otp_enabled:0,email_verified:1});
  assert.match(disabled,/id="iki-adimli-dogrulama"/);
  assert.match(disabled,/name="action" value="enable"/);
  assert.match(disabled,/method="post" action="\/hesabim\/iki-adimli\/ayar"/);
  const enabled=profile({email_otp_enabled:1,email_verified:1},{saved:'enabled'});
  assert.match(enabled,/role="status">İki adımlı doğrulama açıldı\./);
  assert.match(enabled,/name="action" value="disable"/);
  const unverified=profile({email_otp_enabled:0,email_verified:0});
  assert.match(unverified,/href="\/hesabim\/profil#eposta-dogrulama"/);
  assert.doesNotMatch(unverified,/name="action" value="enable"/);
  const unavailable=profile({email_otp_enabled:1,email_verified:1},{available:false});
  assert.match(unavailable,/şu anda gönderilemiyor/);
  assert.doesNotMatch(unavailable,/name="action" value="disable"/);
});

test('e-posta kodu istemi altı basamak alır, sunucu hatalarını ve yerel önizlemeyi gösterir',()=>{
  const {emailOtpPage}=require('../src/email-otp-view');
  const view=emailOtpPage({user:null},response(),{mailStatus:'queued'});
  assert.equal(view.code,200);
  assert.equal(view.headers['Cache-Control'],'private, no-store');
  assert.match(view.html,/name="robots" content="noindex, nofollow"/);
  assert.match(view.html,/method="post" action="\/hesabim\/iki-adimli"/);
  assert.match(view.html,/name="_csrf" value="csrf-value"/);
  assert.match(view.html,/name="code"[^>]+inputmode="numeric"[^>]+autocomplete="one-time-code"[^>]+pattern="\[0-9\]\{6\}"/);
  assert.match(view.html,/Doğrula ve giriş yap/);
  const preview=emailOtpPage({user:null},response(),{mailStatus:'previewed',previewCode:'084207'});
  assert.match(preview.html,/Yerel test kodu[\s\S]*084207/);
  const sent=emailOtpPage({user:null},response(),{mailStatus:'sent',previewCode:'084207'});
  assert.doesNotMatch(sent.html,/Yerel test kodu|084207/);
  const unsafe=emailOtpPage({user:null},response(),{mailStatus:'previewed',previewCode:'<img src=x>'});
  assert.doesNotMatch(unsafe.html,/<img src=x>/);
  const fieldError=emailOtpPage({user:null},response(),{status:422,error:'Kod geçersiz.'});
  assert.match(fieldError.html,/role="alert">Kod geçersiz\./);
  assert.match(fieldError.html,/aria-invalid="true"/);
  const expired=emailOtpPage({user:null},response(),{expired:true,resumeCheckout:true,previewCode:'084207'});
  assert.doesNotMatch(expired.html,/name="code"|084207/);
  assert.match(expired.html,/href="\/hesabim\?devam=odeme"/);
  const setting=emailOtpPage({user:null},response(),{purpose:'disable',mailStatus:'failed'});
  assert.match(setting.html,/href="\/hesabim\/profil#iki-adimli-dogrulama"/);
  assert.doesNotMatch(setting.html,/name="code"/);
});
