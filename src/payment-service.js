'use strict';

const { randomBytes } = require('node:crypto');
const { CartError, transaction, lockInventory, reservationStamp, clearEmptyCartCoupon } = require('./cart-service');
const { normalizedEmail } = require('./auth-password');
const { decimal,priceCents,maxPaymentCents } = require('./money');
const { readShippingSettings,quoteShipping } = require('./shipping-settings');
const { normalizeCouponCode } = require('./coupon-service');
const { basketCoupon,couponAllocationKey,couponLimitError,lookupCoupon,paymentDiscounts } = require('./coupon-pricing');
const { enqueueOrderEmail,enqueueTestPaymentRejectionEmail } = require('./order-mail-outbox');
const { orderMailAddress } = require('./order-mail-transport');
const { recordManagementActivity } = require('./admin-activity-data');
const { recordStockMovement } = require('./stock');
const { hasManagementAccess } = require('./roles');
const TEST_REJECTION_REASON_LIMIT = 500;

function cents(value) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value))) throw new CartError('Geçerli bir ödeme tutarı girin.',422);
  return priceCents(value);
}
function address(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 2000) {
    throw new CartError('Teslimat ve fatura adreslerini eksiksiz girin.',422);
  }
  return value.trim();
}
function result(attempt) {
  return {reference:attempt.reference,status:attempt.status,total:attempt.total,currency:attempt.currency,
    amountCents:Number(cents(attempt.total)),orderId:attempt.order_id ?? null};
}

// A cart may now hold the same SKU for a different checkout. Only the exact
// reservation generation represented by this attempt can fund its own sale.
const sellableStock = `CAST(v.stock AS SIGNED) - (SELECT COALESCE(SUM(h.quantity),0)
  FROM stock_reservations h WHERE h.variant_id=v.id AND h.expires_at>UTC_TIMESTAMP(6)
    AND NOT (h.cart_id=? AND h.expires_at=?))`;

async function startPayment(pool, ownerKey, input) {
  const member = typeof ownerKey === 'string' && /^u:([1-9]\d{0,9})$/.exec(ownerKey);
  const userId = member ? Number(member[1]) : 0;
  if (!userId || userId > 4294967295) throw new CartError('Ödemeye geçmek için hesabınıza giriş yapın.',401);
  const email = normalizedEmail(input.email);
  if (!email) throw new CartError('Geçerli bir e-posta adresi girin.',422);
  const shipping = address(input.shippingAddress), billing = address(input.billingAddress);
  const expected = cents(input.expectedTotal);
  const expectedDiscount = input.expectedDiscount === undefined ? undefined : cents(input.expectedDiscount);
  const expectedCoupon = input.expectedCouponCode;
  const expectedAllocation = input.expectedAllocation;
  const expectedMode = input.expectedCouponMode;
  if (expectedCoupon !== undefined && expectedCoupon !== '' &&
      (typeof expectedCoupon !== 'string' || normalizeCouponCode(expectedCoupon) !== expectedCoupon)) {
    throw new CartError('Kupon bilgisini sepetten yenileyin.',422);
  }
  if (expectedAllocation !== undefined && (typeof expectedAllocation !== 'string' ||
      !/^(?:[a-f0-9]{64})?$/.test(expectedAllocation))) {
    throw new CartError('Kupon bilgisini sepetten yenileyin.',422);
  }
  if (expectedMode !== undefined && !['','code','automatic'].includes(expectedMode)) {
    throw new CartError('İndirim bilgisini sepetten yenileyin.',422);
  }
  function checkAllocation(lineDiscounts) {
    if (expectedAllocation !== undefined && expectedAllocation !== couponAllocationKey(lineDiscounts)) {
      throw new CartError('Kuponun uygulandığı ürünler değişti. Güncel indirimi kontrol edin.');
    }
  }
  function checkQuote(total,discount,code,mode) {
    if (total !== expected ||
        (expectedDiscount !== undefined && discount !== expectedDiscount) ||
        (expectedCoupon !== undefined && (code ?? '') !== expectedCoupon) ||
        (expectedMode !== undefined && (discount>0n ? mode : '') !== expectedMode)) {
      throw new CartError('Ödeme tutarı veya indirim değişti. Güncel toplamı kontrol edin.');
    }
  }
  const until = reservationStamp(input.expiresAt);
  return transaction(pool, async db => {
    const [[cart]] = await db.execute('SELECT id,coupon_id FROM carts WHERE owner_key=? FOR UPDATE',[ownerKey]);
    if (!cart) throw new CartError('Sepetinizi ve rezervasyonu kontrol edin.');
    const [[prior]] = await db.execute('SELECT * FROM payment_attempts WHERE cart_id=? AND reserved_until=? FOR UPDATE',[cart.id,until]);
    if (!prior && !orderMailAddress(email)) throw new CartError('Geçerli bir e-posta adresi girin.',422);
    if (prior) {
      if (prior.owner_key !== ownerKey) throw new CartError('Rezervasyonu yeniden başlatın.');
      if (prior.customer_email !== email || prior.shipping_address !== shipping || prior.billing_address !== billing) {
        throw new CartError('Ödeme bu rezervasyon için farklı bilgilerle başlatıldı. Bilgileri değiştirmek için rezervasyonu iptal edin.');
      }
      checkQuote(cents(prior.total),cents(prior.discount),prior.coupon_code,prior.coupon_mode);
      if (expectedAllocation !== undefined) {
        const [snapshot] = await db.execute(`SELECT variant_id,unit_price,quantity,discount FROM payment_items
          WHERE reference=? ORDER BY variant_id`,[prior.reference]);
        checkAllocation(paymentDiscounts(snapshot,cents(prior.discount)));
      }
      if (prior.status !== 'pending') return result(prior);
    }
    const [lines] = await db.execute(`SELECT i.variant_id,v.product_id FROM cart_items i
      JOIN variants v ON v.id=i.variant_id WHERE i.cart_id=? ORDER BY i.variant_id`,[cart.id]);
    if (!lines.length) throw new CartError('Önce sepetinizdeki ürünleri rezerve edin.');
    await lockInventory(db,lines);
    // Take the allocation lock before reading the current reservation or coupon.
    // A request waiting for another checkout may outlive either expiration.
    if (!prior && cart.coupon_id) await db.execute('SELECT id FROM coupons WHERE id=? FOR UPDATE',[cart.coupon_id]);
    const [items] = await db.execute(`SELECT i.variant_id,i.quantity,v.product_id,v.sku,v.color,v.size_label,
      p.name AS product_name,p.price AS unit_price,p.status,p.currency,p.brand_id,p.category_id,
      r.quantity AS held,${sellableStock} AS available
      FROM cart_items i JOIN variants v ON v.id=i.variant_id JOIN products p ON p.id=v.product_id
      LEFT JOIN stock_reservations r ON r.cart_id=i.cart_id AND r.variant_id=i.variant_id
        AND r.expires_at=? AND r.expires_at>UTC_TIMESTAMP(6)
      WHERE i.cart_id=? ORDER BY i.variant_id`,[cart.id,until,until,cart.id]);
    let subtotal = 0n;
    for (const item of items) {
      if (item.quantity !== item.held) throw new CartError('Rezervasyon değişti veya sona erdi. Sepetinizi kontrol edin.');
      if (item.status !== 'published' || item.currency !== 'TRY' || Number(item.available) < item.quantity || cents(item.unit_price) === 0n) {
        throw new CartError('Ürünlerden biri bu adetle satışa uygun değil. Sepetinizi kontrol edin.');
      }
      subtotal += cents(item.unit_price)*BigInt(item.quantity);
    }
    if (prior) {
      if (subtotal !== cents(prior.total)-cents(prior.shipping_fee)+cents(prior.discount)) {
        throw new CartError('Ödeme tutarı değişti. Sepetinizi kontrol edin.');
      }
      return result(prior);
    }
    const fee = quoteShipping(subtotal,await readShippingSettings(db,true)).fee;
    const quote = await basketCoupon(db,items,cart.coupon_id,{userId,lock:' FOR UPDATE'});
    if (!quote) throw new CartError('Otomatik kampanya değişti. Güncel toplamı kontrol edin.');
    const {discount,couponId,couponCode,couponMode,lineDiscounts,freeQuantities} = quote;
    const appliedCode = discount>0n ? couponCode : null;
    const total = subtotal + fee - discount;
    if (subtotal > maxPaymentCents || total > maxPaymentCents) {
      throw new CartError('Sepet toplamı ödeme sınırını aşıyor. Sepetteki adetleri kontrol edin.',422);
    }
    checkQuote(total,discount,appliedCode,couponMode);
    checkAllocation(lineDiscounts);
    const reference = randomBytes(16).toString('hex');
    const amount = decimal(total);
    const [created] = await db.execute(`INSERT INTO payment_attempts
      (reference,cart_id,owner_key,user_id,customer_email,shipping_address,billing_address,total,shipping_fee,discount,coupon_code,coupon_mode,coupon_id,currency,reserved_until,status)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,'TRY',?,'pending' WHERE ?>UTC_TIMESTAMP(6)`,
    [reference,cart.id,ownerKey,userId,email,shipping,billing,amount,decimal(fee),decimal(discount),appliedCode,couponMode ?? 'code',couponId ?? null,until,until]);
    if (!created.affectedRows) throw new CartError('Rezervasyon sona erdi. Sepetinizi kontrol edin.');
    for (const i of items) {
      await db.execute(`INSERT INTO payment_items
        (reference,variant_id,product_id,product_name,sku,color,size_label,unit_price,quantity,discount,free_quantity)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`,[reference,i.variant_id,i.product_id,i.product_name,i.sku,i.color,i.size_label,i.unit_price,i.quantity,
        decimal(lineDiscounts?.get(Number(i.variant_id)) ?? 0n),freeQuantities?.get(Number(i.variant_id)) ?? 0]);
    }
    return result({reference,status:'pending',total:amount,currency:'TRY'});
  });
}

async function closeAttempt(db, attempt, status, reason=null, orderId=null) {
  await db.execute('UPDATE payment_attempts SET status=?,review_reason=?,order_id=? WHERE reference=?',
    [status,reason,orderId,attempt.reference]);
  await db.execute('DELETE FROM stock_reservations WHERE cart_id=? AND expires_at=?',[attempt.cart_id,attempt.stamp]);
  return result({...attempt,status,order_id:orderId});
}

async function recordSale(db, attempt, items, actorId) {
  const discount = cents(attempt.discount);
  const subtotal = cents(attempt.total)-cents(attempt.shipping_fee)+discount;
  const [order] = await db.execute(`INSERT INTO orders
    (reference,user_id,customer_email,shipping_address,billing_address,currency,subtotal,shipping_fee,discount,coupon_code,coupon_mode,total,payment_status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'paid')`,[attempt.reference,attempt.user_id,attempt.customer_email,
    attempt.shipping_address,attempt.billing_address,attempt.currency,decimal(subtotal),attempt.shipping_fee,attempt.discount,attempt.coupon_code,attempt.coupon_mode,attempt.total]);
  const orderId = order.insertId;
  await recordManagementActivity(db, {
    kind: 'payment', actorId, subjectId: orderId, subjectLabel: attempt.reference, subjectReference: attempt.reference,
    before: attempt.status, after: 'paid'
  });
  const discounts = paymentDiscounts(items,discount);
  for (const i of items) {
    await db.execute(`INSERT INTO order_items
      (order_id,variant_id,product_id,product_name,sku,color,size_label,unit_price,quantity,discount) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [orderId,i.variant_id,i.product_id,i.product_name,i.sku,i.color,i.size_label,i.unit_price,i.quantity,decimal(discounts.get(Number(i.variant_id)) ?? 0n)]);
    const after = i.stock - i.quantity;
    await db.execute('UPDATE variants SET stock=? WHERE id=?',[after,i.variant_id]);
    await recordStockMovement(db,{variantId:i.variant_id,actorId,orderId,before:i.stock,after,reason:'Sipariş satışı'});
  }
  // The generation check also protects an expired checkout from removing a
  // newly reserved basket. Reservation rows cascade with the consumed lines.
  await db.execute(`DELETE i FROM cart_items i JOIN stock_reservations r
    ON r.cart_id=i.cart_id AND r.variant_id=i.variant_id
    JOIN payment_items p ON p.reference=? AND p.variant_id=i.variant_id
    WHERE i.cart_id=? AND r.expires_at=? AND r.quantity=i.quantity AND i.quantity=p.quantity`,
    [attempt.reference,attempt.cart_id,attempt.stamp]);
  await clearEmptyCartCoupon(db,attempt.cart_id);
  await enqueueOrderEmail(db,orderId,'order_confirmed',orderId);
  return closeAttempt(db,attempt,'paid',null,orderId);
}

async function settlePayment(pool, event) {
  if (!event || typeof event.reference !== 'string' || !/^[a-f0-9]{32}$/.test(event.reference) ||
      !['success','failed'].includes(event.status) || typeof event.currency !== 'string' || !/^[A-Z]{3}$/.test(event.currency)) {
    throw new CartError('Ödeme bildirimi geçersiz.',422);
  }
  const amount = event.amountCents;
  const validAmount = typeof amount === 'string' ? /^\d{1,20}$/.test(amount) : Number.isSafeInteger(amount) && amount >= 0;
  if (!validAmount || BigInt(amount) > 18446744073709551615n) {
    throw new CartError('Ödeme bildirimi geçersiz.',422);
  }
  return processSettlement(pool,event.reference,{amount:BigInt(amount),currency:event.currency,status:event.status});
}

async function decideTestPayment(pool, reference, decision) {
  if (typeof reference !== 'string' || !/^[a-f0-9]{32}$/.test(reference)) {
    throw new CartError('Ödeme kaydı bulunamadı.',404);
  }
  if (!Number.isSafeInteger(decision.actorId) || decision.actorId<1) throw new CartError('Bu işlem için yetkiniz yok.',403);
  return processSettlement(pool,reference,null,decision);
}

const approveTestPayment = (pool,reference,actorId) => decideTestPayment(pool,reference,{actorId,reject:false});

function rejectionReason(value = '') {
  if (typeof value!=='string') throw new CartError('Ret nedenini tek bir metin olarak girin.',422);
  const reason=value.replace(/\r\n?/g,'\n').trim();
  if (reason.length>TEST_REJECTION_REASON_LIMIT) {
    throw new CartError(`Ret nedeni en fazla ${TEST_REJECTION_REASON_LIMIT} karakter olabilir.`,422);
  }
  return reason || null;
}

async function rejectTestPayment(pool,reference,actorId,reason) {
  return decideTestPayment(pool,reference,{actorId,reject:true,reason:rejectionReason(reason)});
}

async function processSettlement(pool, reference, notification, decision) {
  const actorId=decision?.actorId ?? null;
  return transaction(pool, async db => {
    const [[identity]] = await db.execute('SELECT cart_id FROM payment_attempts WHERE reference=?',[reference]);
    if (!identity) throw new CartError('Ödeme kaydı bulunamadı.',404);
    // All cart mutation paths take the cart lock first. Re-read the attempt
    // under lock so duplicate deliveries and concurrent cancellation serialize.
    await db.execute('SELECT id FROM carts WHERE id=? FOR UPDATE',[identity.cart_id]);
    const [[a]] = await db.execute(`SELECT a.*,DATE_FORMAT(reserved_until,'%Y-%m-%d %H:%i:%s.%f') AS stamp
      FROM payment_attempts a WHERE reference=? FOR UPDATE`,[reference]);
    if (!a) throw new CartError('Ödeme kaydı bulunamadı.',404);
    if (actorId!==null) {
      const [[actor]] = await db.execute('SELECT role FROM users WHERE id=? LOCK IN SHARE MODE',[actorId]);
      if (!hasManagementAccess(actor?.role)) throw new CartError('Bu işlem için yetkiniz yok.',403);
      if (a.status!=='pending') return result(a);
      if (decision.reject) {
        await db.execute('UPDATE payment_attempts SET rejection_reason=? WHERE reference=?',[decision.reason,a.reference]);
        const rejected=await closeAttempt(db,a,'failed');
        await enqueueTestPaymentRejectionEmail(db,a.reference);
        return rejected;
      }
    }
    if (a.status === 'paid' || a.status === 'review') return result(a);
    const {amount,currency,status} = notification ?? {amount:cents(a.total),currency:a.currency,status:'success'};
    if (status === 'failed' && (a.status === 'failed' || a.status === 'cancelled')) return result(a);
    await db.execute(`UPDATE payment_attempts SET received_amount_cents=?,received_currency=?,received_outcome=?
      WHERE reference=?`,[String(amount),currency,status,a.reference]);
    if (a.status === 'cancelled' || a.status === 'failed') {
      return closeAttempt(db,a,'review','İptal veya ret sonrasında başarılı ödeme bildirildi.');
    }
    if (amount !== cents(a.total) || currency !== a.currency) {
      return closeAttempt(db,a,'review','Bildirilen tutar veya para birimi ödeme kaydıyla eşleşmiyor.');
    }
    if (status === 'failed') return closeAttempt(db,a,'failed');
    const [items] = await db.execute('SELECT * FROM payment_items WHERE reference=? ORDER BY variant_id',[a.reference]);
    await lockInventory(db,items);
    if (!items.length) return closeAttempt(db,a,'review','Ödeme kalemleri bulunamadı.');
    const itemContext=actorId===null?'Tahsil edilen':'Test ödemesindeki';
    for (const i of items) {
      const [[current]] = await db.execute(`SELECT v.product_id,v.sku,v.color,v.size_label,v.stock,p.status,${sellableStock} AS available
        FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=?`,[a.cart_id,a.stamp,i.variant_id]);
      if (!current || current.product_id !== i.product_id || current.sku !== i.sku ||
          current.color !== i.color || current.size_label !== i.size_label) {
        return closeAttempt(db,a,'review',itemContext+' ürün varyantı değişti.');
      }
      if (current.status !== 'published') return closeAttempt(db,a,'review',itemContext+' ürün artık satışta değil.');
      if (Number(current.available) < i.quantity) return closeAttempt(db,a,'review',itemContext+' adedi karşılayacak stok kalmadı.');
      i.stock = current.stock;
    }
    if (a.coupon_id) {
      const coupon = await lookupCoupon(db,a.coupon_id,false,' FOR UPDATE');
      const [[hold]] = await db.execute(`SELECT reserved_until>UTC_TIMESTAMP(6) AS active
        FROM payment_attempts WHERE reference=?`,[a.reference]);
      if (!hold.active && await couponLimitError(db,coupon,{userId:a.user_id})) {
        return closeAttempt(db,a,'review','Ödeme geç onaylandı ve ayrılan kupon kullanım hakkı doldu.');
      }
    }
    return recordSale(db,a,items,actorId);
  });
}

module.exports = {startPayment,settlePayment,approveTestPayment,rejectTestPayment,TEST_REJECTION_REASON_LIMIT};
