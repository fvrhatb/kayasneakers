'use strict';

// Passenger bu dosyayı require() ile yükler ve listen() çağrısını devralır.
const { loadConfig } = require('./src/config');
const { createPool } = require('./src/db');
const { createApp } = require('./src/app');
const { startOrderMailPreview } = require('./src/order-mail-queue');

const config = loadConfig();
const pool = createPool(config);
const app = createApp({ config, pool });
const host = new URL(config.siteUrl).hostname === '[::1]' ? '::1' : '127.0.0.1';
const mailPreview=['preview','local-smtp'].includes(config.mail?.mode);
const server = mailPreview ? app.listen(config.port,host) : app.listen(config.port);
const stopMailPreview = startOrderMailPreview(pool,config);
let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  stopMailPreview();
  server.close(async () => {
    app.locals.closeCatalogRedis();
    try { await app.locals.closeCatalogStats(); }
    catch { console.warn('Katalog önbellek sayaçları kapanışta kaydedilemedi.'); process.exitCode = 1; }
    await pool.end().catch(() => { process.exitCode = 1; });
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
globalThis.PhusionPassenger?.once('exit', shutdown);
