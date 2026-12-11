'use strict';

const assert = require('node:assert/strict');
const { createHash,randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const test = require('node:test');
const mysql = require('mysql2/promise');

test('product SEO and shop pages publish owner-controlled content through the storefront', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const source = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database = 'kaya_test_seo_'+randomBytes(7).toString('hex');
  const db = await mysql.createConnection({...source,multipleStatements:true});
  const mediaDir = await fs.mkdtemp(path.join(tmpdir(),'kaya-seo-test-'));
  let pool,server,created=false;
  t.after(async()=>{
    try {
      if (server) await new Promise(resolve=>server.close(resolve));
      if (pool) await pool.end();
      if (created) await db.query('DROP DATABASE ??',[database]);
    } finally {
      await db.end();
      await fs.rm(mediaDir,{recursive:true,force:true});
    }
  });
  await db.query('CREATE DATABASE ??',[database]); created=true;
  await db.query('USE ??',[database]);
  await db.query(await fs.readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES ('owner@example.test','Yönetici','owner'),('buyer@example.test','Üye','customer');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,image_url,price,status) VALUES
    (1,'Günlük Ayakkabı','gunluk','Modelin mevcut açıklaması.','https://cdn.example.test/ayakkabi.jpg',100,'published'),
    (1,'Taslak Model','taslak','Taslak ürün açıklaması.',NULL,90,'draft');`);
  async function identity(id) {
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),id,csrf]);
    return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
  }
  const owner = await identity(1), buyer = await identity(2);
  pool = mysql.createPool({...source,database,connectionLimit:4});
  const { createApp } = require('../src/app');
  const siteUrl = 'https://kaya.example.test';
  server = await new Promise(resolve=>{
    const http = createApp({pool,config:{siteUrl,production:false,mediaDir}}).listen(0,'127.0.0.1',()=>resolve(http));
  });
  const origin = 'http://127.0.0.1:'+server.address().port;
  const get = (url,headers)=>fetch(origin+url,{headers,redirect:'manual'});
  const post = (url,fields,headers=owner)=>fetch(origin+url,{method:'POST',body:new URLSearchParams(fields),headers,redirect:'manual'});
  const read = async (url,headers) => {
    const response = await get(url,headers);
    assert.equal(response.status,200,url);
    return response.text();
  };

  await t.test('product overrides update metadata and protect their uploaded image',async()=>{
    const product = '/urun/gunluk';
    const editor = '/yonetim/urunler/1';
    const seo = editor+'/seo';
    const baseline = await read(product);
    assert.match(baseline,/<title>Kaya Günlük Ayakkabı/);
    assert.match(baseline,/<meta name="description" content="Modelin mevcut açıklaması\."/);
    assert.match(baseline,/property="og:image" content="https:\/\/cdn\.example\.test\/ayakkabi\.jpg"/);
    assert.equal((await get('/urun/taslak')).status,404);
    const getVersion = async () => {
      const html = await read(editor,owner);
      const form = [...html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].find(([markup])=>markup.includes('action="'+seo+'"'))?.[0];
      assert.ok(form,'SEO settings form');
      const version = /name="version"[^>]*value="([^"]+)"/.exec(form)?.[1];
      assert.ok(version,'SEO editor version');
      return version;
    };

    const version = await getVersion();
    const imageBytes = await fs.readFile(require.resolve('../public/brand/kaya-maskot.png'));
    const upload = await fetch(origin+'/yonetim/medya',{method:'POST',headers:{...owner,'Content-Type':'image/png'},body:imageBytes});
    assert.equal(upload.status,201);
    const {url} = await upload.json();
    const fields = {version,seo_title:'Günlük sneaker & şehir',seo_description:'Günlük kullanım için <hafif> sneaker.',seo_image_url:url};
    assert.equal((await post(seo,fields,buyer)).status,403);
    assert.equal((await post(seo,fields,{Cookie:owner.Cookie})).status,403);
    assert.equal((await post(seo,{...fields,seo_image_url:'/media/yok.png'})).status,422);
    assert.equal((await post(seo,fields)).status,303);
    assert.equal((await post(seo,{...fields,seo_title:'Eski form'})).status,409);

    const updated = await read(product+'?renk=krem');
    assert.match(updated,/<title>Günlük sneaker &amp; şehir/);
    assert.match(updated,/name="description" content="Günlük kullanım için &lt;hafif&gt; sneaker\."/);
    assert.ok(updated.includes('property="og:image" content="'+siteUrl+url+'"'));
    assert.ok(updated.includes('name="twitter:image" content="'+siteUrl+url+'"'));
    assert.ok(updated.includes('rel="canonical" href="'+siteUrl+product+'"'));
    assert.ok(updated.includes('property="og:url" content="'+siteUrl+product+'"'));
    assert.ok(updated.includes('property="og:type" content="product"'));
    assert.match(updated,/<h1[^>]*>Günlük Ayakkabı<\/h1>/);
    assert.match(updated,/Modelin mevcut açıklaması\./);
    assert.equal((await post('/yonetim/medya/'+path.posix.basename(url)+'/sil',{})).status,409);
    const clear = {version:await getVersion(),seo_title:'',seo_description:'',seo_image_url:''};
    assert.equal((await post(seo,clear)).status,303);
    assert.match(await read(product),/<title>Kaya Günlük Ayakkabı/);
    assert.equal((await post('/yonetim/medya/'+path.posix.basename(url)+'/sil',{})).status,303);
  });

  await t.test('shop pages use defaults until published and prevent a stale editor overwrite',async()=>{
    const admin = '/yonetim/magaza-sayfalari';
    const pages = [['delivery','/kargo-ve-teslimat'],['returns','/iade-ve-degisim'],['contact','/iletisim']];
    assert.equal((await get(admin)).headers.get('location'),'/hesabim');
    assert.equal((await get(admin,buyer)).status,403);
    assert.match(await read(admin,owner),/Mağaza sayfaları/i);
    assert.match(await read('/kargo-ve-teslimat'),/Kargo bilgilerini bulma/);
    assert.ok((await read('/sitemap.xml')).includes(siteUrl+'/iletisim'));
    assert.ok((await read('/')).includes('href="/iletisim"'));
    for (const [key,pathname] of pages) {
      const edit = admin+'/'+key;
      assert.match(await read(edit,owner),/name="revision"[^>]*value="0"/);
      const fields = {revision:'0',title:'Yeni mağaza sayfası '+key,intro:'Güncel mağaza bilgileri.',
        body:'<img src=x onerror=alert(1)>\n\nİkinci paragraf.'};
      if (key==='contact') {
        fields.contact_email = 'magaza@example.test';
        fields.contact_phone = '+90 212 555 00 11';
      }
      assert.equal((await post(edit,fields,buyer)).status,403);
      assert.equal((await post(edit,fields,{Cookie:owner.Cookie})).status,403);
      assert.equal((await post(edit,{...fields,title:''})).status,422);
      assert.equal((await post(edit,fields)).status,303);
      assert.equal((await post(edit,{...fields,title:'Eski form'})).status,409);
      const published = await read(pathname);
      assert.ok(published.includes('<h1>Yeni mağaza sayfası '+key+'</h1>'));
      assert.match(published,/<meta name="description" content="Güncel mağaza bilgileri\."/);
      assert.match(published,/&lt;img src=x onerror=alert\(1\)&gt;/);
      assert.doesNotMatch(published,/<img src=x/);
      assert.ok(published.includes('rel="canonical" href="'+siteUrl+pathname+'"'));
      if (key==='contact') {
        assert.match(published,/href="mailto:magaza@example.test"/);
        assert.match(published,/href="tel:\+902125550011"/);
      }
    }
  });
});
