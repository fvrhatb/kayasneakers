'use strict';

const { createHash,randomBytes } = require('node:crypto');
const { transaction } = require('./cart-service');
const { hashPassword,replacePasswordAndRevokeSessions } = require('./auth-password');

const forgotPasswordPath = '/hesabim/sifremi-unuttum';
const resetPasswordPath = '/hesabim/sifre-sifirla';
const resetLifetimeMinutes = 30;
const resetDigest = token=>createHash('sha256').update(token).digest('hex');

async function queuePasswordReset(pool,email) {
  await transaction(pool,async db=>{
    const [[user]] = await db.execute('SELECT id FROM users WHERE email=? AND password_hash IS NOT NULL FOR UPDATE',[email]);
    if (!user) return;
    const [[pending]] = await db.execute(`SELECT status,requested_at>UTC_TIMESTAMP(6)-INTERVAL 2 MINUTE AS cooling
      FROM password_resets WHERE user_id=? AND email=? AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE`,[user.id,email]);
    if (pending && (pending.status!=='failed' || pending.cooling)) return;

    const token=randomBytes(32).toString('hex');
    await db.execute('DELETE FROM password_resets WHERE user_id=?',[user.id]);
    await db.execute(`INSERT INTO password_resets(user_id,email,request_key,token_hash,delivery_token,requested_at,available_at,expires_at)
      VALUES (?,?,?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)+INTERVAL ? MINUTE)`,
    [user.id,email,randomBytes(16).toString('hex'),resetDigest(token),token,resetLifetimeMinutes]);
  });
}

async function resetPassword(pool,token,password) {
  const digest=resetDigest(token);
  const [[candidate]] = await pool.execute(`SELECT r.user_id FROM password_resets r JOIN users u ON u.id=r.user_id AND u.email=r.email
    WHERE r.token_hash=? AND r.expires_at>UTC_TIMESTAMP(6) AND u.password_hash IS NOT NULL`,[digest]);
  if (!candidate) return null;
  const hash=await hashPassword(password);

  return transaction(pool,async db=>{
    const [[user]] = await db.execute('SELECT email FROM users WHERE id=? AND password_hash IS NOT NULL FOR UPDATE',[candidate.user_id]);
    if (!user) return null;
    const [[pending]] = await db.execute(`SELECT user_id FROM password_resets
      WHERE user_id=? AND email=? AND token_hash=? AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE`,[candidate.user_id,user.email,digest]);
    if (!pending) return null;

    await replacePasswordAndRevokeSessions(db,pending.user_id,hash);
    return pending.user_id;
  });
}

module.exports={forgotPasswordPath,resetPasswordPath,resetLifetimeMinutes,queuePasswordReset,resetPassword};
