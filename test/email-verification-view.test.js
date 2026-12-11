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

const user={id:1,name:'Kaya Müşterisi',email:'kaya@example.test',role:'customer',email_verified:0};

test('e-posta doğrulama sayfası misafire giriş yolunu, üyeye açık onay formunu gösterir',()=>{
  const {verificationPage}=require('../src/email-verification-view');
  const guest=verificationPage({user:null},response());
  assert.match(guest.html,/href="\/hesabim"[^>]*>Giriş yap/);
  assert.doesNotMatch(guest.html,/name="token"/);

  const member=verificationPage({user},response());
  assert.match(member.html,/method="post" action="\/hesabim\/eposta-dogrula"/);
  assert.match(member.html,/for="email-verification-token"/);
  assert.match(member.html,/name="_csrf" value="csrf-value"/);
  assert.match(member.html,/name="robots" content="noindex, nofollow"/);
  assert.equal(member.headers['Referrer-Policy'],'same-origin');
  assert.equal(member.headers['Cache-Control'],'private, no-store');

  const verified=verificationPage({user},response(),{stage:'verified',returnPath:'/urun/model?stok-varyant=42#stok-bildirimi'});
  assert.match(verified.html,/href="\/urun\/model\?stok-varyant=42#stok-bildirimi"[^>]*>Ürüne dön/);
  assert.doesNotMatch(verified.html,/name="token"/);
});

test('profil doğrulamayı, yeniden gönderimi ve yalnızca verilen yerel önizleme bağlantısını gösterir',()=>{
  const {accountPage}=require('../src/auth-view');
  const req={user,query:{}};
  const pending=accountPage(req,response(),{verification:{status:'queued'}});
  assert.match(pending.html,/action="\/hesabim\/eposta-dogrula\/yeniden-gonder"/);
  assert.doesNotMatch(pending.html,/Yerel doğrulama bağlantısı/);

  const previewUrl='/hesabim/eposta-dogrula#'+'f'.repeat(64);
  const preview=accountPage(req,response(),{verification:{status:'previewed',previewUrl}});
  assert.ok(preview.html.includes('href="'+previewUrl+'"'));

  const verified=accountPage({...req,user:{...user,email_verified:1}},response());
  assert.match(verified.html,/E-posta adresin doğrulandı/);
  assert.doesNotMatch(verified.html,/yeniden-gonder/);
});
