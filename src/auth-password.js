'use strict';

const { scrypt, randomBytes, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const deriveKey = promisify(scrypt);
const options = { N: 32768, r: 8, p: 1, maxmem: 48 * 1024 * 1024 };

function normalizedEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

function normalizedName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  return name.length <= 120 && !/[\u0000-\u001f\u007f]/.test(name) ? name : '';
}

function validNewPassword(password) {
  return typeof password === 'string' && password.length >= 12 && password.length <= 128;
}

function accountDetails(values) {
  const name = normalizedName(values.name);
  const email = normalizedEmail(values.email);
  const password = values.password;
  if (!name || !email || !validNewPassword(password)) return null;
  return { name, email, password };
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await deriveKey(password, salt, 64, options);
  return ['scrypt-v1', salt.toString('hex'), hash.toString('hex')].join('$');
}

async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || password.length > 128) return false;
  const parts = typeof encoded === 'string' && /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(encoded);
  // Perform the same expensive operation when the email has no account.
  const salt = parts ? Buffer.from(parts[1], 'hex') : Buffer.alloc(16);
  const hash = await deriveKey(password, salt, 64, options);
  return !!parts && timingSafeEqual(hash, Buffer.from(parts[2], 'hex'));
}

async function revokeAccountSessionsAndRequests(db,userId) {
  await db.execute('DELETE FROM sessions WHERE user_id=?',[userId]);
  await db.execute('DELETE FROM password_resets WHERE user_id=?',[userId]);
  await db.execute('DELETE FROM email_changes WHERE user_id=?',[userId]);
  await db.execute('DELETE FROM email_otp_challenges WHERE user_id=?',[userId]);
}

async function replacePasswordAndRevokeSessions(db,userId,hash) {
  await db.execute('UPDATE users SET password_hash=? WHERE id=?',[hash,userId]);
  await revokeAccountSessionsAndRequests(db,userId);
}

async function lockActiveSession(db,userId,sessionHash) {
  const [[session]]=await db.execute(`SELECT user_id FROM sessions
    WHERE token_hash=? AND user_id=? AND expires_at>UTC_TIMESTAMP() FOR UPDATE`,[sessionHash,userId]);
  return Boolean(session);
}

module.exports = { accountDetails, normalizedEmail, normalizedName, validNewPassword, hashPassword, verifyPassword,
  replacePasswordAndRevokeSessions,revokeAccountSessionsAndRequests,lockActiveSession };
