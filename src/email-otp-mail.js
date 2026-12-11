'use strict';

const { createHash } = require('node:crypto');
const { transaction } = require('./cart-service');
const { emailVerified } = require('./email-verification');
const { emailOtpPath,emailOtpLifetimeMinutes,emailOtpAvailable } = require('./email-otp');
const { renderMail } = require('./order-mail-components');
const { createOrderMailTransport,orderMailAddress } = require('./order-mail-transport');

const retryMinutes = [1,2,3];
const available = "delivery_status='queued' AND available_at<=UTC_TIMESTAMP(6) AND expires_at>UTC_TIMESTAMP(6)";
const purposes = new Map([
  ['login','Hesabına giriş yapmak için'],
  ['enable','İki adımlı doğrulamayı açmak için'],
  ['disable','İki adımlı doğrulamayı kapatmak için']
]);

function renderCodeMail(row,hash,site,to,local) {
  const url = new URL(emailOtpPath,site);
  const title = (local ? '[Yerel test] ' : '')+'Kaya Sneakers doğrulama kodu';
  const message=renderMail({category:'Hesap güvenliği',title,
    description:`${purposes.get(row.purpose)} kodu isteği başlattığın tarayıcıda gir. Bu işlemi sen başlatmadıysan kodu kimseyle paylaşma.`,
    details:[['Doğrulama kodu',row.delivery_code],['Geçerlilik',`İstek anından itibaren ${emailOtpLifetimeMinutes} dakika`]],
    action:'Doğrulama ekranına dön',url:url.href});
  const deliveryKey=createHash('sha256').update('otp-mail:'+hash).digest('hex').slice(0,32);
  return {...message,to,messageId:`<kaya-otp-${deliveryKey}@${site.hostname}>`};
}

async function recordDelivery(db,hash,status,code=null,delay=0) {
  await db.execute(`UPDATE email_otp_challenges SET delivery_status=?,delivery_code=?,delivery_attempts=delivery_attempts+1,
    available_at=UTC_TIMESTAMP(6)+INTERVAL ? MINUTE WHERE challenge_hash=?`,[status,code,delay,hash]);
  return status==='queued' ? 'deferred' : status;
}

async function eligibleAddress(db,user,row,userId) {
  if (!Number(user.verified) || user.email!==row.recipient || !purposes.has(row.purpose) ||
      Boolean(Number(user.email_otp_enabled)) !== (row.purpose!=='enable') || !/^\d{6}$/.test(row.delivery_code ?? '')) return '';
  if (row.purpose==='login') return orderMailAddress(row.recipient);
  if (!row.actor_session_hash) return '';
  const [[actor]]=await db.execute(`SELECT 1 AS active FROM sessions WHERE token_hash=? AND user_id=?
    AND expires_at>UTC_TIMESTAMP(6)`,[row.actor_session_hash,userId]);
  return actor ? orderMailAddress(row.recipient) : '';
}

async function deliver(db,{challenge_hash:hash,user_id:userId},{mail,site,send}) {
  const [[user]]=await db.execute(`SELECT u.email,${emailVerified} AS verified,u.email_otp_enabled
    FROM users u WHERE u.id=? FOR UPDATE`,[userId]);
  if (!user) return;
  const [[row]]=await db.execute(`SELECT recipient,purpose,delivery_code,delivery_attempts,actor_session_hash FROM email_otp_challenges
    WHERE challenge_hash=? AND user_id=? AND ${available} FOR UPDATE`,[hash,userId]);
  if (!row) return;
  const to=await eligibleAddress(db,user,row,userId);
  if (!to) return recordDelivery(db,hash,'failed');

  const local=mail.mode==='local-smtp';
  const preview=mail.mode==='preview' || (local && to.toLowerCase()!==mail.testTo?.toLowerCase());
  if (preview) return recordDelivery(db,hash,'previewed',row.delivery_code);
  try { await send(renderCodeMail(row,hash,site,to,local)); }
  catch (error) {
    const response=Number(error?.responseCode);
    const permanent=error?.code==='SMTP_RECIPIENT_REJECTED' || (error?.code==='EENVELOPE' && response>=500 && response<600);
    const delay=permanent ? undefined : retryMinutes[row.delivery_attempts];
    return delay ? recordDelivery(db,hash,'queued',row.delivery_code,delay) : recordDelivery(db,hash,'failed');
  }
  return recordDelivery(db,hash,'sent');
}

async function processEmailOtpMail(pool,config) {
  const {mail,siteUrl,transport,limit=10}=config;
  const counts={sent:0,previewed:0,deferred:0,failed:0};
  if (!emailOtpAvailable(config)) return counts;
  if (!Number.isInteger(limit) || limit<1 || limit>10) throw new RangeError('Kuyruk limiti geçersiz.');
  const site=new URL(siteUrl);
  await pool.execute('DELETE FROM email_otp_challenges WHERE expires_at<=UTC_TIMESTAMP(6) ORDER BY expires_at LIMIT 64');
  const [rows]=await pool.execute(`SELECT challenge_hash,user_id FROM email_otp_challenges
    WHERE ${available} ORDER BY available_at,challenge_hash LIMIT ${limit}`);
  let ownTransport;
  const send=message=>(transport ?? (ownTransport ??= createOrderMailTransport(mail))).send(message);
  try {
    for (const candidate of rows) {
      const outcome=await transaction(pool,db=>deliver(db,candidate,{mail,site,send}));
      if (outcome) counts[outcome]++;
    }
    return counts;
  } finally {
    if (ownTransport) await ownTransport.close();
  }
}

module.exports={processEmailOtpMail};
