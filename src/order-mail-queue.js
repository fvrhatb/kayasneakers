'use strict';

const { renderOrderEmail } = require('./order-mail-message');
const { mailSource,mailContentFields,testPaymentRejectionKind,productReviewRejectionKind } = require('./order-mail-outbox');
const { createOrderMailTransport,orderMailAddress } = require('./order-mail-transport');
const { processStockAlertMail } = require('./stock-alert-mail');
const { processEmailVerificationMail } = require('./email-verification');
const { processPasswordResetMail } = require('./password-reset-mail');
const { processEmailChangeMail } = require('./email-change-mail');
const { processLoginAlertMail } = require('./login-alert-mail');
const { processEmailOtpMail } = require('./email-otp-mail');

const retryMinutes = [1,5,20,60];
const knownErrors = new Set(['ETIMEDOUT','EAUTH','ECONNECTION','ESOCKET','EENVELOPE','SMTP_RECIPIENT_REJECTED']);
const queueLock = "SHA2(CONCAT(DATABASE(), ':kaya-order-mail'),256)";

function messageFor(row, siteUrl, testTo) {
  const to = orderMailAddress(row.customer_email);
  if (!to) throw new Error('Alıcı adresi geçersiz.');
  return {...renderOrderEmail(row,siteUrl,{localTest:Boolean(testTo)}),to:testTo ?? to,
    messageId:`<kaya-order-${row.reference}.${row.id}@${new URL(siteUrl).hostname}>`};
}

async function failure(db, row, code, permanent) {
  const minutes = permanent ? undefined : retryMinutes[row.attempts];
  await db.execute(`UPDATE order_emails SET attempts=attempts+1,status=?,last_error=?,
    available_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL ? MINUTE) WHERE id=? AND status='queued'`,
  [minutes === undefined ? 'failed' : 'queued',code,minutes ?? 0,row.id]);
  return minutes === undefined ? 'failed' : 'deferred';
}

async function superseded(db, row) {
  if (row.kind === 'order_confirmed') return false;
  if (row.kind===testPaymentRejectionKind) {
    if (row.payment_status==='failed') return false;
  } else if (row.kind===productReviewRejectionKind) {
    const [[current]]=await db.execute(`SELECT u.email FROM product_reviews r JOIN users u ON u.id=r.user_id
      JOIN products p ON p.id=r.product_id WHERE r.id=CAST(? AS UNSIGNED) AND r.review_version=?
      AND r.moderation_status='rejected' AND p.status='published'`,[row.reference,row.review_version]);
    if (current) {
      row.customer_email=current.email;
      return false;
    }
  } else {
    const group = row.event_key.slice(0,row.event_key.lastIndexOf(':')+1);
    const [[newer]] = await db.execute(`SELECT id FROM order_emails
      WHERE order_id=? AND kind=? AND id>? AND status IN ('sent','previewed') AND LEFT(event_key,?)=? LIMIT 1`,
    [row.order_id,row.kind,row.id,group.length,group]);
    if (!newer) return false;
  }
  await db.execute("UPDATE order_emails SET status='failed',last_error='MAIL_SUPERSEDED' WHERE id=? AND status='queued'",[row.id]);
  return true;
}

async function processOrderMail(pool, {mail,siteUrl,transport,limit=10}) {
  const counts = {sent:0,previewed:0,deferred:0,failed:0,superseded:0};
  if (!['smtp','preview','local-smtp'].includes(mail?.mode)) return counts;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new RangeError('Kuyruk limiti geçersiz.');
  const db = await pool.getConnection();
  let locked = false;
  let ownTransport;
  try {
    const [[lock]] = await db.query(`SELECT GET_LOCK(${queueLock},0) AS acquired`);
    if (lock.acquired !== 1) return counts;
    locked = true;
    const local = mail.mode === 'local-smtp';
    const [rows] = await db.execute(`SELECT m.id,m.order_id,m.event_key,m.attempts,m.review_version,${mailContentFields},
      COALESCE(p.customer_email,o.customer_email) AS customer_email,p.status AS payment_status ${mailSource}
      WHERE m.status='queued' AND m.available_at<=UTC_TIMESTAMP(6)
      ORDER BY m.available_at,m.id LIMIT ${limit}`);
    for (const row of rows) {
      if (await superseded(db,row)) {
        counts.superseded++;
        continue;
      }
      const testTo = local && mail.testTo && orderMailAddress(row.customer_email).toLowerCase() === mail.testTo.toLowerCase()
        ? mail.testTo : undefined;
      const preview = mail.mode==='preview' || (!testTo && (local || row.kind===testPaymentRejectionKind));
      let message;
      try { message = messageFor(row,siteUrl,testTo); }
      catch {
        counts[await failure(db,row,'MAIL_MESSAGE_INVALID',true)]++;
        continue;
      }
      if (!preview) {
        if (!transport && !ownTransport) ownTransport = createOrderMailTransport(mail);
        const driver = transport ?? ownTransport;
        try { await driver.send(message); }
        catch (error) {
          const code = knownErrors.has(error?.code) ? error.code : 'MAIL_SEND_FAILED';
          const response = Number(error?.responseCode);
          const recipientRejected = code==='SMTP_RECIPIENT_REJECTED' || (code==='EENVELOPE' && response>=500 && response<600);
          counts[await failure(db,row,code,recipientRejected)]++;
          continue;
        }
      }
      const status = preview ? 'previewed' : 'sent';
      await db.execute(`UPDATE order_emails SET attempts=attempts+1,status=?,last_error=NULL,sent_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='queued'`,[status,row.id]);
      counts[status]++;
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

async function processMailQueues(pool,config) {
  const settled = await Promise.allSettled([
    processOrderMail(pool,config),processStockAlertMail(pool,config),processEmailVerificationMail(pool,config),
    processPasswordResetMail(pool,config),processEmailChangeMail(pool,config),processLoginAlertMail(pool,config),
    processEmailOtpMail(pool,config)
  ]);
  const failed = settled.filter(result=>result.status==='rejected');
  if (failed.length) throw new AggregateError(failed.map(result=>result.reason),'E-posta kuyruğu çalıştırılamadı.');
  const [orders,stockAlerts,verification,passwordReset,emailChanges,loginAlerts,emailOtp] = settled.map(result=>result.value);
  return {orders,stockAlerts,verification,passwordReset,emailChanges,loginAlerts,emailOtp};
}

function startOrderMailPreview(pool, config) {
  if (!['preview','local-smtp'].includes(config.mail?.mode)) return () => {};
  let running=false;
  const timer = setInterval(async()=>{
    if (running) return;
    running=true;
    try { await processMailQueues(pool,config); }
    catch { console.error('E-posta önizleme kuyruğu çalıştırılamadı.'); }
    finally { running=false; }
  },2000).unref();
  return ()=>clearInterval(timer);
}

module.exports = { processOrderMail, processMailQueues, startOrderMailPreview };
