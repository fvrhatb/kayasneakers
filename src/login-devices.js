'use strict';

const { randomBytes } = require('node:crypto');
const { orderMailAddress } = require('./order-mail-transport');
const { createLoginReportToken } = require('./login-report');

const knownDeviceDays=180;
const knownDeviceLifetime=knownDeviceDays*24*60*60*1000;
const mailModes=new Set(['smtp','preview','local-smtp']);

async function registerLoginDevice(db,{userId,deviceHash,deviceLabel,email,verified,mailMode,sessionHash}) {
  // The caller holds the account row lock through session issuance and notification insertion.
  const [[device]]=await db.execute(`SELECT last_seen_at>UTC_TIMESTAMP(6)-INTERVAL ? DAY AS known
    FROM login_devices WHERE user_id=? AND device_hash=? FOR UPDATE`,[knownDeviceDays,userId,deviceHash]);
  await db.execute(`INSERT INTO login_devices(user_id,device_hash,last_seen_at) VALUES (?,?,UTC_TIMESTAMP(6))
    ON DUPLICATE KEY UPDATE last_seen_at=UTC_TIMESTAMP(6)`,[userId,deviceHash]);
  if (device?.known || !verified || !mailModes.has(mailMode) || !orderMailAddress(email)) return;
  const {token,hash}=createLoginReportToken();
  await db.execute(`INSERT INTO login_alerts(user_id,recipient,device_label,signed_in_at,available_at,request_key,
      target_session_hash,target_device_hash,report_token_hash,report_delivery_token)
    VALUES (?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,?,?,?,?)`,
  [userId,email,deviceLabel,randomBytes(16).toString('hex'),sessionHash,deviceHash,hash,token]);
}

function pruneLoginDevices(pool) {
  return pool.execute(`DELETE FROM login_devices WHERE last_seen_at<=UTC_TIMESTAMP(6)-INTERVAL ? DAY
    ORDER BY last_seen_at LIMIT 64`,[knownDeviceDays]);
}

module.exports={knownDeviceLifetime,registerLoginDevice,pruneLoginDevices};
