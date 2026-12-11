'use strict';

const { CatalogError, field, id, imageUrl } = require('./catalog-data');
const { withMediaReference } = require('./media-files');

async function photosForProduct(pool, productId) {
  const [rows] = await pool.execute(
    'SELECT id,image_url,alt_text,color,sort_order FROM product_images WHERE product_id=? ORDER BY sort_order,id',
    [productId]
  );
  return rows;
}

function galleryPhotos(product, rows, variants) {
  const matchColors = new Set(variants.map(variant=>variant.color));
  const photos = product.image_url ? [{url: product.image_url, alt: `${product.brand_name} ${product.name}`, color: ''}] : [];
  for (const row of rows) {
    if (row.color && !matchColors.has(row.color)) continue;
    if (photos.some(photo => photo.url === row.image_url && (photo.color === '' || photo.color === row.color))) continue;
    photos.push({url:row.image_url,alt:row.alt_text || `${product.name} · Fotoğraf ${photos.length+1}`,color:row.color || ''});
  }
  return photos;
}

async function updateProductPhoto(pool, productId, form, config) {
  const photoId = form.image_id ? id(form.image_id) : null;
  if (form.action === 'remove') {
    if (!photoId) throw new CatalogError('Fotoğraf bulunamadı.',404);
    const [result] = await pool.execute('DELETE FROM product_images WHERE product_id=? AND id=?',[productId,photoId]);
    if (!result.affectedRows) throw new CatalogError('Fotoğraf bulunamadı.',404);
    return;
  }

  const url = imageUrl(form.image_url);
  if (!url) throw new CatalogError('Fotoğraf yükleyin veya bir görsel adresi girin.');
  const alt = field(form.alt_text,'Fotoğraf açıklaması',240,false) || null;
  const order = field(form.sort_order,'Sıra',4,false) || '0';
  if (!/^\d{1,4}$/.test(order)) throw new CatalogError('Sıra 0 ile 9999 arasında olmalı.');
  const colorLabel = field(form.color,'Renk',80,false);
  return withMediaReference(pool,config,url,async db=>{
    let color = null;
    if (colorLabel) {
      const [[option]] = await db.execute('SELECT color FROM variants WHERE product_id=? AND color=? LIMIT 1',[productId,colorLabel]);
      if (!option) throw new CatalogError('Fotoğraf için ürünün renklerinden birini seçin.');
      color = option.color;
    }
    if (photoId) {
      const [[row]] = await db.execute('SELECT id FROM product_images WHERE product_id=? AND id=?',[productId,photoId]);
      if (!row) throw new CatalogError('Fotoğraf bulunamadı.',404);
      await db.execute('UPDATE product_images SET image_url=?,alt_text=?,color=?,sort_order=? WHERE product_id=? AND id=?',
        [url,alt,color,Number(order),productId,photoId]);
      return;
    }
    const [[product]] = await db.execute('SELECT id FROM products WHERE id=?',[productId]);
    if (!product) throw new CatalogError('Ürün bulunamadı.',404);
    await db.execute('INSERT INTO product_images(product_id,image_url,alt_text,color,sort_order) VALUES (?,?,?,?,?)',
      [productId,url,alt,color,Number(order)]);
  });
}

module.exports = { photosForProduct, galleryPhotos, updateProductPhoto };
