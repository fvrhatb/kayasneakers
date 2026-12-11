'use strict';

const { createHash } = require('node:crypto');
const { normalizedEmail } = require('./auth-password');
const { CartError } = require('./cart-service');

const levels = ['province','district','neighborhood','street','door'];
const manualLevels = levels.slice(0,-1);
const prefixes = ['p','d','n','s','b'];
const names = ['İl','İlçe','Mahalle veya köy','Cadde veya sokak','Kapı numarası'];
const checkoutAddressLimit = 2000;

class AddressError extends CartError {
  constructor(message, fields = {}, status = 422) {
    super(message,status);
    this.fields = fields;
  }
}

function isPlaceId(value, prefix) {
  return typeof value === 'string' && value.startsWith(prefix) && /^[pdnsb][0-9][a-z0-9-]{0,62}$/.test(value);
}

function addressId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 4294967295 ? Number(value) : null;
}

async function addressOptions(pool, level, parent) {
  const step = levels.indexOf(level);
  if (step < 0 || (step === 0 ? parent !== undefined : !isPlaceId(parent,prefixes[step-1]))) {
    throw new AddressError('Adres seçimini yenileyip tekrar deneyin.');
  }
  const [rows] = step === 0
    ? await pool.execute("SELECT id,name FROM address_places WHERE level='province' AND parent_id IS NULL ORDER BY name,id")
    : await pool.execute('SELECT id,name FROM address_places WHERE parent_id=? AND level=? ORDER BY name,id',[parent,level]);
  return rows;
}

async function addressesFor(pool, owner) {
  if (!owner) return [];
  const [rows] = await pool.execute('SELECT id,label,recipient,address_text FROM customer_addresses WHERE owner_key=? ORDER BY id DESC',[owner]);
  return rows;
}

async function addressFor(pool, owner, value) {
  const id = addressId(value);
  if (!owner || !id) throw new AddressError('Kayıtlı adres bulunamadı.',{},404);
  const [[row]] = await pool.execute(
    'SELECT id,label,recipient,address_text,address_fields FROM customer_addresses WHERE id=? AND owner_key=?',[id,owner]
  );
  if (!row) throw new AddressError('Kayıtlı adres bulunamadı.',{},404);

  const {address_fields: stored, ...address} = row;
  let fields = typeof stored === 'string' ? JSON.parse(stored) : stored;
  if (!fields) {
    const [first, ...rest] = row.address_text.split(/\r\n|\r|\n/);
    fields = {legacy:'1',address_text:first === row.recipient && rest.length ? rest.join('\n') : row.address_text};
  }
  return {...address,values:{...fields,label:row.label,recipient:row.recipient}};
}

function input(form, field, label, limit, errors, {required = false, multiline = false} = {}) {
  const raw = form[field];
  const value = typeof raw === 'string' ? raw.trim().normalize('NFC') : '';
  const invalid = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
  if ((raw != null && typeof raw !== 'string') || (required && !value) || value.length > limit || invalid.test(value)) {
    errors[field] = `${label} alanını kontrol edin.`;
  }
  return value.replace(/\r\n?/g,'\n');
}

async function placeNames(pool, form, errors, manual) {
  if (manual) {
    return manualLevels.map((level,index)=>input(form,level+'_text',names[index],180,errors,{required:true}));
  }

  const ids = levels.map(level=>form[level+'_id']);
  for (const [index,value] of ids.entries()) {
    if (index === 4 && (value === '' || value === undefined)) continue;
    if (!isPlaceId(value,prefixes[index])) errors[levels[index]+'_id'] = `${names[index]} seçin.`;
  }
  if (Object.keys(errors).length) return [];

  const chosen = ids.filter(Boolean);
  const [rows] = await pool.execute(
    `SELECT id,parent_id,level,name FROM address_places WHERE id IN (${chosen.map(()=>'?').join(',')})`,chosen
  );
  const found = new Map(rows.map(row=>[row.id,row]));
  return chosen.map((id,index)=>{
    const parent = index ? chosen[index-1] : null;
    const row = found.get(id);
    if (!row || row.level !== levels[index] || row.parent_id !== parent) {
      errors[levels[index]+'_id'] = `${names[index]} seçimini kontrol edin.`;
      return '';
    }
    return row.name;
  });
}

async function addressData(pool, form, previous) {
  const errors = {};
  const label = input(form,'label','Adres başlığı',60,errors,{required:true});
  const recipient = input(form,'recipient','Ad soyad',120,errors,{required:true});
  if (previous?.legacy === '1') {
    const fullAddress = input(form,'address_text','Açık adres',checkoutAddressLimit,errors,{required:true,multiline:true});
    const address = fullAddress.startsWith(recipient+'\n') ? fullAddress : `${recipient}\n${fullAddress}`;
    if (address.length > checkoutAddressLimit) errors.address_text = 'Alıcı adıyla birlikte açık adres en fazla 2000 karakter olabilir.';
    if (Object.keys(errors).length) throw new AddressError('İşaretli adres alanlarını kontrol edin.',errors);
    return {label,recipient,address,fields:null};
  }

  const manual = form.manual === '1' || form.manual === 'fallback';
  const hasDoorSelection = !manual && Boolean(form.door_id);
  const door = hasDoorSelection ? '' : input(form,'door_number','Kapı numarası',30,errors,{required:true});
  const apartment = input(form,'apartment','Daire',30,errors);
  const postal = input(form,'postal_code','Posta kodu',5,errors);
  if (postal && !/^\d{5}$/.test(postal)) errors.postal_code = 'Posta kodu beş rakam olmalı.';
  const details = input(form,'details','Adres tarifi',500,errors,{multiline:true});
  const places = await placeNames(pool,form,errors,manual);
  if (Object.keys(errors).length) throw new AddressError('İşaretli adres alanlarını kontrol edin.',errors);
  const [province,district,neighborhood,street,doorName] = places;
  const doorNumber = doorName || door;
  const address = [
    recipient,
    `${neighborhood}, ${street} No: ${doorNumber}${apartment ? ' Daire: '+apartment : ''}`,
    details,
    `${postal ? postal+' ' : ''}${district} / ${province}`
  ].filter(Boolean).join('\n');
  const fields = {manual:manual ? '1' : '0',door_number:doorNumber,apartment,postal_code:postal,details};
  for (const [index,level] of manualLevels.entries()) fields[level+'_text'] = places[index];

  const keepSelections = form.manual === 'fallback' && previous?.manual === '0' &&
    doorNumber === previous.door_number && manualLevels.every(level=>fields[level+'_text'] === previous[level+'_text']);
  if (!manual || keepSelections) {
    const selection = keepSelections ? previous : form;
    fields.manual = '0';
    for (const level of levels) {
      const id = selection[level+'_id'];
      if (id) fields[level+'_id'] = id;
    }
  }
  return {label,recipient,address,fields:JSON.stringify(fields)};
}

function addressFingerprint(label, address) {
  return createHash('sha256').update(JSON.stringify([label,address])).digest('hex');
}

async function createAddress(pool, owner, form) {
  if (!owner) throw new AddressError('Adres kaydetmek için sepeti yeniden açın.',{},409);
  const {label,recipient,address,fields} = await addressData(pool,form);
  const [result] = await pool.execute(`INSERT INTO customer_addresses(owner_key,label,recipient,address_text,address_hash,address_fields)
    VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id),
      address_fields=COALESCE(customer_addresses.address_fields,VALUES(address_fields))`,
  [owner,label,recipient,address,addressFingerprint(label,address),fields]);
  return result.insertId;
}

async function updateAddress(pool, owner, value, form) {
  const {id,values} = await addressFor(pool,owner,value);
  const {label,recipient,address,fields} = await addressData(pool,form,values);
  try {
    const [result] = await pool.execute(`UPDATE customer_addresses SET label=?,recipient=?,address_text=?,address_hash=?,address_fields=?
      WHERE id=? AND owner_key=?`,[label,recipient,address,addressFingerprint(label,address),fields,id,owner]);
    if (!result.affectedRows) throw new AddressError('Kayıtlı adres bulunamadı.',{},404);
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    throw new AddressError('Bu adres zaten kayıtlı.',{label:'Bu başlık ve adres zaten kayıtlı.'},409);
  }
  return id;
}

async function removeAddress(pool, owner, value) {
  const id = addressId(value);
  if (!owner || !id) throw new AddressError('Kayıtlı adres bulunamadı.',{},404);
  const [removed] = await pool.execute('DELETE FROM customer_addresses WHERE id=? AND owner_key=?',[id,owner]);
  if (!removed.affectedRows) throw new AddressError('Kayıtlı adres bulunamadı.',{},404);
}

async function savedCheckoutContact(pool, owner, form) {
  const errors = {};
  const email = normalizedEmail(form.email);
  const same = form.same_billing === '1';
  const shippingId = addressId(form.shipping_address_id);
  const billingId = same ? shippingId : addressId(form.billing_address_id);
  if (!email) errors.email = 'Geçerli bir e-posta adresi girin.';
  const ids = [...new Set([shippingId,billingId].filter(Boolean))];
  const [rows] = owner && ids.length ? await pool.execute(
    `SELECT id,address_text FROM customer_addresses WHERE owner_key=? AND id IN (${ids.map(()=>'?').join(',')})`,[owner,...ids]) : [[]];
  const saved = new Map(rows.map(row=>[Number(row.id),row.address_text]));
  if (!saved.has(shippingId)) errors.shipping_address_id = 'Kayıtlı bir teslimat adresi seçin.';
  if (!same && !saved.has(billingId)) errors.billing_address_id = 'Kayıtlı bir fatura adresi seçin.';
  if (Object.keys(errors).length) throw new AddressError('İşaretli alanları kontrol edin.',errors);
  return {email,shippingAddress:saved.get(shippingId),billingAddress:saved.get(billingId)};
}

module.exports = { AddressError, addressOptions, addressId, addressFor, addressesFor, createAddress, updateAddress, removeAddress, savedCheckoutContact };
