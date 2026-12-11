'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const couponService = require('../src/coupon-service');

const items = [
  {variant_id:11,name:'Krem Runner',slug:'krem',brand_name:'Kaya',color:'Krem',size_label:'42',quantity:2,price:'100.00',status:'published',stock:3},
  {variant_id:12,name:'Siyah Runner',slug:'siyah',brand_name:'Kaya',color:'Siyah',size_label:'43',quantity:1,price:'150.00',status:'published',stock:2}
];

const baseQuote = {subtotal:35000n,fee:9000n,total:44000n,remaining:null,discount:0n};
const progress = {campaignId:42,buyQuantity:3,payQuantity:2,remainingQuantity:1,remainingSubtotal:0n,applied:false};

async function render(t, quote,{reserved=false}={}) {
  const original = couponService.quoteCart;
  couponService.quoteCart = async()=>quote;
  const {createCart} = require('../src/cart');
  couponService.quoteCart = original;
  t.after(()=>delete require.cache[require.resolve('../src/cart')]);
  const rows = reserved ? items.map(item=>({...item,until_at:'2090-01-01T00:00:00.000000Z'})) : items;
  const pool = {execute:async()=>[rows]};
  const app = express();
  app.use((req,res,next)=>{
    req.user={id:1};
    res.locals.csrfToken='test';
    next();
  });
  app.use(createCart({pool,config:{production:false}}));
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/sepet');
  assert.equal(response.status,200);
  return response.text();
}

test('cart announces how many eligible pairs and how much eligible subtotal remain',async t=>{
  const html=await render(t,{...baseQuote,campaignProgress:{...progress,remainingSubtotal:2500n}});
  assert.match(html,/3 al 2 öde/);
  assert.match(html,/1 uygun çift daha ekleyin/);
  assert.match(html,/₺25,00/);
  assert.match(html,/<progress max="3" value="2" aria-label="Kampanya için uygun çift sayısı"/);
  assert.match(html,/<a class="cart-campaign-link" href="\/ayakkabilar\?kampanya=42">Kampanyalı ürünleri gör/);
  assert.doesNotMatch(html,/cart-line-free/);
});

test('cart marks the free quantity and the net amount only on the allocated line',async t=>{
  const html=await render(t,{...baseQuote,total:34000n,discount:10000n,couponMode:'automatic',
    lineDiscounts:new Map([[11,10000n]]),freeQuantities:new Map([[11,1]]),
    campaignProgress:{...progress,remainingQuantity:0,applied:true}});
  const [eligible,other]=html.match(/<li class="cart-line">[\s\S]*?<\/li>/g);
  assert.match(html,/Kampanya uygulandı/);
  assert.doesNotMatch(html,/Kampanyalı ürünleri gör/);
  assert.match(eligible,/Krem Runner/);
  assert.match(eligible,/1 çift ücretsiz[\s\S]+−₺100,00/);
  assert.match(eligible,/<s class="cart-line-original">₺200,00<\/s>/);
  assert.match(eligible,/<strong>₺100,00<\/strong>/);
  assert.match(other,/Siyah Runner/);
  assert.doesNotMatch(other,/ücretsiz/);
});

test('cart leaves existing non-quantity discounts in their original form',async t=>{
  const html=await render(t,{...baseQuote,total:42000n,discount:2000n,couponMode:'automatic',
    lineDiscounts:new Map([[11,2000n]])});
  assert.match(html,/Otomatik kampanya indirimi[\s\S]*−₺20,00/);
  assert.doesNotMatch(html,/cart-line-free|cart-campaign/);
});

test('cart reports remaining eligible pairs without offering an unavailable action during reservation',async t=>{
  const html=await render(t,{...baseQuote,campaignProgress:progress},{reserved:true});
  assert.match(html,/Kampanyaya 1 uygun çift kaldı\./);
  assert.match(html,/href="\/ayakkabilar\?kampanya=42"/);
  assert.doesNotMatch(html,/1 uygun çift daha ekleyin/);
});
