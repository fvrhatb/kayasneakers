'use strict';

const { createHash,randomBytes } = require('node:crypto');
const { transaction } = require('./cart-service');
const { lockActiveSession,revokeAccountSessionsAndRequests } = require('./auth-password');

const emailChangeConfirmPath='/hesabim/eposta-degistir/onay';
const emailChangeProfile='/hesabim/profil#eposta-degistir';
const emailChangeLifetimeMinutes=60;
const hashToken=token=>createHash('sha256').update(token).digest('hex');

function emailChangeMailEnabled(config) {
  return ['smtp','local-smtp','preview'].includes(config.mail?.mode);
}

async function emailChangeInfo(pool,user,config) {
  const enabled=emailChangeMailEnabled(config);
  if (!enabled || !user.has_password || user.email_otp_enabled) return {enabled};
  const [[row]]=await pool.execute(`SELECT new_email,status,delivery_token FROM email_changes
    WHERE user_id=? AND old_email=? AND expires_at>UTC_TIMESTAMP(6)`,[user.id,user.email]);
  if (!row) return {enabled};
  const local=!config.production && ['preview','local-smtp'].includes(config.mail.mode) &&
    ['localhost','127.0.0.1','[::1]'].includes(new URL(config.siteUrl).hostname);
  const previewUrl=local && row.status==='previewed' && row.delivery_token
    ? emailChangeConfirmPath+'#'+row.delivery_token : undefined;
  return {enabled,pending:{email:row.new_email,status:row.status,previewUrl}};
}

function requestEmailChange(pool,{userId,oldEmail,newEmail,passwordHash,sessionHash}) {
  return transaction(pool,async db=>{
    const [[account]]=await db.execute('SELECT email,password_hash,email_otp_enabled FROM users WHERE id=? FOR UPDATE',[userId]);
    if (!account || account.email!==oldEmail || account.password_hash!==passwordHash ||
        !await lockActiveSession(db,userId,sessionHash)) return 'stale';
    if (account.email_otp_enabled) return 'otp_enabled';
    const [[taken]]=await db.execute('SELECT id FROM users WHERE email=?',[newEmail]);
    if (taken) return 'unavailable';
    const [[pending]]=await db.execute(`SELECT new_email,status FROM email_changes
      WHERE user_id=? AND old_email=? AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE`,[userId,oldEmail]);
    if (pending?.new_email===newEmail && pending.status!=='failed') return 'queued';

    const token=randomBytes(32).toString('hex');
    await db.execute('DELETE FROM email_changes WHERE user_id=?',[userId]);
    await db.execute(`INSERT INTO email_changes(user_id,old_email,new_email,request_key,token_hash,delivery_token,requested_at,available_at,expires_at)
      VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)+INTERVAL ? MINUTE)`,
    [userId,oldEmail,newEmail,randomBytes(16).toString('hex'),hashToken(token),token,emailChangeLifetimeMinutes]);
    return 'queued';
  });
}

async function confirmEmailChange(db,{userId,token,sessionHash}) {
  const [[account]]=await db.execute('SELECT email,email_otp_enabled FROM users WHERE id=? AND password_hash IS NOT NULL FOR UPDATE',[userId]);
  if (!account || !await lockActiveSession(db,userId,sessionHash)) return 'invalid';
  if (account.email_otp_enabled) return 'otp_enabled';
  const [[pending]]=await db.execute(`SELECT new_email FROM email_changes
    WHERE user_id=? AND old_email=? AND token_hash=? AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE`,[userId,account.email,hashToken(token)]);
  if (!pending) return 'invalid';
  try {
    await db.execute('UPDATE users SET email=?,email_verified_at=UTC_TIMESTAMP(6) WHERE id=?',[pending.new_email,userId]);
  } catch (error) {
    if (error.code==='ER_DUP_ENTRY') return 'unavailable';
    throw error;
  }
  await revokeAccountSessionsAndRequests(db,userId);
  await db.execute('DELETE FROM email_verifications WHERE user_id=?',[userId]);
  await db.execute('DELETE FROM google_signin_states WHERE user_id=?',[userId]);
  return 'changed';
}

module.exports={emailChangeConfirmPath,emailChangeProfile,emailChangeLifetimeMinutes,emailChangeMailEnabled,
  emailChangeInfo,requestEmailChange,confirmEmailChange};
