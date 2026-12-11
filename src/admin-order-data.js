'use strict';

const { pageNumber } = require('./catalog-data');
const { fulfillmentLabels } = require('./order-shipping');

const PAGE_SIZE = 30;
const orderPaymentLabels = {
  pending: 'Ödeme bekleniyor',
  paid: 'Ödendi',
  failed: 'Ödeme başarısız',
  refunded: 'Ücret iade edildi'
};

function orderFilters(query) {
  return {
    q: typeof query.q === 'string' ? query.q.trim().slice(0, 150).trimEnd() : '',
    payment: typeof query.odeme === 'string' && Object.hasOwn(orderPaymentLabels, query.odeme) ? query.odeme : '',
    shipping: typeof query.gonderi === 'string' && Object.hasOwn(fulfillmentLabels, query.gonderi) ? query.gonderi : '',
    page: pageNumber(query.sayfa)
  };
}

function orderSearchParams({ q, payment, shipping, page }) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (payment) params.set('odeme', payment);
  if (shipping) params.set('gonderi', shipping);
  if (page > 1) params.set('sayfa', String(page));
  return params;
}

async function readAdminOrders(pool, { q, payment, shipping, page }) {
  const conditions = [];
  const params = [];
  if (q) {
    const like = `%${q.replace(/[!%_]/g, '!$&')}%`;
    conditions.push(`(CONVERT(LOWER(o.reference) USING utf8mb4) COLLATE utf8mb4_bin LIKE ? ESCAPE '!'
      OR o.customer_email LIKE ? ESCAPE '!' OR u.name LIKE ? ESCAPE '!' OR o.tracking_code LIKE ? ESCAPE '!')`);
    params.push(like.toLowerCase(), like, like, like);
  }
  if (payment) {
    conditions.push('o.payment_status = ?');
    params.push(payment);
  }
  if (shipping) {
    conditions.push('o.fulfillment_status = ?');
    params.push(shipping);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * PAGE_SIZE;
  const [rows] = await pool.execute(`SELECT o.reference,o.payment_status,o.fulfillment_status,o.total,o.currency,
    UNIX_TIMESTAMP(o.created_at) AS created_epoch,o.customer_email,u.name AS customer_name,o.shipping_carrier,o.tracking_code
    FROM orders o LEFT JOIN users u ON u.id=o.user_id
    ${where} ORDER BY o.id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`, params);
  return { rows: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

module.exports = { orderPaymentLabels, orderFilters, orderSearchParams, readAdminOrders };
