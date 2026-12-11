'use strict';

const { transaction } = require('./cart-service');
const { renderMail } = require('./order-mail-components');
const { createOrderMailTransport,orderMailAddress } = require('./order-mail-transport');
const { emailChangeConfirmPath,emailChangeLifetimeMinutes } = require('./email-change');

const retryMinutes = [1,5,15,30];
const available = "r.status='queued' AND r.available_at<=UTC_TIMESTAMP(6) AND r.expires_at>UTC_TIMESTAMP(6)";
const loopback = new Set(['127.0.0.1','localhost','[::1]']);

function renderChangeMail(row,site,to,testMode) {
  const url=new URL(emailChangeConfirmPath+'#'+row.delivery_token,site);
  const title=(testMode?'[Yerel test] ':'')+'Yeni e-posta adresini doğrula';
  const message=renderMail({category:'Hesap güvenliği',title,
    description:'Kaya Sneakers hesabında bu adresi kullanmaya başlamak için bağlantıyı aç ve değişikliği onayla. Bu isteği sen göndermediysen e-postayı silebilirsin.',
    details:[['Geçerlilik',emailChangeLifetimeMinutes+' dakika'],['Doğrulama kodu',row.delivery_token]],
    action:'Yeni e-posta adresini doğrula',url:url.href});
  return {...message,to,messageId:`<kaya-email-change-${row.request_key}@${site.hostname}>`};
}

async function retryOrFail(db,row,error) {
  const response=Number(error?.responseCode);
  const permanent=error?.code==='SMTP_RECIPIENT_REJECTED' || (error?.code==='EENVELOPE' && response>=500 && response<600);
  const delay=permanent?undefined:retryMinutes[row.attempts];
  await db.execute(`UPDATE email_changes SET status=?,delivery_token=?,attempts=attempts+1,
    available_at=UTC_TIMESTAMP(6)+INTERVAL ? MINUTE WHERE user_id=? AND request_key=?`,
  [delay?'queued':'failed',delay?row.delivery_token:null,delay ?? 0,row.user_id,row.request_key]);
  return delay?'deferred':'failed';
}

async function deliver(db,candidate,{mail,site,send}) {
  const [[user]]=await db.execute('SELECT email FROM users WHERE id=? AND password_hash IS NOT NULL FOR UPDATE',
    [candidate.user_id]);
  if (!user) return;
  const [[queued]]=await db.execute(`SELECT r.new_email,r.request_key,r.delivery_token,r.attempts FROM email_changes r
    WHERE r.user_id=? AND r.old_email=? AND r.request_key=? AND ${available} FOR UPDATE`,
  [candidate.user_id,user.email,candidate.request_key]);
  if (!queued) return;
  const row={...queued,user_id:candidate.user_id};
  const to=orderMailAddress(row.new_email);
  if (!to || typeof row.delivery_token!=='string' || !/^[a-f0-9]{64}$/.test(row.delivery_token)) {
    await db.execute('UPDATE email_changes SET status=?,delivery_token=? WHERE user_id=? AND request_key=?',
      ['failed',null,row.user_id,row.request_key]);
    return 'failed';
  }

  const local=mail.mode==='local-smtp';
  const preview=mail.mode==='preview' || (local && to.toLowerCase()!==mail.testTo?.toLowerCase());
  if (!preview) {
    try { await send(renderChangeMail(row,site,to,local)); }
    catch (error) { return retryOrFail(db,row,error); }
  }
  const status=preview?'previewed':'sent';
  await db.execute('UPDATE email_changes SET status=?,delivery_token=?,attempts=attempts+1 WHERE user_id=? AND request_key=?',
    [status,preview?row.delivery_token:null,row.user_id,row.request_key]);
  return status;
}

async function processEmailChangeMail(pool,{mail,siteUrl,production,transport,limit=10}) {
  const counts={sent:0,previewed:0,deferred:0,failed:0};
  if (!['smtp','preview','local-smtp'].includes(mail?.mode)) return counts;
  if (!Number.isInteger(limit) || limit<1 || limit>10) throw new RangeError('Kuyruk limiti geçersiz.');
  const site=new URL(siteUrl);
  if (mail.mode!=='smtp' && (production || !loopback.has(site.hostname))) return counts;
  await pool.execute('DELETE FROM email_changes WHERE expires_at<=UTC_TIMESTAMP(6) ORDER BY expires_at LIMIT 64');
  const [rows]=await pool.execute(`SELECT r.user_id,r.request_key FROM email_changes r
    JOIN users u ON u.id=r.user_id AND u.email=r.old_email
    WHERE ${available} AND u.password_hash IS NOT NULL ORDER BY r.available_at,r.user_id LIMIT ${limit}`);
  let ownTransport;
  const send=message=>(transport ?? (ownTransport ??= createOrderMailTransport(mail))).send(message);
  try {
    for (const row of rows) {
      const result=await transaction(pool,db=>deliver(db,row,{mail,site,send}));
      if (result) counts[result]++;
    }
    return counts;
  } finally {
    if (ownTransport) await ownTransport.close();
  }
}

module.exports = { processEmailChangeMail };
