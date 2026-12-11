'use strict';

// DECIMAL(12,2) payment and order total capacity, in kuruş.
const maxPaymentCents = 999999999999n;

function currency(cents) {
  const whole = (cents / 100n).toLocaleString('tr-TR');
  return '₺' + whole + ',' + (cents % 100n).toString().padStart(2,'0');
}

function priceCents(value) {
  const [whole,fraction=''] = String(value).split('.');
  return BigInt(whole)*100n + BigInt(fraction.padEnd(2,'0'));
}

function decimal(cents) {
  return `${cents/100n}.${String(cents%100n).padStart(2,'0')}`;
}

module.exports = { currency, priceCents, decimal, maxPaymentCents };
