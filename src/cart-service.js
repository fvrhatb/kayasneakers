'use strict';

const { availableStock } = require('./stock');
const { quoteCoupon } = require('./coupon-pricing');

const HOLD_MINUTES = 15;
const guestFavoriteCutoff = 'TIMESTAMPADD(DAY,-30,CURRENT_TIMESTAMP)';
class CartError extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}

async function transaction(pool, action) {
  for (let attempt = 1; ; attempt++) {
    const db = await pool.getConnection();
    try {
      await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await db.beginTransaction();
      const result = await action(db);
      await db.commit();
      return result;
    } catch (err) {
      await db.rollback();
      if (err.code !== 'ER_LOCK_DEADLOCK' || attempt >= 3) throw err;
    } finally { db.release(); }
  }
}

async function lockCart(db, key, create = true) {
  const [[existing]] = await db.execute('SELECT id FROM carts WHERE owner_key=? FOR UPDATE',[key]);
  if (existing) return existing.id;
  if (!create) return null;
  await db.execute('INSERT INTO carts(owner_key) VALUES (?) ON DUPLICATE KEY UPDATE id=id',[key]);
  const [[cart]] = await db.execute('SELECT id FROM carts WHERE owner_key=? FOR UPDATE',[key]);
  return cart.id;
}
const isoExpiry = "DATE_FORMAT(r.expires_at,'%Y-%m-%dT%H:%i:%s.%fZ')";
function reservationStamp(value) {
  if (typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value)) {
    const millisecondISO = value.slice(0,23)+'Z';
    const date = new Date(millisecondISO);
    if (Number.isFinite(date.getTime()) && date.toISOString() === millisecondISO) {
      return value.slice(0,-1).replace('T',' ');
    }
  }
  throw new CartError('Rezervasyon bilgisini sepetten yenileyin.',422);
}
async function cancelPendingPayments(db, cartId) {
  const [result] = await db.execute("UPDATE payment_attempts SET status='cancelled' WHERE cart_id=? AND status='pending'",[cartId]);
  return result.affectedRows > 0;
}
async function expiry(db, cartId) {
  const [[row]] = await db.execute(`SELECT MAX(${isoExpiry}) AS until_at FROM stock_reservations r
    WHERE r.cart_id=? AND r.expires_at>UTC_TIMESTAMP(6)`,[cartId]);
  return row.until_at;
}

async function readCart(pool, key) {
  if (!key) return {items:[],expiresAt:null};
  const [rows] = await pool.execute(`SELECT i.variant_id,i.quantity,p.id AS product_id,p.name,p.slug,p.price,p.status,p.brand_id,p.category_id,b.name AS brand_name,c.coupon_id,
    COALESCE((SELECT pi.image_url FROM product_images pi WHERE pi.product_id=p.id AND pi.color=v.color
      ORDER BY pi.sort_order,pi.id LIMIT 1),p.image_url) AS image_url,
    v.color,v.size_label,${availableStock}+COALESCE(r.quantity,0) AS stock,${isoExpiry} AS until_at
    FROM carts c JOIN cart_items i ON i.cart_id=c.id JOIN variants v ON v.id=i.variant_id
    JOIN products p ON p.id=v.product_id JOIN brands b ON b.id=p.brand_id LEFT JOIN stock_reservations r
      ON r.cart_id=c.id AND r.variant_id=i.variant_id AND r.expires_at>UTC_TIMESTAMP(6)
    WHERE c.owner_key=? ORDER BY i.variant_id`,[key]);
  const couponId = rows[0]?.coupon_id;
  return {items:rows,expiresAt:rows[0]?.until_at || null,...(couponId ? {couponId} : {})};
}

function positiveId(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 4294967295) throw new CartError('Geçerli bir numara seçin.',422);
}

// Catalog edits also lock the parent product before its SKU. Use the same
// order across all lines, even when carts list their products differently.
async function lockInventory(db, lines) {
  const products = [...new Set(lines.map(i => i.product_id))].sort((a,b)=>a-b);
  for (const id of products) {
    await db.execute('SELECT id FROM products WHERE id=? LOCK IN SHARE MODE',[id]);
  }
  for (const row of lines) {
    await db.execute('SELECT id FROM variants WHERE id=? FOR UPDATE',[row.variant_id]);
  }
}
async function assertAvailable(db, variantId, qty) {
  const [[row]] = await db.execute(`SELECT p.name,p.status,p.price,v.color,v.size_label,${availableStock} AS stock
    FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=?`,[variantId]);
  if (!row || row.status !== 'published' || Number(row.price) <= 0) throw new CartError('Bu ürün şu anda satışta değil.');
  if (Number(row.stock) < qty) throw new CartError(row.name + ' · ' + row.color + ' · ' + row.size_label + ' için istenen adet kalmadı.');
}

async function changeItem(pool, key, variantId, quantity, mode='set') {
  positiveId(variantId);
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 4294967295 ||
      !['add','set'].includes(mode) || (mode === 'add' && !quantity)) throw new CartError('Geçerli bir adet girin.',422);
  return transaction(pool, async db => {
    const cart = await lockCart(db,key);
    if (await expiry(db,cart)) throw new CartError('Adedi değiştirmek için önce rezervasyonu iptal edin.');
    await cancelPendingPayments(db,cart);
    if (quantity === 0) {
      await db.execute('DELETE FROM cart_items WHERE cart_id=? AND variant_id=?',[cart,variantId]);
      await clearEmptyCartCoupon(db,cart);
      return;
    }
    const [[item]] = await db.execute('SELECT quantity FROM cart_items WHERE cart_id=? AND variant_id=?',[cart,variantId]);
    const desired = mode === 'add' ? Number(item?.quantity || 0) + quantity : quantity;
    await assertAvailable(db,variantId,desired);
    await db.execute(`INSERT INTO cart_items (cart_id,variant_id,quantity) VALUES (?,?,?)
      ON DUPLICATE KEY UPDATE quantity=?`,[cart,variantId,desired,desired]);
  });
}

function clearEmptyCartCoupon(db,cart) {
  return db.execute(`UPDATE carts SET coupon_id=NULL WHERE id=? AND coupon_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM cart_items WHERE cart_id=?)`,[cart,cart]);
}

async function reserveCart(pool, key) {
  return transaction(pool, async db => {
    const cart = await lockCart(db,key);
    const existing = await expiry(db,cart);
    if (existing) return existing;
    const [lines] = await db.execute(`SELECT i.variant_id,i.quantity,v.product_id FROM cart_items i
      JOIN variants v ON v.id=i.variant_id WHERE i.cart_id=? ORDER BY i.variant_id`,[cart]);
    if (!lines.length) throw new CartError('Önce sepete bir ürün ekleyin.');
    await lockInventory(db,lines);
    for (const line of lines) await assertAvailable(db,line.variant_id,line.quantity);
    await cancelPendingPayments(db,cart);
    await db.execute('DELETE FROM stock_reservations WHERE cart_id=?',[cart]);
    await db.execute(`INSERT INTO stock_reservations(cart_id,variant_id,quantity,expires_at)
      SELECT cart_id,variant_id,quantity,DATE_ADD(UTC_TIMESTAMP(6), INTERVAL ${HOLD_MINUTES} MINUTE)
      FROM cart_items WHERE cart_id=?`,[cart]);
    return expiry(db,cart);
  });
}

async function cancelReservation(pool, key, expectedExpiry) {
  if (!key) return;
  const stamp = expectedExpiry === undefined ? null : reservationStamp(expectedExpiry);
  return transaction(pool, async db => {
    const [[cart]] = await db.execute('SELECT id FROM carts WHERE owner_key=? FOR UPDATE',[key]);
    if (!cart) return;
    const current = await expiry(db,cart.id);
    if (current && expectedExpiry && current !== expectedExpiry) {
      throw new CartError('Rezervasyon değişti. Güncel bitiş saatini kontrol edin.');
    }
    if (stamp) {
      await db.execute("UPDATE payment_attempts SET status='cancelled' WHERE cart_id=? AND reserved_until=? AND status='pending'",[cart.id,stamp]);
      await db.execute('DELETE FROM stock_reservations WHERE cart_id=? AND expires_at=?',[cart.id,stamp]);
    } else {
      await cancelPendingPayments(db,cart.id);
      await db.execute('DELETE FROM stock_reservations WHERE cart_id=?',[cart.id]);
    }
  });
}

// A guest cookie no longer grants access to the cart once this commits.
async function adoptGuestCart(pool, guestKey, userKey) {
  if (!guestKey) return false;
  const memberId = Number(userKey.slice(2));
  return transaction(pool, async db => {
    const [[guest]] = await db.execute('SELECT id,coupon_id FROM carts WHERE owner_key=? FOR UPDATE',[guestKey]);
    await db.execute(`INSERT INTO customer_addresses(owner_key,label,recipient,address_text,address_hash,address_fields,created_at)
      SELECT ?,a.label,a.recipient,a.address_text,a.address_hash,a.address_fields,a.created_at
      FROM customer_addresses a WHERE a.owner_key=?
      ON DUPLICATE KEY UPDATE address_fields=COALESCE(customer_addresses.address_fields,VALUES(address_fields))`,[userKey,guestKey]);
    await db.execute('DELETE FROM customer_addresses WHERE owner_key=?',[guestKey]);
    // Authentication established control of both identities. Lock the attempts
    // before linking completed orders so a concurrent callback sees the member.
    const [guestPayments] = await db.execute('SELECT reference,order_id FROM payment_attempts WHERE owner_key=? FOR UPDATE',[guestKey]);
    if (guestPayments.length) {
      await db.execute(`UPDATE orders o JOIN payment_attempts a ON a.order_id=o.id
        SET o.user_id=? WHERE a.owner_key=? AND o.user_id IS NULL`,[memberId,guestKey]);
      await db.execute('UPDATE payment_attempts SET owner_key=?,user_id=? WHERE owner_key=?',[userKey,memberId,guestKey]);
    }
    if (!guest) return false;
    await db.execute(`INSERT INTO customer_favorites(user_id,product_id,created_at)
      SELECT ?,f.product_id,f.created_at FROM guest_favorites f WHERE f.cart_id=? AND f.created_at>${guestFavoriteCutoff}
      ORDER BY f.product_id ON DUPLICATE KEY UPDATE created_at=customer_favorites.created_at`,[memberId,guest.id]);
    await db.execute('DELETE FROM guest_favorites WHERE cart_id=?',[guest.id]);
    const [guestLines] = await db.execute('SELECT variant_id FROM cart_items WHERE cart_id=? LIMIT 1',[guest.id]);
    if (!guestLines.length) {
      await cancelPendingPayments(db,guest.id);
      await db.execute('DELETE FROM carts WHERE id=?',[guest.id]);
      return false;
    }
    const member = await lockCart(db,userKey);
    const [memberLines] = await db.execute('SELECT variant_id FROM cart_items WHERE cart_id=? LIMIT 1',[member]);
    if (!memberLines.length) {
      await cancelPendingPayments(db,member);
      await db.execute('DELETE FROM carts WHERE id=?',[member]);
      await db.execute('UPDATE carts SET owner_key=? WHERE id=?',[userKey,guest.id]);
      return false;
    }
    await cancelPendingPayments(db,guest.id);
    await cancelPendingPayments(db,member);
    const released = Boolean(await expiry(db,guest.id) || await expiry(db,member));
    await db.execute('DELETE FROM stock_reservations WHERE cart_id IN (?,?)',[guest.id,member]);
    const [lines] = await db.execute('SELECT variant_id,quantity FROM cart_items WHERE cart_id=? ORDER BY variant_id',[guest.id]);
    for (const row of lines) {
      await db.execute(`INSERT INTO cart_items(cart_id,variant_id,quantity) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE quantity=LEAST(4294967295,quantity+?)`,[member,row.variant_id,row.quantity,row.quantity]);
    }
    if (guest.coupon_id) {
      const merged = await readCart(db,userKey);
      if (!merged.couponId) {
        await db.execute('UPDATE carts SET coupon_id=? WHERE id=?',[guest.coupon_id,member]);
      } else if (merged.couponId !== guest.coupon_id) {
        const context = {userId:memberId,lock:' LOCK IN SHARE MODE'};
        const memberCoupon = await quoteCoupon(db,merged.items,merged.couponId,context);
        if (memberCoupon.couponError) {
          const guestCoupon = await quoteCoupon(db,merged.items,guest.coupon_id,context);
          if (guestCoupon.discount > 0n) await db.execute('UPDATE carts SET coupon_id=? WHERE id=?',[guest.coupon_id,member]);
        }
      }
    }
    await db.execute('DELETE FROM carts WHERE id=?',[guest.id]);
    return released;
  });
}
module.exports = { CartError, HOLD_MINUTES, readCart, changeItem, reserveCart, cancelReservation, adoptGuestCart,
  guestFavoriteCutoff, transaction, lockCart, lockInventory, reservationStamp, clearEmptyCartCoupon };
