'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const test = require('node:test');
const express = require('express');
const {createAuth} = require('../src/auth');
const {createCatalogCache} = require('../src/catalog-cache');

const path = '/yonetim/onbellek';
const action = path+'/temizle';
const token = '1'.repeat(64);
const owner = '2'.repeat(64);
const buyer = '3'.repeat(64);
const admin = '4'.repeat(64);
const buyerHash = createHash('sha256').update(buyer).digest('hex');
const adminHash = createHash('sha256').update(admin).digest('hex');
const historyEnd = Date.parse('2026-12-11T12:15:00Z')/1000;

function historyFixture(range,empty) {
  const [length,step]=range==='7d' ? [7,86400] : [24,3600];
  const totals={local:{hit:empty?0n:32n,miss:empty?0n:3n},redis:{hit:empty?0n:2n,miss:empty?0n:9n}};
  const bins=Array.from({length},(_,i)=>({
    startEpoch:historyEnd-(length-i)*step,
    endEpoch:historyEnd-(length-i-1)*step,
    local:i===0 ? totals.local : {hit:0n,miss:0n},
    redis:i===0 ? totals.redis : {hit:0n,miss:0n}
  }));
  return {bins,totals};
}

async function serve(t,{configured=true}={}) {
  const {createAdminCatalogCache} = require('../src/admin-catalog-cache');
  const settings = {revision:'42',checks:0,writes:0,redisStatus:'ready',failRead:false,failWrite:false,failAudit:false,clears:[]};
  const pool = {async execute(sql,params){
    if (sql.includes('FROM sessions s')) {
      const role = params[0]===buyerHash ? 'customer' : params[0]===adminHash ? 'admin' : 'owner';
      return [[{id:1,role,name:'Deneme',csrf_token:token}]];
    }
    if (sql.startsWith('SELECT CAST(revision AS CHAR)')) {
      if (settings.failRead) throw new Error('private-detail');
      return [[{revision:settings.revision}]];
    }
    if (sql.startsWith('SELECT actor_name')) return [settings.clears.slice(-1)];
    if (sql.startsWith('INSERT INTO management_activity')) {
      assert.equal(params[0],'cache_clear');
      assert.equal(params[1],1);
      if (settings.failAudit) throw new Error('private-audit-detail');
      settings.clears.push({actor_name:'Deneme <Yönetici>',created_epoch:Date.parse('2026-12-11T12:15:00Z')/1000});
      return [{affectedRows:1}];
    }
    assert.match(sql,/^INSERT INTO catalog_cache_revision/);
    if (settings.failWrite) throw Object.assign(new Error('private-detail'),{code:'ECONNREFUSED'});
    settings.revision=params[0];
    settings.writes++;
    return [{affectedRows:1}];
  },async getConnection(){
    const snapshot={revision:settings.revision,writes:settings.writes,clears:[...settings.clears]};
    return {execute:pool.execute,async query(){},async beginTransaction(){},async commit(){},
      async rollback(){Object.assign(settings,snapshot);},release(){}};
  }};
  const values = new Map();
  const redis = configured ? {async status(){settings.checks++;return settings.redisStatus;},
    async read(key){return settings.redisStatus==='ready' ? values.get(key) ?? null : undefined;},
    async write(key,value){if (settings.redisStatus==='ready') values.set(key,value);}} : null;
  const config = {siteUrl:'http://127.0.0.1',production:false,catalogRedisUrl:configured?'redis://dev:secret@example.test':undefined};
  const cache=createCatalogCache(pool,redis);
  const app = express();
  app.use(express.urlencoded({extended:false}));
  app.use(createAuth({pool,config}));
  const stats={
    async read(){return cache.stats();},
    async history(range){
      if (settings.failStatsHistory) throw new Error('private-stats-detail');
      return historyFixture(range,settings.emptyStatsHistory);
    }
  };
  app.use(createAdminCatalogCache({pool,config,redis,stats}));
  const server = await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return {settings,pool,redis,values,cache,
    request:(location,{session=owner,body,origin}={})=>fetch('http://127.0.0.1:'+server.address().port+location,{
      method:body?'POST':'GET',body:body&&new URLSearchParams(body),redirect:'manual',
      headers:{...(session?{cookie:'kaya-session='+session}:{}),...(origin?{origin}:{})}
    })};
}

test('catalog cache status and clearing reject customers and enforce CSRF protection',async t=>{
  const {request,settings}=await serve(t);
  assert.equal((await request(path,{session:null})).status,303);
  assert.equal((await request(path,{session:buyer})).status,403);
  assert.equal((await request(action,{session:buyer,body:{_csrf:token}})).status,403);
  assert.equal((await request(action,{body:{}})).status,403);
  assert.equal((await request(action,{body:{_csrf:token},origin:'https://example.test'})).status,403);
  assert.equal(settings.checks,0);
  assert.equal(settings.writes,0);
  const view=await request(path);
  assert.equal(view.headers.get('cache-control'),'private, no-store');
  const html=await view.text();
  assert.match(html,/Redis ve yerel bellek/);
  assert.match(html,/Bağlı/);
  assert.match(html,/Henüz temizleme kaydı yok/);
  assert.doesNotMatch(html,/dev:secret|example\.test/);
  settings.redisStatus='limited';
  const limited=await (await request(path)).text();
  assert.match(limited,/Bağlı, önbellek erişimi yok/);
  assert.doesNotMatch(limited,/Redis ve yerel bellek/);
  settings.redisStatus='offline';
  assert.match(await (await request(path)).text(),/Bağlantı yok/);
});

test('an administrator can see cache history and clear the cache',async t=>{
  const {request,settings}=await serve(t);
  const history=await request(path+'?aralik=7d',{session:admin});
  assert.equal(history.status,200);
  assert.equal(history.headers.get('cache-control'),'private, no-store');
  assert.match(await history.text(),/href="\/yonetim\/onbellek\?aralik=7d#catalog-cache-statistics" aria-current="true"/);
  assert.equal((await request(action,{session:admin,body:{}})).status,403);
  assert.equal((await request(action,{session:admin,body:{_csrf:token}})).status,303);
  assert.equal(settings.writes,1);
});

test('the clear button invalidates warmed local and Redis entries through the shared revision',async t=>{
  const {request,settings,pool,redis,values}=await serve(t);
  const first=createCatalogCache(pool,redis), second=createCatalogCache(pool,redis);
  const read=async cache=>(await cache.read())('arrivals',()=>[{name:'Güncel'}]);
  await (await first.read())('arrivals',()=>[{name:'Eski'}]);
  assert.deepEqual(await read(second),[{name:'Eski'}]);
  values.set('unrelated',{data:'preserved'});
  settings.redisStatus='offline';
  const result=await request(action,{body:{_csrf:token}});
  assert.equal(result.status,303);
  assert.equal(result.headers.get('location'),path+'?temizlendi=1');
  assert.equal(settings.writes,1);
  assert.equal(settings.clears.length,1);
  assert.deepEqual(await read(first),[{name:'Güncel'}]);
  assert.deepEqual(await read(second),[{name:'Güncel'}]);
  settings.redisStatus='ready';
  assert.deepEqual(await read(createCatalogCache(pool,redis)),[{name:'Güncel'}]);
  assert.ok(values.has('unrelated'));
  const after=await (await request(result.headers.get('location'))).text();
  assert.match(after,/Katalog önbelleği temizlendi/);
  assert.match(after,/Deneme &lt;Yönetici&gt;/);
  assert.match(after,/<time datetime="2026-12-11T12:15:00\.000Z">[^<]*15:15<\/time>/);
  assert.match(after,/href="\/yonetim\/islem-gecmisi\?tur=cache"/);
});

test('the panel renders its cache statistics and a manual clear keeps the counters',async t=>{
  const {request,cache}=await serve(t);
  const read=await cache.read();
  await read('arrivals',()=>[{name:'Model'}]);
  await read('arrivals',()=>assert.fail('expected a local hit'));
  const result=await request(action,{body:{_csrf:token}});
  assert.equal(result.status,303);
  const html=await (await request(result.headers.get('location'))).text();
  assert.match(html,/Önbellek istatistikleri/);
  assert.match(html,/Yerel bellek<\/th><td>1<\/td><td>1<\/td>\s*<td>%50<\/td>/);
  assert.match(html,/Redis<\/th><td>0<\/td><td>1<\/td>/);
});

test('history ranges show the individual bins and exact hit and miss counts in Istanbul time',async t=>{
  const {request}=await serve(t);
  for (const [location,active,start,length] of [
    [path,'24h','2026-12-10',24],
    [path+'?aralik=7d','7d','2026-12-04',7],
    [path+'?aralik=unknown','24h','2026-12-10',24]
  ]) {
    const html=await (await request(location)).text();
    assert.match(html,new RegExp('href="'+path+'\\?aralik='+active+'#catalog-cache-statistics" aria-current="true"'));
    assert.equal((html.match(/<tr><th scope="row"><time datetime="/g) || []).length,length*2);
    assert.match(html,new RegExp('<time datetime="'+start+'T12:15:00\\.000Z">[^<]*15:15</time>'));
    assert.match(html,/<td>32<\/td><td>3<\/td>/);
    assert.match(html,/<td>2<\/td><td>9<\/td>/);
  }
});

test('status refresh and both outcomes of clearing preserve the selected history range',async t=>{
  const {request,settings}=await serve(t);
  const html=await (await request(path+'?aralik=7d')).text();
  assert.match(html,/href="\/yonetim\/onbellek\?aralik=7d"[^>]*>[^\n]*Durumu yenile/);
  assert.match(html,/<input type="hidden" name="aralik" value="7d">/);
  const result=await request(action,{body:{_csrf:token,aralik:'7d'}});
  assert.equal(result.status,303);
  assert.equal(result.headers.get('location'),path+'?temizlendi=1&aralik=7d');
  settings.failWrite=true;
  const failure=await request(action,{body:{_csrf:token,aralik:'7d'}});
  assert.equal(failure.status,503);
  assert.match(await failure.text(),/href="\/yonetim\/onbellek\?aralik=7d#catalog-cache-statistics" aria-current="true"/);
});

test('empty history and a history read failure are distinguishable without losing lifetime totals',async t=>{
  const {request,settings,cache}=await serve(t);
  await (await cache.read())('arrivals',()=>[]);
  settings.emptyStatsHistory=true;
  const empty=await (await request(path)).text();
  assert.match(empty,/Bu dönemde kaydedilmiş okuma yok/);
  assert.match(empty,/Yerel bellek<\/th><td>0<\/td><td>1<\/td>/);
  settings.failStatsHistory=true;
  const result=await request(path);
  assert.equal(result.status,200);
  const unavailable=await result.text();
  assert.match(unavailable,/Önbellek geçmişi şu anda okunamıyor/);
  assert.match(unavailable,/Yerel bellek<\/th><td>0<\/td><td>1<\/td>/);
  assert.doesNotMatch(unavailable,/private-stats-detail/);
});

test('a fresh revision and a database failure report the active mode accurately',async t=>{
  const {request,settings}=await serve(t);
  settings.revision='0';
  const fresh=await (await request(path)).text();
  assert.match(fresh,/Redis paylaşımı ilk katalog değişikliğinde başlar/);
  assert.doesNotMatch(fresh,/Redis ve yerel bellek/);
  settings.failRead=true;
  const unavailable=await request(path);
  assert.equal(unavailable.status,503);
  assert.match(await unavailable.text(),/Doğrulanamadı/);
});

test('the panel distinguishes a disabled Redis config and reports a failed database write',async t=>{
  const {request,settings}=await serve(t,{configured:false});
  assert.match(await (await request(path)).text(),/Yapılandırılmadı/);
  settings.failWrite=true;
  const result=await request(action,{body:{_csrf:token}});
  assert.equal(result.status,503);
  const html=await result.text();
  assert.match(html,/Katalog önbelleği temizlenemedi/);
  assert.doesNotMatch(html,/private-detail|Katalog önbelleği temizlendi/);
  assert.equal(settings.writes,0);
});

test('a failed history insert leaves the catalog cache revision unchanged',async t=>{
  const {request,settings}=await serve(t,{configured:false});
  settings.failAudit=true;
  const result=await request(action,{body:{_csrf:token,actor_id:'99'}});
  assert.equal(result.status,503);
  const html=await result.text();
  assert.match(html,/Katalog önbelleği temizlenemedi/);
  assert.doesNotMatch(html,/private-audit-detail|Katalog önbelleği temizlendi/);
  assert.equal(settings.revision,'42');
  assert.equal(settings.writes,0);
  assert.deepEqual(settings.clears,[]);
});
