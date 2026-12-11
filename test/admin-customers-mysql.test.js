'use strict';

const assert=require('node:assert/strict');
const {createHash,randomBytes}=require('node:crypto');
const {readFile}=require('node:fs/promises');
const test=require('node:test');
const mysql=require('mysql2/promise');
const {createApp}=require('../src/app');

test('müşteri araması, sipariş ve iade geçmişi ile iç notlar yalnız mağaza sahibine açıktır',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const settings={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database='kaya_test_admin_customers_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...settings,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[database]);
  const pool=mysql.createPool({...settings,database,connectionLimit:6});
  let server;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    await pool.end();
    try { await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES
    ('owner@example.test','Kaya Yönetici','owner'),('member@example.test','Deniz Kaya','customer'),
    ('different@example.test','Selin Yıldız','customer');`);
  const order='a'.repeat(32),otherOrder='b'.repeat(32),guestOrder='c'.repeat(32);
  await db.execute(`INSERT INTO orders(reference,user_id,customer_email,shipping_address,billing_address,subtotal,total,payment_status,fulfillment_status)
    VALUES (?,2,'previous@example.test','Adres','Fatura',100,100,'paid','delivered'),
    (?,3,'different@example.test','Adres','Fatura',200,200,'paid','delivered'),
    (?,NULL,'member@example.test','Adres','Fatura',100,100,'paid','delivered')`,[order,otherOrder,guestOrder]);
  await db.query(`INSERT INTO order_items(order_id,product_name,sku,color,size_label,unit_price,quantity) VALUES
    (1,'Kaya Runner','TEST-42','Beyaz','42',100,1),(2,'Other Model','TEST-43','Siyah','43',200,1);
    INSERT INTO return_requests(order_item_id,kind,quantity,reason,request_key) VALUES
    (1,'exchange',1,'Numara değişimi','12345678901234567890123456789012'),
    (2,'refund',1,'Başka müşteri','12345678901234567890123456789012');`);
  const hex=()=>randomBytes(32).toString('hex');
  async function member(userId){
    const signed=hex(),csrf=hex();
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [createHash('sha256').update(signed).digest('hex'),userId,csrf]);
    return {cookie:'kaya-session='+signed,csrf};
  }
  const owner=await member(1),customer=await member(2);
  const app=createApp({pool,config:{siteUrl:'http://127.0.0.1',production:false}});
  server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  const origin='http://127.0.0.1:'+server.address().port;
  const base='/yonetim/musteriler';
  const request=(path,actor,form)=>fetch(origin+path,{method:form?'POST':'GET',redirect:'manual',
    headers:actor?{Cookie:actor.cookie}:{},body:form?new URLSearchParams({_csrf:actor?.csrf,...form}):undefined});
  assert.equal((await request(base)).headers.get('location'),'/hesabim');
  assert.equal((await request(base,customer)).status,403);
  assert.equal((await request(base+'/2',customer)).status,403);
  assert.equal((await request(base+'/1',owner)).status,404);
  assert.equal((await request(base+'/4294967296',owner)).status,404);
  const listing=await request(base+'?q=member%40example.test',owner);
  assert.equal(listing.status,200);
  assert.match(listing.headers.get('cache-control'),/private|no-store/);
  const listingHtml=await listing.text();
  assert.match(listingHtml,/Deniz Kaya/);
  assert.doesNotMatch(listingHtml,/Selin Yıldız|owner@example\.test/);
  const wildcard=await (await request(base+'?q=%25',owner)).text();
  assert.doesNotMatch(wildcard,/Deniz Kaya|Selin Yıldız/);
  const fullEmail='m'.repeat(55)+'@'+'a'.repeat(62)+'.'+'b'.repeat(25)+'.test';
  await db.execute(`INSERT INTO users(email,name) VALUES (?,'Uzun adres'),(?,'Benzer adres')`,[fullEmail,fullEmail.replace(/b\.test$/,'c.test')]);
  const fullSearch=await (await request(base+'?q='+encodeURIComponent(fullEmail),owner)).text();
  assert.match(fullSearch,/Uzun adres/);
  assert.doesNotMatch(fullSearch,/Benzer adres/);
  const detail=base+'/2';
  const page=await request(detail+'?q=Deniz',owner);
  const body=await page.text();
  assert.equal(page.status,200);
  assert.match(body,new RegExp('/yonetim/siparisler/'+order));
  assert.match(body,/\/yonetim\/iadeler\/1/);
  assert.match(body,/Kaya Runner/);
  assert.doesNotMatch(body,new RegExp(otherOrder+'|'+guestOrder+'|Other Model'));
  const key=body.match(/name="request_key" value="([a-f0-9]{32})"/)[1];
  const write=detail+'/notlar?q=Deniz';
  const note='Müşteriyle görüşüldü.\n<em>Takip edilecek</em>';
  assert.equal((await request(write,customer,{note,request_key:key})).status,403);
  assert.equal((await request(write,owner,{note,request_key:key,_csrf:''})).status,403);
  assert.equal((await request(write,owner,{note:' ',request_key:key})).status,422);
  const saves=await Promise.all([1,2].map(()=>request(write,owner,{note,request_key:key})));
  assert.ok(saves.every(response=>response.status===303));
  const back=saves[0].headers.get('location');
  assert.match(back,/q=Deniz/);
  assert.match(back,/#destek-notlari$/);
  const saved=await (await request(back,owner)).text();
  assert.match(saved,/Destek notu eklendi/);
  assert.match(saved,/&lt;em&gt;Takip edilecek&lt;\/em&gt;/);
  assert.doesNotMatch(saved,/<em>Takip edilecek<\/em>/);
  assert.match(saved,/Kaya Yönetici/);
  const collision=await request(write,owner,{note:'Düzenlenen ikinci taslak',request_key:key});
  assert.equal(collision.status,409);
  assert.match(await collision.text(),/Düzenlenen ikinci taslak/);
  assert.doesNotMatch(await (await request('/hesabim',customer)).text(),/Takip edilecek/);
  const [notes]=await pool.execute('SELECT author_id,customer_id,body FROM customer_notes');
  assert.deepEqual(notes,[{author_id:1,customer_id:2,body:note}]);

  const [[entry]]=await pool.execute('SELECT id FROM customer_notes WHERE customer_id=2');
  const notePath=detail+'/notlar/'+entry.id;
  const edit=notePath+'/duzenle?q=Deniz';
  const remove=notePath+'/sil?q=Deniz';
  assert.match(saved,new RegExp(notePath+'/duzenle'));
  assert.match(saved,new RegExp(notePath+'/sil'));
  assert.equal((await request(edit,customer)).status,403);
  assert.equal((await request(edit,customer,{note:'Gizli',version:'0'})).status,403);
  assert.equal((await request(base+'/3/notlar/'+entry.id+'/sil',owner,{confirm:'1',version:'0'})).status,404);
  const editHtml=await (await request(edit,owner)).text();
  assert.match(editHtml,/Notu kaydet/);
  assert.match(editHtml,/name="version" value="0"/);
  assert.equal((await request(edit,owner,{note:'',version:'0'})).status,422);
  const revised='Güncellenen destek notu';
  const updated=await request(edit,owner,{note:revised,version:'0'});
  assert.equal(updated.status,303);
  assert.match(updated.headers.get('location'),/q=Deniz.*#destek-notlari$/);
  const blankStaleEdit=await request(edit,owner,{note:' ',version:'0'});
  assert.equal(blankStaleEdit.status,409);
  assert.match(await blankStaleEdit.text(),/Güncel not[\s\S]*Güncellenen destek notu/);
  const conflictEdit=await request(edit,owner,{note:'Eski düzenleme taslağı',version:'0'});
  assert.equal(conflictEdit.status,409);
  assert.match(await conflictEdit.text(),/Eski düzenleme taslağı/);
  const revisedHtml=await (await request(updated.headers.get('location'),owner)).text();
  assert.match(revisedHtml,/Destek notu güncellendi/);
  assert.match(revisedHtml,/Güncellenen destek notu/);
  const confirmDelete=await request(remove,owner);
  assert.equal(confirmDelete.status,200);
  assert.match(await confirmDelete.text(),/Vazgeç/);
  assert.equal((await pool.execute('SELECT body FROM customer_notes WHERE id=?',[entry.id]))[0][0].body,revised);
  const withoutConfirm=await request(remove,owner,{version:'1'});
  assert.equal(withoutConfirm.status,422);
  assert.equal((await request(remove,owner,{version:'1',confirm:'1',_csrf:''})).status,403);
  assert.equal((await request(remove,owner,{version:'0',confirm:'1'})).status,409);
  const deleted=await request(remove,owner,{version:'1',confirm:'1'});
  assert.equal(deleted.status,303);
  const deletedHtml=await (await request(deleted.headers.get('location'),owner)).text();
  assert.match(deletedHtml,/Destek notu silindi/);
  assert.doesNotMatch(deletedHtml,/Güncellenen destek notu/);
  assert.equal((await request(remove,owner)).status,404);
  assert.equal((await request(write,owner,{note,request_key:key})).status,409);
  const [[redacted]]=await pool.execute('SELECT body,author_id,deleted_at FROM customer_notes WHERE id=?',[entry.id]);
  assert.equal(redacted.body,'');
  assert.equal(redacted.author_id,null);
  assert.ok(redacted.deleted_at);

  for (let i=1;i<=12;i++) {
    await pool.execute('INSERT INTO customer_notes(customer_id,author_id,body,request_key) VALUES (2,1,?,?)',
      ['Destek kaydı '+String(i).padStart(2,'0'),randomBytes(16).toString('hex')]);
  }
  const [[oldest]]=await pool.execute('SELECT id FROM customer_notes WHERE body=?',['Destek kaydı 01']);
  const pin=detail+'/notlar/'+oldest.id+'/sabitleme?q=Deniz&siparis=2&notlar=2';
  const first=await (await request(detail,owner)).text();
  assert.doesNotMatch(first,/Destek kaydı 01/);
  const second=await (await request(detail+'?notlar=2',owner)).text();
  assert.match(second,new RegExp('/notlar/'+oldest.id+'/sabitleme'));
  assert.equal((await request(pin,customer,{pinned:'1',version:'0'})).status,403);
  assert.equal((await request(pin,owner,{pinned:'1',version:'0',_csrf:''})).status,403);
  assert.equal((await request(pin,owner,{pinned:'2',version:'0'})).status,422);
  assert.equal((await request(base+'/3/notlar/'+oldest.id+'/sabitleme',owner,{pinned:'1',version:'0'})).status,404);
  const pinned=await request(pin,owner,{pinned:'1',version:'0'});
  assert.equal(pinned.status,303);
  const pinLocation=pinned.headers.get('location');
  assert.match(pinLocation,/q=Deniz&siparis=2&notSonuc=pinned#destek-notlari$/);
  const pinnedPage=await (await request(pinLocation,owner)).text();
  assert.match(pinnedPage,/Destek notu sabitlendi[\s\S]*Sabitlendi[\s\S]*Destek kaydı 01[\s\S]*Destek kaydı 12/);
  assert.match(pinnedPage,/Sabitlemeyi kaldır/);
  assert.equal((await request(pin,owner,{pinned:'1',version:'0'})).status,303);
  const [[pinnedRow]]=await pool.execute('SELECT version,pinned_at FROM customer_notes WHERE id=?',[oldest.id]);
  assert.equal(pinnedRow.version,1);
  assert.ok(pinnedRow.pinned_at);

  const [[recent]]=await pool.execute('SELECT id FROM customer_notes WHERE body=?',['Destek kaydı 12']);
  const pinRecent=await request(detail+'/notlar/'+recent.id+'/sabitleme',owner,{pinned:'1',version:'0'});
  assert.equal(pinRecent.status,303);
  const both=await (await request(pinRecent.headers.get('location'),owner)).text();
  assert.match(both,/Sabitlendi[\s\S]*Destek kaydı 12[\s\S]*Sabitlendi[\s\S]*Destek kaydı 01[\s\S]*Destek kaydı 11/);
  const unpinned=await request(pin,owner,{pinned:'0',version:'1'});
  assert.equal(unpinned.status,303);
  const unpinnedPage=await (await request(unpinned.headers.get('location'),owner)).text();
  assert.match(unpinnedPage,/Sabitleme kaldırıldı/);
  assert.doesNotMatch(unpinnedPage,/Destek kaydı 01/);
  assert.equal((await request(pin,owner,{pinned:'1',version:'0'})).status,409);
  const [[unpinnedRow]]=await pool.execute('SELECT version,pinned_at,body FROM customer_notes WHERE id=?',[oldest.id]);
  assert.deepEqual(unpinnedRow,{version:2,pinned_at:null,body:'Destek kaydı 01'});
  assert.equal((await request(detail+'/notlar/'+recent.id+'/sil',owner,{confirm:'1',version:'1'})).status,303);
  const [[removedPin]]=await pool.execute('SELECT pinned_at,deleted_at FROM customer_notes WHERE id=?',[recent.id]);
  assert.equal(removedPin.pinned_at,null);
  assert.ok(removedPin.deleted_at);
});
