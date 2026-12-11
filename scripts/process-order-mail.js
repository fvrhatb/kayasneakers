'use strict';

const { loadConfig } = require('../src/config');
const { createPool } = require('../src/db');
const { processMailQueues } = require('../src/order-mail-queue');

async function main() {
  const {mail,siteUrl,db,production} = loadConfig();
  if (!mail || mail.mode === 'disabled') return;
  const pool = createPool({db});
  try {
    const counts = await processMailQueues(pool,{mail,siteUrl,production});
    if (Object.values(counts).some(queue=>Object.values(queue).some(count=>count>0))) console.log(JSON.stringify(counts));
  } finally { await pool.end(); }
}

main().catch(()=>{
  console.error('E-posta kuyruğu çalıştırılamadı. Uygulama ve veritabanı ayarlarını kontrol edin.');
  process.exitCode = 1;
});
