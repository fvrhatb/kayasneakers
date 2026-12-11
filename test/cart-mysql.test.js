'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createHash, randomBytes } = require('node:crypto');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { changeItem, reserveCart, cancelReservation, readCart, adoptGuestCart } = require('../src/cart-service');

test('iki bağımsız uygulama ve bağlantı havuzu: son çift, sona erme, çoklu SKU geri alma', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const params = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),
    user:process.env.KAYA_SCHEMA_TEST_USER,password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const admin = await mysql.createConnection({...params,multipleStatements:true});
  const name = 'kaya_test_cart_'+randomBytes(8).toString('hex');
  const pools = [],servers = [];
  let created=false;
  t.after(async()=>{
    for(const server of servers) await new Promise(done=>server.close(done));
    for(const p of pools) await p.end();
    try { if (created) await admin.query('DROP DATABASE ??',[name]); } finally { await admin.end(); }
  });
  await admin.query('CREATE DATABASE ??',[name]);
  created=true;
  await admin.query('USE ??',[name]);
  await admin.query(await fs.readFile(require.resolve('../database/schema.sql'),'utf8'));
  await admin.query("INSERT INTO brands(name) VALUES ('Örnek')");
  await admin.query("INSERT INTO products(brand_id,name,slug,description,image_url,price,status) VALUES(1,'Model','model','Test','/media/kapak.jpg',12.35,'published')");
  await admin.query("INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES(1,'A','Krem','42',1),(1,'B','Mavi','43',1)");
  await admin.query("INSERT INTO product_images(product_id,image_url,color,sort_order) VALUES(1,'/media/krem.jpg','Krem',1),(1,'/media/mavi.jpg','Mavi',2)");
  for(let i=0;i<2;i++) {
    const pool=mysql.createPool({...params,database:name,connectionLimit:3});
    pools.push(pool);
    const app=createApp({pool,config:{production:false,siteUrl:'http://localhost',mediaDir:require('node:os').tmpdir()}});
    servers.push(await new Promise(done=>{const s=app.listen(0,'127.0.0.1',()=>done(s));}));
  }
  async function customer(server,index) {
    const [user] = await admin.execute('INSERT INTO users (email,name,password_hash) VALUES (?,?,?)',
      [`buyer-${index}@example.test`,'Alıcı','test-only']);
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await admin.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [tokenHash,user.insertId,csrf]);
    const base='http://127.0.0.1:'+server.address().port;
    const cookies='kaya-session='+token;
    return {
      get:async path=>(await fetch(base+path,{headers:{Cookie:cookies}})).text(),
      post:(action,fields={})=>fetch(base+'/sepet/'+action,{method:'POST',redirect:'manual',headers:{Cookie:cookies},
        body:new URLSearchParams({_csrf:csrf,...fields})})
    };
  }
  const buyers=await Promise.all(servers.map(customer));
  for(const b of buyers) {
    assert.equal((await b.post('ekle',{variant_id:'1',quantity:'1'})).status,303);
    const cart=await b.get('/sepet');
    assert.match(cart,/₺12,35/);
    assert.match(cart,/<h2 id="cart-summary-title">Sipariş özeti<\/h2>/);
    assert.match(cart,/<dt>Renk<\/dt><dd>Krem<\/dd>/);
    assert.match(cart,/<dt>Numara<\/dt><dd>42<\/dd>/);
    assert.match(cart,/src="\/media\/krem\.jpg"/);
    assert.doesNotMatch(cart,/src="\/media\/mavi\.jpg"/);
  }

  // Hold the SKU row first so both independent requests can reach their DB transactions.
  await admin.beginTransaction();
  await admin.query('SELECT id FROM variants WHERE id=1 FOR UPDATE');
  const attempts=buyers.map(b=>b.post('rezerve'));
  await new Promise(r=>setTimeout(r,100));
  await admin.commit();
  const responses=await Promise.all(attempts);
  assert.deepEqual(responses.map(r=>r.status).sort(),[303,409]);
  const winner=buyers[responses.findIndex(r=>r.status===303)],loser=buyers.find(b=>b!==winner);
  const first=await winner.get('/sepet');
  const timestamp=first.match(/<time datetime="([^"]+)"/)[1];
  assert.equal((await winner.post('rezerve')).status,303);
  assert.ok((await winner.get('/sepet')).includes(timestamp));
  assert.equal((await winner.post('kaldir',{variant_id:'1'})).status,409);
  assert.match(await loser.get('/urun/model'),/OutOfStock/);
  assert.match(await loser.get('/ayakkabilar?numara=42'),/0 model/);
  const [[totals]]=await admin.query('SELECT SUM(quantity) held FROM stock_reservations WHERE variant_id=1');
  assert.equal(Number(totals.held),1);
  assert.equal((await winner.post('iptal',{expires_at:timestamp})).status,303);
  assert.equal((await winner.post('iptal',{expires_at:timestamp})).status,303);
  assert.equal((await loser.post('rezerve')).status,303);
  await admin.query('UPDATE stock_reservations SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND');
  assert.equal((await winner.post('rezerve')).status,303);
  assert.doesNotMatch(await loser.get('/sepet'),/<time datetime=/);
  const renewed=(await winner.get('/sepet')).match(/<time datetime="([^"]+)"/)[1];
  assert.equal((await winner.post('iptal',{expires_at:timestamp})).status,409);
  assert.equal((await winner.post('iptal',{expires_at:renewed})).status,303);

  const a='g:'+'a'.repeat(64),b='g:'+'b'.repeat(64);
  await changeItem(pools[0],a,1,1);
  await changeItem(pools[0],a,2,1);
  assert.deepEqual((await readCart(pools[0],a)).items.map(item=>item.image_url), ['/media/krem.jpg','/media/mavi.jpg']);
  await changeItem(pools[1],b,2,1);
  const until=await reserveCart(pools[1],b);
  await assert.rejects(reserveCart(pools[0],a),{status:409});
  assert.equal((await readCart(pools[0],a)).expiresAt,null);
  const [[left]]=await admin.query('SELECT COUNT(*) n FROM stock_reservations WHERE variant_id=1 AND expires_at>UTC_TIMESTAMP(6)');
  assert.equal(left.n,0);
  await adoptGuestCart(pools[1],b,'u:7');
  assert.equal((await readCart(pools[1],'u:7')).expiresAt,until);
  assert.equal((await readCart(pools[1],b)).items.length,0);
  await cancelReservation(pools[1],'u:7');
  assert.ok(await reserveCart(pools[0],a));
  assert.equal((await readCart(pools[0],a)).items.length,2);
});
