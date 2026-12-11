'use strict';

const {createHash,randomBytes}=require('node:crypto');
const {transaction}=require('./cart-service');
const {emailVerified}=require('./email-verification');

const loginReportPath='/hesabim/giris-bildirimi';
const loginReportDays=7;
const tokenHash=token=>createHash('sha256').update(token).digest('hex');
const reportable=`target_session_hash IS NOT NULL AND reported_at IS NULL AND status IN ('queued','sent','previewed')
  AND signed_in_at>UTC_TIMESTAMP(6)-INTERVAL ${loginReportDays} DAY`;

function createLoginReportToken() {
  const token=randomBytes(32).toString('hex');
  return {token,hash:tokenHash(token)};
}

async function reportUnrecognizedLogin(pool,token) {
  const hash=tokenHash(token);
  const [[candidate]]=await pool.execute(`SELECT user_id FROM login_alerts WHERE report_token_hash=? AND ${reportable}`,[hash]);
  if (!candidate) return null;
  const userId=candidate.user_id;
  return transaction(pool,async db=>{
    const [[user]]=await db.execute(`SELECT u.email,${emailVerified} AS verified,u.password_hash IS NOT NULL AS has_password
      FROM users u WHERE u.id=? FOR UPDATE`,[userId]);
    if (!user?.verified) return null;
    const [[alert]]=await db.execute(`SELECT id,target_session_hash,target_device_hash FROM login_alerts
      WHERE report_token_hash=? AND user_id=? AND recipient=? AND ${reportable} FOR UPDATE`,[hash,userId,user.email]);
    if (!alert) return null;

    await db.execute('DELETE FROM sessions WHERE token_hash=? AND user_id=?',[alert.target_session_hash,userId]);
    await db.execute('DELETE FROM login_devices WHERE user_id=? AND device_hash=?',[userId,alert.target_device_hash]);
    await db.execute(`UPDATE login_alerts SET reported_at=UTC_TIMESTAMP(6),report_delivery_token=NULL WHERE id=?`,[alert.id]);
    return {hasPassword:Boolean(user.has_password)};
  });
}

module.exports={loginReportPath,loginReportDays,createLoginReportToken,reportUnrecognizedLogin};
