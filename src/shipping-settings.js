'use strict';

const { priceCents } = require('./money');
const { transaction } = require('./cart-service');

class ShippingSettingsConflict extends Error {}

async function readShippingSettings(db, lock = false) {
  const [[settings]] = await db.execute(
    'SELECT flat_fee,free_threshold FROM shipping_settings WHERE id=1' + (lock ? ' LOCK IN SHARE MODE' : ''));
  return settings ?? {flat_fee:'0.00',free_threshold:null};
}

function shippingSettingsVersion(settings) {
  return settings.flat_fee + ':' + (settings.free_threshold ?? '');
}

function saveShippingSettings(pool, fee, threshold, version) {
  return transaction(pool,async db=>{
    await db.execute(`INSERT INTO shipping_settings(id,flat_fee,free_threshold) VALUES (1,0,NULL)
      ON DUPLICATE KEY UPDATE id=id`);
    const current = await readShippingSettings(db);
    if (version !== shippingSettingsVersion(current)) throw new ShippingSettingsConflict();
    await db.execute('UPDATE shipping_settings SET flat_fee=?,free_threshold=? WHERE id=1',[fee,threshold]);
  });
}

function quoteShipping(subtotal, settings) {
  const standardFee = priceCents(settings.flat_fee);
  const threshold = settings.free_threshold === null ? null : priceCents(settings.free_threshold);
  const remaining = threshold === null || standardFee === 0n ? null : subtotal >= threshold ? 0n : threshold - subtotal;
  const fee = remaining === 0n ? 0n : standardFee;
  return {subtotal,fee,total:subtotal+fee,remaining,threshold};
}

module.exports = { readShippingSettings, saveShippingSettings, shippingSettingsVersion, ShippingSettingsConflict, quoteShipping };
