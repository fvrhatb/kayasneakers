'use strict';

// Embed only in queries whose variant table alias is v.
const activeHeld = `(SELECT COALESCE(SUM(r.quantity),0) FROM stock_reservations r
  WHERE r.variant_id=v.id AND r.expires_at > UTC_TIMESTAMP(6))`;
const availableStock = `(v.stock - ${activeHeld})`;

async function recordStockMovement(db,{variantId,actorId=null,orderId=null,returnId=null,before,after,reason}) {
  const [result]=await db.execute(`INSERT INTO stock_movements
    (variant_id,user_id,order_id,return_request_id,stock_before,stock_after,reason,product_name,sku,color,size_label,actor_name)
    SELECT v.id,?,?,?,?,?,?,p.name,v.sku,v.color,v.size_label,u.name
    FROM variants v JOIN products p ON p.id=v.product_id LEFT JOIN users u ON u.id=? WHERE v.id=?`,
  [actorId,orderId,returnId,before,after,reason,actorId,variantId]);
  if (!result.affectedRows) throw new Error('Stok hareketi için ürün varyantı bulunamadı.');
}

module.exports = { activeHeld, availableStock, recordStockMovement };
