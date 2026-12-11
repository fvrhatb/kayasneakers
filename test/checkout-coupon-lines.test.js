'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {checkoutPage} = require('../src/checkout-page');
const {paymentStatusPage} = require('../src/payment-status-page');

const items = [
  {variant_id:11,name:'Krem Runner',color:'Krem',size_label:'42',quantity:2,price:'100.00'},
  {variant_id:12,name:'Siyah Runner',color:'Siyah',size_label:'43',quantity:1,price:'50.00'}
];

function render(overrides) {
  let html;
  const res = {status(){return this;},set(){return this;},send(body){html=body;},locals:{csrfToken:'test'}};
  checkoutPage({req:{method:'GET',user:{email:'buyer@example.test'}},res,siteUrl:'http://localhost',
    cart:{items,expiresAt:'2090-01-01T09:00:00.000000Z'},recent:[],gateway:{},paymentLabels:{},
    amount:total=>total,statusPath:ref=>'/odeme/durum/'+ref,...overrides});
  return html;
}

function itemLines(html) {
  const summary = html.match(/<ul class="checkout-order-lines">([\s\S]*?)<\/ul>/)[1];
  return summary.match(/<li>[\s\S]*?<\/li>/g);
}

test('checkout presents coupon savings only on their allocated product lines',()=>{
  const html = render({quote:{subtotal:25000n,fee:0n,total:23000n,discount:2000n,couponCode:'KAYA10',
    lineDiscounts:new Map([[11,2000n]])}});
  const [eligible,excluded] = itemLines(html);
  assert.match(eligible,/Krem Runner/);
  assert.match(eligible,/Kupon indirimi[\s\S]*?−₺20,00/);
  assert.match(eligible,/₺200,00/);
  assert.match(excluded,/Siyah Runner/);
  assert.doesNotMatch(excluded,/Kupon indirimi/);
  assert.match(html,/name="expected_allocation" value="[a-f0-9]{64}"/);
});

test('pending checkout uses saved line savings and accepts old payment rows with no allocation',()=>{
  const pending = {reference:'sample',currency:'TRY',total:'230.00',shipping_fee:'0.00',discount:'20.00',coupon_code:'KAYA10'};
  const pendingItems = items.map(item=>({...item,product_name:item.name,unit_price:item.price}));
  pendingItems[0].discount = '20.00';
  pendingItems[1].discount = '0.00';
  const [eligible,excluded] = itemLines(render({pending,pendingItems}));
  assert.match(eligible,/Kupon indirimi[\s\S]*?−₺20,00/);
  assert.doesNotMatch(excluded,/Kupon indirimi/);
  const legacy = itemLines(render({pending,pendingItems:pendingItems.map(item=>({...item,discount:null}))}));
  assert.ok(legacy.every(line=>!line.includes('Kupon indirimi')));
});

test('automatic discounts display a campaign label and retain the underlying confirmation data',()=>{
  const quote={subtotal:25000n,fee:0n,total:23000n,discount:2000n,couponMode:'automatic',couponCode:'AUTOREF',
    couponError:'Kuponun süresi doldu.',rejectedCouponCode:'MANUAL',lineDiscounts:new Map([[11,2000n]])};
  const html=render({quote});
  const [eligible,excluded]=itemLines(html);
  assert.match(eligible,/Otomatik kampanya indirimi[\s\S]*?−₺20,00/);
  assert.doesNotMatch(excluded,/Otomatik kampanya/);
  assert.match(html,/<dt>Otomatik kampanya<\/dt>/);
  assert.match(html,/<strong>MANUAL<\/strong> · Kuponun süresi doldu/);
  assert.match(html,/name="expected_coupon_mode" value="automatic"/);
  assert.match(html,/name="expected_coupon_code" value="AUTOREF"/);
  assert.equal((html.match(/AUTOREF/g)||[]).length,1);
});

test('pending checkout and payment status use the recorded automatic campaign mode',()=>{
  const pending={reference:'sample',status:'pending',currency:'TRY',total:'230.00',shipping_fee:'0.00',discount:'20.00',
    coupon_code:'AUTOREF',coupon_mode:'automatic'};
  const pendingItems=items.map((item,index)=>({...item,product_name:item.name,unit_price:item.price,discount:index?'0.00':'20.00'}));
  const pendingHTML=render({pending,pendingItems});
  assert.match(pendingHTML,/<dt>Otomatik kampanya<\/dt>/);
  assert.doesNotMatch(pendingHTML,/AUTOREF/);

  let statusHTML;
  const res={status(){return this;},set(){return this;},send(body){statusHTML=body;},locals:{}};
  paymentStatusPage({req:{},res,attempt:pending,items:pendingItems,here:'/odeme/durum/sample',amount:total=>total});
  assert.match(statusHTML,/<dt>Otomatik kampanya<\/dt>/);
  assert.match(itemLines(statusHTML)[0],/Otomatik kampanya indirimi/);
  assert.doesNotMatch(statusHTML,/AUTOREF/);
});
