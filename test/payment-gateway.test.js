'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHmac } = require('node:crypto');
const express = require('express');
const { loadPaymentConfig, createGateway, createNotificationRouter } = require('../src/payment-gateway');

test('yerel ödeme aracı yalnızca açıkça seçilmiş loopback geliştirme ortamında çalışır', () => {
  assert.equal(loadPaymentConfig({}, false, 'http://localhost:3000'), null);
  const env = {PAYMENT_MODE:'local-test', PAYMENT_TEST_SECRET:randomBytes(32).toString('hex')};
  assert.throws(()=>loadPaymentConfig(env, true, 'https://localhost'),/test/i);
  assert.throws(()=>loadPaymentConfig(env, false, 'http://kaya.example'),/test/i);
  assert.throws(()=>loadPaymentConfig({...env, DB_HOST:'db.example'}, false, 'http://localhost'),/test/i);
  assert.throws(()=>loadPaymentConfig({...env,PAYMENT_TEST_SECRET:''}, false, 'http://localhost'),/SECRET/);
});

test('panelde test onayı için uygulama, veritabanı ve istek yerel geliştirme ortamında olmalı', () => {
  const {canApproveLocalTest}=require('../src/admin-payment-reviews');
  const config={siteUrl:'http://localhost:3217',production:false,db:{host:'127.0.0.1'}};
  const gateway={mode:'local-test'};
  const request={ip:'::ffff:127.0.0.1'};
  assert.equal(canApproveLocalTest(config,gateway,request),true);
  assert.equal(canApproveLocalTest({...config,siteUrl:'http://[::1]:3217'},gateway,{ip:'::1'}),true);
  assert.equal(canApproveLocalTest({...config,production:true},gateway,request),false);
  assert.equal(canApproveLocalTest({...config,siteUrl:'https://kaya.example'},gateway,request),false);
  assert.equal(canApproveLocalTest({...config,db:{host:'db.example'}},gateway,request),false);
  assert.equal(canApproveLocalTest(config,gateway,{ip:'192.0.2.1'}),false);
  assert.equal(canApproveLocalTest(config,null,request),false);
});

test('bildirim imzası ham gövdeyi ve zamanı doğrular, yalnız geçerli bildirim işlenir', async t => {
  const key=randomBytes(32).toString('hex');
  const settings=loadPaymentConfig({PAYMENT_MODE:'local-test',PAYMENT_TEST_SECRET:key},false,'http://127.0.0.1:3000');
  const gateway=createGateway(settings);
  const calls=[];
  const app=express();
  app.use(createNotificationRouter({gateway,pool:{},settle:async (_pool,event)=>{calls.push(event);return {status:'paid'};}}));
  const s=await new Promise(resolve=>{const http=app.listen(0,'127.0.0.1',()=>resolve(http));});
  t.after(()=>new Promise(done=>s.close(done)));
  const url='http://127.0.0.1:'+s.address().port+'/odeme/bildirim';
  const event={reference:'b'.repeat(32),status:'success',amountCents:1234,currency:'TRY'};
  const body=JSON.stringify(event);
  const now=Math.floor(Date.now()/1000);
  const post=(signed,data,stamp)=>fetch(url,{method:'POST',body:data,headers:{'Content-Type':'application/json',
    'X-Kaya-Time':String(stamp),'X-Kaya-Signature':createHmac('sha256',key).update(stamp+'.'+signed).digest('hex')}});
  assert.equal((await post(body,body.replace('1234','4321'),now)).status,401);
  assert.equal((await post(body,body,now-600)).status,401);
  assert.equal((await post('not json','not json',now)).status,400);
  assert.equal(calls.length,0);
  assert.equal((await post(body,body,now)).status,200);
  assert.deepEqual(calls,[event]);
});

test('sağlayıcı kapalıyken uygulama imzalı test bildirimini de işleme almaz', async t => {
  const {createApp} = require('../src/app');
  const config = {production:true,siteUrl:'https://kaya.example',mediaDir:require('node:os').tmpdir(),payment:null};
  const app=createApp({pool:null,config});
  const s=await new Promise(done=>{const server=app.listen(0,'127.0.0.1',()=>done(server));});
  t.after(()=>new Promise(done=>s.close(done)));
  const body=JSON.stringify({reference:'a'.repeat(32),status:'success',amountCents:100,currency:'TRY'});
  const stamp=String(Math.floor(Date.now()/1000));
  const signature=createHmac('sha256',randomBytes(32)).update(stamp+'.'+body).digest('hex');
  const response=await fetch('http://127.0.0.1:'+s.address().port+'/odeme/bildirim',{method:'POST',body,
    headers:{'Content-Type':'application/json','X-Kaya-Time':stamp,'X-Kaya-Signature':signature}});
  assert.equal(response.status,404);
});
