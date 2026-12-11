'use strict';

const {createHash} = require('node:crypto');

const maxBytes = 256 * 1024;
const retryPauseMs = 2_000;

function createCatalogRedis(config) {
  if (!config.catalogRedisUrl) return null;
  const {host,port,database} = config.db;
  const namespace = createHash('sha256').update(JSON.stringify([config.siteUrl,host,port,database])).digest('hex');
  const prefix = `kaya:catalog:v1:${namespace}:`;
  let client, TimeoutError;
  try {
    const redis = require('@redis/client');
    TimeoutError = redis.TimeoutError;
    client = redis.createClient({
      url:config.catalogRedisUrl,
      socket:{connectTimeout:700,socketTimeout:10_000,reconnectStrategy:retries=>Math.min(1000 * 2**retries,10_000)},
      pingInterval:5_000,
      disableClientInfo:true,
      disableOfflineQueue:true,
      commandsQueueMaxLength:64,
      commandOptions:{timeout:150,rejectInFlight:true}
    });
  } catch {
    console.warn('Katalog Redis adresi geçersiz. Yerel önbellek etkin.');
    return null;
  }

  let retryAt = 0;
  let reported = false;
  let closing = false;
  let restart;
  function connect() {
    void client.connect().catch(unavailable);
  }
  function unavailable(error) {
    if (closing) return;
    retryAt = Date.now() + retryPauseMs;
    if (!reported) {
      reported = true;
      console.warn('Katalog Redis bağlantısı kullanılamıyor. Yerel önbellek etkin.');
    }
    if (error instanceof TimeoutError && client.isReady) {
      client.destroy();
      restart = setTimeout(connect,retryPauseMs);
      restart.unref();
    }
  }
  const canUse = ()=>client.isReady && Date.now() >= retryAt;
  client.on('error',unavailable);
  client.on('ready',()=>{retryAt=0;reported=false;});
  connect();

  return {
    async status() {
      if (!client.isReady) return 'offline';
      if (canUse()) {
        const key = prefix+'status';
        try {
          const written = await client.set(key,'1',{expiration:{type:'EX',value:5}});
          if (written==='OK' && await client.get(key)==='1' && canUse()) return 'ready';
        } catch (error) { unavailable(error); }
      }
      return client.isReady ? 'limited' : 'offline';
    },
    async read(key) {
      // Undefined means Redis could not be consulted. Null is a completed miss.
      if (!canUse()) return;
      let raw;
      try { raw = await client.get(prefix+key); }
      catch (error) { unavailable(error); return; }
      if (typeof raw!=='string' || Buffer.byteLength(raw)>maxBytes) return null;
      try { return JSON.parse(raw); }
      catch { return null; }
    },
    async write(key,entry) {
      if (!canUse()) return;
      const ttl = entry.expiresAt-Date.now();
      if (ttl<=0) return;
      const json = JSON.stringify(entry);
      if (Buffer.byteLength(json)>maxBytes) return;
      try { await client.set(prefix+key,json,{expiration:{type:'PX',value:ttl}}); }
      catch (error) { unavailable(error); }
    },
    close() {
      closing = true;
      clearTimeout(restart);
      if (client.isOpen) client.destroy();
    }
  };
}

module.exports = {createCatalogRedis};
