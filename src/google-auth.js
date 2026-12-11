'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const { normalizedEmail, normalizedName } = require('./auth-password');
const { transaction } = require('./cart-service');

const callbackPath = '/hesabim/google/callback';
const hash = value => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('hex');

function loadGoogleConfig(env, site) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId && !clientSecret) return null;
  if (!/^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(clientId ?? '') || !/^[\w-]{16,180}$/.test(clientSecret ?? '')) {
    throw new Error('GOOGLE_CLIENT_ID ve GOOGLE_CLIENT_SECRET geçerli Google Web uygulaması değerleri olmalı.');
  }
  if (site.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(site.hostname)) {
    throw new Error('Google girişi için SITE_URL HTTPS veya yerel bir adres olmalı.');
  }
  return {clientId,clientSecret};
}

function newGoogleFlow() {
  return {state:random(),nonce:random(),verifier:random()};
}

function googleAuthorizationUrl({clientId}, redirectUri, {state,nonce,verifier}) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:'code',
    scope:'openid email profile',prompt:'select_account',state,nonce,code_challenge_method:'S256',
    code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  return url.href;
}

async function exchangeGoogleCode(settings, redirectUri, code, {verifier,nonce}) {
  const response = await fetch('https://oauth2.googleapis.com/token', {method:'POST',redirect:'error',
    signal:AbortSignal.timeout(7000),body:new URLSearchParams({client_id:settings.clientId,client_secret:settings.clientSecret,
      code,redirect_uri:redirectUri,code_verifier:verifier,grant_type:'authorization_code'})});
  if (!response.ok) throw new Error('Google kodu doğrulanamadı.');
  const {id_token:token} = await response.json();
  const ticket = await new OAuth2Client().verifyIdToken({idToken:token,audience:settings.clientId});
  const claims = ticket.getPayload();
  const email = normalizedEmail(claims?.email);
  if (claims?.nonce !== nonce || claims.email_verified !== true || !email || !/^[\x21-\x7e]{1,255}$/.test(claims.sub ?? '') ||
      (claims.azp && claims.azp !== settings.clientId)) throw new Error('Google kimliği doğrulanamadı.');
  return {subject:claims.sub,email,name:normalizedName(claims.name) || 'Kaya müşterisi'};
}

function browserHash(origin, token) {
  return hash(origin + ':' + token);
}

async function saveGoogleFlow(pool, flow, origin, token, userId, resumeCheckout) {
  await pool.execute('DELETE FROM google_signin_states WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
  await pool.execute(`INSERT INTO google_signin_states (state_hash,browser_hash,nonce,verifier,user_id,expires_at,resume_checkout)
    VALUES (?,?,?,?,?,UTC_TIMESTAMP() + INTERVAL 10 MINUTE,?)`,
  [hash(flow.state),browserHash(origin,token),flow.nonce,flow.verifier,userId,Number(Boolean(resumeCheckout))]);
}

function consumeGoogleFlow(pool, state, origin, token, userId) {
  const stateHash = hash(state);
  return transaction(pool, async db => {
    const [[flow]] = await db.execute(`SELECT nonce,verifier,resume_checkout FROM google_signin_states
      WHERE state_hash=? AND browser_hash=? AND user_id <=> ? AND expires_at > UTC_TIMESTAMP() FOR UPDATE`,
    [stateHash,browserHash(origin,token),userId]);
    if (flow) await db.execute('DELETE FROM google_signin_states WHERE state_hash=?',[stateHash]);
    return flow;
  });
}

async function linkGoogleAccount(pool, user, {email,subject}) {
  if (user.email !== email) return false;
  try {
    const [result] = await pool.execute(`UPDATE users SET google_subject=?
      WHERE id=? AND email=? AND role='customer' AND (google_subject IS NULL OR google_subject=?)`,[subject,user.id,email,subject]);
    return result.affectedRows === 1;
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return false;
    throw error;
  }
}

async function googleAccount(pool, {subject,email,name}) {
  const find = async () => {
    const [[row]] = await pool.execute('SELECT id, role FROM users WHERE google_subject=?',[subject]);
    return row;
  };
  const existing = await find();
  if (existing) return existing;
  try {
    const [result] = await pool.execute("INSERT INTO users (email,name,role,google_subject) VALUES (?,?,'customer',?)",[email,name,subject]);
    return {id:result.insertId,role:'customer'};
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return find();
    throw error;
  }
}

module.exports = {callbackPath,loadGoogleConfig,newGoogleFlow,googleAuthorizationUrl,exchangeGoogleCode,
  saveGoogleFlow,consumeGoogleFlow,linkGoogleAccount,googleAccount};
