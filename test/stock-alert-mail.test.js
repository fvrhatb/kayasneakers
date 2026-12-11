'use strict';

const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const test = require('node:test');

const siteUrl = 'https://sneakers.example.test';
const alert = {
  id:1,variant_id:42,delivery_key:'a'.repeat(32),attempts:0,
  email:'customer@example.test',name:'Kaya <Model>',slug:'kaya-model',color:'Gece & Mavi',size_label:'42,5'
};

function fixture(rows=[alert]) {
  const writes = [];
  let enabled = true;
  const db = {
    async query(sql) {
      if (sql.includes('GET_LOCK')) return [[{acquired:1}]];
      assert.match(sql,/RELEASE_LOCK/);
    },
    async execute(sql,params=[]) {
      if (sql.startsWith('UPDATE')) { writes.push(params); return [[]]; }
      if (sql.includes('FOR UPDATE')) return [[{id:params[0]}]];
      assert.match(sql,/stock_reservations/);
      assert.match(sql,/BINARY v.color=BINARY a.wanted_color/);
      assert.match(sql,/u\.email_verified_at IS NOT NULL OR u\.google_subject IS NOT NULL/);
      if (params.length) return [enabled ? rows.filter(row=>row.id===params[0]) : []];
      return [rows];
    },
    async beginTransaction(){},async commit(){},async rollback(){},release(){}
  };
  return {pool:{getConnection:async()=>db},writes,disable:()=>{enabled=false;}};
}

test('stock alert sends the exact variant once in a batch and escapes catalog text',async()=>{
  const {processStockAlertMail}=require('../src/stock-alert-mail');
  const {pool,writes}=fixture();
  const messages=[];
  const result=await processStockAlertMail(pool,{siteUrl,mail:{mode:'smtp'},transport:{send:async message=>messages.push(message)}});
  assert.equal(result.sent,1);
  assert.equal(messages.length,1);
  const [message]=messages;
  assert.equal(message.to,alert.email);
  assert.equal(message.messageId,`<kaya-stock-${alert.delivery_key}@sneakers.example.test>`);
  assert.equal(message.url,siteUrl+'/urun/kaya-model#sku-42');
  assert.match(message.text,/Gece & Mavi[\s\S]*42,5/);
  assert.match(message.html,/Kaya &lt;Model&gt;/);
  assert.match(message.html,/Gece &amp; Mavi/);
  assert.deepEqual(writes,[['sent',1]]);
});

test('stock alert stays waiting if availability is lost before the worker rechecks',async()=>{
  const {processStockAlertMail}=require('../src/stock-alert-mail');
  const {pool,writes,disable}=fixture();
  disable();
  const result=await processStockAlertMail(pool,{siteUrl,mail:{mode:'smtp'},transport:{send:async()=>assert.fail('must not send')}});
  assert.equal(result.sent,0);
  assert.deepEqual(writes,[]);
});

test('stock alert local SMTP previews other addresses and records sanitized retry errors',async()=>{
  const {processStockAlertMail}=require('../src/stock-alert-mail');
  const first=fixture();
  const preview=await processStockAlertMail(first.pool,{siteUrl,mail:{mode:'local-smtp',testTo:'allow@example.test'},
    transport:{send:async()=>assert.fail('non-test address')}});
  assert.equal(preview.previewed,1);
  assert.deepEqual(first.writes,[['previewed',1]]);

  const retry=fixture();
  const result=await processStockAlertMail(retry.pool,{siteUrl,mail:{mode:'smtp'},
    transport:{send:async()=>{throw Object.assign(new Error('secret payload'),{code:'EENVELOPE',responseCode:450});}}});
  assert.equal(result.deferred,1);
  assert.deepEqual(retry.writes,[['waiting','EENVELOPE',1,1]]);
});

test('stock alert delivers only the matching SKU with sellable stock across competing workers',{
  skip:!process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
},async t=>{
  const mysql=require('mysql2/promise');
  const {processStockAlertMail}=require('../src/stock-alert-mail');
  const config={host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const name='kaya_test_stock_mail_'+randomBytes(6).toString('hex');
  const db=await mysql.createConnection({...config,multipleStatements:true});
  await db.query('CREATE DATABASE ??',[name]);
  const pool=mysql.createPool({...config,database:name,connectionLimit:3});
  t.after(async()=>{
    try {await pool.end();await db.query('DROP DATABASE ??',[name]);} finally {await db.end();}
  });
  await db.query('USE ??',[name]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,email_verified_at) VALUES ('one@example.test','Bir',UTC_TIMESTAMP(6)),('two@example.test','İki',NULL);
    INSERT INTO brands(name) VALUES ('Kaya');
    INSERT INTO products(brand_id,name,description,slug,status,price) VALUES
     (1,'Yayımlanan','A','yayin','published',100),(1,'Taslak','B','taslak','draft',100);
    INSERT INTO variants(product_id,sku,size_label,color,stock) VALUES
     (1,'V1','42,5','Krem',1),(1,'V2','43','Mavi',1),(2,'V3','44','Krem',10);
    INSERT INTO carts(owner_key) VALUES ('u:2');
    INSERT INTO cart_items(cart_id,variant_id,quantity) VALUES (1,1,1);
    INSERT INTO stock_reservations(cart_id,variant_id,quantity,expires_at) VALUES (1,1,1,UTC_TIMESTAMP(6)+INTERVAL 5 MINUTE);
    INSERT INTO stock_alerts(user_id,variant_id,wanted_color,wanted_size,delivery_key,available_at,created_at) VALUES
     (1,1,'Krem','42,5',REPEAT('a',32),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)),
     (1,2,'mavi','43',REPEAT('b',32),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)),
     (2,3,'Krem','44',REPEAT('c',32),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)),
     (2,1,'Krem','42,5',REPEAT('d',32),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));`);
  const delivered=[];
  const processQueue=()=>processStockAlertMail(pool,{siteUrl,mail:{mode:'smtp'},transport:{send:async message=>delivered.push(message)}});
  assert.equal((await processQueue()).sent,0);
  await db.query('UPDATE stock_reservations SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND');
  const outcomes=await Promise.all([processQueue(),processQueue()]);
  assert.equal(outcomes.reduce((n,outcome)=>n+outcome.sent,0),1);
  assert.deepEqual(delivered.map(message=>[message.to,message.url]),[['one@example.test',siteUrl+'/urun/yayin#sku-1']]);
  assert.equal((await processQueue()).sent,0);
  const [records]=await db.execute('SELECT status,attempts,sent_at IS NOT NULL AS sent FROM stock_alerts ORDER BY id');
  assert.deepEqual(records.map(row=>[row.status,row.attempts,row.sent]),[['sent',1,1],['waiting',0,0],['waiting',0,0],['waiting',0,0]]);
  await db.query("UPDATE users SET google_subject='verified-google-user' WHERE id=2");
  assert.equal((await processQueue()).sent,1);
  assert.equal(delivered.at(-1).to,'two@example.test');
});
