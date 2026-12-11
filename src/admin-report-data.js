'use strict';

const { activeHeld } = require('./stock');
const { priceCents,decimal } = require('./money');
const { civilDate } = require('./report-calendar');

const captured = "o.payment_status IN ('paid','refunded') AND o.currency='TRY'";
const epochBoundary = "COALESCE(FROM_UNIXTIME(?),TIMESTAMP('9999-12-31 23:59:59'))";
const inPeriod = column => `${column}>=${epochBoundary} AND ${column}<${epochBoundary}`;
const salesPeriod = `${captured} AND ${inPeriod('o.created_at')}`;
const orderUnits = 'COALESCE((SELECT SUM(i.quantity) FROM order_items i WHERE i.order_id=o.id),0)';
const refundSource = `FROM return_events e JOIN return_requests r ON r.id=e.return_request_id
  JOIN order_items i ON i.id=r.order_item_id JOIN orders o ON o.id=i.order_id
  WHERE e.action='refund' AND ${inPeriod('e.created_at')}
    AND r.kind='refund' AND r.status='completed' AND r.refund_amount IS NOT NULL AND ${captured}
    AND NOT EXISTS (SELECT 1 FROM return_events previous
      WHERE previous.return_request_id=e.return_request_id AND previous.action='refund'
        AND (previous.created_at<e.created_at OR (previous.created_at=e.created_at AND previous.id<e.id)))`;
const movementPeriod = inPeriod('m.created_at');
const stockDelta = 'CAST(m.stock_after AS SIGNED)-CAST(m.stock_before AS SIGNED)';
const movementsQuery = `SELECT m.id,v.product_id AS productId,p.name,v.sku,v.color,v.size_label AS sizeLabel,
    m.stock_before AS \`before\`,m.stock_after AS \`after\`,m.reason,UNIX_TIMESTAMP(m.created_at) AS epoch
  FROM stock_movements m JOIN variants v ON v.id=m.variant_id JOIN products p ON p.id=v.product_id
  WHERE ${movementPeriod}`;

function groupActivity(salesHours,refundHours) {
  const results = new Map();
  const totals = {sales:{orders:0n,units:0n,total:0n},refunds:{requests:0n,units:0n,total:0n}};
  for (const [type,hours] of [['sales',salesHours],['refunds',refundHours]]) {
    const count = type==='sales' ? 'orders' : 'requests';
    for (const row of hours) {
      const date = civilDate(Number(row.utcHour)*3600);
      if (!results.has(date)) results.set(date,{date,sales:{orders:0n,units:0n,total:0n},refunds:{requests:0n,units:0n,total:0n}});
      const activity = results.get(date)[type];
      for (const key of [count,'units','total']) {
        const value = key==='total' ? priceCents(row.total) : BigInt(row[key]);
        activity[key] += value;
        totals[type][key] += value;
      }
    }
  }
  const format = ({total,...counts})=>({...Object.fromEntries(Object.entries(counts).map(([key,value])=>[key,String(value)])),total:decimal(total)});
  const daily = [...results.values()].sort((a,b)=>b.date.localeCompare(a.date)).map(({date,sales,refunds})=>
    ({date,sales:format(sales),refunds:format(refunds)}));
  return {sales:format(totals.sales),refunds:format(totals.refunds),daily};
}

async function readSnapshot(pool,consume) {
  const db = await pool.getConnection();
  try {
    // All totals, rankings and movement rows read the same committed view.
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await db.query('START TRANSACTION READ ONLY');
    const result = await consume(db);
    await db.commit();
    return result;
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
}

async function readTopProducts(db,period) {
  const [rows] = await db.execute(`SELECT v.product_id AS productId,
      COALESCE(MAX(p.name),MIN(i.product_name)) AS name,SUM(i.quantity) AS units,
      SUM(i.unit_price*i.quantity-i.discount) AS total
    FROM orders o JOIN order_items i ON i.order_id=o.id LEFT JOIN variants v ON v.id=i.variant_id
    LEFT JOIN products p ON p.id=v.product_id
    WHERE ${salesPeriod}
    GROUP BY v.product_id,CASE WHEN v.product_id IS NULL THEN i.product_name END
    ORDER BY units DESC,total DESC,name,v.product_id LIMIT 10`,period);
  return rows;
}

function loadReport(pool,{startEpoch,endEpoch}) {
  const period = [startEpoch,endEpoch];
  return readSnapshot(pool,async db=>{
    // Epoch hours use no SQL timezone tables. Istanbul offsets are full hours over the TIMESTAMP period.
    const [salesHours] = await db.execute(`SELECT FLOOR(UNIX_TIMESTAMP(o.created_at)/3600) AS utcHour,
        COUNT(*) AS orders,COALESCE(SUM(o.total),0) AS total,
        COALESCE(SUM(${orderUnits}),0) AS units
      FROM orders o WHERE ${salesPeriod} GROUP BY utcHour`,period);
    const [refundHours] = await db.execute(`SELECT FLOOR(UNIX_TIMESTAMP(e.created_at)/3600) AS utcHour,
        COUNT(*) AS requests,COALESCE(SUM(r.quantity),0) AS units,
        COALESCE(SUM(r.refund_amount),0) AS total ${refundSource} GROUP BY utcHour`,period);
    const topProducts = await readTopProducts(db,period);
    const [[periodStock]] = await db.execute(`SELECT COUNT(*) AS movements,
        COALESCE(SUM(GREATEST(${stockDelta},0)),0) AS added,
        COALESCE(SUM(GREATEST(-(${stockDelta}),0)),0) AS removed
      FROM stock_movements m WHERE ${movementPeriod}`,period);
    const [[currentStock]] = await db.execute(`SELECT COALESCE(SUM(stock),0) AS onHand,
        COALESCE(SUM(reserved),0) AS reserved,COALESCE(SUM(stock-LEAST(stock,reserved)),0) AS sellable
      FROM (SELECT v.stock,${activeHeld} AS reserved FROM variants v JOIN products p ON p.id=v.product_id
        WHERE p.status='published' AND p.price>0) AS stock_levels`);
    const [movements] = await db.execute(`${movementsQuery} ORDER BY m.created_at DESC,m.id DESC LIMIT 20`,period);
    return {...groupActivity(salesHours,refundHours),topProducts,stock:{...periodStock,...currentStock},movements};
  });
}

const batchSize = 500;
const salesExport = `SELECT o.id,o.reference,UNIX_TIMESTAMP(o.created_at) AS epoch,${orderUnits} AS units,
    o.subtotal,o.shipping_fee AS shippingFee,o.discount,o.total
  FROM orders o WHERE ${salesPeriod}`;
const refundsExport = `SELECT e.id,o.reference,UNIX_TIMESTAMP(e.created_at) AS epoch,
    i.product_name AS productName,i.sku,r.quantity,r.refund_amount AS amount ${refundSource}`;

async function* readExportRows(db,period,query,alias) {
  const order = `${alias}.created_at DESC,${alias}.id DESC`;
  const cursorCondition = `AND (${alias}.created_at<FROM_UNIXTIME(?) OR (${alias}.created_at=FROM_UNIXTIME(?) AND ${alias}.id<?))`;
  let cursor;
  for (;;) {
    const params = cursor ? [...period,cursor.epoch,cursor.epoch,cursor.id] : period;
    const [rows] = await db.execute(`${query} ${cursor ? cursorCondition : ''} ORDER BY ${order} LIMIT ${batchSize}`,params);
    cursor = rows.at(-1);
    yield* rows;
    if (rows.length < batchSize) return;
  }
}

function withReportExport(pool,{startEpoch,endEpoch},consume) {
  const period = [startEpoch,endEpoch];
  return readSnapshot(pool,async db=>consume({
    topProducts:await readTopProducts(db,period),
    sales:readExportRows(db,period,salesExport,'o'),
    refunds:readExportRows(db,period,refundsExport,'e'),
    movements:readExportRows(db,period,movementsQuery,'m')
  }));
}

module.exports = { loadReport, withReportExport };
