'use strict';

const { transaction, lockInventory } = require('./cart-service');
const { availableStock,recordStockMovement } = require('./stock');
const { trackingDetails, ShippingError } = require('./order-shipping');
const { enqueueOrderEmail } = require('./order-mail-outbox');
const { decimal } = require('./money');

const countedRequests = "(SELECT COALESCE(SUM(r.quantity),0) FROM return_requests r WHERE r.order_item_id=i.id AND r.status<>'rejected')";
const returnDetails = `SELECT r.*,o.id AS order_id,o.total AS order_total,o.reference AS order_reference,o.customer_email,o.currency,
  i.product_name,i.sku,i.color,i.size_label,i.unit_price,i.quantity AS line_quantity,i.discount AS line_discount,
  UNIX_TIMESTAMP(r.created_at) AS created_epoch,
  UNIX_TIMESTAMP(r.restocked_at) AS restocked_epoch
  FROM return_requests r JOIN order_items i ON i.id=r.order_item_id JOIN orders o ON o.id=i.order_id`;

class ReturnError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

function positive(value, label) {
  const raw = String(value);
  if (!['string','number'].includes(typeof value) || !/^[1-9]\d{0,9}$/.test(raw) || Number(raw) > 4294967295) {
    throw new ReturnError(label + ' geçersiz.');
  }
  return Number(raw);
}

function textField(value, required, label) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.trim().length > 1000 || (required && !value.trim())) {
    throw new ReturnError(label + ' alanını kontrol edin (en fazla 1000 karakter).');
  }
  return value.trim();
}

async function loadReturnOptions(pool, orderId) {
  const [items] = await pool.execute(`SELECT i.id,i.product_name,i.color,i.size_label,i.quantity-${countedRequests} AS remaining,
    v.product_id,v.id AS original_id
    FROM order_items i LEFT JOIN variants v ON v.id=i.variant_id WHERE i.order_id=? ORDER BY i.id`,[orderId]);
  for (const item of items) {
    item.remaining = Number(item.remaining);
    item.replacements = [];
    if (item.product_id && item.remaining > 0) {
      const [variants] = await pool.execute(`SELECT v.id,v.size_label,${availableStock} AS stock
        FROM variants v JOIN products p ON p.id=v.product_id
        WHERE v.product_id=? AND v.color=? AND v.size_label<>? AND v.id<>? AND p.status='published'
        ORDER BY v.size_label,v.id`,[item.product_id,item.color,item.size_label,item.original_id]);
      item.replacements = variants.filter(v => Number(v.stock) > 0);
    }
  }
  return items;
}

async function getOrderReturns(pool, orderId) {
  const [rows] = await pool.execute(returnDetails + ' WHERE i.order_id=? ORDER BY r.id DESC',[orderId]);
  return rows;
}

async function openReturn(pool, reference, identity, form) {
  if (!/^[a-f0-9]{32}$/.test(reference) || !(identity.userId || identity.guestKey)) {
    throw new ReturnError('Sipariş bulunamadı.',404);
  }
  const itemId = positive(form.item_id,'Ürün satırı');
  const quantity = positive(form.quantity,'Adet');
  const reason = textField(form.reason,true,'Talep nedeni');
  const {kind, request_key:requestKey} = form;
  if (!['refund','exchange'].includes(kind) || typeof requestKey !== 'string' || !/^[a-f0-9]{32}$/.test(requestKey)) {
    throw new ReturnError('Talep türünü seçin ve formu yenileyin.');
  }
  const replacement = kind === 'exchange' ? positive(form.replacement_variant_id,'Yeni numara') : null;
  return transaction(pool, async db => {
    // Every request for this order serializes against the same row, including guest adoption.
    const [[order]] = await db.execute('SELECT id,user_id,payment_status,fulfillment_status FROM orders WHERE reference=? FOR UPDATE',[reference]);
    if (!order) throw new ReturnError('Sipariş bulunamadı.',404);
    if (identity.userId) {
      if (order.user_id !== identity.userId) throw new ReturnError('Sipariş bulunamadı.',404);
    } else {
      const [guest] = await db.execute("SELECT 1 FROM payment_attempts WHERE order_id=? AND owner_key=? AND status='paid'",
        [order.id,identity.guestKey]);
      if (order.user_id !== null || !guest.length) throw new ReturnError('Sipariş bulunamadı.',404);
    }

    const [[item]] = await db.execute(`SELECT i.*,original.product_id,${countedRequests} AS requested_quantity
      FROM order_items i LEFT JOIN variants original ON original.id=i.variant_id WHERE i.id=? AND i.order_id=?`,[itemId,order.id]);
    if (!item) throw new ReturnError('Sipariş satırı bulunamadı.',404);
    const [[prior]] = await db.execute('SELECT id,kind,quantity,reason,replacement_variant_id FROM return_requests WHERE order_item_id=? AND request_key=?',[item.id,requestKey]);
    if (prior) {
      if (prior.kind === kind && prior.quantity === quantity && prior.reason === reason && prior.replacement_variant_id === replacement) return prior.id;
      throw new ReturnError('Bu form zaten kullanıldı. Güncel sipariş sayfasından yeni talep açın.',409);
    }
    if (order.payment_status !== 'paid' || order.fulfillment_status !== 'delivered') {
      throw new ReturnError('Ödenmiş ve teslim edilmiş siparişlerde talep açabilirsiniz.',409);
    }
    if (quantity > item.quantity - Number(item.requested_quantity)) {
      throw new ReturnError('Talep adedi bu ürün için kalan miktarı aşıyor.',409);
    }
    let newSize;
    if (replacement) {
      [[newSize]] = await db.execute(`SELECT v.sku,v.size_label,${availableStock} AS stock
        FROM variants v JOIN products p ON p.id=v.product_id
        WHERE v.id=? AND v.product_id=? AND v.color=? AND v.size_label<>? AND v.id<>? AND p.status='published'`,
      [replacement,item.product_id,item.color,item.size_label,item.variant_id]);
      if (!newSize) throw new ReturnError('Bu ürünün aynı renkte farklı bir numarasını seçin.');
      if (Number(newSize.stock)<quantity) throw new ReturnError('Seçilen numarada yeterli satılabilir stok yok.',409);
    }
    const [saved] = await db.execute(`INSERT INTO return_requests
      (order_item_id,kind,quantity,reason,replacement_variant_id,replacement_sku,replacement_size,request_key)
      VALUES (?,?,?,?,?,?,?,?)`,[item.id,kind,quantity,reason,replacement,newSize?.sku ?? null,newSize?.size_label ?? null,requestKey]);
    return saved.insertId;
  });
}

const queueStatuses = ['all','open','requested','approved','received','rejected','completed'];
async function listReturns(pool, status, pageNumber) {
  const selected = status || 'open';
  if (!queueStatuses.includes(selected) || !Number.isSafeInteger(pageNumber) || pageNumber < 1) {
    throw new ReturnError('Geçerli bir talep durumu ve sayfa seçin.');
  }
  const where = selected === 'open' ? " WHERE r.status IN ('requested','approved','received')" : selected === 'all' ? '' : ' WHERE r.status=?';
  const params = selected === 'open' || selected === 'all' ? [] : [selected];
  const [rows] = await pool.execute(returnDetails+where+' ORDER BY r.id DESC LIMIT 31 OFFSET '+((pageNumber-1)*30),params);
  return {rows:rows.slice(0,30),more:rows.length>30};
}

async function getReturn(pool, id) {
  const [[row]] = await pool.execute(returnDetails+' WHERE r.id=?',[positive(id,'Talep')]);
  if (!row) return;
  const [[events],limit] = await Promise.all([
    pool.execute(`SELECT e.action,e.notes,u.name AS actor,UNIX_TIMESTAMP(e.created_at) AS created_epoch
      FROM return_events e JOIN users u ON u.id=e.actor_id WHERE e.return_request_id=? ORDER BY e.id`,[row.id]),
    row.status==='received' && row.kind==='refund' ? refundableAmount(pool,row,{id:row.order_id,total:row.order_total}) : null
  ]);
  return {...row,events,refund_limit:limit===null ? null : decimal(limit)};
}

function minorUnits(value) {
  const match = /^(\d{1,10})(?:[.,](\d{1,2}))?$/.exec(String(value));
  if (!match) throw new ReturnError('Geçerli bir iade tutarı girin.');
  return BigInt(match[1])*100n + BigInt((match[2] || '').padEnd(2,'0'));
}

async function refundableAmount(db,row,order) {
  const [[refunded]] = await db.execute(`SELECT COALESCE(SUM(r.refund_amount),0) AS total,
      COALESCE(SUM(CASE WHEN r.order_item_id=? AND r.kind='refund' THEN r.quantity ELSE 0 END),0) AS line_quantity
    FROM return_requests r JOIN order_items i ON i.id=r.order_item_id
    WHERE i.order_id=? AND r.status='completed'`,[row.order_item_id,order.id]);
  const lineQuantity = BigInt(row.line_quantity);
  const refundedQuantity = BigInt(refunded.line_quantity);
  const netLine = minorUnits(row.unit_price)*lineQuantity-minorUnits(row.line_discount);
  const lineLimit = netLine*(refundedQuantity+BigInt(row.quantity))/lineQuantity - netLine*refundedQuantity/lineQuantity;
  const remaining = minorUnits(order.total)-minorUnits(refunded.total);
  return remaining <= 0n ? 0n : lineLimit < remaining ? lineLimit : remaining;
}

async function recordRefund(db, row, order, inputAmount) {
  const amount = minorUnits(inputAmount);
  const limit = await refundableAmount(db,row,order);
  if ((amount === 0n && limit > 0n) || amount > limit) {
    throw new ReturnError('İade tutarı ürün bedelini veya siparişte kalan iade tutarını aşıyor.');
  }
  return decimal(amount);
}

async function adjustStock(db, row, actorId, restock) {
  const variantId = restock ? row.variant_id : row.replacement_variant_id;
  const [[target]] = await db.execute('SELECT product_id FROM variants WHERE id=?',[variantId]);
  if (!target) throw new ReturnError('İlgili stok kaydı bulunamadı.',409);
  await lockInventory(db,[{product_id:target.product_id,variant_id:variantId}]);
  const [[current]] = await db.execute(`SELECT v.sku,v.size_label,v.color,v.stock,p.status,${availableStock} AS available
    FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=?`,[variantId]);
  if (!current || current.sku !== (restock ? row.sku : row.replacement_sku) ||
      current.size_label !== (restock ? row.size_label : row.replacement_size) || current.color !== row.color) {
    throw new ReturnError('Varyant sipariş veya talep kaydından sonra değişmiş. Stoğu kontrol edin.',409);
  }
  if (!restock && (current.status !== 'published' || Number(current.available)<row.quantity)) {
    throw new ReturnError('Yeni numarada yeterli satılabilir stok kalmadı.',409);
  }
  const updated = restock ? current.stock + row.quantity : current.stock - row.quantity;
  if (updated > 4294967295) throw new ReturnError('Stok üst sınırına ulaşıldı.',409);
  await db.execute('UPDATE variants SET stock=? WHERE id=?',[updated,variantId]);
  await recordStockMovement(db,{variantId,actorId,returnId:row.id,before:current.stock,after:updated,
    reason:restock?'İade/değişim stok girişi':'Numara değişimi sevki'});
}

const transitions = {
  approve:['requested'], reject:['requested','approved','received'], receive:['approved'],
  restock:['received','completed'], refund:['received'], dispatch:['received']
};
const outcomes = {approve:'approved',reject:'rejected',receive:'received',refund:'completed',dispatch:'completed'};
const actions = Object.keys(transitions);

async function updateReturn(pool, rawId, actorId, form) {
  const id = positive(rawId,'Talep');
  const {action,version} = form;
  if (!actions.includes(action) || typeof version !== 'string' || !/^\d{1,10}$/.test(version)) {
    throw new ReturnError('Geçerli bir işlem seçin ve talep sayfasını yenileyin.');
  }
  const note = textField(form.admin_note,action==='reject','Yönetim notu');
  return transaction(pool, async db => {
    const [[parent]] = await db.execute(`SELECT i.order_id FROM return_requests r
      JOIN order_items i ON i.id=r.order_item_id WHERE r.id=?`,[id]);
    if (!parent) throw new ReturnError('Talep bulunamadı.',404);
    const [[order]] = await db.execute('SELECT id,total,payment_status FROM orders WHERE id=? FOR UPDATE',[parent.order_id]);
    const [[row]] = await db.execute(`SELECT r.*,i.variant_id,i.sku,i.size_label,i.color,i.unit_price,
      i.quantity AS line_quantity,i.discount AS line_discount
      FROM return_requests r JOIN order_items i ON i.id=r.order_item_id WHERE r.id=? FOR UPDATE`,[id]);
    // A retry with the same request version and action has already taken effect.
    const [[last]] = Number(version)+1 === row.version ? await db.execute(
      'SELECT action,notes FROM return_events WHERE return_request_id=? ORDER BY id DESC LIMIT 1',[id]) : [[]];
    if (last?.action === action && (last.notes || '') === note &&
        (action !== 'refund' || minorUnits(form.refund_amount) === minorUnits(row.refund_amount)) &&
        (action !== 'dispatch' || (typeof form.shipping_carrier === 'string' && form.shipping_carrier.trim() === row.shipping_carrier &&
          typeof form.tracking_code === 'string' && form.tracking_code.trim() === row.tracking_code))) return;
    if (Number(version) !== row.version) throw new ReturnError('Talep güncellendi. Güncel kaydı kontrol edin.',409);
    if (!transitions[action].includes(row.status) || (['restock','reject'].includes(action) && row.restocked_at) ||
        (action==='refund' && row.kind!=='refund') || (action==='dispatch' && row.kind!=='exchange')) {
      throw new ReturnError('Talep bu işlem için uygun durumda değil.',409);
    }
    if ((action==='refund' || action==='dispatch') && order.payment_status!=='paid') {
      throw new ReturnError('Bu siparişin ödeme durumunu kontrol edin.',409);
    }
    let amount = row.refund_amount;
    let carrier = row.shipping_carrier, code = row.tracking_code;
    if (action==='refund') amount = await recordRefund(db,row,order,form.refund_amount);
    if (action==='dispatch') {
      try { ({carrier,code} = trackingDetails(form)); }
      catch (error) { if (error instanceof ShippingError) throw new ReturnError(error.message); throw error; }
    }
    if (action==='restock' || action==='dispatch') await adjustStock(db,row,actorId,action==='restock');
    await db.execute(`UPDATE return_requests SET status=?,admin_note=COALESCE(?,admin_note),refund_amount=?,shipping_carrier=?,tracking_code=?,
      restocked_at=CASE WHEN ?='restock' THEN CURRENT_TIMESTAMP ELSE restocked_at END,version=version+1 WHERE id=?`,
    [outcomes[action] || row.status,note || null,amount,carrier,code,action,id]);
    await db.execute('INSERT INTO return_events(return_request_id,actor_id,action,notes) VALUES (?,?,?,?)',[id,actorId,action,note || null]);
    const notice = {approve:'approved',reject:'rejected',refund:'refund',dispatch:'dispatch'}[action];
    if (notice) await enqueueOrderEmail(db,order.id,'return_outcome',`${id}:${row.version+1}`,{
      requestId:id,kind:row.kind,outcome:notice,amount,carrier,code,size:row.replacement_size
    });
  });
}

module.exports = { ReturnError, loadReturnOptions, getOrderReturns, openReturn, listReturns, getReturn, updateReturn };
