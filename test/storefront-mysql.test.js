'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash,randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { productVersion } = require('../src/catalog-data');

test('yönetim vitrin kaydı bannerı, ürün seçimini ve kategori sırasını birlikte yayımlar', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t=>{
  const source = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD};
  const database = 'kaya_test_storefront_'+randomBytes(7).toString('hex');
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
  mediaDir = await fs.mkdtemp(path.join(tmpdir(),'kaya-storefront-test-'));
  await db.query('CREATE DATABASE ??',[database]); created=true;
  await db.query('USE ??',[database]);
  await db.query(await fs.readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES ('owner@example.test','Yönetici','owner'),('buyer@example.test','Müşteri','customer');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO categories(name,slug) VALUES ('Alfa kategori','alfa'),('Beta kategori','beta');
    INSERT INTO products(brand_id,category_id,name,slug,description,price,status) VALUES
    (1,1,'Alfa ürün','alfa-urun','Test',100,'published'),(1,2,'Beta ürün','beta-urun','Test',120,'published'),
    (1,2,'Gizli ürün','gizli-urun','Test',130,'draft');`);
  async function session(userId) {
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),userId,csrf]);
    return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
  }
  const owner = await session(1), buyer = await session(2);
  pool = mysql.createPool({...source,database,connectionLimit:2});
  server = await new Promise(resolve=>{
    const http = createApp({pool,config:{siteUrl:'https://kaya.example',production:false,mediaDir}})
      .listen(0,'127.0.0.1',()=>resolve(http));
  });
  const origin = 'http://127.0.0.1:'+server.address().port;
  const route = '/yonetim/vitrin';
  const get = (url,headers={})=>fetch(origin+url,{headers,redirect:'manual'});
  const post = (url,body,headers=owner)=>fetch(origin+url,{method:'POST',headers,body,redirect:'manual'});
  const settings = (fields={},featured=[],categories=[])=>{
    const form = new URLSearchParams({revision:'0',...fields});
    for (const id of featured) form.append('featured_id',id);
    for (const id of categories) form.append('category_id',id);
    return form;
  };
  assert.equal((await get(route)).headers.get('location'),'/hesabim');
  assert.equal((await get(route,buyer)).status,403);
  const panel = await get(route,owner);
  assert.equal(panel.status,200);
  assert.match(panel.headers.get('cache-control'),/private, no-store/);
  assert.match(await panel.text(),/name="revision" value="0"/);

  const png = await fs.readFile(require.resolve('../public/brand/kaya-maskot.png'));
  const upload = await post('/yonetim/medya',png,{...owner,'Content-Type':'image/png'});
  assert.equal(upload.status,201);
  const {url} = await upload.json();
  const fields = {
    banner_1_title:'Kış vitrini',
    banner_1_description:'Soğuk havaya hazır.',
    banner_1_image_url:url,
    banner_1_button_label:'Koşuyu keşfet',
    banner_1_button_url:'/ayakkabilar?kategori=beta',
    banner_2_title:'Hafta sonu seçkisi',
    banner_2_image_url:'/storefront/kaya-court-campaign.jpg'
  };
  assert.equal((await post(route,settings(fields,['2','1'],['2','1']),{Cookie:owner.Cookie})).status,403);
  assert.equal((await post(route,settings(fields,['2','1'],['2','1']),buyer)).status,403);
  assert.equal((await post(route,settings({...fields,banner_1_button_url:'//example.test/'},['2','1'],['2','1']))).status,422);
  assert.equal((await post(route,settings({...fields,banner_1_image_url:'/media/kampanya.jpg'},['2','1'],['2','1']))).status,422);
  assert.equal((await post(route,settings(fields,['2','2'],['2','1']))).status,422);
  assert.equal((await post(route,settings(fields,['3'],['2','1']))).status,422);
  assert.equal((await post(route,settings(fields,['2','1'],['2','1']))).status,303);
  const home = await (await get('/')).text();
  assert.match(home,/<h1[^>]*>Kış vitrini<\/h1>/);
  assert.match(home,/Hafta sonu seçkisi/);
  assert.ok(home.includes(url));
  const featured = home.split('id="one-cikanlar"')[1].split('</section>')[0];
  assert.match(featured,/Beta ürün[\s\S]*Alfa ürün/);
  assert.doesNotMatch(featured,/Gizli ürün/);
  const categories = home.split('id="kategoriler"')[1].split('</section>')[0];
  assert.match(categories,/Beta kategori[\s\S]*Alfa kategori/);
  assert.match(home,/id="yeni-gelenler"/);
  assert.match(await (await get(route,owner)).text(),/name="revision" value="1"/);
  assert.equal((await post(route,settings({...fields,banner_1_title:'Eski form'},['1'],['1']))).status,409);
  assert.match(await (await get('/')).text(),/Kış vitrini/);
  assert.equal((await post('/yonetim/medya/'+path.posix.basename(url)+'/sil',new URLSearchParams())).status,409);

  const [[product]] = await db.execute('SELECT * FROM products WHERE id=2');
  const archived = await post('/yonetim/urunler/2',new URLSearchParams({brand_id:'1',name:product.name,
    slug:product.slug,description:product.description,price:product.price,status:'archived',version:productVersion(product)}));
  assert.equal(archived.status,303);
  const filtered = await (await get('/')).text();
  assert.doesNotMatch(filtered,/Beta ürün|Beta kategori/);
  const reset = await post(route,settings({revision:'1'}));
  assert.equal(reset.status,303);
  const restored = await (await get('/')).text();
  assert.match(restored,/<h1[^>]*>Sokak senin\.<\/h1>/);
  assert.doesNotMatch(restored,/id="one-cikanlar"/);
  assert.equal((await post('/yonetim/medya/'+path.posix.basename(url)+'/sil',new URLSearchParams())).status,303);
});
