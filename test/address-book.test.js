'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { addressFor, createAddress, updateAddress } = require('../src/address-book');
const { addressEditor } = require('../src/checkout-page');

const owner = 'u:7';
const places = [
  {id:'p35',parent_id:null,level:'province',name:'İzmir'},
  {id:'d1',parent_id:'p35',level:'district',name:'Konak'},
  {id:'n1',parent_id:'d1',level:'neighborhood',name:'Örnek Mahalle'},
  {id:'s12',parent_id:'n1',level:'street',name:'Test Sokak'},
  {id:'b14',parent_id:'s12',level:'door',name:'14/A'}
];

test('selected addresses store validated fields and a prefilled manual fallback',async () => {
  let saved;
  const pool = {async execute(sql, params) {
    if (sql.includes('FROM address_places')) return [places.filter(place=>params.includes(place.id))];
    if (sql.startsWith('INSERT INTO customer_addresses')) {
      const [ownerKey,label,recipient,addressText,addressHash,addressFields] = params;
      saved = {id:12,owner_key:ownerKey,label,recipient,address_text:addressText,address_hash:addressHash,address_fields:addressFields};
      return [{insertId:12}];
    }
    return [[saved].filter(row=>row.id === params[0] && row.owner_key === params[1])];
  }};
  const id = await createAddress(pool,owner,{label:' Ev ',recipient:' Deniz Kaya ',province_id:'p35',district_id:'d1',
    neighborhood_id:'n1',street_id:'s12',door_id:'b14',door_number:'999',postal_code:'35000',apartment:' 4 ',
    details:'  Zil sağda.  ',street_text:'Kabul edilmemeli',ignored:'değer'});
  const row = await addressFor(pool,owner,String(id));
  assert.equal(row.address_text,'Deniz Kaya\nÖrnek Mahalle, Test Sokak No: 14/A Daire: 4\nZil sağda.\n35000 Konak / İzmir');
  assert.deepEqual(row.values,{label:'Ev',recipient:'Deniz Kaya',manual:'0',province_id:'p35',district_id:'d1',
    neighborhood_id:'n1',street_id:'s12',door_id:'b14',door_number:'14/A',postal_code:'35000',apartment:'4',
    details:'Zil sağda.',province_text:'İzmir',district_text:'Konak',neighborhood_text:'Örnek Mahalle',street_text:'Test Sokak'});
  await assert.rejects(addressFor(pool,'u:8',String(id)),{status:404});
});

test('editing an older address preserves its street text and replaces the canonical recipient',async () => {
  let row = {id:12,owner_key:owner,label:'Ev',recipient:'Eski Alıcı',
    address_text:'Eski Alıcı\nKöydeki eski okulun yanındaki ev\nMerkez / Ankara',address_fields:null};
  const pool = {async execute(sql, params) {
    if (sql.startsWith('SELECT')) return [[row].filter(record=>record.id === params[0] && record.owner_key === params[1])];
    const [label,recipient,addressText,addressHash,addressFields,id,ownerKey] = params;
    if (row.id !== id || row.owner_key !== ownerKey) return [{affectedRows:0}];
    row = {...row,label,recipient,address_text:addressText,address_hash:addressHash,address_fields:addressFields};
    return [{affectedRows:1}];
  }};
  await assert.rejects(updateAddress(pool,'u:8','12',{}),{status:404});
  const {values} = await addressFor(pool,owner,'12');
  assert.deepEqual(values,{legacy:'1',label:'Ev',recipient:'Eski Alıcı',
    address_text:'Köydeki eski okulun yanındaki ev\nMerkez / Ankara'});
  await updateAddress(pool,owner,'12',{...values,label:'Yazlık',recipient:'Yeni Alıcı'});
  assert.equal(row.address_text,'Yeni Alıcı\nKöydeki eski okulun yanındaki ev\nMerkez / Ankara');
  assert.equal(row.address_fields,null);
});

test('address edit maps a duplicate to a field error',async () => {
  const row = {id:12,owner_key:owner,label:'Ev',recipient:'Deniz Kaya',address_fields:null,address_text:'Deniz Kaya\nÖrnek adres'};
  const pool = {async execute(sql) {
    if (sql.startsWith('SELECT')) return [[row]];
    throw Object.assign(new Error('Existing address'),{code:'ER_DUP_ENTRY'});
  }};
  await assert.rejects(updateAddress(pool,owner,'12',{label:'İş',recipient:'Deniz Kaya',address_text:'Örnek adres'}),
    error=>error.status === 409 && Boolean(error.fields?.label));
});

test('legacy address edits fit checkout’s limit after adding the recipient',async () => {
  const row = {id:12,label:'Ev',recipient:'Deniz Kaya',address_fields:null,address_text:'Deniz Kaya\nÖrnek adres'};
  let saved;
  const pool = {async execute(sql, params) {
    if (sql.startsWith('SELECT')) return [[row]];
    saved = params[2];
    return [{affectedRows:1}];
  }};
  const form = {label:'Ev',recipient:'Deniz Kaya',address_text:'a'.repeat(1989)};
  await updateAddress(pool,owner,'12',form);
  assert.equal(saved.length,2000);
  await assert.rejects(updateAddress(pool,owner,'12',{...form,address_text:form.address_text+'a'}),
    error=>error.status === 422 && Boolean(error.fields?.address_text));
  assert.equal(saved.length,2000);
});

test('the shared form opens an existing address and posts it to the account edit route',() => {
  const values = {legacy:'1',label:'Ev',recipient:'Deniz Kaya',address_text:'Örnek & Sokak'};
  const html = addressEditor({values,errors:{address_text:'Adresi kontrol edin.'}},'csrf-token','',
    {action:'/hesabim/adresler/12/duzenle',edit:true});
  assert.match(html, /<details[^>]+\bopen>/);
  assert.match(html, /action="\/hesabim\/adresler\/12\/duzenle"/);
  assert.match(html, /<label for="checkout-address_text">Açık adres<\/label>/);
  assert.match(html, /<textarea[^>]+aria-describedby="checkout-address_text-error"[^>]*>Örnek &amp; Sokak<\/textarea>/);
  assert.doesNotMatch(html, /data-location-pickers/);
});
