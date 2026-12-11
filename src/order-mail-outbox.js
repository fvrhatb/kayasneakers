'use strict';

const testPaymentRejectionKind = 'test_payment_rejected';
const productReviewRejectionKind = 'product_review_rejected';
const mailSource = `FROM order_emails m LEFT JOIN orders o ON o.id=m.order_id
    LEFT JOIN payment_attempts p ON p.reference=m.payment_reference
    LEFT JOIN product_reviews r ON r.id=m.review_id LEFT JOIN products pr ON pr.id=r.product_id`;
const mailReference = 'COALESCE(p.reference,o.reference,CAST(m.review_id AS CHAR)) AS reference';
const mailContentFields = `m.kind,m.payload,${mailReference},o.user_id,o.total,o.currency,p.rejection_reason,pr.name AS product_name`;

async function enqueueOrderEmail(db, orderId, kind, event, payload = {}) {
  await db.execute(`INSERT INTO order_emails(order_id,event_key,kind,payload,available_at)
    VALUES (?,?,?,?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE id=id`,
  [orderId,kind+':'+event,kind,JSON.stringify(payload)]);
}

async function enqueueTestPaymentRejectionEmail(db, reference) {
  await db.execute(`INSERT INTO order_emails(payment_reference,event_key,kind,payload,available_at)
    VALUES (?,?,?,'{}',UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE id=id`,
  [reference,testPaymentRejectionKind+':'+reference,testPaymentRejectionKind]);
}

async function enqueueProductReviewRejectionEmail(db,{id,version,reason}) {
  await db.execute(`INSERT INTO order_emails(review_id,review_version,event_key,kind,payload,available_at)
    VALUES (CAST(? AS UNSIGNED),?,?,?,?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE id=id`,
  [id,version,`${productReviewRejectionKind}:${id}:${version}`,productReviewRejectionKind,JSON.stringify({reason})]);
}

module.exports = { enqueueOrderEmail,enqueueTestPaymentRejectionEmail,testPaymentRejectionKind,
  enqueueProductReviewRejectionEmail,productReviewRejectionKind,
  mailSource,mailReference,mailContentFields };
