'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { productDetail } = require('../src/product-detail');

const product = {slug:'gece-runner',name:'Gece Runner',price:'750.00',brand_name:'Kaya'};
const variants = [
  {id:11,color:'Krem',size_label:'42',stock:2},
  {id:12,color:'Siyah & turuncu',size_label:'42,5',stock:0},
  {id:13,color:'Krem',size_label:'43',stock:0}
];
const render = (rows, settings) => productDetail(product,rows,[],'test-token',false,settings);

test('guests can send a specific sold-out color and size without changing the shopping form',()=>{
  const html = render(variants,{signedIn:false});
  assert.match(html,/<summary[^>]*>[\s\S]*?Stoğa gelince haber ver/);
  const form = html.match(/<form[^>]*action="\/urun\/gece-runner\/stok-bildirimi"[\s\S]*?<\/form>/)?.[0];
  assert.ok(form);
  assert.match(form,/name="_csrf" value="test-token"/);
  assert.match(form,/<label for="stok-bildirimi-varyant">Renk ve numara<\/label>/);
  assert.match(form,/<select[^>]*name="variant_id"[^>]*required/);
  assert.match(form,/<option value="12"[^>]*>Siyah &amp; turuncu · 42,5 numara<\/option>/);
  assert.match(form,/<option value="13"[^>]*>Krem · 43 numara<\/option>/);
  assert.doesNotMatch(form,/<option value="11"/);
  assert.match(form,/name="action" value="subscribe">Giriş yap ve devam et/);
  assert.match(html,/<input type="radio" name="variant_id" value="12" disabled/);
  assert.match(html,/<input type="radio" name="variant_id" value="11" required/);
});

test('verified members retain the intended choice and may cancel an active notice after restock',()=>{
  const html = render(variants,{signedIn:true,emailVerified:true,subscribedIds:new Set([11,12]),selectedId:13,
    notice:{message:'Stok <güncellendi>.',error:false}});
  assert.match(html,/<details id="stok-bildirimi"[^>]* open>/);
  assert.match(html,/role="status">Stok &lt;güncellendi&gt;\./);
  assert.match(html,/<option value="13" selected>Krem · 43 numara<\/option>/);
  assert.doesNotMatch(html,/<option value="12"/);
  assert.match(html,/name="action" value="subscribe">Bildirim iste/);
  assert.match(html,/name="variant_id" value="11"[\s\S]*?name="action" value="cancel" aria-label="Krem · 42 numara için bildirimi iptal et"/);
  assert.match(html,/name="variant_id" value="12"[\s\S]*?name="action" value="cancel"/);
});

test('unverified members see the verification step with their chosen variant and can cancel a waiting request',()=>{
  const html = render(variants,{signedIn:true,emailVerified:false,selectedId:13,subscribedIds:new Set([12])});
  assert.match(html,/<option value="13" selected>Krem · 43 numara<\/option>/);
  assert.match(html,/Stok bildirimi isteyebilmek için önce e-posta adresini doğrula\./);
  assert.match(html,/name="action" value="subscribe">E-postamı doğrula/);
  assert.doesNotMatch(html,/name="action" value="subscribe">Bildirim iste/);
  assert.match(html,/<a href="\/hesabim\/profil#eposta-dogrulama">E-posta doğrulaması bekleniyor<\/a>/);
  assert.match(html,/name="variant_id" value="12"[\s\S]*?name="action" value="cancel"/);
});

test('an unavailable operation is announced even when there is no longer an alert choice',()=>{
  assert.doesNotMatch(render([variants[0]],{signedIn:true}),/id="stok-bildirimi"/);
  const html = render([variants[0]],{signedIn:true,selectedId:11,notice:{message:'Bu seçenek artık stokta.',error:true}});
  assert.match(html,/<details id="stok-bildirimi"[^>]* open>/);
  assert.match(html,/role="alert">Bu seçenek artık stokta\./);
  assert.doesNotMatch(html,/name="action" value="subscribe"/);
});
