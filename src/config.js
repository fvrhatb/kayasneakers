'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isIP } = require('node:net');
const { loadPaymentConfig } = require('./payment-gateway');
const { loadGoogleConfig } = require('./google-auth');
const { loadMailConfig } = require('./order-mail-transport');

function required(env, key) {
  if (!env[key]?.trim()) throw new Error(key + ' ayarlanmalı.');
  return env[key];
}

function integer(value, fallback, max, label) {
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) {
    throw new Error(label + ' geçersiz.');
  }
  return Number(value);
}

function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const port = integer(env.PORT, 3000, 65535, 'PORT');
  const url = production ? required(env, 'SITE_URL') : env.SITE_URL || 'http://localhost:' + port;
  let site;
  try { site = new URL(url); } catch { throw new Error('SITE_URL geçersiz.'); }
  if (!['https:', 'http:'].includes(site.protocol) || site.username || site.password ||
      site.search || site.hash || site.pathname !== '/' || (production && site.protocol !== 'https:')) {
    throw new Error('SITE_URL mağazanın kök adresi olmalı. Production için HTTPS kullanın.');
  }

  const host = required(env, 'DB_HOST').trim();
  const local = ['localhost', '127.0.0.1', '::1'].includes(host);
  const tls = env.DB_TLS || 'verify';
  if (!['off', 'verify'].includes(tls) || (tls === 'off' && !local)) {
    throw new Error('DB_TLS uzak MySQL için verify olmalı.');
  }
  if (tls === 'verify' && isIP(host)) {
    throw new Error('DB_HOST için TLS sertifikasıyla eşleşen sunucu adını girin.');
  }
  const ssl = tls === 'verify' ? { rejectUnauthorized: true, verifyIdentity: true, minVersion: 'TLSv1.2' } : undefined;
  if (ssl && env.DB_CA_FILE) ssl.ca = fs.readFileSync(env.DB_CA_FILE, 'utf8');

  const db = {
    host, port: integer(env.DB_PORT, 3306, 65535, 'DB_PORT'),
    user: required(env, 'DB_USER'), password: required(env, 'DB_PASSWORD'),
    database: required(env, 'DB_NAME'), ssl, charset: 'utf8mb4', timezone: 'Z',
    connectionLimit: integer(env.DB_POOL_SIZE, 4, 12, 'DB_POOL_SIZE'),
    waitForConnections: true, queueLimit: 32, connectTimeout: 5000,
    enableKeepAlive: true, multipleStatements: false
  };
  const root = path.resolve(__dirname, '..');
  const mediaPath = production ? required(env, 'MEDIA_DIR') : env.MEDIA_DIR || path.join(root, 'uploads');
  const mediaDir = path.resolve(mediaPath);
  const relative = path.relative(root, mediaDir);
  if (production && (!path.isAbsolute(mediaPath) || !relative ||
      (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)))) {
    throw new Error('MEDIA_DIR canlı ortamda uygulama kökünün dışında mutlak bir yol olmalı.');
  }
  return { production, siteUrl: site.origin, port, db, mediaDir,
    catalogRedisUrl: env.REDIS_URL?.trim() || undefined,
    payment: loadPaymentConfig(env,production,site.origin), google: loadGoogleConfig(env,site),
    mail: loadMailConfig(env,{production,siteUrl:site.origin,dbHost:host}),
    trustLoopback: env.TRUST_LOOPBACK_PROXY === '1' };
}

module.exports = { loadConfig };
