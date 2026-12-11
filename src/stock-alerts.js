'use strict';

const {randomBytes} = require('node:crypto');
const {transaction} = require('./cart-service');
const {availableStock} = require('./stock');

function stockAlertVariant(value) {
  return typeof value==='string' && /^[1-9]\d{0,9}$/.test(value) && Number(value)<=4294967295 ? Number(value) : null;
}

function stockAlertLocation(slug,variant,notice) {
  const query = new URLSearchParams({'stok-varyant':String(variant)});
  if (notice) query.set('stok-bildirim',notice);
  return '/urun/'+encodeURIComponent(slug)+'?'+query+'#stok-bildirimi';
}

const cookieName = production=>(production ? '__Host-' : '')+'kaya-stock-return';
const cookieOptions = production=>({httpOnly:true,secure:production,sameSite:'lax',path:'/'});

function rememberStockAlert(res,production,slug,variant) {
  res.cookie(cookieName(production),stockAlertLocation(slug,variant),{...cookieOptions(production),maxAge:3600000});
}

function consumeStockAlertReturn(req,res,production) {
  const name = cookieName(production)+'=';
  const pairs = (req.get('Cookie') || '').split(';').map(part=>part.trim()).filter(part=>part.startsWith(name));
  if (!pairs.length) return null;
  res.clearCookie(cookieName(production),cookieOptions(production));
  if (pairs.length!==1) return null;
  try {
    const destination = decodeURIComponent(pairs[0].slice(name.length));
    const match = /^\/urun\/([a-z0-9-]{1,180})\?stok-varyant=([1-9]\d{0,9})#stok-bildirimi$/.exec(destination);
    return match?.[0]===destination && stockAlertVariant(match[2]) ? destination : null;
  } catch { return null; }
}

async function readStockAlertIds(pool,userId,productId) {
  const [rows] = await pool.execute(`SELECT a.variant_id FROM stock_alerts a JOIN variants v ON v.id=a.variant_id
    WHERE a.user_id=? AND v.product_id=? AND a.status='waiting'
      AND BINARY a.wanted_color=BINARY v.color AND BINARY a.wanted_size=BINARY v.size_label`,[userId,productId]);
  return new Set(rows.map(row=>Number(row.variant_id)));
}

function subscribeStockAlert(pool,userId,productId,variantId) {
  return transaction(pool,async db=>{
    const [[verified]] = await db.execute(`SELECT id FROM users WHERE id=?
      AND (email_verified_at IS NOT NULL OR google_subject IS NOT NULL)`,[userId]);
    if (!verified) return 'unverified';
    const [[product]] = await db.execute(`SELECT id FROM products WHERE id=? AND status='published' AND price>0 LOCK IN SHARE MODE`,[productId]);
    if (!product) return 'missing';
    const [[variant]] = await db.execute('SELECT id,color,size_label FROM variants WHERE id=? AND product_id=? FOR UPDATE',[variantId,productId]);
    if (!variant) return 'missing';
    const [[alert]] = await db.execute('SELECT id,status,wanted_color,wanted_size FROM stock_alerts WHERE user_id=? AND variant_id=? FOR UPDATE',[userId,variantId]);
    if (alert?.status==='waiting' && alert.wanted_color===variant.color && alert.wanted_size===variant.size_label) return 'saved';
    const [[inventory]] = await db.execute(`SELECT ${availableStock} AS available FROM variants v WHERE v.id=?`,[variantId]);
    if (Number(inventory.available)>0) return 'available';
    const key = randomBytes(16).toString('hex');
    if (alert) {
      await db.execute(`UPDATE stock_alerts SET wanted_color=?,wanted_size=?,delivery_key=?,status='waiting',attempts=0,
        created_at=UTC_TIMESTAMP(6),available_at=UTC_TIMESTAMP(6),sent_at=NULL,last_error=NULL WHERE id=?`,
      [variant.color,variant.size_label,key,alert.id]);
    } else {
      await db.execute(`INSERT INTO stock_alerts(user_id,variant_id,wanted_color,wanted_size,delivery_key,available_at,created_at)
        VALUES(?,?,?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))`,[userId,variantId,variant.color,variant.size_label,key]);
    }
    return 'saved';
  });
}

function cancelStockAlert(pool,userId,productId,variantId) {
  return pool.execute(`DELETE a FROM stock_alerts a JOIN variants v ON v.id=a.variant_id
    WHERE a.user_id=? AND a.variant_id=? AND v.product_id=? AND a.status='waiting'`,[userId,variantId,productId]);
}

module.exports = {stockAlertVariant,stockAlertLocation,rememberStockAlert,consumeStockAlertReturn,
  readStockAlertIds,subscribeStockAlert,cancelStockAlert};
