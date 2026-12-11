'use strict';

const { transaction } = require('./cart-service');
const { renderMail } = require('./order-mail-components');
const { createOrderMailTransport,orderMailAddress } = require('./order-mail-transport');
const { resetPasswordPath,resetLifetimeMinutes } = require('./password-reset');

const retryMinutes = [1,5,15];
const available = "r.status='queued' AND r.available_at<=UTC_TIMESTAMP(6) AND r.expires_at>UTC_TIMESTAMP(6)";
const loopback = new Set(['127.0.0.1','localhost','[::1]']);

function renderResetMail(row,site,to,testMode) {
  const url=new URL(resetPasswordPath+'#'+row.delivery_token,site);
  const title=(testMode?'[Yerel test] ':'')+'Şifreni sıfırla';
  const message=renderMail({category:'Hesap güvenliği',title,
    description:'Kaya Sneakers hesabın için yeni bir şifre belirlemek üzere bağlantıyı aç. Bu isteği sen göndermediysen e-postayı silebilirsin.',
    details:[['Geçerlilik',resetLifetimeMinutes+' dakika'],['Sıfırlama kodu',row.delivery_token]],action:'Şifreni sıfırla',url:url.href});
  return {...message,to,messageId:`<kaya-reset-${row.request_key}@${site.hostname}>`};
}

async function retryOrFail(db,row,error) {
  const response=Number(error?.responseCode);
  const permanent=error?.code==='SMTP_RECIPIENT_REJECTED' || (error?.code==='EENVELOPE' && response>=500 && response<600);
  const delay=permanent?undefined:retryMinutes[row.attempts];
  await db.execute(`UPDATE password_resets SET status=?,delivery_token=?,attempts=attempts+1,
    available_at=UTC_TIMESTAMP(6)+INTERVAL ? MINUTE WHERE user_id=?`,
  [delay?'queued':'failed',delay?row.delivery_token:null,delay ?? 0,row.user_id]);
  return delay?'deferred':'failed';
}

async function deliver(db,candidate,{mail,site,send}) {
  const [[user]]=await db.execute('SELECT email FROM users WHERE id=? AND password_hash IS NOT NULL FOR UPDATE',
    [candidate.user_id]);
  if (!user) return;
  const [[queued]]=await db.execute(`SELECT r.email,r.request_key,r.delivery_token,r.attempts FROM password_resets r
    WHERE r.user_id=? AND r.email=? AND r.request_key=? AND ${available} FOR UPDATE`,
  [candidate.user_id,user.email,candidate.request_key]);
  if (!queued) return;
  const row={...queued,user_id:candidate.user_id};
  const to=orderMailAddress(row.email);
  const local=mail.mode==='local-smtp';
  const preview=mail.mode==='preview' || (local && to.toLowerCase()!==mail.testTo?.toLowerCase());
  if (!to || typeof row.delivery_token!=='string' || !/^[a-f0-9]{64}$/.test(row.delivery_token)) {
    await db.execute('UPDATE password_resets SET status=?,delivery_token=? WHERE user_id=?',['failed',null,row.user_id]);
    return 'failed';
  }
  if (!preview) {
    try { await send(renderResetMail(row,site,to,local)); }
    catch (error) { return retryOrFail(db,row,error); }
  }
  const status=preview?'previewed':'sent';
  await db.execute('UPDATE password_resets SET status=?,delivery_token=?,attempts=attempts+1 WHERE user_id=?',
    [status,preview?row.delivery_token:null,row.user_id]);
  return status;
}

async function processPasswordResetMail(pool,{mail,siteUrl,production,transport,limit=10}) {
  const counts={sent:0,previewed:0,deferred:0,failed:0};
  if (!['smtp','preview','local-smtp'].includes(mail?.mode)) return counts;
  if (!Number.isInteger(limit) || limit<1 || limit>10) throw new RangeError('Kuyruk limiti geçersiz.');
  const site=new URL(siteUrl);
  if (mail.mode!=='smtp' && (production || !loopback.has(site.hostname))) return counts;
  await pool.execute('DELETE FROM password_resets WHERE expires_at<=UTC_TIMESTAMP(6) ORDER BY expires_at LIMIT 64');
  const [rows]=await pool.execute(`SELECT r.user_id,r.request_key FROM password_resets r
    JOIN users u ON u.id=r.user_id AND u.email=r.email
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

module.exports = { processPasswordResetMail };
