'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const { createAuth } = require('../src/auth');

const base = '/yonetim/yorumlar';
const token = '1'.repeat(64);
const ownerSession = '2'.repeat(64);
const customerSession = '3'.repeat(64);
const reviewId = '18446744073709551615';

async function serverFor(t,execute) {
  const { createAdminProductReviews } = require('../src/admin-product-reviews');
  const app = express();
  const pool = { execute(sql,params) {
    if (sql.includes('FROM sessions s')) return [[{
      id:1,role:params[0]===customerHash?'customer':'owner',name:'Deneme',csrf_token:token
    }]];
    return execute(sql,params);
  }, async getConnection() {
    return {execute:pool.execute,async query(){},async beginTransaction(){},async commit(){},async rollback(){},release(){}};
  } };
  app.use(express.urlencoded({extended:false}));
  app.use(createAuth({pool,config:{siteUrl:'http://127.0.0.1',production:false}}));
  app.use(createAdminProductReviews({pool}));
  const server = await new Promise(resolve=>{
    const listener = app.listen(0,'127.0.0.1',()=>resolve(listener));
  });
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return (path,{session=ownerSession,body,origin}={})=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{
    method:body?'POST':'GET',headers:{cookie:`kaya-form=${token}${session?`; kaya-session=${session}`:''}`,
      ...(origin?{origin}:{})},body:body&&new URLSearchParams(body),redirect:'manual'
  });
}

const customerHash = require('node:crypto').createHash('sha256').update(customerSession).digest('hex');

test('review management requires an owner and a valid CSRF token for changes',async t=>{
  const request = await serverFor(t,()=>assert.fail('unauthorized access must not query reviews'));
  const guest = await request(base,{session:null});
  assert.equal(guest.status,303);
  assert.equal(guest.headers.get('location'),'/hesabim');
  assert.equal((await request(base,{session:customerSession})).status,403);
  const action = `${base}/${reviewId}/gorunurluk`;
  assert.equal((await request(action,{session:customerSession,body:{_csrf:token,visible:'0'}})).status,403);
  assert.equal((await request(action,{body:{visible:'0'}})).status,403);
  assert.equal((await request(action,{body:{_csrf:token,visible:'0'},origin:'https://example.test'})).status,403);
  const decisionPath = `${base}/${reviewId}/karar`;
  const decision = {decision:'approve',version:'2'};
  assert.equal((await request(decisionPath,{session:customerSession,body:{...decision,_csrf:token}})).status,403);
  assert.equal((await request(decisionPath,{body:decision})).status,403);
});

test('review list escapes content, preserves large IDs and offers visibility filters and pagination',async t=>{
  const row = {id:reviewId,product_id:8,product_name:'Runner <Test>',rating:4,fit:'small',
    body:'Bol & rahat <img src=x onerror=alert(1)>',created_epoch:1796851800,hidden:0,
    moderation_status:'not_required',review_version:1,has_photo:0};
  const request = await serverFor(t,async(sql,params)=>{
    assert.match(sql,/SELECT CAST\(r\.id AS CHAR\) AS id/);
    assert.match(sql,/WHERE r\.hidden_at IS NULL/);
    assert.match(sql,/r\.moderation_status IN \('not_required','approved'\)/);
    assert.match(sql,/LIMIT 31 OFFSET 30/);
    assert.deepEqual(params,[]);
    return [Array(31).fill(row)];
  });
  const response = await request(base+'?durum=visible&sayfa=2');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const html = await response.text();
  assert.match(html,/<h1>Ürün yorumları<\/h1>/);
  assert.match(html,/href="\/yonetim\/urunler\/8">Runner &lt;Test&gt;/);
  assert.match(html,/Bol &amp; rahat &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html,/4\/5/);
  assert.match(html,/Dar kalıp/);
  assert.match(html,/name="_csrf" value="1{64}"/);
  assert.match(html,new RegExp(`${base}/${reviewId}/gorunurluk\\?durum=visible&amp;sayfa=2`));
  assert.match(html,/name="visible" value="0"/);
  assert.match(html,/\?durum=visible&amp;sayfa=3/);
  assert.match(html,/href="\/yonetim\/yorumlar\?durum=pending">Onay bekleyen yorumlar/);
});

test('review moderation is idempotent and redirects with feedback in the selected filter',async t=>{
  let hidden = false;
  const request = await serverFor(t,async(sql,params)=>{
    if (sql.includes('UPDATE product_reviews')) {
      assert.match(sql,/COALESCE\(hidden_at,\s*UTC_TIMESTAMP\(6\)\)/);
      assert.match(sql,/WHERE id\s*=\s*CAST\(\? AS UNSIGNED\)/);
      assert.match(sql,/AND moderation_status IN \('not_required','approved'\)/);
      assert.equal(params[1],reviewId);
      const changed = hidden!==!params[0];
      hidden = !params[0];
      return [{affectedRows:Number(changed)}];
    }
    if (sql.includes('WHERE id')) return [[{moderation_status:'not_required',hidden:Number(hidden)}]];
    assert.match(sql,/WHERE r\.hidden_at IS NOT NULL/);
    assert.match(sql,/r\.moderation_status IN \('not_required','approved'\)/);
    assert.equal(hidden,false);
    return [[]];
  });
  const action = `${base}/${reviewId}/gorunurluk?durum=hidden`;
  for (const visible of ['0','0','1']) {
    const response = await request(action,{body:{_csrf:token,visible}});
    assert.equal(response.status,303);
    assert.equal(response.headers.get('location'),`${base}?durum=hidden&islem=${visible==='0'?'gizlendi':'yayinlandi'}`);
  }
  const result = await request(base+'?durum=hidden&islem=yayinlandi');
  const html = await result.text();
  assert.match(html,/role="status">Yorum yeniden yayımlandı\./);
  assert.match(html,/Gizli yorum bulunamadı\./);
});

test('pending and rejected reviews have a photo preview while only pending rows have decision controls',async t=>{
  let status = 'pending';
  const request = await serverFor(t,async(sql)=>{
    assert.match(sql,/r\.moderation_status,r\.review_version/);
    assert.ok(sql.includes(`WHERE r.moderation_status='${status}'`));
    return [[{id:reviewId,product_id:8,product_name:'Runner',rating:4,fit:'small',
      body:'Dar kalıp.',created_epoch:1796851800,hidden:1,has_photo:1,
      moderation_status:status,review_version:12}]];
  });
  const pendingResponse = await request(`${base}?durum=pending`);
  assert.equal(pendingResponse.status,200);
  const pending = await pendingResponse.text();
  assert.match(pending,new RegExp(`src="/yorum-fotograflari/${reviewId}"`));
  assert.match(pending,/data-state="pending">Onay bekliyor/);
  assert.match(pending,/data-state="hidden">Gizli/);
  assert.match(pending,new RegExp(`${base}/${reviewId}/karar\\?durum=pending`));
  assert.match(pending,/name="_csrf" value="1{64}"/);
  assert.match(pending,/name="version" value="12"/);
  assert.match(pending,/name="decision" value="approve"[^>]*>Onayla/);
  assert.match(pending,/name="decision" value="reject"[^>]*>Reddet/);
  assert.doesNotMatch(pending,/\/gorunurluk/);

  status = 'rejected';
  const rejectedResponse = await request(`${base}?durum=rejected`);
  assert.equal(rejectedResponse.status,200);
  const rejected = await rejectedResponse.text();
  assert.match(rejected,new RegExp(`src="/yorum-fotograflari/${reviewId}"`));
  assert.match(rejected,/data-state="rejected">Reddedildi/);
  assert.doesNotMatch(rejected,/\/(?:karar|gorunurluk)/);
});

test('owner decisions only change the reviewed pending version and preserve independent hiding',async t=>{
  let pending = true;
  const request = await serverFor(t,async(sql,params)=>{
    if (sql.includes('SET moderation_status=')) {
      assert.doesNotMatch(sql,/hidden_at/);
      assert.match(sql,/WHERE id=CAST\(\? AS UNSIGNED\) AND moderation_status='pending' AND review_version=\?/);
      assert.equal(params[1],null);
      assert.equal(params[2],reviewId);
      if (!pending || params[3]!==12) return [{affectedRows:0}];
      assert.equal(params[0],'approved');
      pending = false;
      return [{affectedRows:1}];
    }
    return [[{moderation_status:pending?'pending':'approved'}]];
  });
  const action = `${base}/${reviewId}/karar?durum=pending`;
  const decide = version=>request(action,{body:{_csrf:token,decision:'approve',version}});
  const stale = await decide('11');
  assert.equal(stale.status,409);
  assert.match(await stale.text(),/Yorumu yeniden inceleyin/);
  const approved = await decide('12');
  assert.equal(approved.status,303);
  assert.equal(approved.headers.get('location'),`${base}?durum=pending&islem=onaylandi`);
  assert.equal((await decide('12')).status,409);
});

test('rejection uses a separate decision and invalid decisions do not query reviews',async t=>{
  let writes = 0;
  let queued = 0;
  const request = await serverFor(t,async(sql,params)=>{
    if (sql.includes('INSERT INTO order_emails')) {
      assert.deepEqual(params,[reviewId,12,`product_review_rejected:${reviewId}:12`,'product_review_rejected',
        JSON.stringify({reason:'Fotoğrafı güncelleyin.'})]);
      queued++;
      return [{affectedRows:1}];
    }
    assert.match(sql,/SET moderation_status=\?/);
    assert.deepEqual(params,['rejected','Fotoğrafı güncelleyin.',reviewId,12]);
    writes++;
    return [{affectedRows:1}];
  });
  const action = `${base}/${reviewId}/karar`;
  const submit = (decision,version)=>request(action,{body:{_csrf:token,decision,version,reason:'Fotoğrafı güncelleyin.'}});
  assert.equal((await submit('visible','12')).status,422);
  assert.equal((await submit('approve','4294967296')).status,422);
  assert.equal((await submit('approve','00')).status,422);
  assert.equal((await submit('approve','0\n')).status,422);
  assert.equal((await request(action,{body:[['_csrf',token],['decision','approve'],['version','0'],['version','0']]})).status,422);
  assert.equal(writes,0);
  const rejected = await submit('reject','12');
  assert.equal(rejected.status,303);
  assert.equal(rejected.headers.get('location'),`${base}?islem=reddedildi`);
  assert.equal(writes,1);
  assert.equal(queued,1);
});

test('owner can approve a migrated pending photo review at version zero',async t=>{
  const request = await serverFor(t,async(sql,params)=>{
    if (sql.includes('SELECT CAST')) {
      return [[{id:reviewId,product_id:8,product_name:'Runner',rating:4,fit:'small',
        body:'Dar kalıp.',created_epoch:1796851800,hidden:0,has_photo:1,
        moderation_status:'pending',review_version:0}]];
    }
    assert.match(sql,/AND review_version=\?/);
    assert.deepEqual(params,['approved',null,reviewId,0]);
    return [{affectedRows:1}];
  });
  assert.match(await (await request(`${base}?durum=pending`)).text(),/name="version" value="0"/);
  const response = await request(`${base}/${reviewId}/karar`,{body:{_csrf:token,decision:'approve',version:'0'}});
  assert.equal(response.status,303);
  assert.equal(response.headers.get('location'),`${base}?islem=onaylandi`);
});

test('visibility changes cannot bypass moderation and missing reviews return 404',async t=>{
  let status = 'pending';
  const request = await serverFor(t,async(sql)=>{
    if (sql.includes('SET hidden_at=')) {
      assert.match(sql,/AND moderation_status IN \('not_required','approved'\)/);
      return [{affectedRows:0}];
    }
    if (sql.includes('SET moderation_status=')) return [{affectedRows:0}];
    return [status?[{moderation_status:status}]:[]];
  });
  const visibilityPath = `${base}/${reviewId}/gorunurluk`;
  const visibility = {body:{_csrf:token,visible:'1'}};
  assert.equal((await request(visibilityPath,visibility)).status,409);
  status = 'rejected';
  assert.equal((await request(visibilityPath,visibility)).status,409);
  status = null;
  assert.equal((await request(visibilityPath,visibility)).status,404);
  const decisionPath = `${base}/${reviewId}/karar`;
  assert.equal((await request(decisionPath,{body:{_csrf:token,decision:'approve',version:'12'}})).status,404);
});

test('a concurrent approval cannot report a visibility change that did not occur',async t=>{
  const request = await serverFor(t,async(sql)=>{
    if (sql.includes('SET hidden_at=')) return [{affectedRows:0}];
    return [[{moderation_status:'approved',hidden:1}]];
  });
  const action = `${base}/${reviewId}/gorunurluk`;
  assert.equal((await request(action,{body:{_csrf:token,visible:'1'}})).status,409);
});
