'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {adminCustomersPage,adminCustomerPage,customerDetailUrl} = require('../src/admin-customers-view');
const req = {user:{id:1,name:'Mağaza sahibi',role:'owner'}};
const filters = {q:'Ece & Kaya',page:2};
const customer = {id:8,name:'Ece <Kaya>',email:'ece@example.test',created_epoch:Date.UTC(2026,11,9,21,5)/1000,email_verified:1};
const orderRef = 'a'.repeat(32);
const pages = {orders:2,returns:1,notes:2};
const data = {customer,orders:[{reference:orderRef,total:'749.90',currency:'TRY',payment_status:'paid',fulfillment_status:'preparing',created_epoch:customer.created_epoch}],
  returns:[{id:7,order_reference:orderRef,kind:'exchange',status:'requested',product_name:'Kaya <Classic>',quantity:1,created_epoch:customer.created_epoch}],
  notes:[{id:'2',version:3,body:'İlk satır\n<script>İkinci satır</script>',author_name:'Mağaza sahibi',created_epoch:customer.created_epoch}],
  more:{orders:true,returns:true,notes:false}};

function response() {
  return {locals:{csrfToken:'csrf-test'},headers:{},status(code) {this.code=code;return this;},
    set(name,value) {this.headers[name]=value;return this;},send(html) {this.html=html;return this;}};
}

test('müşteri arama sayfası aramayı, sayfalamayı ve detay bağlantısını korur',()=>{
  const result = adminCustomersPage(req,response(),{rows:[customer],filters,more:true});
  assert.equal(result.headers['Cache-Control'],'private, no-store');
  assert.match(result.html,/name="robots" content="noindex, nofollow"/);
  assert.match(result.html,/Müşteri ara/);
  assert.match(result.html,/value="Ece &amp; Kaya"/);
  assert.match(result.html,/\/yonetim\/musteriler\/8\?q=Ece\+%26\+Kaya&amp;sayfa=2/);
  assert.match(result.html,/sayfa=3/);
  assert.match(result.html,/Ece &lt;Kaya&gt;/);
  const empty = adminCustomersPage(req,response(),{rows:[],filters,more:false});
  assert.match(empty.html,/Aramana uyan müşteri bulunamadı/);
});

test('müşteri detayı kayıtları bir araya getirir, notu güvenli ve erişilebilir formda gösterir',()=>{
  const result = adminCustomerPage(req,response(),{data,filters,pages,requestKey:'b'.repeat(32),status:422,error:'Not boş olamaz.',draft:'<script>'});
  assert.equal(result.code,422);
  assert.match(result.html,new RegExp('/yonetim/siparisler/'+orderRef));
  assert.match(result.html,/\/yonetim\/iadeler\/7/);
  assert.match(result.html,/Numara değişimi/);
  assert.match(result.html,/Kaya &lt;Classic&gt;/);
  assert.match(result.html,/İlk satır\n&lt;script&gt;İkinci satır&lt;\/script&gt;/);
  assert.match(result.html,/notlar=2[^"#]*#destek-notlari/);
  assert.match(result.html,/siparis=3&amp;notlar=2#siparis-gecmisi/);
  assert.match(result.html,/name="_csrf" value="csrf-test"/);
  assert.match(result.html,/name="request_key" value="b{32}"/);
  assert.match(result.html,/name="note"[^>]+maxlength="1000"/);
  assert.match(result.html,/role="alert"[^>]*>Not boş olamaz\./);
  assert.doesNotMatch(result.html,/<script>İkinci satır|<textarea[^>]*><script>/);
});

test('destek notu işlemleri filtreleri ve notun kimliğini korur',()=>{
  const standard = {data,filters,pages,requestKey:'b'.repeat(32)};
  const index = adminCustomerPage(req,response(),standard);
  assert.match(index.html,/\/notlar\/2\/duzenle\?q=Ece\+%26\+Kaya&amp;sayfa=2&amp;siparis=2&amp;notlar=2#destek-notlari/);
  assert.match(index.html,/\/notlar\/2\/sil\?q=Ece\+%26\+Kaya&amp;sayfa=2&amp;siparis=2&amp;notlar=2#destek-notlari/);
  const updated = adminCustomerPage(req,response(),{...standard,result:'edited'});
  assert.match(updated.html,/role="status">Destek notu güncellendi\./);
  const removed = adminCustomerPage(req,response(),{...standard,result:'deleted'});
  assert.match(removed.html,/role="status">Destek notu silindi\./);
  assert.match(customerDetailUrl(8,filters,pages,{result:'deleted',section:'destek-notlari'}),/&notSonuc=deleted#destek-notlari$/);
});

test('düzenleme ve silme yalnız uygun onay formlarını gösterir',()=>{
  const standard = {data,filters,pages,requestKey:'b'.repeat(32)};
  const [note] = data.notes;
  const editing = adminCustomerPage(req,response(),{...standard,noteOperation:{mode:'edit',note,draft:'Yeni <b>not</b>',error:'Notu kontrol et.'}});
  assert.match(editing.html,/method="post" action="[^" ]+\/notlar\/2\/duzenle\?/);
  assert.match(editing.html,/name="version" value="3"/);
  assert.match(editing.html,/name="_csrf" value="csrf-test"/);
  assert.match(editing.html,/name="note"[^>]*>Yeni &lt;b&gt;not&lt;\/b&gt;<\/textarea>/);
  assert.match(editing.html,/role="alert"[^>]*>Notu kontrol et\./);
  assert.match(editing.html,/>Notu kaydet<\/button>/);
  assert.doesNotMatch(editing.html,/name="confirm"/);
  const confirming = adminCustomerPage(req,response(),{...standard,noteOperation:{mode:'delete',note}});
  assert.match(confirming.html,/method="post" action="[^" ]+\/notlar\/2\/sil\?/);
  assert.match(confirming.html,/name="version" value="3"/);
  assert.match(confirming.html,/name="_csrf" value="csrf-test"/);
  assert.match(confirming.html,/name="confirm" value="1">Notu sil<\/button>/);
  assert.match(confirming.html,/href="\/yonetim\/musteriler\/8\?[^" ]+#destek-notlari">Vazgeç<\/a>/);
  assert.match(confirming.html,/İlk satır\n&lt;script&gt;İkinci satır&lt;\/script&gt;/);
  assert.doesNotMatch(confirming.html,/<textarea|<script>İkinci satır/);
});
