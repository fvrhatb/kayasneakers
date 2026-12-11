'use strict';

const { activeHeld } = require('./stock');

const LOW_STOCK_LIMIT = 2;
const LOW_STOCK_PAGE_SIZE = 30;
const OVERVIEW_LIMIT = 6;
const ordersToPrepare = "FROM orders WHERE payment_status='paid' AND fulfillment_status IN ('unfulfilled','preparing')";
const lowStockSource = `FROM (
    SELECT v.id,v.product_id,v.sku,v.color,v.size_label,v.stock,${activeHeld} AS reserved,p.name AS product_name
    FROM variants v JOIN products p ON p.id=v.product_id WHERE p.status='published'
  ) AS published_variants WHERE stock <= reserved + ${LOW_STOCK_LIMIT}`;

async function readLowStock(pool, limit, offset = 0, { q, size } = {}) {
  const conditions = [];
  const params = [];
  if (q) {
    const like = `%${q.replace(/[!%_]/g, '!$&')}%`;
    conditions.push("(product_name LIKE ? ESCAPE '!' OR sku LIKE ? ESCAPE '!')");
    params.push(like, like);
  }
  if (size) {
    conditions.push('size_label = ?');
    params.push(size);
  }
  const filterSql = conditions.length ? ` AND ${conditions.join(' AND ')}` : '';

  // Clamp the deducted quantity so unsigned stock cannot underflow.
  const [rows] = await pool.execute(`SELECT published_variants.*,stock - LEAST(stock,reserved) AS available
    ${lowStockSource}${filterSql} ORDER BY available ASC,id ASC LIMIT ${limit} OFFSET ${offset}`, params);
  return rows;
}

async function loadAdminOverview(pool) {
  const [[[totals]], [orders], lowStock] = await Promise.all([
    pool.execute(`SELECT
      (SELECT COUNT(*) ${ordersToPrepare}) AS order_count,
      (SELECT COUNT(*) FROM return_requests WHERE status IN ('requested','approved','received')) AS return_count,
      (SELECT COUNT(*) FROM payment_attempts WHERE status='review') AS review_count,
      (SELECT COUNT(*) ${lowStockSource}) AS low_stock_count`),
    pool.execute(`SELECT reference,total,currency,fulfillment_status,UNIX_TIMESTAMP(created_at) AS created_epoch
      ${ordersToPrepare} ORDER BY created_at DESC,id DESC LIMIT ${OVERVIEW_LIMIT}`),
    readLowStock(pool, OVERVIEW_LIMIT)
  ]);
  const counts = {
    orders: Number(totals.order_count),
    returns: Number(totals.return_count),
    reviews: Number(totals.review_count),
    lowStock: Number(totals.low_stock_count)
  };
  return { counts, orders, lowStock };
}

async function loadLowStock(pool, pageNo = 1, filters = {}) {
  if (!Number.isSafeInteger(pageNo) || pageNo < 1) return { rows: [], more: false, sizes: [] };
  const offset = (pageNo - 1) * LOW_STOCK_PAGE_SIZE;
  if (!Number.isSafeInteger(offset)) return { rows: [], more: false, sizes: [] };

  const [rows, [sizeRows]] = await Promise.all([
    readLowStock(pool, LOW_STOCK_PAGE_SIZE + 1, offset, filters),
    pool.execute(`SELECT DISTINCT size_label ${lowStockSource}`)
  ]);
  const sizes = sizeRows.map(row => row.size_label).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  return { rows: rows.slice(0, LOW_STOCK_PAGE_SIZE), more: rows.length > LOW_STOCK_PAGE_SIZE, sizes };
}

module.exports = { LOW_STOCK_LIMIT, loadAdminOverview, loadLowStock };
