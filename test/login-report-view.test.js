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

test('giriş bildirimini onaylama formu misafire görünür ve kodu elle kabul eder',()=>{
  const {loginReportPage}=require('../src/login-report-view');
  const view=loginReportPage({user:null},response());
  assert.equal(view.code,200);
  assert.equal(view.headers['Cache-Control'],'private, no-store');
  assert.equal(view.headers['Referrer-Policy'],'same-origin');
  assert.match(view.html,/name="robots" content="noindex, nofollow"/);
  assert.match(view.html,/method="post" action="\/hesabim\/giris-bildirimi"/);
  assert.match(view.html,/name="_csrf" value="csrf-value"/);
  assert.match(view.html,/data-verification-code/);
  assert.match(view.html,/name="token" type="text"/);
  assert.match(view.html,/Oturumu kapat ve devam et/);
  assert.match(view.html,/src="\/email-verification.js"/);
});

test('geçersiz giriş bildirimi aktif oturumlara ve şifre sıfırlamaya yön verir',()=>{
  const {loginReportPage}=require('../src/login-report-view');
  const view=loginReportPage({user:null},response(),{status:422,invalid:true});
  assert.equal(view.code,422);
  assert.match(view.html,/Bu bağlantı kullanılamıyor/);
  assert.match(view.html,/href="\/hesabim\/oturumlar"/);
  assert.match(view.html,/href="\/hesabim\/sifremi-unuttum"/);
  assert.doesNotMatch(view.html,/name="token"|data-verification-code|src="\/email-verification.js"/);
});

test('Google hesabı için güvenlik adımı Google ayarlarını açar',()=>{
  const {passwordResetPage}=require('../src/password-reset-view');
  const view=passwordResetPage({user:null},response(),{security:'google'});
  assert.match(view.html,/href="https:\/\/myaccount\.google\.com\/security"/);
  assert.doesNotMatch(view.html,/name="email"/);
});
