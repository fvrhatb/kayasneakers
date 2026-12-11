'use strict';

const { transaction } = require('./cart-service');
const { createHash } = require('node:crypto');
const { hasManagementAccess } = require('./roles');

const pageSize = 10;
const fits = new Set(['small','true','large']);
const visibleStates = "('not_required','approved')";
const eligibility = `SELECT o.id FROM orders o JOIN users u ON u.id=o.user_id
  WHERE o.user_id=? AND u.role='customer' AND o.payment_status='paid' AND o.fulfillment_status='delivered'
    AND (EXISTS (SELECT 1 FROM order_items i LEFT JOIN variants v ON i.product_id IS NULL AND v.id=i.variant_id
      WHERE i.order_id=o.id AND (i.product_id=? OR (i.product_id IS NULL AND v.product_id=?)))
    OR EXISTS (SELECT 1 FROM payment_attempts a JOIN payment_items i ON i.reference=a.reference
      WHERE a.order_id=o.id AND i.product_id=?)) LIMIT 1`;

const visibleSummary = `SELECT COUNT(*) AS count,ROUND(AVG(rating),1) AS average,COALESCE(SUM(fit='small'),0) AS small_fit,
  COALESCE(SUM(fit='true'),0) AS true_fit,COALESCE(SUM(fit='large'),0) AS large_fit
  FROM product_reviews WHERE product_id=? AND hidden_at IS NULL AND moderation_status IN ${visibleStates}`;

const photoUrl = row => row?.has_photo ? '/yorum-fotograflari/'+row.id : '';

function parseProductReview(form = {}) {
  const {rating,fit,body=''}=form;
  const text=typeof body==='string' ? body.replace(/\r\n?/g,'\n').trim() : '';
  const draft={rating:typeof rating==='string' && /^[1-5]$/.test(rating)?Number(rating):0,
    fit:fits.has(fit)?fit:'',body:text.slice(0,1000)};
  let error='';
  if (!draft.rating) error='1 ile 5 arasında bir puan seç.';
  else if (!draft.fit) error='Dar, Tam veya Geniş kalıp seçeneklerinden birini seç.';
  else if (typeof body!=='string' || text.length>1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) {
    error='Yorumunu en fazla 1000 karakterlik düz metin olarak yaz.';
  }
  return {draft,error};
}

async function readProductReviews(pool,{productId,userId,page}) {
  const offset=(page-1)*pageSize;
  const [[visible],[[own]],[[purchase]]]=await Promise.all([
    // One statement keeps the public summary and page on the same snapshot during moderation.
    pool.execute(`SELECT s.*,CAST(r.id AS CHAR) AS id,r.rating,r.fit,r.body,p.review_id IS NOT NULL AS has_photo,
        TIMESTAMPDIFF(SECOND,'1970-01-01 00:00:00',r.created_at) AS created_epoch
      FROM (${visibleSummary}) s LEFT JOIN (
        SELECT id,rating,fit,body,created_at FROM product_reviews WHERE product_id=? AND hidden_at IS NULL
          AND moderation_status IN ${visibleStates}
        ORDER BY created_at DESC,id DESC LIMIT ${pageSize+1} OFFSET ${offset}
      ) r ON 1=1 LEFT JOIN product_review_photos p ON p.review_id=r.id ORDER BY r.created_at DESC,r.id DESC`,[productId,productId]),
    userId ? pool.execute(`SELECT CAST(r.id AS CHAR) AS id,r.rating,r.fit,r.body,r.hidden_at,r.moderation_status,
      r.rejection_reason,p.review_id IS NOT NULL AS has_photo
      FROM product_reviews r LEFT JOIN product_review_photos p ON p.review_id=r.id WHERE r.product_id=? AND r.user_id=?`,[productId,userId]) : [[]],
    userId ? pool.execute(eligibility,[userId,productId,productId,productId]) : [[]]
  ]);
  const [stats]=visible;
  const rows=visible.filter(row=>row.id!==null);
  return {summary:{count:Number(stats.count),average:Number(stats.average),small:Number(stats.small_fit),
    true:Number(stats.true_fit),large:Number(stats.large_fit)},
  rows:rows.slice(0,pageSize).map(row=>({rating:row.rating,fit:row.fit,body:row.body,created_epoch:row.created_epoch,photo_url:photoUrl(row)})),page,
  more:rows.length>pageSize,eligible:Boolean(purchase),own:own && {...own,photo_url:photoUrl(own)}};
}

function saveProductReview(pool,{slug,userId,rating,fit,body,photo}) {
  return transaction(pool,async db=>{
    const [[product]]=await db.execute("SELECT id,slug FROM products WHERE slug=? AND status='published' LOCK IN SHARE MODE",[slug]);
    if (!product) return {status:'missing'};
    const [[purchase]]=await db.execute(eligibility+' LOCK IN SHARE MODE',[userId,product.id,product.id,product.id]);
    if (!purchase) return {status:'ineligible'};
    // Take the review row lock for both creation and edits before changing the photo or reviewable content.
    await db.execute(`INSERT INTO product_reviews(product_id,user_id,rating,fit,body,created_at,updated_at)
      VALUES (?,?,?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE id=id`,[product.id,userId,rating,fit,body]);
    const [[review]]=await db.execute(`SELECT CAST(r.id AS CHAR) AS id,r.rating,r.fit,r.body,r.moderation_status,
      p.content_type,IF(?,SHA2(p.image_data,256),NULL) AS photo_hash
      FROM product_reviews r LEFT JOIN product_review_photos p ON p.review_id=r.id WHERE r.product_id=? AND r.user_id=?`,
    [Boolean(photo),product.id,userId]);
    const photoChanged=photo===null ? Boolean(review.content_type) : Boolean(photo &&
      (photo.contentType!==review.content_type || createHash('sha256').update(photo.data).digest('hex')!==review.photo_hash));
    if (!photoChanged && rating===review.rating && fit===review.fit && body===review.body) {
      return {status:review.moderation_status==='rejected'?'unchanged-rejected':'saved',product};
    }

    const requiresApproval=Boolean(photo || review.content_type || ['pending','rejected'].includes(review.moderation_status));
    await db.execute(`UPDATE product_reviews SET rating=?,fit=?,body=?,moderation_status=?,rejection_reason=NULL,
      review_version=review_version+1,updated_at=UTC_TIMESTAMP(6) WHERE id=CAST(? AS UNSIGNED)`,
    [rating,fit,body,requiresApproval?'pending':review.moderation_status,review.id]);
    if (photoChanged && photo===null) await db.execute('DELETE FROM product_review_photos WHERE review_id=CAST(? AS UNSIGNED)',[review.id]);
    else if (photoChanged) await db.execute(`INSERT INTO product_review_photos(review_id,content_type,image_data) VALUES (CAST(? AS UNSIGNED),?,?)
      ON DUPLICATE KEY UPDATE content_type=VALUES(content_type),image_data=VALUES(image_data)`,[review.id,photo.contentType,photo.data]);
    return {status:'saved',product};
  });
}

async function readProductReviewPhoto(pool,reviewId,user) {
  if (!/^[1-9]\d{0,19}$/.test(reviewId) || BigInt(reviewId)>18446744073709551615n) return null;
  const [[photo]]=await pool.execute(`SELECT a.content_type,a.image_data FROM product_review_photos a
    JOIN product_reviews r ON r.id=a.review_id JOIN products p ON p.id=r.product_id
    WHERE a.review_id=CAST(? AS UNSIGNED) AND ((r.hidden_at IS NULL AND r.moderation_status IN ${visibleStates}
      AND p.status='published') OR r.user_id=? OR ?=1)`,
  [reviewId,user?.id ?? null,hasManagementAccess(user?.role)]);
  return photo;
}

module.exports = {parseProductReview,readProductReviews,saveProductReview,readProductReviewPhoto};
