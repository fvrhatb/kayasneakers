'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {catalogChanged,createCatalogCache} = require('../src/catalog-cache');

test('local and Redis stats describe separate lookups and only completed cache hits',async()=>{
  const pool={execute:async()=>[[{revision:'1'}]]};
  const entries=new Map();
  const shared={read:async key=>entries.get(key) ?? null,write:async(key,value)=>{entries.set(key,value);}};
  const cache=createCatalogCache(pool,shared);
  const read=await cache.read();
  await read('arrivals',()=>[{name:'Kaya'}]);
  await read('arrivals',()=>assert.fail('local hit must reuse the value'));
  assert.deepEqual(cache.stats(),{local:{hit:1,miss:1},redis:{hit:0,miss:1}});

  const second=createCatalogCache(pool,shared);
  const secondRead=await second.read();
  assert.deepEqual(await secondRead('arrivals',()=>assert.fail('Redis hit must reuse the value')),[{name:'Kaya'}]);
  assert.deepEqual(second.stats(),{local:{hit:0,miss:1},redis:{hit:1,miss:0}});

  let finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  const one=read('brands',()=>pending);
  const two=read('brands',()=>assert.fail('parallel loads must be shared'));
  finish([]);
  await Promise.all([one,two]);
  assert.deepEqual(cache.stats(),{local:{hit:1,miss:3},redis:{hit:0,miss:2}});
});

test('offline Redis is excluded from misses while invalid data is counted as a miss',async()=>{
  const pool={execute:async()=>[[{revision:'1'}]]};
  const shared={async read(key){return key.endsWith(':brands') ? undefined : {data:[null],expiresAt:Date.now()+5000};},
    async write() {}};
  const cache=createCatalogCache(pool,shared);
  const read=await cache.read();
  await read('brands',()=>[]);
  await read('arrivals',()=>[]);
  assert.deepEqual(cache.stats(),{local:{hit:0,miss:2},redis:{hit:0,miss:1}});
});

test('a cold process shares public data through Redis and ignores the prior MySQL revision',async()=>{
  let revision='1';
  let name='Önceki fiyat';
  let loads=0;
  const pool={execute:async()=>[[{revision}]]};
  const keys=new Map();
  const shared={read:async key=>keys.get(key),write:async(key,value)=>{keys.set(key,value);}};
  const first=createCatalogCache(pool,shared);
  const second=createCatalogCache(pool,shared);
  const load=async()=>{loads++;return [{name}];};
  const read=async cache=>(await cache.read())('arrivals',load);
  assert.deepEqual(await read(first),[{name:'Önceki fiyat'}]);
  assert.deepEqual(await read(second),[{name:'Önceki fiyat'}]);
  assert.equal(loads,1);
  assert.equal(keys.size,1);
  revision='2';
  name='Güncel fiyat';
  assert.deepEqual(await read(second),[{name:'Güncel fiyat'}]);
  assert.deepEqual(await read(first),[{name:'Güncel fiyat'}]);
  assert.equal(loads,2);
  assert.equal(keys.size,2);
});

test('Redis errors fall back to MySQL and the existing local cache still serves repeat requests',async()=>{
  let reads=0, writes=0, loads=0;
  const pool={execute:async()=>[[{revision:'7'}]]};
  const shared={read:async()=>{reads++;throw new Error('unavailable');},write:async()=>{writes++;throw new Error('unavailable');}};
  const cache=createCatalogCache(pool,shared);
  const load=async()=>{loads++;return [{name:'ürün'}];};
  assert.deepEqual(await (await cache.read())('arrivals',load),[{name:'ürün'}]);
  assert.deepEqual(await (await cache.read())('arrivals',load),[{name:'ürün'}]);
  assert.deepEqual({reads,writes,loads},{reads:1,writes:1,loads:1});
});

test('expired or invalid shared catalog data is replaced with live data',async()=>{
  const pool={execute:async()=>[[{revision:'7'}]]};
  const expired={data:[{name:'Eski model'}],expiresAt:Date.now()-1};
  const shared={
    read:async key=>key.endsWith(':arrivals') ? expired : {data:{items:[],total:0},expiresAt:Date.now()+5000},
    write:async()=>{}
  };
  const read=await createCatalogCache(pool,shared).read();
  assert.deepEqual(await read('arrivals',()=>[{name:'Yeni model'}]),[{name:'Yeni model'}]);
  const listing={items:[],total:0,pages:0,page:1,filters:{},sort:'yeni'};
  assert.deepEqual(await read('base-listing',()=>listing),listing);
});

test('restoring an earlier database revision and editing again cannot reuse a shared key',async()=>{
  let revision='4';
  const pool={async execute(sql,params){
    if (sql.startsWith('SELECT')) return [[{revision}]];
    revision=params?.[0] ?? String(Number(revision)+1);
  }};
  const keys=new Map();
  const shared={read:async key=>keys.get(key),write:async(key,value)=>keys.set(key,value)};
  const read=async price=>(await createCatalogCache(pool,shared).read())('arrivals',()=>[{price}]);
  await catalogChanged(pool);
  assert.deepEqual(await read(100),[{price:100}]);
  revision='4';
  await catalogChanged(pool);
  assert.deepEqual(await read(120),[{price:120}]);
  assert.equal(keys.size,2);
});
