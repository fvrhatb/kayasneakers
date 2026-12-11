'use strict';

const { normalizedEmail } = require('./auth-password');
const { CartError } = require('./cart-service');

const addressFields = [
  {name:'name',label:'Ad soyad',billingLabel:'Ad soyad veya firma unvanı',limit:120,autocomplete:'name',full:true,required:true},
  {name:'city',label:'İl / şehir',limit:80,autocomplete:'address-level1',required:true},
  {name:'district',label:'İlçe',limit:80,autocomplete:'address-level2',required:true},
  {name:'postal_code',label:'Posta kodu',limit:16,autocomplete:'postal-code'},
  {name:'address',label:'Açık adres',limit:1450,autocomplete:'street-address',full:true,required:true,multiline:true}
];

class CheckoutFieldsError extends CartError {
  constructor(fields) {
    super('İşaretli alanları kontrol edin.',422);
    this.fields = fields;
  }
}

function structuredAddress(form, prefix, errors) {
  const address = {};
  for (const field of addressFields) {
    const key = prefix + '_' + field.name;
    const raw = form[key];
    const value = typeof raw === 'string' ? raw.trim() : '';
    const invalid = field.multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
    if ((raw != null && typeof raw !== 'string') || value.length > field.limit ||
        (field.required && !value) || invalid.test(value)) {
      const label = (prefix === 'billing' && field.billingLabel) || field.label;
      errors[key] = field.required ? `${label} alanını kontrol edin.` : `Geçerli bir ${label.toLocaleLowerCase('tr')} girin.`;
    }
    address[field.name] = value.replace(/\r\n?/g,'\n');
  }
  return [address.name,address.address,[address.postal_code,`${address.district} / ${address.city}`].filter(Boolean).join(' ')].join('\n');
}

function legacyAddress(form, prefix, errors) {
  const field = prefix + '_address';
  const value = typeof form[field] === 'string' ? form[field].trim() : '';
  if (!value || value.length > 2000) errors[field] = 'Açık adresi kontrol edin.';
  return value;
}

function checkoutContact(form) {
  const errors = {};
  const email = normalizedEmail(form.email);
  if (!email) errors.email = 'Geçerli bir e-posta adresi girin.';
  const address = form.address_format === 'structured' ? structuredAddress : legacyAddress;
  const shippingAddress = address(form,'shipping',errors);
  const billingAddress = form.same_billing === '1' ? shippingAddress : address(form,'billing',errors);
  if (Object.keys(errors).length) throw new CheckoutFieldsError(errors);
  return {email,shippingAddress,billingAddress};
}

module.exports = { addressFields, checkoutContact };
