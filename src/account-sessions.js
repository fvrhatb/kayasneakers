'use strict';

const { createHash } = require('node:crypto');
const { transaction } = require('./cart-service');
const { lockActiveSession } = require('./auth-password');

const accountSessionsPath = '/hesabim/oturumlar';
const sessionTouchInterval = 15;
const pageSize = 12;
const maxPage = 10000;
const sessionControlPrefix = 'kaya-session-control:';

const browsers = [
  [/\b(?:Edg(?:A|iOS)?|Edge)\//i, 'Edge'],
  [/\b(?:OPR|OPT|Opera)\//i, 'Opera'],
  [/\bSamsungBrowser\//i, 'Samsung Internet'],
  [/\bYaBrowser\//i, 'Yandex Browser'],
  [/\bDuckDuckGo\//i, 'DuckDuckGo'],
  [/\b(?:Firefox|FxiOS)\//i, 'Firefox'],
  [/\b(?:Chrome|CriOS|Chromium|HeadlessChrome)\//i, 'Chrome'],
  [/\bSafari\//i, 'Safari']
];

const systems = [
  [/\bWindows Phone\b/i, 'Windows Phone'],
  [/\b(?:iPhone|iPad|iPod)\b/i, 'iOS'],
  [/\bAndroid\b/i, 'Android'],
  [/\bCrOS\b/i, 'ChromeOS'],
  [/\bWindows\b/i, 'Windows'],
  [/\b(?:Macintosh|Mac OS X)\b/i, 'macOS'],
  [/\bLinux\b/i, 'Linux']
];

function sessionDeviceLabel(userAgent) {
  if (typeof userAgent !== 'string') return null;
  const ua = userAgent.slice(0,512);
  const browser = browsers.find(([pattern])=>pattern.test(ua))?.[1];
  const system = systems.find(([pattern])=>pattern.test(ua))?.[1];
  return [browser,system].filter(Boolean).join(' · ') || null;
}

function sessionPage(value) {
  const page = typeof value==='string' && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : value;
  return Number.isInteger(page) && page>=1 && page<=maxPage ? page : 1;
}

function validSessionControlId(value) {
  return typeof value==='string' && value.length===64 && /^[a-f0-9]+$/.test(value);
}

async function activeSessions(pool,{userId,currentHash,pageNumber}) {
  const offset = (sessionPage(pageNumber)-1)*pageSize;
  const [rows] = await pool.execute(`SELECT SHA2(CONCAT('${sessionControlPrefix}',s.token_hash),256) AS id,
    s.device_label,UNIX_TIMESTAMP(s.created_at) AS created_epoch,
    TIMESTAMPDIFF(MICROSECOND,'1970-01-01 00:00:00',s.last_seen_at)/1000000 AS last_seen_epoch,
    TIMESTAMPDIFF(SECOND,'1970-01-01 00:00:00',s.expires_at) AS expires_epoch,
    s.token_hash=? AS is_current
    FROM sessions s WHERE s.user_id=? AND s.expires_at>UTC_TIMESTAMP(6)
    ORDER BY is_current DESC,COALESCE(last_seen_epoch,created_epoch) DESC,created_epoch DESC,s.token_hash DESC
    LIMIT ${pageSize+1} OFFSET ${offset}`,[currentHash,userId]);
  const sessions = rows.slice(0,pageSize).map(row=>({
    id:row.id,
    deviceLabel:row.device_label,
    createdEpoch:Number(row.created_epoch),
    lastSeenEpoch:row.last_seen_epoch===null ? null : Number(row.last_seen_epoch),
    expiresEpoch:Number(row.expires_epoch),
    current:Boolean(Number(row.is_current))
  }));
  return {sessions,more:rows.length>pageSize};
}

function withActiveAccountSession(pool,{userId,currentHash},action) {
  return transaction(pool,async db=>{
    const [[user]]=await db.execute('SELECT id FROM users WHERE id=? FOR UPDATE',[userId]);
    if (!user || !await lockActiveSession(db,userId,currentHash)) return 'stale';
    return action(db);
  });
}

async function revokeAccountSession(pool,{userId,currentHash,targetId}) {
  if (!validSessionControlId(targetId)) return 'missing';
  return withActiveAccountSession(pool,{userId,currentHash},async db=>{
    const [deleted]=await db.execute(`DELETE FROM sessions WHERE user_id=? AND expires_at>UTC_TIMESTAMP(6)
      AND SHA2(CONCAT('${sessionControlPrefix}',token_hash),256)=?`,[userId,targetId]);
    if (!deleted.affectedRows) return 'missing';
    const currentId=createHash('sha256').update(sessionControlPrefix+currentHash).digest('hex');
    return targetId===currentId ? 'current' : 'closed';
  });
}

function revokeOtherSessions(pool,{userId,currentHash}) {
  return withActiveAccountSession(pool,{userId,currentHash},async db=>{
    await db.execute('DELETE FROM sessions WHERE user_id=? AND token_hash<>? AND expires_at>UTC_TIMESTAMP(6)',[userId,currentHash]);
    return 'closed';
  });
}

module.exports = {accountSessionsPath,sessionTouchInterval,sessionDeviceLabel,sessionPage,validSessionControlId,activeSessions,
  revokeAccountSession,revokeOtherSessions};
