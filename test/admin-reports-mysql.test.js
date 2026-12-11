'use strict';

const {createHash,randomBytes} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const test = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const ExcelJS = require('exceljs');
const {createApp} = require('../src/app');
const {reportFilters} = require('../src/admin-reports');

test('rapor dönem kısayolları İstanbul gününe göre hesaplanır',()=>{
  const period=reportFilters({},Date.parse('2026-12-09T21:00:00Z'));
  assert.deepEqual(period.presets.map(({start,end})=>[start,end]),[
    ['2026-12-10','2026-12-10'],['2026-12-04','2026-12-10'],['2026-11-11','2026-12-10']
  ]);
  assert.deepEqual(period.filters,{start:'2026-11-11',end:'2026-12-10'});
});

test('rapor, İstanbul tarih aralığını, onaylı satışları, tamamlanan iadeleri ve stok hareketlerini kullanır', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const source={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database='kaya_test_reports_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...source,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[database]);
  const pool=mysql.createPool({...source,database,connectionLimit:4});
  let server;
  t.after(async()=>{
    if (server) await new Promise(resolve=>server.close(resolve));
    await pool.end();
    try { await db.query('DROP DATABASE ??',[database]); } finally { await db.end(); }
  });
  await db.query('USE ??',[database]);
  await db.query("SET SESSION time_zone='+00:00'");
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role) VALUES ('owner@example.test','Yönetici','owner'),('buyer@example.test','Alıcı','customer');
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,slug,description,price,status) VALUES
      (1,'Runner','runner','Test',100,'published'),(1,'Court','court','Test',100,'published'),(1,'Dönem Dışı','eski','Test',100,'draft');
    INSERT INTO variants(product_id,sku,color,size_label,stock) VALUES
      (1,'R-42','Krem','42',9),(1,'R-43','Krem','43',4),(2,'C-42','Siyah','42',3),(3,'X-42','Siyah','42',50);
    INSERT INTO orders(reference,customer_email,shipping_address,billing_address,subtotal,shipping_fee,discount,total,payment_status,created_at) VALUES
      ('before','buyer@example.test','Teslimat','Fatura',80,0,0,80,'paid','2026-12-09 20:59:59'),
      ('begin','buyer@example.test','Teslimat','Fatura',300,20,30,290,'paid','2026-12-09 21:00:00'),
      ('last','buyer@example.test','Teslimat','Fatura',100,0,0,100,'refunded','2026-12-10 20:59:59'),
      ('outside','buyer@example.test','Teslimat','Fatura',150,0,0,150,'paid','2026-12-10 21:00:00'),
      ('pending','buyer@example.test','Teslimat','Fatura',999,0,0,999,'pending','2026-12-10 08:00:00');
    INSERT INTO order_items(order_id,variant_id,product_name,sku,color,size_label,unit_price,quantity,discount) VALUES
      (1,4,'Dönem Dışı','X-42','Siyah','42',80,1,0),(2,1,'Runner','R-42','Krem','42',100,2,20),
      (2,3,'Court','C-42','Siyah','42',100,1,10),(3,2,'Runner','R-43','Krem','43',100,1,0),
      (4,4,'Dönem Dışı','X-42','Siyah','42',150,1,0),(5,4,'Dönem Dışı','X-42','Siyah','42',999,1,0);
    INSERT INTO return_requests(order_item_id,kind,quantity,reason,status,refund_amount,request_key,created_at) VALUES
      (1,'refund',1,'Önceki sipariş','completed',20,REPEAT('a',32),'2026-12-08 09:00:00'),
      (2,'exchange',1,'Numara','completed',NULL,REPEAT('b',32),'2026-12-10 08:00:00'),
      (4,'refund',1,'Sonraki iade','completed',100,REPEAT('c',32),'2026-12-10 12:00:00');
    INSERT INTO return_events(return_request_id,actor_id,action,created_at) VALUES
      (1,1,'refund','2026-12-10 12:00:00'),(1,1,'refund','2026-12-10 12:00:01'),
      (2,1,'dispatch','2026-12-10 12:00:00'),(3,1,'refund','2026-12-10 21:00:00');
    INSERT INTO carts(owner_key) VALUES ('u:2');
    INSERT INTO cart_items(cart_id,variant_id,quantity) VALUES (1,1,2),(1,2,2);
    INSERT INTO stock_reservations(cart_id,variant_id,quantity,expires_at) VALUES
      (1,1,2,UTC_TIMESTAMP()+INTERVAL 10 MINUTE),(1,2,2,UTC_TIMESTAMP()-INTERVAL 1 MINUTE);
    INSERT INTO stock_movements(variant_id,user_id,stock_before,stock_after,reason,created_at) VALUES
      (1,1,5,9,'=Depo girişi','2026-12-09 21:00:00'),(3,1,5,3,'Sayım düzeltmesi','2026-12-10 20:59:59'),
      (2,1,1,4,'Dönem dışı hareket','2026-12-10 21:00:00');`);

  async function signIn(userId) {
    const token=randomBytes(32).toString('hex');
    await db.execute(`INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at)
      VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)`,[createHash('sha256').update(token).digest('hex'),userId,randomBytes(32).toString('hex')]);
    return {Cookie:'kaya-session='+token};
  }
  const owner=await signIn(1), buyer=await signIn(2);
  server=await new Promise(resolve=>{
    const http=createApp({pool,config:{siteUrl:'http://localhost',production:false}}).listen(0,'127.0.0.1',()=>resolve(http));
  });
  const request=(path,headers)=>fetch('http://127.0.0.1:'+server.address().port+path,{headers,redirect:'manual'});
  const path='/yonetim/raporlar';
  assert.equal((await request(path)).headers.get('location'),'/hesabim');
  assert.equal((await request(path,buyer)).status,403);
  const response=await request(path+'?baslangic=2026-12-10&bitis=2026-12-10',owner);
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/private, no-store/);
  const html=await response.text();
  assert.match(html,/Satış ve stok raporları/);
  assert.match(html,/Günlük satış ve iadeler/);
  assert.match(html,/Son 7 gün/);
  assert.match(html,/Runner[\s\S]*Court/);
  assert.match(html,/Depo girişi|Sayım düzeltmesi/);
  assert.doesNotMatch(html,/Dönem dışı hareket|buyer@example.test/);
  assert.equal((await request(path+'?baslangic=2026-02-30&bitis=2026-01-01',owner)).status,422);
  assert.equal((await request(path+'?baslangic=2026-12-11&bitis=2026-12-10',owner)).status,422);

  const download=path+'/excel?baslangic=2026-12-10&bitis=2026-12-10';
  assert.equal((await request(download)).headers.get('location'),'/hesabim');
  assert.equal((await request(download,buyer)).status,403);
  assert.equal((await request(path+'/excel?baslangic=2026-12-11&bitis=2026-12-10',owner)).status,422);
  const file=await request(download,owner);
  assert.equal(file.status,200);
  assert.match(file.headers.get('content-type'),/spreadsheetml\.sheet/);
  assert.match(file.headers.get('content-disposition'),/attachment;.*2026-12-10.*\.xlsx/);
  assert.match(file.headers.get('cache-control'),/private, no-store/);
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await file.arrayBuffer()));
  assert.deepEqual(book.worksheets.map(sheet=>sheet.name),['Satışlar','İadeler','En çok satan ürünler','Stok hareketleri']);
  const rows=name=>{
    const result=[];
    book.getWorksheet(name).eachRow((row,number)=>{if(number>4)result.push(row.values.slice(1));});
    return result;
  };
  assert.deepEqual(rows('Satışlar').map(row=>[row[1],row[6]]),[['last',100],['begin',290]]);
  assert.deepEqual(rows('Satışlar').map(row=>row[0].toISOString()),['2026-12-10T23:59:59.000Z','2026-12-10T00:00:00.000Z']);
  assert.deepEqual(rows('İadeler').map(row=>[row[1],row[5]]),[['before',20]]);
  assert.deepEqual(rows('En çok satan ürünler').map(row=>[row[1],row[2],row[3]]),[['Runner',3,280],['Court',1,90]]);
  assert.deepEqual(rows('Stok hareketleri').map(row=>[row[7],row[8]]),[[-2,'Sayım düzeltmesi'],[4,'=Depo girişi']]);
  assert.equal(book.getWorksheet('Stok hareketleri').getCell('I6').type,ExcelJS.ValueType.String);
  assert.equal(book.getWorksheet('Satışlar').getCell('G5').type,ExcelJS.ValueType.Number);

  const {loadReport}=require('../src/admin-report-data');
  const epoch=iso=>Date.parse(iso)/1000;
  const report=await loadReport(pool,{startEpoch:epoch('2026-12-09T21:00:00Z'),endEpoch:epoch('2026-12-10T21:00:00Z')});
  assert.deepEqual([Number(report.sales.orders),Number(report.sales.units),Number(report.sales.total)],[2,4,390]);
  assert.deepEqual([Number(report.refunds.requests),Number(report.refunds.units),Number(report.refunds.total)],[1,1,20]);
  assert.deepEqual(report.topProducts.map(item=>[item.name,Number(item.units),Number(item.total)]),[['Runner',3,280],['Court',1,90]]);
  assert.deepEqual([report.stock.added,report.stock.removed,report.stock.movements,report.stock.onHand,report.stock.reserved,report.stock.sellable].map(Number),[4,2,2,16,2,14]);
  assert.deepEqual(report.movements.map(item=>item.reason),['Sayım düzeltmesi','=Depo girişi']);
  assert.deepEqual(report.daily.map(({date,sales,refunds})=>[date,Number(sales.orders),Number(sales.total),Number(refunds.requests),Number(refunds.total)]),
    [['2026-12-10',2,390,1,20]]);
  const wider=await loadReport(pool,{startEpoch:epoch('2026-12-08T21:00:00Z'),endEpoch:epoch('2026-12-12T21:00:00Z')});
  assert.deepEqual(wider.daily.map(({date,sales,refunds})=>[date,Number(sales.orders),Number(sales.total),Number(refunds.requests),Number(refunds.total)]),
    [['2026-12-11',1,150,1,100],['2026-12-10',2,390,1,20],['2026-12-09',1,80,0,0]]);

  await db.execute(`INSERT INTO orders(reference,customer_email,shipping_address,billing_address,subtotal,total,payment_status,created_at)
    VALUES ('winter-one','buyer@example.test','Teslimat','Fatura',10,10,'paid','2015-01-03 21:59:59'),
      ('winter-two','buyer@example.test','Teslimat','Fatura',20,20,'paid','2015-01-03 22:00:00')`);
  const winter=await loadReport(pool,{startEpoch:epoch('2015-01-02T22:00:00Z'),endEpoch:epoch('2015-01-04T22:00:00Z')});
  assert.deepEqual(winter.daily.map(({date,sales})=>[date,Number(sales.total)]),[['2015-01-04',20],['2015-01-03',10]]);

  const december = Array.from({length:31},(_,i)=>[
    'daily-'+i,'buyer@example.test','Teslimat','Fatura',10,10,'paid',`2025-12-${String(i+1).padStart(2,'0')} 12:00:00`
  ]);
  await db.query(`INSERT INTO orders(reference,customer_email,shipping_address,billing_address,subtotal,total,payment_status,created_at) VALUES ?`,[december]);
  const second = await request(path+'?baslangic=2025-12-01&bitis=2025-12-31&gun-sayfa=2',owner);
  assert.equal(second.status,200);
  const secondPage=await second.text();
  assert.match(secondPage,/<time datetime="2025-12-01">/);
  assert.doesNotMatch(secondPage,/<time datetime="2025-12-31">/);
  assert.match(secondPage,/data-series="\[\[&quot;2025-12-31&quot;,&quot;10\.00&quot;,&quot;0\.00&quot;\]/);
  assert.match(secondPage,/₺310,00/);
});
