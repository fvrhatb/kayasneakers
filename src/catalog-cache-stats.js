'use strict';

const {randomBytes} = require('node:crypto');

const intervalMs = 5_000;
const minuteSeconds = 60;
const hourSeconds = 60 * minuteSeconds;
const daySeconds = 24 * hourSeconds;
const retentionSeconds = 8 * daySeconds;
const counterIndex = {local:{hit:0,miss:1},redis:{hit:2,miss:3}};
const columns = ['local_hits','local_misses','redis_hits','redis_misses'];
const columnList = columns.join(',');
const sumCounters = columns.map(column=>`CAST(COALESCE(SUM(${column}),0) AS CHAR) AS ${column}`).join(',');
const totalsQuery = `SELECT ${sumCounters} FROM catalog_cache_stats`;
const lockWorker = `INSERT INTO catalog_cache_stats (worker_id,${columnList}) VALUES (?,0,0,0,0)
  ON DUPLICATE KEY UPDATE worker_id=worker_id`;
const saveWorker = `UPDATE catalog_cache_stats SET ${columns.map(column=>`${column}=?`).join(',')} WHERE worker_id=?
  AND (${columns.map(column=>`${column}<>CAST(? AS UNSIGNED)`).join(' OR ')})`;
const saveHistory = `INSERT INTO catalog_cache_history (bucket_epoch,${columnList}) VALUES ?
  ON DUPLICATE KEY UPDATE ${columns.map(column=>`${column}=${column}+VALUES(${column})`).join(',')}`;
const historyQuery = `SELECT (bucket_epoch - ?) DIV ? AS bin_index,${sumCounters} FROM catalog_cache_history
  WHERE bucket_epoch >= ? AND bucket_epoch < ? GROUP BY bin_index`;
const pruneHistory = 'DELETE FROM catalog_cache_history WHERE bucket_epoch < ? ORDER BY bucket_epoch LIMIT 500';

function counters(values = [0n,0n,0n,0n]) {
  return {local:{hit:values[0],miss:values[1]},redis:{hit:values[2],miss:values[3]}};
}

function rowValues(row) {
  return columns.map(column=>BigInt(row[column]));
}

function createCatalogCacheStats(pool,{now=Date.now}={}) {
  const workerId = randomBytes(16);
  const lifetime = [0n,0n,0n,0n];
  const currentMinute = ()=>Math.floor(now()/60_000)*minuteSeconds;
  let saved = [...lifetime];
  let buckets = new Map();
  let batch;
  let pending;
  let maintenance;
  let pruneMemoryAfter = 0;
  let pruneHistoryAfter = 0;
  let reported = false;

  function record(layer,outcome) {
    const index = counterIndex[layer][outcome];
    lifetime[index]++;
    const minute = currentMinute();
    if (minute >= pruneMemoryAfter) {
      const cutoff = minute-retentionSeconds;
      for (const epoch of buckets.keys()) if (epoch<cutoff) buckets.delete(epoch);
      pruneMemoryAfter = minute+hourSeconds;
    }
    let counts = buckets.get(minute);
    if (!counts) {
      counts = [0n,0n,0n,0n];
      buckets.set(minute,counts);
    }
    counts[index]++;
  }

  async function persist({snapshot,minutes}) {
    const cutoff = currentMinute()-retentionSeconds;
    // Every worker locks history rows in the same order, including after clock adjustments.
    const rows = [...minutes].filter(([epoch])=>epoch>=cutoff).sort(([first],[second])=>first-second)
      .map(([epoch,counts])=>[epoch,...counts.map(String)]);
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      await db.execute(lockWorker,[workerId]);
      // The lifetime row also records whether this immutable batch committed.
      // Retry the same batch before collecting any newer increments.
      const values = snapshot.map(String);
      const [result] = await db.execute(saveWorker,[...values,workerId,...values]);
      if (result.affectedRows && rows.length) await db.query(saveHistory,[rows]);
      await db.commit();
    } catch (error) {
      try { await db.rollback(); } catch { db.destroy(); }
      throw error;
    } finally { db.release(); }
  }

  function flush() {
    if (pending) return pending;
    if (!batch) {
      if (lifetime.every((value,i)=>value===saved[i])) return;
      batch = {snapshot:[...lifetime],minutes:buckets};
      buckets = new Map();
    }
    pending = persist(batch).then(()=>{
      saved = batch.snapshot;
      batch = undefined;
    }).finally(()=>{pending=undefined;});
    return pending;
  }

  async function sync() {
    if (pending) await pending;
    if (batch) await flush();
    await flush();
  }

  async function tick() {
    try {
      await flush();
      const minute = currentMinute();
      if (minute>=pruneHistoryAfter && saved.some(value=>value!==0n)) {
        pruneHistoryAfter = minute+hourSeconds;
        await pool.execute(pruneHistory,[minute-retentionSeconds]);
      }
      reported = false;
    } catch {
      if (!reported) console.warn('Katalog önbellek sayaçları kaydedilemedi. Yeniden denenecek.');
      reported = true;
    }
  }

  const timer = setInterval(()=>{
    maintenance ??= tick().finally(()=>{maintenance=undefined;});
  },intervalMs);
  timer.unref();

  return {
    record,
    async read() {
      await sync();
      const [[row]] = await pool.execute(totalsQuery);
      return counters(rowValues(row));
    },
    async history(range) {
      await sync();
      const size = range==='7d' ? daySeconds : hourSeconds;
      const length = range==='7d' ? 7 : 24;
      const end = currentMinute()+minuteSeconds;
      const start = end-length*size;
      const [rows] = await pool.execute(historyQuery,[start,size,start,end]);
      const bins = Array.from({length},(_,i)=>({startEpoch:start+i*size,endEpoch:start+(i+1)*size,...counters()}));
      const totals = [0n,0n,0n,0n];
      for (const row of rows) {
        const values = rowValues(row);
        Object.assign(bins[row.bin_index],counters(values));
        values.forEach((value,i)=>{totals[i]+=value;});
      }
      return {bins,totals:counters(totals)};
    },
    async close() {
      clearInterval(timer);
      await maintenance;
      if (pending) await pending.catch(()=>{});
      await sync();
    }
  };
}

module.exports = {createCatalogCacheStats};
