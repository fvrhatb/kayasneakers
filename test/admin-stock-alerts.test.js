'use strict';

const assert = require('node:assert/strict');
const express = require('express');
const test = require('node:test');

const base = '/yonetim/stok-bildirimleri';

async function serverFor(t,execute) {
  const {createAdminStockAlerts} = require('../src/admin-stock-alerts');
  const app = express();
  app.use((req,res,next)=>{
    const role = req.get('x-test-role');
    req.user = role ? {id:1,role,name:'Deneme'} : null;
    res.locals.csrfToken = 'signed-form-token';
    next();
  });
  app.use(createAdminStockAlerts({pool:{execute}}));
  const server = await new Promise(resolve=>{
    const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));
  });
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return (path,{role,method='GET'}={})=>fetch(`http://127.0.0.1:${server.address().port}${path}`,
    {method,headers:role ? {'x-test-role':role} : {},redirect:'manual'});
}

test('stock alert history and retry require an owner account before any query',async t=>{
  const request=await serverFor(t,async()=>assert.fail('unauthorized access must not query stock alerts'));
  const guest=await request(base);
  assert.equal(guest.status,303);
  assert.equal(guest.headers.get('location'),'/hesabim');
  assert.equal((await request(base,{role:'customer'})).status,403);
  assert.equal((await request(base+'/12/yeniden-dene',{role:'customer',method:'POST'})).status,403);
});

test('an owner filters variant-level history without customer addresses',async t=>{
  let queries=0;
  const row={id:12,product_id:8,product_name:'Runner <Test>',sku:'K-42',wanted_color:'Krem',wanted_size:'42',
    status:'failed',attempts:4,created_epoch:1796851800,sent_epoch:null,available_epoch:1796851800};
  const request=await serverFor(t,async(sql,params)=>{
    queries++;
    assert.match(sql,/FROM stock_alerts/);
    assert.doesNotMatch(sql,/email|users/);
    assert.deepEqual(params,['failed']);
    return [[row]];
  });
  const result=await request(base+'?durum=failed',{role:'owner'});
  assert.equal(result.status,200);
  assert.equal(result.headers.get('cache-control'),'private, no-store');
  const html=await result.text();
  assert.match(html,/<h1>Stok bildirimleri<\/h1>/);
  assert.match(html,/Runner &lt;Test&gt;/);
  assert.match(html,/Krem · 42 numara · K-42/);
  assert.match(html,/data-state="failed">Başarısız/);
  assert.match(html,/name="_csrf" value="signed-form-token"/);
  assert.equal((await request(base+'?durum=sent&durum=failed',{role:'owner'})).status,400);
  assert.equal(queries,1);
});

test('a retry requeues a failed alert once without changing its delivery key',async t=>{
  let failed=true;
  const request=await serverFor(t,async(sql,params)=>{
    assert.match(sql,/UPDATE stock_alerts/);
    assert.match(sql,/SET status='waiting'/);
    assert.match(sql,/WHERE id=\? AND status='failed'/);
    assert.doesNotMatch(sql,/delivery_key/);
    assert.deepEqual(params,[12]);
    const affectedRows=Number(failed);
    failed=false;
    return [{affectedRows}];
  });
  const path=base+'/12/yeniden-dene';
  const first=await request(path,{role:'owner',method:'POST'});
  assert.equal(first.status,303);
  assert.equal(first.headers.get('location'),base+'?durum=waiting&yeniden=1');
  assert.equal((await request(path,{role:'owner',method:'POST'})).status,409);
});
