'use strict';
const express = require('express');
const { createHmac, timingSafeEqual } = require('node:crypto');

const localHosts = new Set(['localhost','127.0.0.1','[::1]']);
function loadPaymentConfig(env, production, siteUrl) {
  const mode = env.PAYMENT_MODE || 'disabled';
  if (mode === 'disabled') return null;
  if (mode !== 'local-test') throw new Error('PAYMENT_MODE geçersiz.');
  if (production || !localHosts.has(new URL(siteUrl).hostname) ||
      (env.DB_HOST && !['localhost','127.0.0.1','::1'].includes(env.DB_HOST))) {
    throw new Error('Test ödemesi yalnızca yerel uygulama ve yerel test veritabanıyla çalışır.');
  }
  const secret = env.PAYMENT_TEST_SECRET || '';
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('PAYMENT_TEST_SECRET için rastgele üretilmiş 64 hex karakter gerekir.');
  return {mode,secret};
}

class NotificationError extends Error {
  constructor(status) { super('Ödeme bildirimi geçersiz.'); this.status = status; }
}

function signature(secret, timestamp, bytes) {
  return createHmac('sha256',secret).update(timestamp+'.').update(bytes).digest('hex');
}

function createGateway(settings) {
  if (!settings) return null;
  if (settings.mode !== 'local-test') throw new Error('Desteklenmeyen ödeme yöntemi.');
  return {
    mode: settings.mode,
    async createCheckout({attempt}) {
      return {url:'/odeme/durum/'+attempt.reference};
    },
    verify(req) {
      const time = req.get('X-Kaya-Time') || '';
      const sig = req.get('X-Kaya-Signature') || '';
      if (!Buffer.isBuffer(req.body) || !/^\d{10}$/.test(time) || !/^[a-f0-9]{64}$/.test(sig) ||
          Math.abs(Date.now()/1000-Number(time)) > 300 ||
          !timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(signature(settings.secret,time,req.body),'hex'))) {
        throw new NotificationError(401);
      }
      let event;
      try { event = JSON.parse(req.body.toString('utf8')); } catch { throw new NotificationError(400); }
      if (!event || typeof event.reference !== 'string' || !/^[a-f0-9]{32}$/.test(event.reference) ||
          !['success','failed'].includes(event.status) || !Number.isSafeInteger(event.amountCents) ||
          event.amountCents < 0 || typeof event.currency !== 'string' || !/^[A-Z]{3}$/.test(event.currency)) {
        throw new NotificationError(400);
      }
      const {reference,status,amountCents,currency} = event;
      return {reference,status,amountCents,currency};
    }
  };
}

function createNotificationRouter({gateway,pool,settle}) {
  const router = express.Router();
  router.post('/odeme/bildirim', (req,res,next)=>{
    res.set('Cache-Control','no-store');
    if (!gateway) return res.sendStatus(404);
    next();
  },express.raw({type:'application/json',limit:'16kb',inflate:false}),async (req,res,next)=>{
    try {
      const event = gateway.verify(req);
      const result = await settle(pool,event);
      return res.json({status:result.status});
    } catch(err) {
      if (err.status >= 400 && err.status < 500) return res.sendStatus(err.status);
      next(err);
    }
  });
  return router;
}

module.exports = {loadPaymentConfig, createGateway, createNotificationRouter, signature};
