'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

function response() {
  return {
    headers:{},locals:{csrfToken:'csrf-value'},
    set(name,value) { this.headers[name]=value; return this; },
    status(code) { this.code=code; return this; },
    send(html) { this.html=html; return this; }
  };
}

test('şifremi unuttum bağlantısı giriş ekranında görünür ve ödeme hedefini korur',()=>{
  const {accountPage}=require('../src/auth-view');
  const login=accountPage({user:null,query:{devam:'odeme'}},response());
  assert.match(login.html,/href="\/hesabim\/sifremi-unuttum\?devam=odeme">Şifremi unuttum/);
  const registration=accountPage({user:null,query:{}},response(),{active:'kayit'});
  assert.doesNotMatch(registration.html,/Şifremi unuttum/);
});

test('sıfırlama isteği ve onayı hesap durumunu veya gönderilen adresi açığa çıkarmaz',()=>{
  const {passwordResetPage}=require('../src/password-reset-view');
  const request={user:null};
  const view=passwordResetPage(request,response(),{email:'kaya@example.test',resumeCheckout:true});
  assert.match(view.html,/method="post" action="\/hesabim\/sifremi-unuttum"/);
  assert.match(view.html,/name="_csrf" value="csrf-value"/);
  assert.match(view.html,/for="password-reset-email"/);
  assert.match(view.html,/name="email"[^>]*autocomplete="email"/);
  assert.match(view.html,/name="devam" value="odeme"/);
  assert.equal(view.headers['Referrer-Policy'],'same-origin');
  assert.equal(view.headers['Cache-Control'],'private, no-store');
  assert.match(view.html,/name="robots" content="noindex, nofollow"/);

  const sent=passwordResetPage(request,response(),{stage:'sent',email:'kaya@example.test'});
  assert.match(sent.html,/gelen kutunu/i);
  assert.match(sent.html,/Bu adresle kayıtlı bir parola hesabı varsa/);
  assert.doesNotMatch(sent.html,/kaya@example\.test|name="email"/);
});

test('yeni parola ekranı kodla çalışır, geçerli kodu hatada saklar ve parolayı yeniden göstermez',()=>{
  const {passwordResetPage}=require('../src/password-reset-view');
  const request={user:null};
  const reset=passwordResetPage(request,response(),{stage:'reset'});
  assert.match(reset.html,/method="post" action="\/hesabim\/sifre-sifirla"/);
  assert.match(reset.html,/for="password-reset-token"/);
  assert.match(reset.html,/name="token" type="text"/);
  assert.match(reset.html,/name="password"[^>]+autocomplete="new-password"/);
  assert.match(reset.html,/name="password_confirmation"[^>]+autocomplete="new-password"/);
  assert.match(reset.html,/src="\/password-reset\.js"/);

  const token='a'.repeat(64);
  const failed=passwordResetPage(request,response(),{stage:'reset',status:422,error:'Parolalar eşleşmiyor.',token,password:'parola-example'});
  assert.equal(failed.code,422);
  assert.match(failed.html,/role="alert">Parolalar eşleşmiyor\./);
  assert.ok(failed.html.includes('type="hidden" name="token" value="'+token+'"'));
  assert.doesNotMatch(failed.html,/parola-example/);
  const invalid=passwordResetPage(request,response(),{stage:'invalid',token});
  assert.match(invalid.html,/href="\/hesabim\/sifremi-unuttum"/);
  assert.doesNotMatch(invalid.html,/name="token"/);
  const success=passwordResetPage(request,response(),{stage:'success'});
  assert.match(success.html,/Şifren güncellendi/);
  assert.match(success.html,/href="\/hesabim"[^>]*>Giriş yap/);
  const signedIn=passwordResetPage({user:{name:'Kaya',role:'customer'}},response(),{stage:'success'});
  assert.match(signedIn.html,/method="post" action="\/hesabim\/cikis"/);
  assert.match(signedIn.html,/Oturumu kapat ve giriş yap/);
});
