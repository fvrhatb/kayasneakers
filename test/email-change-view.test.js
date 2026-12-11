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

const user={id:1,name:'Kaya Müşterisi',email:'onceki@example.test',role:'customer',has_password:1};

test('profil mevcut şifreyi ister ve yeni adresin onay durumunu gösterir',()=>{
  const {accountPage}=require('../src/auth-view');
  const req={user,query:{}};
  const previewUrl='/hesabim/eposta-degistir/onay#'+'a'.repeat(64);
  const member=accountPage(req,response(),{emailChange:{pending:{email:'yeni@example.test',status:'previewed',previewUrl}}});
  assert.match(member.html,/id="eposta-degistir"/);
  assert.match(member.html,/action="\/hesabim\/profil\/eposta#eposta-degistir"/);
  assert.match(member.html,/name="email" autocomplete="email"/);
  assert.match(member.html,/name="current_password" autocomplete="current-password"/);
  assert.match(member.html,/yeni@example\.test/);
  assert.ok(member.html.includes('href="'+previewUrl+'"'));
  const googleOnly=accountPage({...req,user:{...user,has_password:0,google_connected:1}},response());
  assert.match(googleOnly.html,/e-posta değiştirmek için mevcut şifren gerekir/);
  assert.doesNotMatch(googleOnly.html,/hesabim\/profil\/eposta#eposta-degistir/);
});

test('açık onay yalnızca üyeye sunulur ve el ile kod girişini destekler',()=>{
  const {emailChangePage}=require('../src/email-change-view');
  const guest=emailChangePage({user:null},response());
  assert.match(guest.html,/href="\/hesabim"[^>]*>Giriş yap/);
  assert.doesNotMatch(guest.html,/name="token"/);
  const confirm=emailChangePage({user},response());
  assert.match(confirm.html,/method="post" action="\/hesabim\/eposta-degistir\/onay"/);
  assert.match(confirm.html,/name="_csrf" value="csrf-value"/);
  assert.match(confirm.html,/name="token" type="text"/);
  assert.match(confirm.html,/data-verification-code/);
  assert.match(confirm.html,/src="\/email-verification.js"/);
  assert.equal(confirm.headers['Referrer-Policy'],'same-origin');
  assert.equal(confirm.headers['Cache-Control'],'private, no-store');
  assert.match(confirm.html,/name="robots" content="noindex, nofollow"/);
  const invalid=emailChangePage({user},response(),{stage:'invalid',status:422,error:'Bu bağlantının süresi doldu.'});
  assert.equal(invalid.code,422);
  assert.match(invalid.html,/role="alert">Bu bağlantının süresi doldu\./);
  assert.match(invalid.html,/href="\/hesabim\/profil#eposta-degistir"/);
  assert.doesNotMatch(invalid.html,/name="token"/);
});
