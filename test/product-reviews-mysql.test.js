'use strict';

const assert = require('node:assert/strict');
const { createHash,randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');

test('ürün değerlendirmesi teslim edilmiş alımla sınırlıdır ve görünür yorumlar kalıp özetini besler', {
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const config={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database='kaya_test_reviews_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...config,multipleStatements:true});
  let pool,server,created=false;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    if (pool) await pool.end();
    try {if (created) await db.query('DROP DATABASE ??',[database]);}
    finally {await db.end();}
  });
  await db.query('CREATE DATABASE ??',[database]);
  created=true;
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES ('owner@example.test','Kaya Yönetici','owner'),
    ('first@example.test','Yorum Adı','customer'),('second@example.test','Başka Müşteri','customer'),
    ('pending@example.test','Kargodaki Müşteri','customer');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES (1,'Kaya Runner','runner','Örnek',100,'published'),
      (1,'Farklı Ürün','baska-model','Örnek',100,'published');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES (1,'RUN-42','Krem','42',3),
      (1,'RUN-43','Mavi','43',3),(2,'OTHER-42','Krem','42',3);`);
  const createOrder=(ref,user,status)=>db.execute(`INSERT INTO orders
    (reference,user_id,customer_email,shipping_address,billing_address,subtotal,total,payment_status,fulfillment_status)
    VALUES (?,?,'first@example.test','Teslimat','Fatura',100,100,'paid',?)`,[ref,user,status]);
  await createOrder('a'.repeat(32),2,'delivered');
  await createOrder('b'.repeat(32),3,'delivered');
  await createOrder('c'.repeat(32),4,'shipped');
  await db.query(`INSERT INTO order_items(order_id,variant_id,product_name,sku,color,size_label,unit_price,quantity) VALUES
    (1,1,'Kaya Runner','RUN-42','Krem','42',100,1),(2,2,'Kaya Runner','RUN-43','Mavi','43',100,1),
    (3,1,'Kaya Runner','RUN-42','Krem','42',100,1);`);
  // A legacy order can retain its product identity in the payment snapshot after the variant disappears.
  const legacyPayment='d'.repeat(32);
  await db.query("INSERT INTO carts(owner_key) VALUES ('u:3')");
  await db.execute(`INSERT INTO payment_attempts(reference,cart_id,owner_key,user_id,customer_email,
    shipping_address,billing_address,total,currency,reserved_until,status,order_id)
    VALUES (?,1,'u:3',3,'second@example.test','Teslimat','Fatura',100,'TRY',UTC_TIMESTAMP(6),'paid',2)`,[legacyPayment]);
  await db.execute(`INSERT INTO payment_items(reference,variant_id,product_id,product_name,sku,color,size_label,unit_price,quantity)
    VALUES (?,2,1,'Kaya Runner','RUN-43','Mavi','43',100,1)`,[legacyPayment]);
  await db.query('DELETE FROM variants WHERE id=2');
  async function member(id) {
    const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(token).digest('hex'),id,csrf]);
    return {Cookie:'kaya-session='+token,'X-CSRF-Token':csrf};
  }
  const owner=await member(1),first=await member(2),second=await member(3),waiting=await member(4);
  pool=mysql.createPool({...config,database,connectionLimit:6});
  const app=createApp({pool,config:{siteUrl:'http://127.0.0.1',production:false,mail:{mode:'preview'}}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const origin='http://127.0.0.1:'+server.address().port;
  const request=(path,headers,fields)=>fetch(origin+path,{headers,method:fields?'POST':'GET',redirect:'manual',
    body:fields?new URLSearchParams(fields):undefined});
  const product='/urun/runner',review=product+'/yorum';
  const initial=await (await request(product)).text();
  assert.match(initial,/Ürün değerlendirmeleri/);
  assert.doesNotMatch(initial,/aggregateRating|name="rating"/);
  assert.match(await (await request(product,first)).text(),/name="rating"/);
  assert.doesNotMatch(await (await request(product,waiting)).text(),/name="rating"/);
  assert.equal((await request(review,waiting,{rating:'5',fit:'small'})).status,403);
  assert.equal((await request('/urun/baska-model/yorum',first,{rating:'5',fit:'small'})).status,403);
  assert.equal((await request(review,{Cookie:first.Cookie},{rating:'5',fit:'small'})).status,403);
  assert.equal((await request(review,first,{rating:'6',fit:'small'})).status,422);
  assert.equal((await request(review,first,{rating:'4',fit:'unknown'})).status,422);
  assert.equal((await request(review,first,{rating:'4',fit:'large',body:'a'.repeat(1001)})).status,422);
  const body='Numarası & <deneme>.';
  const saves=await Promise.all([1,2].map(()=>request(review,first,{rating:'5',fit:'small',body})));
  assert.ok(saves.every(response=>response.status===303));
  assert.match(saves[0].headers.get('location'),/#degerlendirmeler$/);
  assert.equal((await request(review,second,{rating:'3',fit:'true'})).status,303);
  const [{headers},page]=await Promise.all([request(product,first),request(product).then(res=>res.text())]);
  assert.match(headers.get('cache-control'),/no-store/);
  assert.match(page,/Doğrulanmış alıcı/);
  assert.match(page,/Numarası &amp; &lt;deneme&gt;/);
  assert.doesNotMatch(page,/<deneme>|Yorum Adı|first@example\.test/);
  assert.match(page,/"aggregateRating":\{"@type":"AggregateRating","ratingValue":4,"reviewCount":2/);
  assert.equal((await request(review,first,{rating:'4',fit:'large',body:'Güncellenen yorum'})).status,303);
  const [[saved]]=await db.execute('SELECT id,rating,fit,body FROM product_reviews WHERE user_id=2 AND product_id=1');
  assert.equal(saved.rating,4);
  assert.equal(saved.fit,'large');
  assert.equal(saved.body,'Güncellenen yorum');
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM product_reviews'))[0][0].n,2);

  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');
  const upload=(actor,fields={},data=png)=>{
    const form=new FormData();
    for(const [key,value] of Object.entries({_csrf:actor['X-CSRF-Token'],rating:'4',fit:'large',body:saved.body,...fields})) {
      form.append(key,value);
    }
    if(data) form.append('photo',new Blob([data],{type:'image/png'}),'deneme.png');
    return fetch(origin+review,{method:'POST',headers:{Cookie:actor.Cookie},body:form,redirect:'manual'});
  };
  assert.match(await (await request(product,first)).text(),/enctype="multipart\/form-data"/);
  assert.equal((await upload(waiting)).status,403);
  assert.equal((await upload(first,{_csrf:''})).status,403);
  assert.equal((await upload(first,{},Buffer.from('<svg>not a photo</svg>'))).status,422);
  assert.equal((await upload(first)).status,303);
  const photo='/yorum-fotograflari/'+saved.id;
  const pending=await (await request(product)).text();
  assert.doesNotMatch(pending,/Güncellenen yorum|yorum-fotograflari/);
  assert.match(pending,/"reviewCount":1/);
  assert.match(await (await request(product,first)).text(),/onay bekliyor/i);
  assert.equal((await request(photo)).status,404);
  assert.equal((await request(photo,second)).status,404);
  assert.equal((await request(photo,first)).status,200);
  assert.equal((await request(photo,owner)).status,200);

  const moderation='/yonetim/yorumlar';
  const detail=moderation+'/'+saved.id;
  const visibility=detail+'/gorunurluk';
  const decision=detail+'/karar?durum=pending';
  assert.equal((await request(moderation,first)).status,403);
  const adminHtml=await (await request(moderation+'?durum=pending',owner)).text();
  assert.match(adminHtml,/Güncellenen yorum/);
  assert.match(adminHtml,new RegExp('src="'+photo+'"'));
  const version=async()=>String((await db.execute('SELECT review_version FROM product_reviews WHERE id=?',[saved.id]))[0][0].review_version);
  const initialVersion=await version();
  assert.equal((await request(visibility,owner,{visible:'1'})).status,409);
  assert.equal((await request(decision,first,{decision:'approve',version:initialVersion})).status,403);
  assert.equal((await request(decision,{Cookie:owner.Cookie},{decision:'approve',version:initialVersion})).status,403);
  assert.match(adminHtml,/name="reason"[^>]*maxlength="500"[^>]*required/);
  assert.equal((await request(decision,owner,{decision:'reject',version:initialVersion,reason:'  '})).status,422);
  assert.equal((await request(decision,owner,{decision:'reject',version:initialVersion,reason:'a'.repeat(501)})).status,422);
  const reason='Fotoğrafta yalnızca ayakkabı olsun.\n<deneme> & düzelt';
  const rejected=await request(decision,owner,{decision:'reject',version:initialVersion,reason:' '+reason.replace('\n','\r\n')+' '});
  assert.equal(rejected.status,303);
  const rejectedList=await (await request(moderation+'?durum=rejected',owner)).text();
  assert.match(rejectedList,/Reddedildi/);
  assert.match(rejectedList,/Fotoğrafta yalnızca ayakkabı olsun\.\n&lt;deneme&gt; &amp; düzelt/);
  const authorView=await (await request(product,first)).text();
  assert.match(authorView,/reddedildi[\s\S]*Fotoğrafta yalnızca ayakkabı olsun\.\n&lt;deneme&gt; &amp; düzelt[\s\S]*Tekrar onaya gönder/i);
  assert.doesNotMatch(authorView,/<deneme>/);
  assert.doesNotMatch(await (await request(product,second)).text(),/Fotoğrafta yalnızca ayakkabı olsun/);
  assert.doesNotMatch(await (await request(product)).text(),/Fotoğrafta yalnızca ayakkabı olsun/);
  const mailPath='/yorumlar/'+saved.id+'/duzenle';
  assert.equal((await request(decision,owner,{decision:'reject',version:initialVersion,reason:'Başka neden'})).status,409);
  const [mailRows]=await db.query('SELECT id,kind,review_id,review_version,event_key FROM order_emails');
  assert.deepEqual(mailRows.map(({id,...mail})=>mail),[{kind:'product_review_rejected',review_id:saved.id,review_version:Number(initialVersion),
    event_key:'product_review_rejected:'+saved.id+':'+initialVersion}]);
  const list=await request('/yonetim/e-postalar',owner);
  assert.match(await list.text(),/Ürün yorumu reddi/);
  const preview=await request('/yonetim/e-postalar/'+mailRows[0].id,owner);
  assert.equal(preview.status,200);
  assert.match(await preview.text(),/Fotoğrafta yalnızca ayakkabı olsun/);
  assert.equal((await request(mailPath)).headers.get('location'),'/hesabim');
  assert.equal((await request(mailPath,second)).status,404);
  assert.equal((await request(mailPath,first)).headers.get('location'),product+'#yorum-form-baslik');
  const {processOrderMail}=require('../src/order-mail-queue');
  const deliveries=[];
  const mailOptions={siteUrl:origin,mail:{mode:'smtp'},transport:{send:async message=>deliveries.push(message)}};
  assert.equal((await processOrderMail(pool,mailOptions)).sent,1);
  assert.equal((await processOrderMail(pool,mailOptions)).sent,0);
  assert.equal(deliveries[0].to,'first@example.test');
  assert.equal(deliveries[0].url,origin+mailPath);
  assert.match(deliveries[0].html,/Ret nedeni[\s\S]*&lt;deneme&gt; &amp; düzelt/);
  assert.equal((await request(photo)).status,404);
  assert.equal((await request(visibility,owner,{visible:'1'})).status,409);
  assert.equal((await upload(first)).status,422);
  assert.equal(await version(),initialVersion);
  assert.equal((await upload(first,{body:'Yeni inceleme için düzenlenen yorum'})).status,303);
  assert.notEqual(await version(),initialVersion);
  const resubmitted=await (await request(product,first)).text();
  assert.match(resubmitted,/onay bekliyor/i);
  assert.doesNotMatch(resubmitted,/Fotoğrafta yalnızca ayakkabı olsun/);
  assert.equal((await request(decision,owner,{decision:'reject',version:initialVersion,reason:'Eski sürüm kararı'})).status,409);
  const [[freshReview]]=await db.query('SELECT rejection_reason FROM product_reviews WHERE user_id=2');
  assert.equal(freshReview.rejection_reason,null);
  assert.equal((await request(decision,owner,{decision:'reject',version:await version(),reason:'Kuyruktaki eski ret'})).status,303);
  assert.equal((await upload(first,{body:'Onaya hazır yeni yorum'})).status,303);
  assert.equal((await processOrderMail(pool,mailOptions)).superseded,1);
  assert.equal(deliveries.length,1);
  assert.equal((await request(decision,owner,{decision:'approve',version:initialVersion})).status,409);
  assert.equal((await request(photo)).status,404);
  assert.equal((await request(decision,owner,{decision:'approve',version:await version()})).status,303);
  const published=await (await request(product)).text();
  assert.match(published,new RegExp('src="'+photo+'"'));
  assert.match(published,/Onaya hazır yeni yorum/);
  assert.match(published,/"reviewCount":2/);
  const image=await request(photo);
  assert.equal(image.status,200);
  assert.equal(image.headers.get('content-type'),'image/png');
  assert.match(image.headers.get('cache-control'),/no-store/);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);

  assert.equal((await request(visibility,first,{visible:'0'})).status,403);
  assert.equal((await request(visibility,owner,{visible:'0'})).status,303);
  const moderated=await (await request(product)).text();
  assert.doesNotMatch(moderated,/Onaya hazır yeni yorum/);
  assert.match(moderated,/"reviewCount":1/);
  assert.equal((await request(photo)).status,404);
  assert.equal((await request(photo,second)).status,404);
  assert.equal((await request(photo,first)).status,200);
  assert.equal((await request(photo,owner)).status,200);
  assert.equal((await request(review,first,{rating:'5',fit:'true',body:'Gizliyken yazılan yorum'})).status,303);
  assert.doesNotMatch(await (await request(product)).text(),/Gizliyken yazılan yorum/);
  assert.equal((await request(visibility,owner,{visible:'1'})).status,409);
  assert.equal((await request(decision,owner,{decision:'approve',version:await version()})).status,303);
  assert.equal((await request(photo)).status,404);
  assert.equal((await request(visibility,owner,{visible:'1'})).status,303);
  assert.match(await (await request(product)).text(),/Gizliyken yazılan yorum/);
  assert.equal((await request(photo)).status,200);
  assert.equal((await upload(first,{remove_photo:'1'},null)).status,303);
  assert.equal((await request(photo)).status,404);
  assert.doesNotMatch(await (await request(product)).text(),/Güncellenen yorum/);
  assert.equal((await request(decision,owner,{decision:'approve',version:await version()})).status,303);
  assert.match(await (await request(product)).text(),/Güncellenen yorum/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM product_review_photos'))[0][0].n,0);

  // Existing photo reviews enter the moderation queue at version zero during the migration.
  const [[legacyPhoto]]=await db.query('SELECT id FROM product_reviews WHERE user_id=3');
  await db.execute("INSERT INTO product_review_photos(review_id,content_type,image_data) VALUES (?,'image/png',?)",[legacyPhoto.id,png]);
  await db.execute("UPDATE product_reviews SET moderation_status='pending',review_version=0 WHERE id=?",[legacyPhoto.id]);
  const legacyUrl='/yorum-fotograflari/'+legacyPhoto.id;
  assert.equal((await request(legacyUrl)).status,404);
  const legacyDecision=moderation+'/'+legacyPhoto.id+'/karar';
  assert.equal((await request(legacyDecision,owner,{decision:'approve',version:'0'})).status,303);
  assert.equal((await request(legacyUrl)).status,200);
});
