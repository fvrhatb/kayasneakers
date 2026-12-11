'use strict';

const { guestFavoriteCutoff, lockCart, transaction } = require('./cart-service');

const PAGE_SIZE = 12;
const publishedFavorites = `FROM customer_favorites f JOIN products p ON p.id=f.product_id AND p.status='published'`;

async function favoriteCount(pool, userId) {
  const [[row]] = await pool.execute(`SELECT COUNT(*) AS total ${publishedFavorites} WHERE f.user_id=?`, [userId]);
  return Number(row.total);
}

async function readFavorites(pool, userId, page = 1) {
  const offset = (page - 1) * PAGE_SIZE;
  const [rows] = await pool.execute(`SELECT p.id,p.name,b.name AS brand_name,p.slug,p.price,p.image_url
    ${publishedFavorites} JOIN brands b ON b.id=p.brand_id
    WHERE f.user_id=? ORDER BY f.created_at DESC,f.product_id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`, [userId]);
  return { items: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

async function isFavorite(pool, userId, productId) {
  const [rows] = await pool.execute(`SELECT 1 ${publishedFavorites} WHERE f.user_id=? AND f.product_id=?`, [userId, productId]);
  return rows.length > 0;
}

async function setFavorite(pool, userId, productId, saved) {
  if (!saved) {
    await pool.execute('DELETE FROM customer_favorites WHERE user_id=? AND product_id=?', [userId, productId]);
    return true;
  }
  try {
    const [result] = await pool.execute(`INSERT INTO customer_favorites (user_id,product_id)
      SELECT ?,id FROM products WHERE id=? AND status='published'`, [userId, productId]);
    return result.affectedRows > 0;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return true;
    throw err;
  }
}

async function isGuestFavorite(pool, guestKey, productId) {
  if (!guestKey) return false;
  const [rows] = await pool.execute(`SELECT 1 FROM guest_favorites f JOIN carts c ON c.id=f.cart_id
    JOIN products p ON p.id=f.product_id AND p.status='published'
    WHERE c.owner_key=? AND f.product_id=? AND f.created_at>${guestFavoriteCutoff}`, [guestKey, productId]);
  return rows.length > 0;
}

async function setGuestFavorite(pool, guestKey, productId, saved) {
  if (!guestKey) return true;
  if (saved) {
    await pool.execute(`DELETE FROM guest_favorites WHERE created_at<=${guestFavoriteCutoff} ORDER BY created_at LIMIT 32`);
  }
  return transaction(pool, async db => {
    const cartId = await lockCart(db, guestKey, saved);
    if (!cartId) return true;
    if (!saved) {
      await db.execute('DELETE FROM guest_favorites WHERE cart_id=? AND product_id=?', [cartId, productId]);
      return true;
    }
    await db.execute(`DELETE FROM guest_favorites WHERE cart_id=? AND product_id=? AND created_at<=${guestFavoriteCutoff}`,
      [cartId, productId]);
    try {
      const [result] = await db.execute(`INSERT INTO guest_favorites (cart_id,product_id)
        SELECT ?,id FROM products WHERE id=? AND status='published'`, [cartId, productId]);
      return result.affectedRows > 0;
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') return true;
      throw err;
    }
  });
}

module.exports = { favoriteCount, readFavorites, isFavorite, setFavorite, isGuestFavorite, setGuestFavorite };
