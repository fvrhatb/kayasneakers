'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {EventEmitter} = require('node:events');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const mysql = require('mysql2/promise');
const {createCatalogCacheStats} = require('../src/catalog-cache-stats');
const {createCatalogCache} = require('../src/catalog-cache');

const mysqlOnly = {skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'};
const counts = (localHit=0n,localMiss=0n,redisHit=0n,redisMiss=0n) => ({
  local:{hit:localHit,miss:localMiss},redis:{hit:redisHit,miss:redisMiss}
});

async function localDatabase(t) {
  const settings = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const database = 'kaya_test_catalog_cache_'+randomBytes(6).toString('hex');
  const root = await mysql.createConnection({...settings,multipleStatements:true});
  await root.query('CREATE DATABASE ??',[database]);
  const pool = mysql.createPool({...settings,database,connectionLimit:4});
  const recorders = [];
  t.after(async()=>{
    try { await Promise.all(recorders.map(stats=>stats.close())); }
    finally {
      await pool.end();
      try { await root.query('DROP DATABASE ??',[database]); } finally { await root.end(); }
    }
  });
  await root.query('USE ??',[database]);
  await root.query('CREATE TABLE schema_migrations (version VARCHAR(100) PRIMARY KEY) ENGINE=InnoDB');
  await root.query(readFileSync(require.resolve('../database/migrations/047_catalog_cache_stats.sql'),'utf8'));
  await root.execute('INSERT INTO catalog_cache_stats VALUES (?,10,11,12,13)',[randomBytes(16)]);
  await root.query(readFileSync(require.resolve('../database/migrations/048_catalog_cache_history.sql'),'utf8'));
  return {pool,recorder(now,target=pool){
    const stats = createCatalogCacheStats(target,{now});
    recorders.push(stats);
    return stats;
  }};
}

function interceptCommit(pool,commit) {
  return {
    execute:(...args)=>pool.execute(...args),
    async getConnection(){
      const connection = await pool.getConnection();
      return {
        ...Object.fromEntries(['execute','query','beginTransaction','rollback','release','destroy']
          .map(name=>[name,connection[name].bind(connection)])),
        commit:()=>commit(connection)
      };
    }
  };
}

test('empty rolling windows have 24 hourly or seven daily bins at minute precision',async()=>{
  const now = ()=>Date.parse('2026-12-11T12:34:27Z');
  const pool = {async execute(){return [[]];}};
  const stats = createCatalogCacheStats(pool,{now});
  try {
    const daily = await stats.history('24h');
    const weekly = await stats.history('7d');
    assert.equal(daily.bins.length,24);
    assert.equal(weekly.bins.length,7);
    assert.deepEqual(daily.bins[0],{startEpoch:Date.parse('2026-12-10T12:35:00Z')/1000,
      endEpoch:Date.parse('2026-12-10T13:35:00Z')/1000,...counts()});
    assert.deepEqual(weekly.bins.at(-1),{startEpoch:Date.parse('2026-12-10T12:35:00Z')/1000,
      endEpoch:Date.parse('2026-12-11T12:35:00Z')/1000,...counts()});
    assert.deepEqual(daily.totals,counts());
    assert.deepEqual(weekly.totals,counts());
  } finally { await stats.close(); }
});

test('an idle worker does not write cache statistics on the background timer',async t=>{
  const intervalCallback = t.mock.method(global,'setInterval',()=>({unref(){}}));
  const pool = {execute:t.mock.fn(async()=>{})};
  const stats = createCatalogCacheStats(pool);
  const runMaintenance = intervalCallback.mock.calls[0].arguments[0];
  intervalCallback.mock.restore();
  runMaintenance();
  await stats.close();
  assert.equal(pool.execute.mock.callCount(),0);
});

test('event minutes and existing lifetime counters survive a worker restart',mysqlOnly,async t=>{
  const {recorder} = await localDatabase(t);
  let time;
  const stats = recorder(()=>Date.parse(time));
  time = '2026-12-04T12:34:59Z';
  stats.record('redis','hit');
  time = '2026-12-04T12:35:00Z';
  stats.record('redis','miss');
  time = '2026-12-10T12:34:59Z';
  stats.record('local','miss');
  time = '2026-12-10T12:35:00Z';
  stats.record('local','hit');
  time = '2026-12-11T12:34:27Z';
  stats.record('redis','hit');
  await stats.close();

  const observer = recorder(()=>Date.parse(time));
  const daily = await observer.history('24h');
  const weekly = await observer.history('7d');
  assert.deepEqual(daily.totals,counts(1n,0n,1n));
  assert.deepEqual(daily.bins[0].local,{hit:1n,miss:0n});
  assert.deepEqual(daily.bins[1].local,{hit:0n,miss:0n});
  assert.deepEqual(daily.bins.at(-1).redis,{hit:1n,miss:0n});
  assert.deepEqual(weekly.totals,counts(1n,1n,1n,1n));
  assert.deepEqual(weekly.bins[0].redis,{hit:0n,miss:1n});
  assert.deepEqual(await observer.read(),counts(11n,12n,14n,14n));
});

test('an uncertain commit retries only its own batch while other workers can write the same minutes',mysqlOnly,async t=>{
  const {pool,recorder} = await localDatabase(t);
  const now = ()=>Date.parse('2026-12-11T12:34:27Z');
  let time = '2026-12-11T12:34:27Z';
  let rejectCommitReply = true;
  const network = interceptCommit(pool,async connection=>{
    await connection.commit();
    if (rejectCommitReply) {
      rejectCommitReply = false;
      throw new Error('simulated lost database reply');
    }
  });
  const first = recorder(()=>Date.parse(time),network);
  first.record('local','hit');
  time = '2026-12-11T12:33:59Z';
  first.record('redis','miss');
  await assert.rejects(first.read(),/lost database reply/);
  first.record('local','hit');
  time = '2026-12-11T12:34:28Z';
  first.record('redis','hit');

  const second = recorder(()=>Date.parse(time));
  time = '2026-12-11T12:33:59Z';
  second.record('local','miss');
  time = '2026-12-11T12:34:27Z';
  second.record('redis','miss');
  await Promise.all([first.close(),second.close()]);
  const observer = recorder(now);
  assert.deepEqual(await observer.read(),counts(12n,12n,13n,15n));
  assert.deepEqual((await observer.history('24h')).totals,counts(2n,1n,1n,2n));
  const [rows] = await pool.query('SELECT local_hits,local_misses,redis_hits,redis_misses FROM catalog_cache_history ORDER BY bucket_epoch');
  assert.deepEqual(rows,[{local_hits:1,local_misses:1,redis_hits:0,redis_misses:1},
    {local_hits:1,local_misses:0,redis_hits:1,redis_misses:1}]);
});

test('a rolled-back transaction leaves both lifetime counts and history ready for retry',mysqlOnly,async t=>{
  const {pool,recorder} = await localDatabase(t);
  const now = ()=>Date.parse('2026-12-11T12:34:27Z');
  let rejectCommit = true;
  const network = interceptCommit(pool,connection=>{
    if (rejectCommit) {
      rejectCommit = false;
      throw new Error('simulated failure before commit');
    }
    return connection.commit();
  });
  const stats = recorder(now,network);
  stats.record('local','miss');
  await assert.rejects(stats.history('24h'),/failure before commit/);
  const observer = recorder(now);
  assert.deepEqual(await observer.read(),counts(10n,11n,12n,13n));
  assert.deepEqual((await observer.history('24h')).totals,counts());
  stats.record('redis','hit');
  assert.deepEqual((await stats.history('24h')).totals,counts(0n,1n,1n));
  assert.deepEqual(await observer.read(),counts(10n,12n,13n,13n));
});

test('maintenance reclaims expired minutes and lifetime counts remain after history expires',mysqlOnly,async t=>{
  const {pool,recorder} = await localDatabase(t);
  let time = Date.parse('2026-12-02T12:34:27Z');
  const original = recorder(()=>time);
  original.record('local','miss');
  await original.close();
  const cutoff = recorder(()=>Date.parse('2026-12-03T12:34:00Z'));
  cutoff.record('redis','miss');
  await cutoff.close();

  const intervalCallback = t.mock.method(global,'setInterval',()=>({unref(){}}));
  const recorderWithBacklog = recorder(()=>time);
  const runMaintenance = intervalCallback.mock.calls[0].arguments[0];
  intervalCallback.mock.restore();
  recorderWithBacklog.record('redis','hit');
  time = Date.parse('2026-12-11T12:34:27Z');
  recorderWithBacklog.record('local','hit');
  runMaintenance();
  await recorderWithBacklog.close();
  const [rows] = await pool.query('SELECT bucket_epoch FROM catalog_cache_history ORDER BY bucket_epoch');
  assert.deepEqual(rows.map(row=>String(row.bucket_epoch)),[
    String(Date.parse('2026-12-03T12:34:00Z')/1000),String(Date.parse('2026-12-11T12:34:00Z')/1000)
  ]);
  assert.deepEqual(await recorderWithBacklog.read(),counts(11n,12n,13n,14n));
  assert.deepEqual((await recorderWithBacklog.history('7d')).totals,counts(1n));
});

test('the recorder follows cache lookups across in-flight sharing and unavailable Redis',mysqlOnly,async t=>{
  const {recorder} = await localDatabase(t);
  const stats = recorder(()=>Date.parse('2026-12-11T12:34:27Z'));
  const lookup = {execute:async()=>[[{revision:'1'}]]};
  const redis = {async read(key){
    if (key.endsWith(':brands')) throw new Error('offline');
    if (key.endsWith(':arrivals')) return {data:[],expiresAt:Date.now()+5_000};
    return null;
  },async write(){}};
  const read = await createCatalogCache(lookup,redis,stats.record).read();
  const first = read('arrivals',()=>assert.fail('Redis should serve this lookup'));
  const second = read('arrivals',()=>assert.fail('pending lookup should be shared'));
  await Promise.all([first,second]);
  await read('arrivals',()=>assert.fail('local should serve this lookup'));
  await read('brands',()=>[]);
  await read('categories',()=>[]);
  assert.deepEqual((await stats.history('24h')).totals,counts(1n,4n,1n,1n));
});

test('Passenger exit drains the HTTP server and writes the counters before closing MySQL',async()=>{
  const passenger = new EventEmitter();
  const calls = [];
  let drained;
  const deps = {
    './src/config':{loadConfig:()=>({siteUrl:'http://127.0.0.1:3217',port:3217})},
    './src/db':{createPool:()=>({async end(){calls.push('pool');}})},
    './src/app':{createApp:()=>({listen:()=>({close(callback){calls.push('server');drained=callback();}}),
      locals:{closeCatalogRedis(){},async closeCatalogStats(){calls.push('stats');}}})},
    './src/order-mail-queue':{startOrderMailPreview:()=>()=>{}}
  };
  runInNewContext(readFileSync(require.resolve('../app'),'utf8'),{
    require:name=>deps[name],URL,process:{once(){}},console,setTimeout:()=>({unref(){}}),PhusionPassenger:passenger
  });
  assert.equal(passenger.emit('exit'),true);
  await drained;
  assert.deepEqual(calls,['server','stats','pool']);
});
