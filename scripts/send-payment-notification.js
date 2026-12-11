'use strict';
// Local operator helper for a signed test notification.
const {loadConfig} = require('../src/config');
const {signature} = require('../src/payment-gateway');

async function main() {
  const config = loadConfig();
  if (config.payment?.mode !== 'local-test') throw new Error('Yerel test ödeme modu açık olmalı.');
  const [reference,status,minor] = process.argv.slice(2);
  if (!/^[a-f0-9]{32}$/.test(reference || '') || !['success','failed'].includes(status) ||
      !/^\d{1,12}$/.test(minor || '')) {
    throw new Error('Kullanım: npm run payment:test -- <referans> <success|failed> <kuruş>');
  }
  const body = JSON.stringify({reference,status,amountCents:Number(minor),currency:'TRY'});
  const timestamp = String(Math.floor(Date.now()/1000));
  const response = await fetch(new URL('/odeme/bildirim',config.siteUrl),{
    method:'POST',redirect:'error',body,headers:{'Content-Type':'application/json','X-Kaya-Time':timestamp,
      'X-Kaya-Signature':signature(config.payment.secret,timestamp,Buffer.from(body))}
  });
  if (!response.ok) throw new Error('Bildirim kabul edilmedi (HTTP '+response.status+').');
  const {status:state} = await response.json();
  console.log('Ödeme durumu:',state);
}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
