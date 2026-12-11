const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const fs = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {createHash,randomBytes} = require('node:crypto');
const mysql = require('mysql2/promise');
const {photoType} = require('../src/media');

test('validates an uploaded photo by binary contents', () => {
  const actual = readFileSync(require.resolve('../public/brand/kaya-maskot.png'));
  assert.equal(photoType(actual), 'png');
  for (const body of ['<svg></svg>', 'unrelated file data']) assert.equal(photoType(Buffer.from(body)), null);
});

test('medya kütüphanesi yüklemeyi listeler ve kullanımda olan görselleri korur', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const {createApp} = require('../src/app');
  const source = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const database = 'kaya_test_media_'+randomBytes(7).toString('hex');
  const db = await mysql.createConnection({...source,multipleStatements:true});
  let mediaDir,pool,server,created=false;
  t.after(async()=>{
    try {
      if (server) await new Promise(resolve=>server.close(resolve));
      if (pool) await pool.end();
      if (created) await db.query('DROP DATABASE ??',[database]);
    } finally {
      await db.end();
      if (mediaDir) await fs.rm(mediaDir,{recursive:true,force:true});
    }
  });
  mediaDir = await fs.mkdtemp(path.join(tmpdir(),'kaya-media-test-'));
  await db.query('CREATE DATABASE ??',[database]); created=true;
  await db.query('USE ??',[database]);
  await db.query(readFileSync(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users (email,name,role) VALUES
    ('owner@example.test','Yönetici','owner'),('customer@example.test','Müşteri','customer');
    INSERT INTO brands (id,name) VALUES (1,'Kaya');
    INSERT INTO products (id,brand_id,name,slug,description,price) VALUES (1,1,'Model','model','Fotoğraf testi',100);`);
  async function session(userId) {
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),userId,csrf]);
    return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
  }
  const owner=await session(1), buyer=await session(2), siteUrl='https://kaya.example';
  const config = {siteUrl,production:false,mediaDir};
  pool = mysql.createPool({...source,database,connectionLimit:2});
  server = await new Promise(resolve=>{
    const http = createApp({pool,config}).listen(0,'127.0.0.1',()=>resolve(http));
  });
  const base = 'http://127.0.0.1:'+server.address().port, library='/yonetim/medya';
  const get = (route,headers=owner)=>fetch(base+route,{headers,redirect:'manual'});
  const post = (route,body,headers=owner)=>fetch(base+route,{method:'POST',headers,redirect:'manual',body:new URLSearchParams(body)});
  async function mediaStatus(url) {
    const response = await get(url);
    await response.arrayBuffer();
    return response.status;
  }
  const file = readFileSync(require.resolve('../public/brand/kaya-maskot.png'));
  async function upload() {
    const response = await fetch(base+library,{method:'POST',headers:{...owner,'Content-Type':'image/png'},body:file});
    assert.equal(response.status,201);
    return (await response.json()).url;
  }
  const remove = (url,headers=owner)=>post(library+'/'+path.posix.basename(url)+'/sil',{},headers);
  assert.equal((await get(library,{})).headers.get('location'),'/hesabim');
  assert.equal((await get(library,buyer)).status,403);
  assert.match((await get(library)).headers.get('cache-control'),/private, no-store/);
  const unused = await upload(), used = await upload(), race = await upload();
  const html = await (await get(library+'?yuklendi='+path.posix.basename(unused))).text();
  assert.match(html,/data-media-card/);
  assert.ok(html.includes(unused));
  assert.ok(html.includes(used));
  assert.equal(await mediaStatus(unused),200);
  assert.equal((await remove(unused,buyer)).status,403);
  assert.equal((await remove(unused,{Cookie:owner.Cookie})).status,403);
  assert.equal((await post(library+'/%2e%2e%2fimage.png/sil',{})).status,404);
  const assignBrand = url=>post('/yonetim/markalar/1/logo',{image_url:url});
  assert.equal((await assignBrand(siteUrl+used+'?rev=1')).status,303);
  assert.equal((await remove(used)).status,409);
  assert.equal(await mediaStatus(used),200);
  assert.equal((await assignBrand('')).status,303);
  await db.execute('UPDATE products SET image_url=? WHERE id=1',[used]);
  assert.equal((await remove(used)).status,409);
  await db.execute('UPDATE products SET image_url=NULL WHERE id=1');
  assert.equal((await post('/yonetim/urunler/1/fotograflar',{image_url:used})).status,303);
  assert.equal((await remove(used)).status,409);

  assert.equal((await assignBrand('https://other.example'+unused)).status,303);
  assert.equal((await remove(unused)).status,303);
  assert.equal(await mediaStatus(unused),404);
  assert.equal((await assignBrand(unused)).status,422);
  assert.equal((await post('/yonetim/urunler/1/fotograflar',{image_url:unused})).status,422);
  assert.equal((await post('/yonetim/urunler',{brand_id:'1',name:'İkinci model',price:'100',image_url:unused})).status,422);
  const [[{acquired}]] = await db.execute('SELECT GET_LOCK(?,0) AS acquired',['kaya-media:'+path.posix.basename(race)]);
  assert.equal(acquired,1);
  try {
    const blocked = await Promise.all([assignBrand(race),remove(race)]);
    for (const response of blocked) {
      assert.equal(response.status,409);
      assert.match(await response.text(),/başka bir işlemde/);
    }
  } finally {
    await db.execute('SELECT RELEASE_LOCK(?)',['kaya-media:'+path.posix.basename(race)]);
  }
  const [assigned,removed] = await Promise.all([assignBrand(race),remove(race)]);
  if (assigned.status===303) {
    assert.equal(removed.status,409);
    assert.equal(await mediaStatus(race),200);
  } else {
    assert.equal(assigned.status,422);
    assert.equal(removed.status,303);
    assert.equal(await mediaStatus(race),404);
  }
  config.mediaDir = path.join(mediaDir,path.posix.basename(used));
  try {
    const failed = await get(library);
    assert.equal(failed.status,503);
    assert.match(await failed.text(),/Kütüphaneyi yeniden yükle/);
  } finally {
    config.mediaDir = mediaDir;
  }
});
