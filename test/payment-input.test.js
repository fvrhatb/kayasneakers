'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const service = require('../src/payment-service');
const { cancelReservation } = require('../src/cart-service');
const details = {email:'buyer@example.com',shippingAddress:'Örnek Mahalle No 1',
  billingAddress:'Örnek Mahalle No 1',expectedTotal:'29.90',expiresAt:'2026-12-08T10:00:00.123456Z'};

test('checkout rejects a guest or an invalid account identifier before database access', async () => {
  for (const ownerKey of ['g:'+'1'.repeat(64), null, ['u:1'], 'u:0', 'u:01', 'u:4294967296', 'u:10000000000']) {
    await assert.rejects(service.startPayment(null,ownerKey,details),{status:401});
  }
});

test('checkout rejects malformed price, reservation, address and email before database access', async () => {
  for (const change of [{expectedTotal:'2.999'},{expectedTotal:'1e2'},{expiresAt:'2026-12-08'},
    {expiresAt:'2026-02-30T00:00:00.123456Z'},
    {shippingAddress:' '},{email:'buyer'}]) {
    await assert.rejects(service.startPayment(null,'u:1',{...details,...change}),{status:422});
  }
  await assert.rejects(service.startPayment(null,'u:4294967295',{...details,email:''}),{status:422});
});

async function listen(t, app) {
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('a valid guest form requires sign-in for checkout, address writes and reserving stock', async t => {
  const { createApp } = require('../src/app');
  const url = await listen(t,createApp({pool:{},config:{production:false,siteUrl:'http://localhost'}}));
  const formToken = '1'.repeat(64);
  const statusPath = '/odeme/durum/'+'2'.repeat(32);
  const routes = [['GET','/odeme'], ['POST','/odeme'], ['POST','/odeme/adresler'],
    ['POST','/odeme/adresler/kaldir'], ['POST',statusPath+'/devam'], ['POST','/sepet/rezerve']];
  const headers = {cookie:'kaya-form='+formToken};
  for (const [method,path] of routes) {
    const body = method === 'GET' ? undefined : new URLSearchParams({_csrf:formToken});
    const response = await fetch(url+path,{method,body,headers,redirect:'manual'});
    assert.equal(response.status,303,path);
    assert.equal(response.headers.get('location'),'/hesabim?devam=odeme',path);
    assert.match(response.headers.get('cache-control'),/private, no-store/);
  }
});

test('a populated guest cart offers checkout sign-in and keeps its item controls', async t => {
  const { createApp } = require('../src/app');
  const item = {variant_id:1,quantity:1,name:'Deneme',slug:'deneme',price:'29.90',status:'published',
    brand_name:'Kaya',image_url:null,color:'Krem',size_label:'42',stock:2,until_at:null};
  const pool = {
    execute:async sql => {
      assert.match(sql,/FROM carts c JOIN cart_items/);
      return [[item]];
    },
    getConnection:async () => ({
      query:async()=>{},beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},
      execute:async sql=>{
        assert.match(sql,/FROM (?:shipping_settings|coupons|carts c JOIN payment_attempts)/);
        return [[]];
      }
    })
  };
  const url = await listen(t,createApp({pool,config:{production:false,siteUrl:'http://localhost'}}));
  const headers = {cookie:'kaya-cart='+'1'.repeat(64)};
  const response = await fetch(url+'/sepet?stok=kontrol',{headers});
  assert.equal(response.status,200);
  const html = await response.text();
  assert.match(html,/role="status">Ödemeye geçmek için sepetinizdeki ürünleri ve stok durumunu kontrol edin/);
  assert.match(html,/<a[^>]+href="\/hesabim\?devam=odeme">Giriş yap ve ödemeye geç/);
  assert.match(html,/action="\/sepet\/guncelle"/);
  assert.match(html,/action="\/sepet\/kaldir"/);
  assert.doesNotMatch(html,/action="\/sepet\/rezerve"/);

  item.until_at = '2026-12-08T10:00:00.123456Z';
  const legacyCart = await (await fetch(url+'/sepet',{headers})).text();
  assert.match(legacyCart,/<a[^>]+href="\/hesabim\?devam=odeme">Giriş yap ve ödemeye geç/);
  assert.match(legacyCart,/action="\/sepet\/iptal"/);
});

test('a legacy guest can view a pending payment with the original cart but cannot resume', async t => {
  const express = require('express');
  const { createHash } = require('node:crypto');
  const { createCheckout } = require('../src/checkout');
  const token = '1'.repeat(64);
  const owner = 'g:'+createHash('sha256').update(token).digest('hex');
  const reference = '2'.repeat(32);
  const attempt = {reference,status:'pending',within_hold:1,expires_at:'2026-12-08T10:00:00.123456Z',
    total:'29.90',shipping_fee:'0.00',currency:'TRY',order_id:null};
  const pool = {execute:async (sql,params) => {
    if (sql.includes('FROM payment_attempts')) return [params[0] === owner && params[1] === reference ? [attempt] : []];
    if (sql.includes('FROM payment_items')) return [[]];
    throw new Error('Unexpected database query');
  }};
  const app = express();
  app.use(createCheckout({pool,config:{production:false},gateway:{mode:'provider'}}));
  const url = await listen(t,app);
  const path = '/odeme/durum/'+reference;
  assert.equal((await fetch(url+path)).status,404);
  const status = await fetch(url+path,{headers:{cookie:'kaya-cart='+token}});
  assert.equal(status.status,200);
  const html = await status.text();
  assert.match(html,/Ödeme onayı bekleniyor/);
  assert.doesNotMatch(html,/\/devam|Ödeme ekranını yeniden aç/);
});

test('cannot cancel a hold using an invalid calendar date', async () => {
  await assert.rejects(cancelReservation(null,'g:'+'1'.repeat(64),'2026-13-31T00:00:00.123456Z'),{status:422});
});

test('test ödeme durumu yöneticiyi onaya yönlendirir ve müşteriye onayı kimin vereceğini açıklar',()=>{
  const {paymentStatusPage}=require('../src/payment-status-page');
  const reference='9'.repeat(32);
  const path='/yonetim/odeme-incelemeleri/'+reference+'?durum=pending';
  const state={reference,status:'pending',within_hold:0,total:'30.00',currency:'TRY',shipping_fee:'0.00'};
  function render(localApprovalPath) {
    let html;
    const res={locals:{},status(){return this;},set(){return this;},send(value){html=value;}};
    paymentStatusPage({req:{},res,attempt:state,items:[],here:'/odeme/durum/'+reference,testPayment:true,amount:value=>value,localApprovalPath});
    return html;
  }
  assert.doesNotMatch(render(),/Test ödeme onayını aç/);
  const owner=render(path);
  assert.match(owner,/Mağaza yöneticisi test ödemesinin sonucunu kaydettiğinde/);
  assert.match(owner,/onay sırasında stok yeniden kontrol edilir/i);
  assert.ok(owner.includes('href="'+path+'"'));
  assert.match(owner,/Test ödeme onayını aç/);
});

test('yapılandırılmış adres formu teslimat ve fatura adresini sipariş metnine dönüştürür', () => {
  const { checkoutContact } = require('../src/checkout-address');
  const fields = { address_format:'structured',email:' BUYER@EXAMPLE.TEST ',
    shipping_name:'Deneme Alıcı',shipping_city:'İzmir',shipping_district:'Konak',
    shipping_address:'Deneme Sokak 1\nDaire 3',shipping_postal_code:'35250',
    billing_name:'Deneme Firma',billing_city:'Ankara',billing_district:'Çankaya',billing_address:'Örnek Cadde 7' };
  const shipping = 'Deneme Alıcı\nDeneme Sokak 1\nDaire 3\n35250 Konak / İzmir';
  assert.deepEqual(checkoutContact(fields),{
    email:'buyer@example.test',shippingAddress:shipping,billingAddress:'Deneme Firma\nÖrnek Cadde 7\nÇankaya / Ankara'
  });
  assert.equal(checkoutContact({...fields,same_billing:'1',billing_name:['yoksay']}).billingAddress,shipping);
  assert.throws(()=>checkoutContact({...fields,shipping_city:' ',billing_name:[]}),(error)=>
    error.status === 422 && Boolean(error.fields.shipping_city && error.fields.billing_name));
  assert.deepEqual(checkoutContact({email:details.email,shipping_address:' Eski açık adres ',same_billing:'1'}),
    {email:details.email,shippingAddress:'Eski açık adres',billingAddress:'Eski açık adres'});
});

test('settlement rejects malformed notification fields before database access', async () => {
  const event = {reference:'1'.repeat(32),status:'success',amountCents:2990,currency:'TRY'};
  for (const change of [{status:'pending'},{reference:'ABC'},{amountCents:1.5},
    {amountCents:-1},{amountCents:Number.MAX_SAFE_INTEGER+1},{amountCents:'18446744073709551616'},
    {currency:'USDx'},{currency:['TRY']}]) {
    await assert.rejects(service.settlePayment(null,{...event,...change}),{status:422});
  }
});
