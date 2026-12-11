'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const mediaName = /^[a-f0-9-]{36}\.(?:jpg|png|webp)$/;
const mediaPrefix = '/media/';

class MediaError extends Error {
  constructor(message,status) {
    super(message);
    this.status = status;
  }
}

function nameFromUrl(value, origin, strict=false) {
  if (typeof value !== 'string' || !value) return null;
  let url;
  try { url = new URL(value,origin || 'https://media.invalid'); } catch { return null; }
  if (origin && url.origin !== new URL(origin).origin) return null;
  if (!url.pathname.startsWith(mediaPrefix)) return null;
  const name = url.pathname.slice(mediaPrefix.length);
  if (mediaName.test(name)) return name;
  if (strict) throw new MediaError('Geçerli bir medya kütüphanesi bağlantısı gir.',422);
  return null;
}

async function statFile(root,name) {
  try {
    const stat = await fs.lstat(path.join(root,name));
    return stat.isFile() ? {name,size:stat.size,mtimeMs:stat.mtimeMs} : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function listMedia(root) {
  let entries;
  try { entries = await fs.readdir(root,{withFileTypes:true}); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const names = entries.filter(entry=>entry.isFile() && mediaName.test(entry.name)).map(entry=>entry.name);
  const files = await Promise.all(names.map(name=>statFile(root,name)));
  return files.filter(Boolean).sort((a,b)=>b.mtimeMs-a.mtimeMs || a.name.localeCompare(b.name));
}

async function mediaInUse(db,origin,name) {
  const [rows] = await db.execute(`SELECT image_url AS url FROM products WHERE image_url IS NOT NULL
      ${name?'AND LOCATE(?,image_url)>0':''}
    UNION ALL SELECT seo_image_url FROM products WHERE seo_image_url IS NOT NULL ${name?'AND LOCATE(?,seo_image_url)>0':''}
    UNION ALL SELECT image_url FROM product_images ${name?'WHERE LOCATE(?,image_url)>0':''}
    UNION ALL SELECT logo_url FROM brands WHERE logo_url IS NOT NULL ${name?'AND LOCATE(?,logo_url)>0':''}`,
    name?[name,name,name,name]:[]);
  const [[row]] = await db.execute("SELECT JSON_EXTRACT(settings,'$.banners[*].image_url') AS banner_urls FROM storefront_settings WHERE id=1");
  const bannerUrls = typeof row?.banner_urls==='string' ? JSON.parse(row.banner_urls) : row?.banner_urls;
  const urls = rows.map(row=>row.url).concat(Array.isArray(bannerUrls)?bannerUrls:[]);
  return new Set(urls.map(url=>nameFromUrl(url,origin)).filter(Boolean));
}

async function withFileConnection(pool,names,fn) {
  const connection = await pool.getConnection();
  const locked = [];
  let reusable = true;
  try {
    for (const name of names) {
      const key = 'kaya-media:'+name;
      reusable = false;
      const [[row]] = await connection.execute('SELECT GET_LOCK(?,5) AS acquired',[key]);
      reusable = true;
      if (Number(row.acquired) !== 1) throw new MediaError('Görsel şu anda başka bir işlemde. Biraz sonra yeniden dene.',409);
      locked.push(key);
    }
    return await fn(connection);
  } finally {
    for (const key of locked.reverse()) {
      try {
        const [[row]] = await connection.execute('SELECT RELEASE_LOCK(?) AS released',[key]);
        if (Number(row.released) !== 1) reusable = false;
      } catch { reusable = false; }
    }
    if (reusable) connection.release();
    else connection.destroy();
  }
}

// Hold the same advisory lock for deletion and for saving a local reference.
async function withMediaReference(pool,config,url,write) {
  return withMediaReferences(pool,config,[url],write);
}

async function withMediaReferences(pool,config,urls,write) {
  const names = config?.mediaDir ? [...new Set(urls.map(url=>nameFromUrl(url,config.siteUrl,true)).filter(Boolean))].sort() : [];
  return withFileConnection(pool,names,async db=>{
    for (const name of names) {
      if (!await statFile(config.mediaDir,name)) {
        throw new MediaError('Bu görsel medya kütüphanesinde bulunamadı. Yeni bir görsel seç.',422);
      }
    }
    return write(db);
  });
}

async function deleteMedia(pool,config,name) {
  if (typeof name!=='string' || !mediaName.test(name)) throw new MediaError('Görsel bulunamadı.',404);
  await withFileConnection(pool,[name],async db=>{
    if (!await statFile(config.mediaDir,name)) throw new MediaError('Görsel bulunamadı.',404);
    if ((await mediaInUse(db,config.siteUrl,name)).has(name)) {
      throw new MediaError('Bu görsel bir ürün, galeri, marka veya vitrin kaydında kullanılıyor.',409);
    }
    try { await fs.unlink(path.join(config.mediaDir,name)); }
    catch (error) {
      if (error.code === 'ENOENT') throw new MediaError('Görsel bulunamadı.',404);
      throw error;
    }
  });
}

module.exports = { MediaError,mediaName,listMedia,mediaInUse,withMediaReference,withMediaReferences,deleteMedia };
