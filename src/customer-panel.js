'use strict';

const express = require('express');
const { accountFrame, overview, favoritesPanel, addressesPanel } = require('./account-panel');
const { favoriteCount, readFavorites, setFavorite } = require('./favorites');
const { AddressError, addressesFor, addressFor, createAddress, updateAddress, removeAddress } = require('./address-book');
const { addressEditor } = require('./checkout-page');

const addressNotices = new Map([['eklendi','Adresin kaydedildi.'],['duzenlendi','Adresin güncellendi.'],['kaldirildi','Adresin kaldırıldı.']]);
const addressPath = '/hesabim/adresler';
const favoritesPath = '/hesabim/favoriler';
const owner = req => 'u:' + req.user.id;

function createCustomerPanel({pool}) {
  const router = express.Router();
  const member = (req,res,next) => req.user ? next() : res.redirect(303,'/hesabim');

  router.get('/hesabim',member,async (req,res) => {
    const [numberOfFavorites,[[addressCount]],[orders]] = await Promise.all([
      favoriteCount(pool,req.user.id),
      pool.execute('SELECT COUNT(*) AS total FROM customer_addresses WHERE owner_key=?',[owner(req)]),
      pool.execute(`SELECT reference,total,currency,payment_status,fulfillment_status,UNIX_TIMESTAMP(created_at) AS created_epoch
        FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 3`,[req.user.id])
    ]);
    return accountFrame(req,res,{section:'home',title:'Hesabım',
      body:overview({user:req.user,favoriteCount:numberOfFavorites,addressCount:Number(addressCount.total),orders})});
  });

  router.get(favoritesPath,member,async (req,res) => {
    const requested = Number(req.query.sayfa ?? 1);
    const pageNumber = Number.isSafeInteger(requested) && requested >= 1 && requested <= 9999999 ? requested : 1;
    const {items,more} = await readFavorites(pool,req.user.id,pageNumber);
    if (!items.length && pageNumber > 1) return res.redirect(303,favoritesPath);
    return accountFrame(req,res,{section:'favorites',title:'Favorilerim',
      body:favoritesPanel(res,{items,more,pageNumber,removed:req.query.sonuc === 'kaldirildi'})});
  });

  router.post(favoritesPath+'/kaldir',member,async (req,res) => {
    const raw = req.body.product_id;
    if (typeof raw !== 'string' || !/^[1-9]\d{0,9}$/.test(raw) || Number(raw) > 4294967295) {
      return accountFrame(req,res,{section:'favorites',title:'Favorilerim',status:422,
        body:'<p class="account-feedback" role="alert">Ürün bilgisi geçersiz.</p><a href="/hesabim/favoriler">Favorilerime dön</a>'});
    }
    await setFavorite(pool,req.user.id,Number(raw),false);
    const target = typeof req.body.sayfa === 'string' && /^[1-9]\d{0,6}$/.test(req.body.sayfa) ? '&sayfa='+req.body.sayfa : '';
    return res.redirect(303,favoritesPath+'?sonuc=kaldirildi'+target);
  });

  async function showAddresses(req,res,{editor,editing,error,status} = {}) {
    const addresses = await addressesFor(pool,owner(req));
    return accountFrame(req,res,{section:'addresses',title:'Adreslerim',status,
      head:'<script src="/checkout-page.js?v=4" defer></script>',
      body:addressesPanel(req,res,{addresses,editor,editing,error,addressEditor,notice:addressNotices.get(req.query.sonuc)})});
  }

  const addressError = (req,res,error,options = {}) => {
    if (!(error instanceof AddressError)) throw error;
    return showAddresses(req,res,{status:error.status,error:error.message,...options});
  };
  router.get(addressPath,member,(req,res)=>showAddresses(req,res));
  router.get(addressPath+'/:id/duzenle',member,async (req,res)=>{
    try {
      const address = await addressFor(pool,owner(req),req.params.id);
      return showAddresses(req,res,{editor:{values:address.values},editing:address.id});
    } catch (error) { return addressError(req,res,error); }
  });

  async function saveAddress(req,res,editing) {
    const values = req.body;
    try {
      if (editing) await updateAddress(pool,owner(req),editing,values);
      else await createAddress(pool,owner(req),values);
      return res.redirect(303,addressPath+'?sonuc='+(editing ? 'duzenlendi' : 'eklendi'));
    } catch (error) {
      if (!(error instanceof AddressError) || error.status === 404) return addressError(req,res,error);
      let draft = values;
      if (editing) {
        try {
          const {values:previous} = await addressFor(pool,owner(req),editing);
          if (previous.legacy === '1') draft = {...values,legacy:'1'};
          else if (values.manual === '0' && ['province','district','neighborhood','street','door'].every(level=>
            (previous[level+'_id'] || '') === (values[level+'_id'] || ''))) draft = {...previous,...values};
        } catch (lookupError) { return addressError(req,res,lookupError); }
      }
      return showAddresses(req,res,{editor:{values:draft,errors:error.fields,message:error.message},editing,status:error.status});
    }
  }
  router.post(addressPath,member,(req,res)=>saveAddress(req,res));
  router.post(addressPath+'/:id/duzenle',member,(req,res)=>saveAddress(req,res,req.params.id));
  router.post(addressPath+'/kaldir',member,async (req,res)=>{
    try {
      await removeAddress(pool,owner(req),req.body.address_id);
      return res.redirect(303,addressPath+'?sonuc=kaldirildi');
    } catch (error) { return addressError(req,res,error); }
  });

  return router;
}

module.exports = { createCustomerPanel };
