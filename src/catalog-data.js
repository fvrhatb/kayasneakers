'use strict';

const { createHash } = require('node:crypto');
const { availableStock,activeHeld,recordStockMovement } = require('./stock');
const { campaignScopeSql, quantityCampaignCapacitySql } = require('./campaign-stock');
const { MediaError,withMediaReference } = require('./media-files');
const { decimal,priceCents } = require('./money');
const { recordManagementActivity } = require('./admin-activity-data');
const { catalogChanged } = require('./catalog-cache');

const PAGE_SIZE = 12;
const MAX_FACET_SELECTIONS = 100;
const PRODUCT_SOURCE = ' FROM products p JOIN brands b ON b.id=p.brand_id LEFT JOIN categories c ON c.id=p.category_id';
const PRODUCT_COLUMNS = 'SELECT p.*, b.name AS brand_name, c.name AS category_name, c.slug AS category_slug';
const PRODUCT_SELECT = PRODUCT_COLUMNS + PRODUCT_SOURCE;
const SORT_ORDER = { yeni: 'p.published_at DESC, p.id DESC', artan: 'p.price ASC, p.id DESC', azalan: 'p.price DESC, p.id DESC' };
const fields = ['brand_id', 'category_id', 'name', 'slug', 'description', 'image_url', 'price', 'status'];
const productSeoFields = ['seo_title','seo_description','seo_image_url'];
const variantFields = ['sku', 'color', 'size_label', 'stock'];

class CatalogError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

class CampaignUnavailable extends CatalogError {
  constructor() {
    super('Kampanya şu anda kullanılamıyor.',404);
  }
}

function catalogFormError(err, duplicate = 'Bu kayıt zaten var.') {
  if (err instanceof CatalogError) return err;
  if (err instanceof MediaError) return new CatalogError(err.message,err.status);
  if (err.code === 'ER_DUP_ENTRY') return new CatalogError(duplicate,409);
  if (err.code === 'ER_NO_REFERENCED_ROW_2') return new CatalogError('Seçilen kayıt bulunamadı. Listeden tekrar seçin.');
  throw err;
}

function field(value, label, limit, required = true) {
  if (value != null && typeof value !== 'string') throw new CatalogError(`${label} geçersiz.`);
  const valueText = (value || '').trim();
  if ((required && !valueText) || valueText.length > limit) throw new CatalogError(`${label} alanını kontrol edin (en fazla ${limit} karakter).`);
  return valueText;
}

function id(value, invalidMessage) {
  if (!/^[1-9]\d{0,9}$/.test(String(value)) || Number(value) > 4294967295) {
    throw new CatalogError(invalidMessage || 'Kayıt bulunamadı.', invalidMessage ? 422 : 404);
  }
  return Number(value);
}

function urlSlug(value, label, limit, required = true) {
  const slug = field(value, label, limit, required);
  if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new CatalogError(`${label} için küçük harf (a–z), rakam ve tire kullanın.`);
  }
  return slug;
}

function price(value) {
  const clean = field(value, 'Fiyat', 13).replace(',', '.');
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(clean)) throw new CatalogError('Fiyatı kuruş dahil, en fazla iki ondalık basamakla girin.');
  return clean;
}

function imageUrl(value) {
  const source = field(value, 'Görsel adresi', 2048, false);
  if (!source) return null;
  if (/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:avif|gif|jpe?g|png|webp)$/i.test(source)) return source;
  let url;
  try { url = new URL(source); } catch {}
  if (url && /^https:\/\//i.test(source) && !url.username && !url.password && !/[\s\\\u0000-\u001f]/u.test(source)) {
    return field(url.href, 'Görsel adresi', 2048);
  }
  throw new CatalogError('Görsel için tam bir HTTPS adresi veya yerel görsel dosyası yolu girin.');
}

function fingerprint(row, keys) {
  return createHash('sha256').update(JSON.stringify(keys.map(key => String(row[key] ?? '')))).digest('hex');
}
const productVersion = row => fingerprint(row, fields);
const productSeoVersion = row => fingerprint(row, productSeoFields);
const variantVersion = row => fingerprint(row, variantFields);
const categoryVersion = row => fingerprint(row, ['name', 'slug']);

function readFilters(query) {
  const result = {};
  if (query.kampanya !== undefined) {
    if (typeof query.kampanya !== 'string' || !/^[1-9]\d{0,9}$/.test(query.kampanya) || Number(query.kampanya)>4294967295) {
      throw new CampaignUnavailable();
    }
    result.kampanya = query.kampanya;
  }
  const category = urlSlug(query.kategori, 'Kategori adresi', 120, false);
  if (category) result.kategori = category;
  for (const [key, limit] of Object.entries({ q: 100, enaz: 13, encok: 13 })) {
    const value = field(query[key], 'Arama ölçütü', limit, false);
    if (value) result[key] = key === 'q' ? value : price(value);
  }
  for (const [key, limit] of Object.entries({ marka: 120, renk: 80, numara: 32 })) {
    const input = Array.isArray(query[key]) ? query[key] : [query[key]];
    if (input.length > MAX_FACET_SELECTIONS) throw new CatalogError('Çok fazla filtre seçimi var.', 400);
    const values = [...new Set(input.map(value => field(value, 'Arama ölçütü', limit, false)).filter(Boolean))];
    if (values.length) result[key] = values;
  }
  if (query.stok === '1') result.stok = '1';
  if (result.enaz && result.encok && Number(result.enaz) > Number(result.encok)) throw new CatalogError('En düşük fiyat, en yüksek fiyatı aşamaz.', 400);
  return result;
}

function pageNumber(value) {
  if (!value) return 1;
  if (!/^[1-9]\d{0,6}$/.test(value)) throw new CatalogError('Sayfa bulunamadı.', 404);
  return Number(value);
}

function addChoices(where, params, column, values) {
  if (!values?.length) return;
  where.push(`${column} IN (${values.map(() => '?').join(', ')})`);
  params.push(...values);
}

function availableQuantityCampaignSql(alias) {
  return `${alias}.application_mode='automatic' AND ${alias}.kind='buy_x_pay_y' AND ${alias}.active=1
    AND ${alias}.starts_at<=UTC_TIMESTAMP(6) AND ${alias}.ends_at>UTC_TIMESTAMP(6)
    AND (${alias}.total_usage_limit IS NULL OR ${alias}.total_usage_limit > (SELECT COUNT(*) FROM payment_attempts pa
      WHERE pa.coupon_id=${alias}.id AND (pa.status='paid' OR (pa.status='pending' AND pa.reserved_until>UTC_TIMESTAMP(6)))))`;
}

const quantityCampaignLabel = row => `${row.buy_quantity} al ${row.pay_quantity} öde`;

function productScope(filters, facet) {
  const where = ["p.status='published'"];
  const params = [];
  if (filters.kampanya) {
    where.push(`p.price>0 AND EXISTS (SELECT 1 FROM coupons campaign WHERE campaign.id=?
      AND ${availableQuantityCampaignSql('campaign')} AND ${campaignScopeSql('campaign','p')})`);
    params.push(Number(filters.kampanya));
  }
  if (filters.q) {
    const like = `%${filters.q.replace(/[!%_]/g, '!$&')}%`;
    where.push("(p.name LIKE ? ESCAPE '!' OR b.name LIKE ? ESCAPE '!')");
    params.push(like, like);
  }
  if (facet !== 'marka') addChoices(where, params, 'b.name', filters.marka);
  if (filters.kategori) {
    where.push('c.slug = ?');
    params.push(filters.kategori);
  }
  for (const [key, condition] of [['enaz', 'p.price >= ?'], ['encok', 'p.price <= ?']]) {
    if (filters[key]) { where.push(condition); params.push(filters[key]); }
  }

  const variantWhere = [];
  if (facet === 'numara' || filters.numara?.length || filters.stok || filters.kampanya) variantWhere.push(availableStock + ' > 0');
  if (facet !== 'renk') addChoices(variantWhere, params, 'v.color', filters.renk);
  if (facet !== 'numara') addChoices(variantWhere, params, 'v.size_label', filters.numara);

  let source = PRODUCT_SOURCE;
  if (facet === 'renk' || facet === 'numara') {
    source += ' JOIN variants v ON v.product_id=p.id';
    where.push(...variantWhere);
  } else if (variantWhere.length) {
    where.push(`EXISTS (SELECT 1 FROM variants v WHERE v.product_id=p.id AND ${variantWhere.join(' AND ')})`);
  }
  return { tail: `${source} WHERE ${where.join(' AND ')}`, params };
}

async function searchProducts(pool, query) {
  const filters = readFilters(query);
  const page = pageNumber(query.sayfa);
  const sort = typeof query.sirala === 'string' && Object.hasOwn(SORT_ORDER, query.sirala) ? query.sirala : 'yeni';
  let campaign;
  if (filters.kampanya) {
    const [[row]] = await pool.execute(`SELECT c.id,c.buy_quantity,c.pay_quantity FROM coupons c WHERE c.id=? AND ${availableQuantityCampaignSql('c')}`,
      [Number(filters.kampanya)]);
    if (!row) throw new CampaignUnavailable();
    campaign = {id:Number(row.id),label:quantityCampaignLabel(row)};
  }
  const { tail, params } = productScope(filters);
  const [[count]] = await pool.execute('SELECT COUNT(*) AS n' + tail, params);
  const total = Number(count.n);
  if (page > Math.max(1, Math.ceil(total / PAGE_SIZE))) throw new CatalogError('Sayfa bulunamadı.', 404);
  const [items] = await pool.execute(PRODUCT_COLUMNS + tail + ` ORDER BY ${SORT_ORDER[sort]} LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`, params);
  return { items, total, page, filters, pages: Math.ceil(total / PAGE_SIZE), sort, ...(campaign ? {campaign} : {}) };
}

async function quantityCampaignBadges(pool,items,campaignId) {
  const ids = [...new Set(items.map(row=>Number(row.id)))];
  const badges = new Map();
  if (!ids.length) return badges;
  const [rows] = await pool.execute(`SELECT p.id AS product_id,c.id AS campaign_id,c.buy_quantity,c.pay_quantity
    FROM products p JOIN coupons c ON ${availableQuantityCampaignSql('c')}
    WHERE p.id IN (${ids.map(()=>'?').join(',')}) AND p.status='published' AND p.price>0
      AND EXISTS (SELECT 1 FROM variants v WHERE v.product_id=p.id AND ${availableStock}>0)
      AND ${campaignScopeSql('c','p')}
      AND ${campaignId ? 'c.id=?' : `${quantityCampaignCapacitySql('c')} >= c.buy_quantity`}
    ORDER BY p.id,c.buy_quantity,c.pay_quantity,c.id`,campaignId ? [...ids,campaignId] : ids);
  // Show the campaign with the lowest quantity threshold on each card.
  for (const row of rows) {
    const id = Number(row.product_id);
    if (!badges.has(id)) badges.set(id,{id:Number(row.campaign_id),label:quantityCampaignLabel(row)});
  }
  return badges;
}

async function loadFacets(pool, filters) {
  const groups = [
    ['brands', 'marka', 'b.name'],
    ['colors', 'renk', 'v.color'],
    ['sizes', 'numara', 'v.size_label']
  ];
  const entries = await Promise.all(groups.map(async ([group, facet, column]) => {
    const { tail, params } = productScope(filters, facet);
    const [rows] = await pool.execute(`SELECT ${column} AS facet_value, COUNT(DISTINCT p.id) AS n${tail} GROUP BY ${column}`, params);
    const options = rows.map(row => ({ value: row.facet_value, count: Number(row.n) }));
    options.sort((a, b) => a.value.localeCompare(b.value, 'tr', { numeric: true }));
    return [group, options];
  }));
  return Object.fromEntries(entries);
}

async function transaction(pool, fn) {
  const conn = await pool.getConnection();
  try { return await transactionOn(conn,fn); }
  finally { conn.release(); }
}

async function transactionOn(conn, fn) {
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

function checkVersion(row, version, fn) {
  if (!row) throw new CatalogError('Kayıt bulunamadı.', 404);
  if (fn(row) !== version) throw new CatalogError('Kayıt başka bir işlemle değişti. Güncel kaydı açıp yeniden deneyin.', 409);
}

function slugFromName(name, limit) {
  return name.toLocaleLowerCase('tr').normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, limit).replace(/-+$/, '');
}

function productInput(form, creating) {
  const name = field(form.name, 'Model adı', 180);
  const description = field(form.description, 'Açıklama', 6000, false);
  const automaticSlug = creating && !field(form.slug, 'Ürün adresi', 180, false);
  const slug = urlSlug(automaticSlug ? slugFromName(name,180) : form.slug, 'Ürün adresi', 180);
  const status = form.status || 'draft';
  if (!['draft', 'published', 'archived'].includes(status)) throw new CatalogError('Yayın durumunu seçin.');
  const image = imageUrl(form.image_url);
  const amount = price(form.price);
  if (status === 'published' && (!description || !image || Number(amount) === 0)) throw new CatalogError('Yayınlamak için açıklama, görsel ve sıfırdan büyük bir fiyat girin.');
  return { brand_id: id(form.brand_id), name, slug, description, image_url: image, price: amount, status };
}

async function saveCategory(pool, form) {
  const name = field(form.name, 'Kategori adı', 120);
  const supplied = field(form.slug, 'Kategori adresi', 120, false);
  const slug = urlSlug(supplied || slugFromName(name,120), 'Kategori adresi', 120);
  return transaction(pool,async conn=>{
    await conn.execute('INSERT INTO categories (name, slug) VALUES (?, ?)', [name, slug]);
    await catalogChanged(conn);
  });
}

async function updateCategory(pool, categoryId, form) {
  const name = field(form.name, 'Kategori adı', 120);
  return transaction(pool, async conn => {
    const [[row]] = await conn.execute('SELECT name,slug FROM categories WHERE id=? FOR UPDATE', [categoryId]);
    checkVersion(row,form.version,categoryVersion);
    if (form.slug !== undefined && form.slug !== row.slug) {
      throw new CatalogError('Kategorinin kalıcı adresi oluşturulduktan sonra değiştirilemez.');
    }
    await conn.execute('UPDATE categories SET name=? WHERE id=?',[name,categoryId]);
    await catalogChanged(conn);
  });
}

async function saveProduct(pool, productId, form, config, actorId = null) {
  const product = productInput(form, !productId);
  const category = field(typeof form.category_id === 'number' ? String(form.category_id) : form.category_id, 'Kategori', 10, false);
  const categoryError = 'Kategori bulunamadı. Listeden tekrar seçin.';
  product.category_id = category ? id(category, categoryError) : null;
  return withMediaReference(pool,config,product.image_url,db=>transactionOn(db,async conn => {
    let firstPublication = false;
    let previousPrice;
    if (productId) {
      const [[row]] = await conn.execute('SELECT * FROM products WHERE id=? FOR UPDATE', [productId]);
      checkVersion(row, form.version, productVersion);
      if (row.slug !== product.slug) throw new CatalogError('Ürünün kalıcı adresi oluşturulduktan sonra değiştirilemez.');
      previousPrice = priceCents(row.price);
      if (form.category_id === undefined) product.category_id = row.category_id;
      firstPublication = product.status === 'published' && row.status !== 'published' && !row.published_at;
      if (row.status === 'published' && product.status !== row.status) {
        const [active] = await conn.execute(`SELECT v.id FROM variants v WHERE v.product_id=? AND ${activeHeld}>0 LIMIT 1`, [productId]);
        if (active.length) throw new CatalogError('Aktif rezervasyonu olan ürün yayından kaldırılamaz.',409);
      }
    }
    if (category) {
      const [[row]] = await conn.execute('SELECT id FROM categories WHERE id=?', [product.category_id]);
      if (!row) throw new CatalogError(categoryError);
    }
    if (product.status === 'published') {
      const [rows] = await conn.execute('SELECT id FROM variants WHERE product_id=? LIMIT 1', [productId || 0]);
      if (!rows.length) throw new CatalogError('Yayınlamak için ürüne en az bir renk ve numara ekleyin.');
    }
    const values = fields.map(key => product[key]);
    if (productId) {
      const publication = firstPublication ? 'published_at=UTC_TIMESTAMP(6), ' : '';
      await conn.execute(`UPDATE products SET ${publication}${fields.map(key => `${key}=?`).join(', ')} WHERE id=?`, [...values, productId]);
      const currentPrice = priceCents(product.price);
      if (previousPrice !== currentPrice) {
        await recordManagementActivity(conn, {
          kind: 'price', actorId, subjectId: productId, subjectLabel: product.name, subjectReference: product.slug,
          before: decimal(previousPrice), after: decimal(currentPrice)
        });
      }
      await catalogChanged(conn);
      return productId;
    }
    const [result] = await conn.execute(`INSERT INTO products (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`, values);
    return result.insertId;
  }));
}

async function saveProductSeo(pool, productId, form, config) {
  const title = field(form.seo_title,'SEO başlığı',120,false) || null;
  const description = field(form.seo_description,'SEO açıklaması',320,false) || null;
  const image = imageUrl(form.seo_image_url);
  return withMediaReference(pool,config,image,db=>transactionOn(db,async conn=>{
    const [[row]] = await conn.execute('SELECT seo_title,seo_description,seo_image_url FROM products WHERE id=? FOR UPDATE',[productId]);
    checkVersion(row,form.version,productSeoVersion);
    await conn.execute('UPDATE products SET seo_title=?,seo_description=?,seo_image_url=? WHERE id=?',[title,description,image,productId]);
  }));
}

async function saveVariant(pool, productId, form, userId) {
  const variantId = form.variant_id ? id(form.variant_id) : null;
  const identity = {
    sku: field(form.sku, 'SKU', 100),
    color: field(form.color, 'Renk', 80),
    size: field(form.size_label, 'Numara', 32)
  };
  return writeVariant(pool,productId,variantId,form,userId,identity);
}

function updateVariantStock(pool, productId, variantId, form, userId) {
  return writeVariant(pool,productId,variantId,form,userId,null);
}

async function writeVariant(pool, productId, variantId, form, userId, identity) {
  const quantity = field(form.stock, 'Stok', 10);
  if (!/^\d+$/.test(quantity) || Number(quantity) > 4294967295) throw new CatalogError('Stok için sıfır veya daha büyük bir tam sayı girin.');
  const stock = Number(quantity);
  const reason = field(form.reason, 'Stok değişikliği nedeni', 255, false);
  return transaction(pool, async conn => {
    const [[product]] = await conn.execute('SELECT id,status FROM products WHERE id=? FOR UPDATE', [productId]);
    if (!product) throw new CatalogError('Ürün bulunamadı.', 404);
    if (!identity && product.status!=='published') throw new CatalogError('Ürün artık yayında değil. Stok durumunu ürün sayfasından kontrol edin.',409);
    let previous = 0;
    let savedId = variantId;
    if (variantId) {
      const [[row]] = await conn.execute('SELECT * FROM variants WHERE id=? AND product_id=? FOR UPDATE', [variantId, productId]);
      checkVersion(row, form.version, variantVersion);
      const [[held]] = await conn.execute(`SELECT ${activeHeld} AS reserved FROM variants v WHERE v.id=?`, [variantId]);
      if (Number(held.reserved) > stock) throw new CatalogError('Stok, rezerve edilen çift sayısının altına inemez.',409);
      if (identity && Number(held.reserved) && (identity.sku !== row.sku || identity.color !== row.color || identity.size !== row.size_label)) {
        throw new CatalogError('Aktif rezervasyon bitince SKU, renk veya numara değiştirilebilir.',409);
      }
      previous = Number(row.stock);
      if (previous !== stock && !reason) throw new CatalogError('Stok miktarını değiştirirken nedenini yazın.');
      if (identity) {
        await conn.execute('UPDATE variants SET sku=?,color=?,size_label=?,stock=? WHERE id=? AND product_id=?',
          [identity.sku,identity.color,identity.size,stock,variantId,productId]);
        if (identity.color !== row.color || identity.size !== row.size_label) {
          await conn.execute("DELETE FROM stock_alerts WHERE variant_id=? AND status IN ('waiting','failed')",[variantId]);
        }
      } else {
        await conn.execute('UPDATE variants SET stock=? WHERE id=? AND product_id=?', [stock,variantId,productId]);
      }
    } else {
      const [created] = await conn.execute('INSERT INTO variants (product_id,sku,color,size_label,stock) VALUES (?,?,?,?,?)',
        [productId,identity.sku,identity.color,identity.size,stock]);
      savedId = created.insertId;
    }
    if (previous !== stock) {
      await recordStockMovement(conn,{variantId:savedId,actorId:userId,before:previous,after:stock,reason:reason || 'İlk stok girişi'});
    }
    return savedId;
  });
}

module.exports = { CatalogError, CampaignUnavailable, catalogFormError, PRODUCT_SELECT, field, id, imageUrl, pageNumber, productVersion, productSeoVersion,
  variantVersion, categoryVersion, saveCategory, updateCategory, saveProduct, saveProductSeo, saveVariant, updateVariantStock, searchProducts, loadFacets,
  quantityCampaignBadges, transactionOn };
