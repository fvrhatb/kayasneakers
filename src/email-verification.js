'use strict';

const { createHash,randomBytes } = require('node:crypto');
const { transaction } = require('./cart-service');
const { renderMail } = require('./order-mail-components');
const { createOrderMailTransport,orderMailAddress } = require('./order-mail-transport');

const verificationPath = '/hesabim/eposta-dogrula';
const verificationProfile = '/hesabim/profil#eposta-dogrulama';
const emailVerified = '(u.email_verified_at IS NOT NULL OR u.google_subject IS NOT NULL)';
const available = "status='queued' AND available_at<=UTC_TIMESTAMP(6) AND expires_at>UTC_TIMESTAMP(6)";
const sendModes = new Set(['smtp','local-smtp','preview']);
const retryDelay = [1,5,20,60];
const tokenHash = token=>createHash('sha256').update(token).digest('hex');

function localPreview(config) {
  return !config.production && ['preview','local-smtp'].includes(config.mail?.mode) &&
    ['127.0.0.1','localhost','[::1]'].includes(new URL(config.siteUrl).hostname);
}

function queueEmailVerification(db,userId,email) {
  const token=randomBytes(32).toString('hex');
  return db.execute(`INSERT INTO email_verifications(user_id,email,request_key,token_hash,delivery_token,requested_at,available_at,expires_at)
    VALUES (?,?,?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)+INTERVAL 24 HOUR)`,
  [userId,email,randomBytes(16).toString('hex'),tokenHash(token),token]);
}

async function lockAccount(db,userId) {
  const [[user]] = await db.execute(`SELECT u.email,${emailVerified} AS verified FROM users u WHERE u.id=? FOR UPDATE`,[userId]);
  return user;
}

function resendEmailVerification(pool,userId) {
  return transaction(pool,async db=>{
    const user = await lockAccount(db,userId);
    if (!user || user.verified) return 'verified';
    const [[current]] = await db.execute(`SELECT requested_at>UTC_TIMESTAMP(6)-INTERVAL 2 MINUTE AS cooling
      FROM email_verifications WHERE user_id=? FOR UPDATE`,[userId]);
    if (current?.cooling) return 'limited';
    await db.execute('DELETE FROM email_verifications WHERE user_id=?',[userId]);
    await queueEmailVerification(db,userId,user.email);
    return 'queued';
  });
}

function confirmEmailVerification(pool,userId,token) {
  if (typeof token!=='string' || !/^[a-f0-9]{64}$/.test(token)) return false;
  return transaction(pool,async db=>{
    const user = await lockAccount(db,userId);
    if (!user || user.verified) return false;
    const [[row]] = await db.execute(`SELECT user_id FROM email_verifications
      WHERE user_id=? AND email=? AND token_hash=? AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE`,
    [userId,user.email,tokenHash(token)]);
    if (!row) return false;
    await db.execute('UPDATE users SET email_verified_at=UTC_TIMESTAMP(6) WHERE id=?',[userId]);
    await db.execute('DELETE FROM email_verifications WHERE user_id=?',[userId]);
    return true;
  });
}

async function emailVerificationInfo(pool,user,config) {
  if (user.email_verified) return {status:'verified'};
  if (!sendModes.has(config.mail?.mode)) return {status:'disabled'};
  const [[row]] = await pool.execute(`SELECT status,delivery_token FROM email_verifications
    WHERE user_id=? AND email=? AND expires_at>UTC_TIMESTAMP(6)`,[user.id,user.email]);
  if (!row) return {status:'missing'};
  const previewUrl = row.status==='previewed' && row.delivery_token && localPreview(config)
    ? verificationPath+'#'+row.delivery_token : undefined;
  return {status:row.status,previewUrl};
}

function renderVerification(row,siteUrl,token,isTest) {
  const url=new URL(verificationPath+'#'+token,siteUrl);
  const title=(isTest?'[Yerel test] ':'')+'E-postanı doğrula';
  const message=renderMail({category:'Hesap güvenliği',title,
    description:'Kaya Sneakers hesabında bu e-posta adresini doğrulamak için bağlantıyı aç. Bu hesabı sen oluşturmadıysan e-postayı silebilirsin.',
    details:[['Geçerlilik','24 saat'],['Doğrulama kodu',token]],action:'E-postanı doğrula',url:url.href});
  return {...message,to:row.email,messageId:`<kaya-verify-${row.request_key}@${url.hostname}>`};
}

async function sendVerification(db,userId,{mail,siteUrl,previewAllowed,send}) {
  const user=await lockAccount(db,userId);
  if (!user || user.verified) return;
  const [[row]]=await db.execute(`SELECT email,request_key,delivery_token,attempts FROM email_verifications
    WHERE user_id=? AND email=? AND ${available} FOR UPDATE`,[userId,user.email]);
  if (!row) return;
  const to=orderMailAddress(row.email);
  const local=mail.mode==='local-smtp';
  const preview=mail.mode==='preview' || (local && to?.toLowerCase()!==mail.testTo?.toLowerCase());
  if (!to || !row.delivery_token || (preview && !previewAllowed)) {
    await db.execute("UPDATE email_verifications SET status='failed',delivery_token=NULL WHERE user_id=?",[userId]);
    return 'failed';
  }
  if (!preview) {
    try { await send(renderVerification({...row,email:to},siteUrl,row.delivery_token,local)); }
    catch (error) {
      const rejected=error?.code==='SMTP_RECIPIENT_REJECTED' || (error?.code==='EENVELOPE' && Number(error.responseCode)>=500);
      const delay=rejected ? undefined : retryDelay[row.attempts];
      await db.execute(`UPDATE email_verifications SET status=?,attempts=attempts+1,
        delivery_token=?,available_at=UTC_TIMESTAMP(6)+INTERVAL ? MINUTE WHERE user_id=?`,
      [delay?'queued':'failed',delay?row.delivery_token:null,delay ?? 0,userId]);
      return delay?'deferred':'failed';
    }
  }
  const status=preview?'previewed':'sent';
  await db.execute(`UPDATE email_verifications SET status=?,delivery_token=?,attempts=attempts+1 WHERE user_id=?`,
  [status,preview?row.delivery_token:null,userId]);
  return status;
}

async function processEmailVerificationMail(pool,config) {
  const {mail,siteUrl,transport,limit=10}=config;
  const counts={sent:0,previewed:0,deferred:0,failed:0};
  if (!sendModes.has(mail?.mode)) return counts;
  if (!Number.isInteger(limit) || limit<1 || limit>10) throw new RangeError('Kuyruk limiti geçersiz.');
  await pool.execute('DELETE FROM email_verifications WHERE expires_at<=UTC_TIMESTAMP(6) ORDER BY expires_at LIMIT 64');
  const [rows]=await pool.execute(`SELECT v.user_id FROM email_verifications v JOIN users u ON u.id=v.user_id AND u.email=v.email
    WHERE ${available} AND NOT ${emailVerified} ORDER BY available_at,v.user_id LIMIT ${limit}`);
  const previewAllowed=localPreview(config);
  let driver;
  const send=message=>(transport ?? (driver ??= createOrderMailTransport(mail))).send(message);
  try {
    for (const {user_id} of rows) {
      const outcome=await transaction(pool,db=>sendVerification(db,user_id,{mail,siteUrl,previewAllowed,send}));
      if (outcome) counts[outcome]++;
    }
    return counts;
  } finally {
    if (driver) await driver.close();
  }
}

module.exports={verificationPath,verificationProfile,emailVerified,emailVerificationInfo,queueEmailVerification,
  resendEmailVerification,confirmEmailVerification,processEmailVerificationMail};
