'use strict';

const { transaction } = require('./cart-service');
const { enqueueOrderEmail } = require('./order-mail-outbox');
const { recordManagementActivity } = require('./admin-activity-data');

const fulfillmentLabels = {
  unfulfilled: 'Hazırlık bekliyor',
  preparing: 'Hazırlanıyor',
  shipped: 'Kargoya verildi',
  delivered: 'Teslim edildi',
  cancelled: 'İptal edildi'
};
const nextStatuses = {
  unfulfilled: ['preparing', 'shipped'],
  preparing: ['preparing', 'shipped'],
  shipped: ['shipped', 'delivered'],
  delivered: ['delivered']
};

function shippingOptions(order) {
  return order.payment_status === 'paid' ? nextStatuses[order.fulfillment_status] || [] : [];
}

class ShippingError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

function trackingDetails(form) {
  const carrier = typeof form.shipping_carrier === 'string' ? form.shipping_carrier.trim() : '';
  const code = typeof form.tracking_code === 'string' ? form.tracking_code.trim() : '';
  if (!carrier || carrier.length > 120 || /\p{C}/u.test(carrier)) {
    throw new ShippingError('Kargo firmasını 1–120 karakter arasında girin.');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,127}$/.test(code)) {
    throw new ShippingError('Takip kodunu harf veya rakamla başlatın. Kod en fazla 128 karakter olabilir.');
  }
  return { carrier, code };
}

function updateShipping(pool, reference, form, actorId = null) {
  const status = form.fulfillment_status;
  const version = form.fulfillment_version;
  if (!/^[a-f0-9]{32}$/.test(reference)) throw new ShippingError('Sipariş bulunamadı.', 404);
  if (typeof version !== 'string' || !/^\d{1,10}$/.test(version) || !['preparing','shipped','delivered'].includes(status)) {
    throw new ShippingError('Geçerli bir sipariş durumu seçin.');
  }
  return transaction(pool, async db => {
    const [[order]] = await db.execute(
      'SELECT id,payment_status,fulfillment_status,fulfillment_version,shipping_carrier,tracking_code FROM orders WHERE reference=? FOR UPDATE',
      [reference]
    );
    if (!order) throw new ShippingError('Sipariş bulunamadı.', 404);
    if (!shippingOptions(order).includes(status)) {
      throw new ShippingError('Bu sipariş belirtilen duruma geçirilemez.', 409);
    }
    const { carrier, code } = status === 'preparing' ? { carrier:null,code:null } : trackingDetails(form);
    if (status === order.fulfillment_status && carrier === order.shipping_carrier && code === order.tracking_code) return;
    if (Number(version) !== order.fulfillment_version) {
      throw new ShippingError('Sipariş başka bir işlemle güncellendi. Güncel bilgileri kontrol edin.', 409);
    }
    await db.execute(`UPDATE orders SET fulfillment_status=?, shipping_carrier=?, tracking_code=?,
      shipped_at=CASE WHEN ?='shipped' THEN COALESCE(shipped_at,CURRENT_TIMESTAMP) ELSE shipped_at END,
      delivered_at=CASE WHEN ?='delivered' THEN COALESCE(delivered_at,CURRENT_TIMESTAMP) ELSE delivered_at END,
      fulfillment_version=fulfillment_version+1 WHERE id=?`,[status,carrier,code,status,status,order.id]);
    if (status !== order.fulfillment_status) {
      await recordManagementActivity(db, {
        kind: 'fulfillment', actorId, subjectId: order.id, subjectLabel: reference, subjectReference: reference,
        before: order.fulfillment_status, after: status
      });
    }
    if (status !== 'preparing' && (carrier !== order.shipping_carrier || code !== order.tracking_code)) {
      const corrected = ['shipped','delivered'].includes(order.fulfillment_status);
      await enqueueOrderEmail(db,order.id,'order_shipped',`${order.id}:${order.fulfillment_version+1}`,{carrier,code,corrected});
    }
  });
}

module.exports = { fulfillmentLabels, shippingOptions, ShippingError, updateShipping, trackingDetails };
