'use strict';

const { transaction } = require('./cart-service');
const { accountSessionsPath } = require('./account-sessions');
const { emailVerified } = require('./email-verification');
const { renderMail } = require('./order-mail-components');
const { createOrderMailTransport,orderMailAddress } = require('./order-mail-transport');
const { pruneLoginDevices } = require('./login-devices');
const { loginReportPath,loginReportDays } = require('./login-report');

const retryMinutes = [1,5,20,60];
const available = "status='queued' AND reported_at IS NULL AND available_at<=UTC_TIMESTAMP(6)";
const loopback = new Set(['127.0.0.1','localhost','[::1]']);
const loginTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});

function renderLoginAlert(row,site,to,testMode) {
  const title=(testMode?'[Yerel test] ':'')+'Yeni cihazdan giriş yapıldı';
  const activeSessions={label:'Aktif oturumları kontrol et',url:new URL(accountSessionsPath,site).href};
  const reportToken=row.report_delivery_token;
  const canReport=typeof reportToken==='string' && reportToken.length===64 && /^[a-f0-9]+$/.test(reportToken);
  const message=renderMail({category:'Hesap güvenliği',title,
    description:canReport
      ? 'Kaya Sneakers hesabına yeni bir tarayıcı oturumundan giriş yapıldı. Bu giriş sana ait değilse aşağıdaki düğmeyle oturumu kapatabilirsin.'
      : 'Kaya Sneakers hesabına yeni bir tarayıcı oturumundan giriş yapıldı. Bu giriş sana ait değilse aktif oturumlarını kontrol et ve şifreni değiştir.',
    details:[['Tarayıcı',row.device_label || 'Tarayıcı bilgisi alınamadı'],
      ['Giriş saati (İstanbul)',loginTime.format(Number(row.signed_in_epoch)*1000)]],
    action:canReport?'Bu giriş bana ait değil':activeSessions.label,
    url:canReport?new URL(loginReportPath+'#'+reportToken,site).href:activeSessions.url,
    secondaryAction:canReport?activeSessions:undefined});
  return {...message,to,messageId:'<kaya-new-login-'+row.request_key+'@'+site.hostname+'>'};
}

async function updateDelivery(db,id,status,delay=0) {
  const retainToken=Number(status==='queued' || status==='previewed');
  await db.execute(`UPDATE login_alerts SET status=?,attempts=attempts+1,
    available_at=UTC_TIMESTAMP(6)+INTERVAL ? MINUTE,report_delivery_token=IF(?,report_delivery_token,NULL)
    WHERE id=?`,[status,delay,retainToken,id]);
}

async function deliver(db,candidate,{mail,site,send}) {
  const [[user]]=await db.execute(`SELECT u.email,${emailVerified} AS verified
    FROM users u WHERE u.id=? FOR UPDATE`,[candidate.user_id]);
  if (!user) return;
  const [[row]]=await db.execute(`SELECT id,recipient,device_label,request_key,attempts,
    IF(signed_in_at>UTC_TIMESTAMP(6)-INTERVAL ${loginReportDays} DAY,report_delivery_token,NULL) AS report_delivery_token,
    TIMESTAMPDIFF(SECOND,'1970-01-01 00:00:00',signed_in_at) AS signed_in_epoch
    FROM login_alerts WHERE id=? AND user_id=? AND ${available} FOR UPDATE`,[candidate.id,candidate.user_id]);
  if (!row) return;
  if (!Number(user.verified) || user.email!==row.recipient) {
    await updateDelivery(db,row.id,'superseded');
    return 'superseded';
  }
  const to=orderMailAddress(row.recipient);
  if (!to) {
    await updateDelivery(db,row.id,'failed');
    return 'failed';
  }

  const local=mail.mode==='local-smtp';
  const preview=mail.mode==='preview' || (local && to.toLowerCase()!==mail.testTo?.toLowerCase());
  const message=renderLoginAlert(row,site,to,local);
  if (!preview) {
    try { await send(message); }
    catch (error) {
      const response=Number(error?.responseCode);
      const permanent=error?.code==='SMTP_RECIPIENT_REJECTED' || (error?.code==='EENVELOPE' && response>=500 && response<600);
      const delay=permanent?undefined:retryMinutes[row.attempts];
      await updateDelivery(db,row.id,delay?'queued':'failed',delay);
      return delay?'deferred':'failed';
    }
  }
  const status=preview?'previewed':'sent';
  await updateDelivery(db,row.id,status);
  return status;
}

async function processLoginAlertMail(pool,{mail,siteUrl,production,transport,limit=10}) {
  const counts={sent:0,previewed:0,deferred:0,failed:0,superseded:0};
  if (!['smtp','preview','local-smtp'].includes(mail?.mode)) return counts;
  if (!Number.isInteger(limit) || limit<1 || limit>10) throw new RangeError('Kuyruk limiti geçersiz.');
  const site=new URL(siteUrl);
  if (mail.mode!=='smtp' && (production || !loopback.has(site.hostname))) return counts;
  await pruneLoginDevices(pool);
  await pool.execute('DELETE FROM login_alerts WHERE signed_in_at<=UTC_TIMESTAMP(6)-INTERVAL 30 DAY ORDER BY signed_in_at LIMIT 64');
  const [rows]=await pool.execute(`SELECT id,user_id FROM login_alerts WHERE ${available} ORDER BY available_at,id LIMIT ${limit}`);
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

module.exports = { processLoginAlertMail };
