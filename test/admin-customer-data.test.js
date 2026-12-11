'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('müşteri araması özel işaretleri düz metin olarak eşleştirir ve sayfalama sınırını uygular',async()=>{
  const {customerFilters,customerDetailPages,readAdminCustomers}=require('../src/admin-customer-data');
  const filters=customerFilters({q:'  Kaya!%_  ',sayfa:'2'});
  assert.deepEqual(filters,{q:'Kaya!%_',page:2});
  assert.deepEqual(customerFilters({q:['x'],sayfa:'-1'}),{q:'',page:1});
  assert.deepEqual(customerDetailPages({siparis:'3',iade:['2'],notlar:'10001'}),{orders:3,returns:1,notes:1});
  const results=Array.from({length:21},(_,index)=>({id:40-index,name:'Kaya'}));
  const pool={async execute(sql,parameters) {
    assert.match(sql,/WHERE u\.role='customer'/);
    assert.match(sql,/u\.name LIKE \? ESCAPE '!'[\s\S]+u\.email.*LIKE \? ESCAPE '!'/);
    assert.match(sql,/ORDER BY u\.id DESC LIMIT 21 OFFSET 20/);
    assert.deepEqual(parameters,['%Kaya!!!%!_%','%Kaya!!!%!_%']);
    return [results];
  }};
  assert.deepEqual(await readAdminCustomers(pool,filters),{rows:results.slice(0,20),more:true});
});

test('müşteri ayrıntısında sipariş, talep ve notlar aynı müşteri kimliğiyle sınırlanır',async()=>{
  const {readAdminCustomer}=require('../src/admin-customer-data');
  const customer={id:42,name:'Kaya',email:'kaya@example.test',created_epoch:1760000000,email_verified:1};
  const pool={async execute(sql,parameters) {
    assert.deepEqual(parameters,[42]);
    if (sql.includes('FROM users u')) {
      assert.match(sql,/u\.id=\? AND u\.role='customer'/);
      return [[customer]];
    }
    if (sql.includes('FROM return_requests')) {
      assert.match(sql,/JOIN order_items i ON i\.id=r\.order_item_id\s+JOIN orders o ON o\.id=i\.order_id\s+WHERE o\.user_id=\?/);
      assert.match(sql,/ORDER BY r\.id DESC LIMIT 11 OFFSET 10/);
      return [[{id:5}]];
    }
    if (sql.includes('FROM customer_notes')) {
      assert.match(sql,/WHERE n\.customer_id=\?/);
      return [[{body:'İç not'}]];
    }
    assert.match(sql,/FROM orders o WHERE o\.user_id=\?/);
    return [[{reference:'S1'}]];
  }};
  assert.deepEqual(await readAdminCustomer(pool,42,{orders:1,returns:2,notes:1}),{
    customer,orders:[{reference:'S1'}],returns:[{id:5}],notes:[{body:'İç not'}],more:{orders:false,returns:false,notes:false}
  });
});

test('iç not yazımı işlem sırasında iki rolü doğrular ve aynı istekle önceki notu değiştirmez',async()=>{
  const {addCustomerNote}=require('../src/admin-customer-data');
  const request={customerId:42,actorId:7,note:'İç not',requestKey:'b'.repeat(32)};
  const rows=[{id:7,role:'customer'},{id:42,role:'customer'}];
  const steps=[];
  let stored;
  const connection={
    async query() {},
    async beginTransaction() { steps.push('begin'); },
    async commit() { steps.push('commit'); },
    async rollback() { steps.push('rollback'); },
    release() { steps.push('release'); },
    async execute(sql,parameters) {
      if (sql.startsWith('SELECT id,role')) {
        assert.match(sql,/WHERE id IN \(\?,\?\) ORDER BY id FOR UPDATE/);
        assert.deepEqual(parameters,[42,7]);
        steps.push('lock');
        return [rows];
      }
      if (sql.startsWith('SELECT author_id,body')) {
        assert.deepEqual(parameters,[42,request.requestKey]);
        steps.push('read');
        return [stored ? [stored] : []];
      }
      assert.match(sql,/INSERT INTO customer_notes\(customer_id,author_id,body,request_key\)/);
      assert.deepEqual(parameters,[42,7,request.note,request.requestKey]);
      steps.push('write');
      stored={author_id:7,body:request.note};
      return [{affectedRows:1}];
    }
  };
  const pool={async getConnection() { return connection; }};
  assert.equal(await addCustomerNote(pool,request),'missing');
  assert.deepEqual(steps.splice(0),['begin','lock','commit','release']);
  rows[0].role='owner';
  assert.equal(await addCustomerNote(pool,request),'saved');
  assert.deepEqual(steps.splice(0),['begin','lock','read','write','commit','release']);
  assert.equal(await addCustomerNote(pool,request),'saved');
  assert.equal(await addCustomerNote(pool,{...request,note:'Başka içerik'}),'conflict');
});
