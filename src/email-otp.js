'use strict';

const {createHash,createHmac,randomInt,timingSafeEqual}=require('node:crypto');
const {lockActiveSession}=require('./auth-password');
const {transaction}=require('./cart-service');
const {emailVerified}=require('./email-verification');
const {orderMailAddress}=require('./order-mail-transport');

const emailOtpPath='/hesabim/iki-adimli';
const emailOtpSettingsPath=emailOtpPath+'/ayar';
const emailOtpLifetimeMinutes=10;
const maxAttempts=5;
const loopback=new Set(['127.0.0.1','localhost','::1','[::1]']);
const localModes=new Set(['preview','local-smtp']);
const validToken=value=>typeof value==='string' && value.length===64 && /^[a-f0-9]+$/.test(value);
const validCode=value=>typeof value==='string' && value.length===6 && /^[0-9]+$/.test(value);
const challengeHash=token=>createHash('sha256').update(token).digest('hex');
const codeDigest=(token,code)=>createHmac('sha256',token).update(code).digest('hex');

function localPreview(config) {
  if (config?.production || !localModes.has(config?.mail?.mode)) return false;
  try {
    const site=new URL(config.siteUrl);
    const dbHost=config.db?.host;
    return ['http:','https:'].includes(site.protocol) && loopback.has(site.hostname) &&
      (!dbHost || loopback.has(dbHost));
  } catch {
    return false;
  }
}

function emailOtpAvailable(config) {
  return config?.mail?.mode==='smtp' || localPreview(config);
}

function purposeApplies(purpose,enabled) {
  if (purpose==='enable') return !Number(enabled);
  return (purpose==='login' || purpose==='disable') && Boolean(Number(enabled));
}

function createEmailOtp(db,{user,token,purpose,actorSessionHash=null,resumeCheckout=false}) {
  const code=String(randomInt(1000000)).padStart(6,'0');
  return db.execute(`INSERT INTO email_otp_challenges(challenge_hash,user_id,recipient,purpose,code_hash,delivery_code,
      actor_session_hash,resume_checkout,requested_at,available_at,expires_at)
    VALUES (?,?,?,?,?,?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)+INTERVAL ? MINUTE)`,
  [challengeHash(token),user.id,user.email,purpose,codeDigest(token,code),code,actorSessionHash,Number(Boolean(resumeCheckout)),emailOtpLifetimeMinutes]);
}

function actorMatches(challenge,actor) {
  if (challenge.purpose==='login') return !actor && !challenge.actor_session_hash;
  return actor && Number(actor.id)===Number(challenge.user_id) &&
    validToken(actor.sessionHash) && challenge.actor_session_hash===actor.sessionHash;
}

async function readEmailOtp(pool,token,actor,config) {
  if (!validToken(token)) return null;
  const [[row]]=await pool.execute(`SELECT c.user_id,c.recipient,c.purpose,c.delivery_status,c.delivery_code,c.resume_checkout,
    c.actor_session_hash,s.user_id IS NOT NULL AS actor_active
    FROM email_otp_challenges c JOIN users u ON u.id=c.user_id AND u.email=c.recipient
    LEFT JOIN sessions s ON s.token_hash=c.actor_session_hash AND s.user_id=c.user_id AND s.expires_at>UTC_TIMESTAMP(6)
    WHERE c.challenge_hash=? AND c.expires_at>UTC_TIMESTAMP(6) AND c.failed_attempts<? AND ${emailVerified}
      AND (c.purpose='enable')=(u.email_otp_enabled=0)`,[challengeHash(token),maxAttempts]);
  if (!row || !actorMatches(row,actor) || (actor && !Number(row.actor_active))) return null;
  const info={purpose:row.purpose,mailStatus:row.delivery_status};
  if (row.purpose==='login' && Number(row.resume_checkout)) info.resumeCheckout=true;
  const normalized=orderMailAddress(row.recipient);
  if (row.delivery_status==='previewed' && validCode(row.delivery_code) && localPreview(config) && normalized &&
      (config.mail.mode==='preview' || normalized.toLowerCase()!==config.mail.testTo?.toLowerCase())) {
    info.previewCode=row.delivery_code;
  }
  return info;
}

async function consumeEmailOtp(pool,{token,code,actor},complete) {
  if (!validToken(token)) return {outcome:'invalid'};
  const hash=challengeHash(token);
  const [[candidate]]=await pool.execute('SELECT user_id FROM email_otp_challenges WHERE challenge_hash=?',[hash]);
  if (!candidate) return {outcome:'invalid'};
  return transaction(pool,async db=>{
    const [[user]]=await db.execute(`SELECT u.id,u.email,u.role,u.email_otp_enabled,${emailVerified} AS email_verified
      FROM users u WHERE u.id=? FOR UPDATE`,[candidate.user_id]);
    if (!Number(user?.email_verified)) return {outcome:'invalid'};
    const [[challenge]]=await db.execute(`SELECT user_id,recipient,purpose,code_hash,failed_attempts,actor_session_hash,
      resume_checkout,expires_at<=UTC_TIMESTAMP(6) AS expired
      FROM email_otp_challenges WHERE challenge_hash=? AND user_id=? FOR UPDATE`,[hash,user.id]);
    if (!challenge || user.email!==challenge.recipient || !purposeApplies(challenge.purpose,user.email_otp_enabled) ||
        !actorMatches(challenge,actor)) return {outcome:'invalid'};
    const {purpose}=challenge;
    if (actor && !await lockActiveSession(db,user.id,actor.sessionHash)) return {outcome:'invalid'};
    if (Number(challenge.expired)) return {outcome:'expired',purpose};
    if (Number(challenge.failed_attempts)>=maxAttempts) return {outcome:'locked',purpose};

    const matches=validToken(challenge.code_hash) && validCode(code) && timingSafeEqual(
      Buffer.from(challenge.code_hash,'hex'),Buffer.from(codeDigest(token,code),'hex'));
    if (!matches && Number(challenge.failed_attempts)+1<maxAttempts) {
      await db.execute('UPDATE email_otp_challenges SET failed_attempts=failed_attempts+1 WHERE challenge_hash=?',[hash]);
      return {outcome:'wrong',purpose};
    }
    await db.execute('DELETE FROM email_otp_challenges WHERE challenge_hash=?',[hash]);
    if (!matches) return {outcome:'locked',purpose};
    const result=await complete(db,{user,purpose,resumeCheckout:Boolean(Number(challenge.resume_checkout))});
    return {outcome:'success',purpose,result};
  });
}

module.exports={emailOtpPath,emailOtpSettingsPath,emailOtpLifetimeMinutes,emailOtpAvailable,
  createEmailOtp,readEmailOtp,consumeEmailOtp};
