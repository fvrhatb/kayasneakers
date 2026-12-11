'use strict';

const { availableStock } = require('./stock');
const dimensions = [
  ['coupon_brands','brand_id','brand_id'],
  ['coupon_categories','category_id','category_id'],
  ['coupon_products','product_id','id']
];

function campaignScopeSql(coupon,product) {
  return dimensions.map(([table,scopeColumn,productColumn])=>`(NOT EXISTS (SELECT 1 FROM ${table} s WHERE s.coupon_id=${coupon}.id)
    OR EXISTS (SELECT 1 FROM ${table} s WHERE s.coupon_id=${coupon}.id AND s.${scopeColumn}=${product}.${productColumn}))`).join(' AND ');
}

function quantityCampaignCapacitySql(coupon,{excludeOwner=false}={}) {
  const stock = excludeOwner ? `(v.stock-(SELECT COALESCE(SUM(r.quantity),0) FROM stock_reservations r
    WHERE r.variant_id=v.id AND r.expires_at>UTC_TIMESTAMP(6)
      AND r.cart_id<>COALESCE((SELECT id FROM carts WHERE owner_key=?),0)))` : availableStock;
  return `(SELECT COALESCE(SUM(GREATEST(${stock},0)),0) FROM variants v
    JOIN products campaign_product ON campaign_product.id=v.product_id
    WHERE campaign_product.status='published' AND campaign_product.price>0 AND ${campaignScopeSql(coupon,'campaign_product')})`;
}

module.exports = { campaignScopeSql, quantityCampaignCapacitySql };
