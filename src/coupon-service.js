'use strict';

const { CartError,transaction,lockCart,readCart } = require('./cart-service');
const { itemsSubtotal,lookupCoupon,manualCoupon,basketCoupon,paymentDiscounts } = require('./coupon-pricing');
const { priceCents } = require('./money');
const { readShippingSettings,quoteShipping } = require('./shipping-settings');

function normalizeCouponCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$/.test(code) ? code.toUpperCase() : null;
}

async function quoteCart(db, items, couponId, context) {
  return transaction(db,async connection=>{
    const snapshot = context?.holdOwnerKey ? await pendingCartCoupon(connection,context.holdOwnerKey) : null;
    if (snapshot) return snapshot;
    const shippingQuote = quoteShipping(itemsSubtotal(items),await readShippingSettings(connection));
    const coupon = await basketCoupon(connection,items,couponId,{...context,includeCampaignProgress:true,lock:' LOCK IN SHARE MODE'});
    return {...shippingQuote,...coupon,total:shippingQuote.total-coupon.discount};
  });
}

async function pendingCartCoupon(db,ownerKey) {
  const [[attempt]] = await db.execute(`SELECT a.reference,a.total,a.shipping_fee,a.discount,a.coupon_code,a.coupon_mode
    FROM carts c JOIN payment_attempts a ON a.cart_id=c.id AND a.owner_key=c.owner_key
    WHERE c.owner_key=? AND a.status='pending' AND a.reserved_until>UTC_TIMESTAMP(6)
      AND EXISTS (SELECT 1 FROM stock_reservations r WHERE r.cart_id=c.id AND r.expires_at=a.reserved_until)
    ORDER BY a.reserved_until DESC LIMIT 1`,[ownerKey]);
  if (!attempt) return null;
  const [snapshot] = await db.execute(`SELECT variant_id,unit_price,quantity,discount,free_quantity FROM payment_items
    WHERE reference=? ORDER BY variant_id`,[attempt.reference]);
  const discount = priceCents(attempt.discount);
  const total = priceCents(attempt.total), fee = priceCents(attempt.shipping_fee);
  return {couponCode:attempt.coupon_code,couponMode:attempt.coupon_mode,discount,couponError:null,
    subtotal:total-fee+discount,total,fee,remaining:null,threshold:null,
    lineUnitPrices:new Map(snapshot.map(({variant_id,unit_price})=>[Number(variant_id),priceCents(unit_price)])),
    freeQuantities:new Map(snapshot.filter(line=>line.free_quantity>0).map(line=>[Number(line.variant_id),line.free_quantity])),
    lineDiscounts:paymentDiscounts(snapshot,discount)};
}

function changeCartCoupon(pool, owner, code) {
  const entered = code === null ? null : normalizeCouponCode(code);
  if (code !== null && entered === null) throw new CartError('Geçerli bir kupon kodu girin.',422);
  return transaction(pool,async db=>{
    const id = await lockCart(db,owner,false);
    if (!id) throw new CartError('Önce sepete ürün ekleyin.',422);
    const cart = await readCart(db,owner);
    if (cart.expiresAt) throw new CartError('Kuponu değiştirmek için önce rezervasyonu iptal edin.');
    if (!cart.items.length) throw new CartError('Önce sepete ürün ekleyin.',422);
    if (entered === null) {
      await db.execute('UPDATE carts SET coupon_id=NULL WHERE id=?',[id]);
      return;
    }
    const coupon = await lookupCoupon(db,entered,true,' LOCK IN SHARE MODE');
    const evaluation = await manualCoupon(db,coupon,cart.items,
      {userId:owner.startsWith('u:') ? Number(owner.slice(2)) : null});
    if (evaluation.couponError) throw new CartError(evaluation.couponError,422);
    await db.execute('UPDATE carts SET coupon_id=? WHERE id=?',[coupon.id,id]);
  });
}

module.exports = { normalizeCouponCode,quoteCart,changeCartCoupon };
