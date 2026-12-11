'use strict';

const {createHash} = require('node:crypto');
const {currency,priceCents} = require('./money');
const {quantityCampaignCapacitySql} = require('./campaign-stock');
const noCoupon = Object.freeze({couponCode:null,discount:0n,couponError:null});
const couponFields = `id,code,application_mode,kind,value,buy_quantity,pay_quantity,minimum_subtotal,active,total_usage_limit,per_user_usage_limit,
  starts_at>UTC_TIMESTAMP(6) AS early,ends_at<=UTC_TIMESTAMP(6) AS expired`;

const unitCents = item => priceCents(item.price ?? item.unit_price);
const lineTotal = item => unitCents(item)*BigInt(item.quantity);

function itemsSubtotal(items) {
  return items.reduce((total,item)=>total+lineTotal(item),0n);
}

function allocateDiscount(items,discount,subtotal=itemsSubtotal(items)) {
  const discounts = new Map();
  if (!discount) return discounts;
  let gross = 0n, allocated = 0n;
  for (const item of items) {
    gross += lineTotal(item);
    // Cumulative rounding preserves every kuruş and excludes ineligible lines.
    const throughLine = gross*discount/subtotal;
    if (throughLine > allocated) discounts.set(Number(item.variant_id),throughLine-allocated);
    allocated = throughLine;
  }
  return discounts;
}

function quantityDiscount(items,buyQuantity,payQuantity,eligibleQuantity) {
  const buy = BigInt(buyQuantity);
  let free = (eligibleQuantity/buy)*(buy-BigInt(payQuantity));
  const lineDiscounts = new Map();
  const freeQuantities = new Map();
  let discount = 0n;
  if (free === 0n) return {discount,lineDiscounts,freeQuantities};
  const lines = items.map(item=>({variantId:Number(item.variant_id),quantity:BigInt(item.quantity),unitPrice:unitCents(item)}));
  // Allocate cheapest units first, without expanding a quantity into individual rows.
  lines.sort((a,b)=>a.unitPrice===b.unitPrice ? a.variantId-b.variantId : a.unitPrice<b.unitPrice ? -1 : 1);
  for (const {variantId,quantity,unitPrice} of lines) {
    const count = free < quantity ? free : quantity;
    const amount = count*unitPrice;
    lineDiscounts.set(variantId,amount);
    freeQuantities.set(variantId,Number(count));
    discount += amount;
    free -= count;
    if (!free) break;
  }
  return {discount,lineDiscounts,freeQuantities};
}

function couponAllocationKey(discounts) {
  if (!discounts?.size) return '';
  const lines = [...discounts].sort(([a],[b])=>a-b).map(([id,discount])=>`${id}:${discount}`);
  return createHash('sha256').update(lines.join(',')).digest('hex');
}

function paymentDiscounts(items,discount) {
  if (items[0]?.discount == null) return allocateDiscount(items,discount);
  const entries = items.map(item=>[Number(item.variant_id),priceCents(item.discount)]);
  return new Map(entries.filter(([,value])=>value>0n));
}

async function lookupCoupon(db, value, byCode=false, lock='') {
  const [[row]] = await db.execute(`SELECT ${couponFields} FROM coupons WHERE ${byCode?'code':'id'}=?${lock}`,[value]);
  return row;
}

async function availableCoupon(db,coupon,items,context) {
  const denied = couponError => ({couponCode:coupon?.code ?? null,discount:0n,couponError});
  if (!coupon || !coupon.active) return denied('Bu kupon şu anda kullanılamıyor.');
  if (coupon.early) return denied('Bu kuponun geçerlilik süresi henüz başlamadı.');
  if (coupon.expired) return denied('Bu kuponun süresi doldu.');
  const [scope] = await db.execute(`SELECT 'brand' AS dimension,brand_id AS id FROM coupon_brands WHERE coupon_id=?
    UNION ALL SELECT 'category',category_id FROM coupon_categories WHERE coupon_id=?
    UNION ALL SELECT 'product',product_id FROM coupon_products WHERE coupon_id=?`,[coupon.id,coupon.id,coupon.id]);
  const allowed = {brand:new Set(),category:new Set(),product:new Set()};
  for (const {dimension,id} of scope) allowed[dimension].add(id);
  const active = items.filter(item=>item.status==='published');
  const isQuantity = coupon.kind === 'buy_x_pay_y';
  const eligible = active.filter(item=>(!allowed.brand.size || allowed.brand.has(item.brand_id)) &&
    (!allowed.category.size || allowed.category.has(item.category_id)) &&
    (!allowed.product.size || allowed.product.has(item.product_id)) &&
    (!isQuantity || (unitCents(item)>0n && (item.stock == null || Number(item.stock)>=item.quantity))));
  const subtotal = itemsSubtotal(eligible);
  if (!subtotal) return denied('Sepetinizde bu kupona uygun ürün bulunmuyor.');
  const minimum = priceCents(coupon.minimum_subtotal);
  const belowMinimum = subtotal < minimum;
  let discount,lineDiscounts,freeQuantities,campaignProgress;
  if (isQuantity) {
    const eligibleQuantity = eligible.reduce((total,item)=>total+BigInt(item.quantity),0n);
    const {buy_quantity:buyQuantity,pay_quantity:payQuantity} = coupon;
    if (context?.includeCampaignProgress) {
      const remainingQuantity = eligibleQuantity < BigInt(buyQuantity) ? buyQuantity-Number(eligibleQuantity) : 0;
      campaignProgress = {campaignId:coupon.id,buyQuantity,payQuantity,remainingQuantity,remainingSubtotal:belowMinimum ? minimum-subtotal : 0n,
        applied:!remainingQuantity && !belowMinimum};
    }
    ({discount,lineDiscounts,freeQuantities} = quantityDiscount(eligible,buyQuantity,payQuantity,eligibleQuantity));
  } else {
    const value = priceCents(coupon.value);
    discount = coupon.kind === 'percent' ? subtotal*value/10000n : value > subtotal ? subtotal : value;
  }
  if (belowMinimum || !discount) {
    const reason = belowMinimum ? `Bu kupon için uygun ürünlerin ara toplamı en az ${currency(minimum)} olmalı.` :
      isQuantity ? 'Kampanya için yeterli uygun ürün yok.' : 'Bu kupon sepet tutarına uygulanamıyor.';
    const rejected = denied(reason);
    if (campaignProgress && !(await couponLimitError(db,coupon,context))) rejected.campaignProgress = campaignProgress;
    return rejected;
  }
  if (discount <= 0n || discount >= itemsSubtotal(active)) return denied('Bu kupon sepet tutarına uygulanamıyor.');
  const error = await couponLimitError(db,coupon,context);
  return error ? denied(error) : {couponId:coupon.id,couponCode:coupon.code,couponMode:coupon.application_mode,discount,
    couponError:null,lineDiscounts:lineDiscounts ?? allocateDiscount(eligible,discount,subtotal),freeQuantities,campaignProgress};
}

async function couponLimitError(db,coupon,{userId=null,holdOwnerKey=null}={}) {
  if (coupon.total_usage_limit == null && (userId == null || coupon.per_user_usage_limit == null)) return null;
  const [[usage]] = await db.execute(`SELECT COUNT(*) AS total_count,COUNT(CASE WHEN user_id=? THEN 1 END) AS person_count
    FROM payment_attempts WHERE coupon_id=? AND (status='paid' OR
      (status='pending' AND reserved_until>UTC_TIMESTAMP(6) AND (? IS NULL OR owner_key<>?)))`,
  [userId,coupon.id,holdOwnerKey,holdOwnerKey]);
  if (coupon.total_usage_limit != null && usage.total_count >= coupon.total_usage_limit) {
    return 'Bu kuponun toplam kullanım limiti doldu.';
  }
  if (userId != null && coupon.per_user_usage_limit != null && usage.person_count >= coupon.per_user_usage_limit) {
    return 'Bu kupon için hesabınızın kullanım limiti doldu.';
  }
  return null;
}

async function quoteCoupon(db, items, couponId, {lock,...context}={}) {
  if (!couponId) return noCoupon;
  return manualCoupon(db,await lookupCoupon(db,couponId,false,lock),items,context);
}

function manualCoupon(db,coupon,items,context) {
  if (coupon?.application_mode === 'automatic') {
    return {couponCode:coupon.code,discount:0n,couponError:'Bu kampanya otomatik uygulanır. Kod girmeniz gerekmez.'};
  }
  return availableCoupon(db,coupon,items,context);
}

async function basketCoupon(db,items,couponId,{lock='',...context}={}) {
  const manual = await quoteCoupon(db,items,couponId,{lock,...context});
  if (manual.discount > 0n) return manual;

  // Rank candidates without write locks so unrelated checkouts don't wait for one another.
  const [candidates] = await db.execute(`SELECT id FROM coupons WHERE application_mode='automatic' AND active=1
    AND starts_at<=UTC_TIMESTAMP(6) AND ends_at>UTC_TIMESTAMP(6) ORDER BY id${lock===' LOCK IN SHARE MODE' ? lock : ''}`);
  if (!candidates.length) return manual;
  const [campaigns] = await db.execute(`SELECT ${couponFields} FROM coupons WHERE id IN (${candidates.map(()=>'?').join(',')})
    AND application_mode='automatic' ORDER BY id`,candidates.map(({id})=>id));
  let best = manual;
  const steps = [];
  for (const campaign of campaigns) {
    const quote = await availableCoupon(db,campaign,items,context);
    if (quote.discount > best.discount) best = quote;
    if (quote.campaignProgress && !quote.campaignProgress.applied) steps.push({id:campaign.id,progress:quote.campaignProgress});
  }
  if (best === manual) {
    const ownerKey = context.holdOwnerKey;
    steps.sort(({progress:a},{progress:b})=>a.remainingQuantity-b.remainingQuantity ||
      (a.remainingSubtotal===b.remainingSubtotal ? 0 : a.remainingSubtotal<b.remainingSubtotal ? -1 : 1));
    for (const {id,progress} of steps) {
      if (!progress.remainingQuantity) return {...manual,campaignProgress:progress};
      const [[row]] = await db.execute(`SELECT ${quantityCampaignCapacitySql('c',{excludeOwner:Boolean(ownerKey)})} AS capacity
        FROM coupons c WHERE c.id=?`,ownerKey ? [ownerKey,id] : [id]);
      if (Number(row?.capacity) >= progress.buyQuantity) return {...manual,campaignProgress:progress};
    }
    return manual;
  }
  if (lock === ' FOR UPDATE') {
    // Only the winning campaign needs a write lock. Re-read it after any wait.
    await db.execute('SELECT id FROM coupons WHERE id=? FOR UPDATE',[best.couponId]);
    const winner = await lookupCoupon(db,best.couponId);
    const locked = winner?.application_mode === 'automatic' ? await availableCoupon(db,winner,items,context) : noCoupon;
    if (locked.discount !== best.discount || locked.couponCode !== best.couponCode ||
        couponAllocationKey(locked.lineDiscounts) !== couponAllocationKey(best.lineDiscounts)) return null;
    best = locked;
  }
  return {...best,couponError:manual.couponError,rejectedCouponCode:manual.couponCode};
}

module.exports = {itemsSubtotal,couponAllocationKey,paymentDiscounts,lookupCoupon,manualCoupon,couponLimitError,quoteCoupon,basketCoupon};
