'use strict';

const {randomBytes} = require('node:crypto');
const lifetimeMs = 30_000;

async function catalogChanged(db) {
  // A restored snapshot must not make a future write reuse a Redis key.
  const revision = ((randomBytes(8).readBigUInt64BE() >> 1n) || 1n).toString();
  await db.execute(`INSERT INTO catalog_cache_revision (id,revision) VALUES (1,?)
    ON DUPLICATE KEY UPDATE revision=?`,[revision,revision]);
}

const rows = value => Array.isArray(value) && value.every(row=>row !== null && typeof row==='object' && !Array.isArray(row));

async function readCatalogRevision(pool) {
  const [[row]] = await pool.execute('SELECT CAST(revision AS CHAR) AS revision FROM catalog_cache_revision WHERE id=1');
  return row?.revision ?? '0';
}

function createCatalogCache(pool,shared,onCount) {
  const entries = new Map();
  const counts = {local:{hit:0,miss:0},redis:{hit:0,miss:0}};

  function count(layer,outcome) {
    counts[layer][outcome]++;
    onCount?.(layer,outcome);
  }


  async function read() {
    const revision = await readCatalogRevision(pool);
    const remote = revision==='0' ? null : shared;

    // Callers use fixed keys and loaders for public catalog data only.
    return (key,load) => {
      const entry = entries.get(key);
      const now = Date.now();
      if (entry?.revision === revision && entry.expiresAt > now) {
        count('local',entry.ready?'hit':'miss');
        return entry.value;
      }
      count('local','miss');
      const current = {revision,expiresAt:now+lifetimeMs};
      current.value = Promise.resolve().then(async()=>{
        const sharedKey = `${revision}:${key}`;
        const cached = await remote?.read(sharedKey).catch(()=>undefined);
        const data = cached?.data;
        const validData = key==='base-listing'
          ? rows(data?.items) && Number.isFinite(data?.total) && Number.isInteger(data?.pages) &&
            data?.page===1 && data?.sort==='yeni' && data?.filters && typeof data.filters==='object'
          : rows(data);
        if (validData && Number.isSafeInteger(cached.expiresAt) && cached.expiresAt>Date.now()) {
          count('redis','hit');
          current.expiresAt = Math.min(current.expiresAt,cached.expiresAt);
          return data;
        }
        if (cached!==undefined) count('redis','miss');
        const fresh = await load();
        void remote?.write(sharedKey,{data:fresh,expiresAt:current.expiresAt}).catch(()=>{});
        return fresh;
      }).then(value=>{
        current.ready = true;
        return value;
      }).catch(error=>{
        if (entries.get(key) === current) entries.delete(key);
        throw error;
      });
      entries.set(key,current);
      return current.value;
    };
  }

  return {read,stats:()=>({local:{...counts.local},redis:{...counts.redis}})};
}

module.exports = {createCatalogCache,catalogChanged,readCatalogRevision};
