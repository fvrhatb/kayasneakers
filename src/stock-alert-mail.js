'use strict';

const { renderMail } = require('./order-mail-components');
const { createOrderMailTransport,orderMailAddress } = require('./order-mail-transport');
const { availableStock } = require('./stock');

const retryMinutes = [1,5,20,60];
const smtpErrors = new Set(['ETIMEDOUT','EAUTH','ECONNECTION','ESOCKET','EENVELOPE','SMTP_RECIPIENT_REJECTED']);
const queueLock = "SHA2(CONCAT(DATABASE(), ':kaya-stock-alert-mail'),256)";
const waiting = "status='waiting' AND available_at<=UTC_TIMESTAMP(6)";
const eligible = `FROM stock_alerts a JOIN users u ON u.id=a.user_id JOIN variants v ON v.id=a.variant_id
  JOIN products p ON p.id=v.product_id
  WHERE a.status='waiting' AND a.available_at<=UTC_TIMESTAMP(6) AND p.status='published' AND p.price>0
    AND (u.email_verified_at IS NOT NULL OR u.google_subject IS NOT NULL)
    AND BINARY v.color=BINARY a.wanted_color AND BINARY v.size_label=BINARY a.wanted_size AND ${availableStock}>0`;

function renderStockAlert(row,siteUrl,to,localTest) {
  const title = localTest ? '[Yerel test] Beklediğiniz numara stokta' : 'Beklediğiniz numara stokta';
  const url = new URL(`/urun/${encodeURIComponent(row.slug)}#sku-${row.variant_id}`,siteUrl);
  const message = renderMail({category:'Stok bildirimi',title,
    description:'Bildirim istediğiniz renk ve numara yeniden satışta. Güncel stoğu ürün sayfasından kontrol edebilirsiniz.',
    details:[['Ürün',row.name],['Renk',row.color],['Numara',row.size_label]],action:'Ürüne git',url:url.href});
  return {...message,to,messageId:`<kaya-stock-${row.delivery_key}@${url.hostname}>`};
}

async function markFailure(db,row,code,permanent) {
  const minutes = permanent ? undefined : retryMinutes[row.attempts];
  await db.execute(`UPDATE stock_alerts SET attempts=attempts+1,status=?,last_error=?,
    available_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL ? MINUTE) WHERE id=?`,
  [minutes===undefined?'failed':'waiting',code,minutes ?? 0,row.id]);
  return minutes===undefined?'failed':'deferred';
}

async function deliver(db,id,{mail,siteUrl,send}) {
  await db.beginTransaction();
  try {
    // Lock only the subscription so cancellation serializes with delivery.
    const [[subscription]] = await db.execute(`SELECT id FROM stock_alerts WHERE id=? AND ${waiting} FOR UPDATE`,[id]);
    let outcome;
    if (subscription) {
      const [[row]] = await db.execute(`SELECT a.id,a.variant_id,a.delivery_key,a.attempts,u.email,p.name,p.slug,v.color,v.size_label
        ${eligible} AND a.id=?`,[id]);
      if (row) outcome = await deliverAvailable(db,row,mail,siteUrl,send);
    }
    await db.commit();
    return outcome;
  } catch (error) {
    await db.rollback();
    throw error;
  }
}

async function deliverAvailable(db,row,mail,siteUrl,send) {
  const to = orderMailAddress(row.email);
  if (!to) return markFailure(db,row,'MAIL_MESSAGE_INVALID',true);
  const local = mail.mode==='local-smtp';
  const testTo = local && to.toLowerCase() === mail.testTo?.toLowerCase() ? mail.testTo : undefined;
  const preview = mail.mode==='preview' || (local && !testTo);
  if (!preview) {
    const message = renderStockAlert(row,siteUrl,testTo ?? to,Boolean(testTo));
    try { await send(message); }
    catch (error) {
      const code = smtpErrors.has(error?.code) ? error.code : 'MAIL_SEND_FAILED';
      const response = Number(error?.responseCode);
      const rejected = code==='SMTP_RECIPIENT_REJECTED' || (code==='EENVELOPE' && response>=500 && response<600);
      return markFailure(db,row,code,rejected);
    }
  }
  const status = preview?'previewed':'sent';
  await db.execute(`UPDATE stock_alerts SET attempts=attempts+1,status=?,last_error=NULL,sent_at=UTC_TIMESTAMP(6)
    WHERE id=?`,[status,row.id]);
  return status;
}

async function processStockAlertMail(pool,{mail,siteUrl,transport,limit=10}) {
  const counts = {sent:0,previewed:0,deferred:0,failed:0};
  if (!['smtp','preview','local-smtp'].includes(mail?.mode)) return counts;
  if (!Number.isInteger(limit) || limit<1 || limit>10) throw new RangeError('Kuyruk limiti geçersiz.');
  const db = await pool.getConnection();
  let locked = false;
  let ownTransport;
  try {
    const [[lock]] = await db.query(`SELECT GET_LOCK(${queueLock},0) AS acquired`);
    if (lock.acquired!==1) return counts;
    locked = true;
    const [rows] = await db.execute(`SELECT a.id ${eligible} ORDER BY a.available_at,a.id LIMIT ${limit}`);
    const send = message=>{
      const driver = transport ?? (ownTransport ??= createOrderMailTransport(mail));
      return driver.send(message);
    };
    for (const {id} of rows) {
      const result = await deliver(db,id,{mail,siteUrl,send});
      if (result) counts[result]++;
    }
    return counts;
  } finally {
    try {
      if (ownTransport) await ownTransport.close();
    } finally {
      try {
        if (locked) await db.query(`SELECT RELEASE_LOCK(${queueLock})`);
        db.release();
      } catch (error) {
        db.destroy();
        throw error;
      }
    }
  }
}

module.exports = { processStockAlertMail };
