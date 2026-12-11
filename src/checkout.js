'use strict';

const express = require('express');
const { page, escapeHtml: e } = require('./view');
const { guestIdentity, currency, priceCents, checkoutLoginPath } = require('./cart');
const { readCart, CartError } = require('./cart-service');
const { quoteCart } = require('./coupon-service');
const { startPayment } = require('./payment-service');
const { checkoutContact } = require('./checkout-address');
const { checkoutPage } = require('./checkout-page');
const { paymentStatusPage } = require('./payment-status-page');
const { accountFrame } = require('./account-panel');
const { ordersPage, orderDetailPage } = require('./account-orders');
const { createAdminOrders } = require('./admin-orders');
const { createAdminPaymentReviews,canApproveLocalTest } = require('./admin-payment-reviews');
const { AddressError, addressOptions, addressId, addressesFor, createAddress, removeAddress, savedCheckoutContact } = require('./address-book');
const { pageNumber } = require('./catalog-data');
const { fulfillmentLabels } = require('./order-shipping');
const { ReturnError, openReturn } = require('./return-service');
const { orderReturns } = require('./returns');
const { memberOrdersPath, memberOrderLocation, rememberOrder } = require('./order-login');
const { hasManagementAccess } = require('./roles');

const paymentLabels = {pending:'Onay bekliyor', paid:'Ödendi', failed:'Reddedildi', cancelled:'İptal edildi', review:'İncelemede', refunded:'İade edildi'};
const dateTime = new Intl.DateTimeFormat('tr-TR', {dateStyle:'medium', timeStyle:'short', timeZone:'Europe/Istanbul'});
const statusPath = reference => '/odeme/durum/' + encodeURIComponent(reference);
const link = (path, label) => `<a href="${e(path)}">${e(label)}</a>`;
const amount = (value, code) => code === 'TRY' ? currency(priceCents(value)) : `${e(value)} ${e(code)}`;
const orderSelect = `SELECT orders.*, UNIX_TIMESTAMP(created_at) AS created_epoch,
  UNIX_TIMESTAMP(shipped_at) AS shipped_epoch, UNIX_TIMESTAMP(delivered_at) AS delivered_epoch FROM orders`;
const itemFields = 'i.product_name,i.color,i.size_label,i.unit_price,i.quantity';
const itemPhoto = `COALESCE((SELECT pi.image_url FROM product_images pi WHERE pi.product_id=p.id AND pi.color=i.color
  ORDER BY pi.sort_order,pi.id LIMIT 1),p.image_url) AS image_url`;
const customerItemsSource = `FROM order_items i LEFT JOIN variants v ON v.id=i.variant_id AND v.color=i.color
  LEFT JOIN products p ON p.id=v.product_id AND p.status='published'`;
const accountOrdersStyle = '<link rel="stylesheet" href="/account-orders.css?v=1">';

function shipmentDetails(order) {
  const timestamp = (label, epoch) => epoch == null ? '' :
    `<dt>${label}</dt><dd>${e(dateTime.format(new Date(Number(epoch)*1000)))}</dd>`;
  return `<section class="panel"><h2>Kargo takibi</h2><p><strong>${e(fulfillmentLabels[order.fulfillment_status])}</strong></p>
    ${order.tracking_code ? `<dl class="shipping-details"><dt>Kargo firması</dt><dd>${e(order.shipping_carrier)}</dd>
      <dt>Takip kodu</dt><dd>${e(order.tracking_code)}</dd>${timestamp('Kargoya verildiği tarih',order.shipped_epoch)}
      ${timestamp('Teslim tarihi',order.delivered_epoch)}</dl>` :
      '<p>Bu sipariş için kargo takip bilgisi henüz girilmedi.</p>'}</section>`;
}

function render(req, res, title, body, status = 200) {
  return res.status(status).set('Cache-Control','private, no-store').send(page({
    title, noindex:true, user:req.user, head:'<link rel="stylesheet" href="/checkout.css">',
    body:`<section class="wrap ks-admin checkout"><h1>${e(title)}</h1>${body}</section>`
  }));
}

function continuation(url, reference) {
  // Only the local test gateway is implemented. A future hosted provider must
  // validate its own configured checkout origin before enabling redirects.
  if (url !== statusPath(reference)) throw new Error('Ödeme bağlantısı geçersiz.');
  return url;
}

function createCheckout({pool, config, gateway}) {
  const router = express.Router();
  const owner = (req,res) => req.user ? 'u:' + req.user.id : guestIdentity(req,res,config);
  const missing = (req,res) => render(req,res,'Kayıt bulunamadı',link('/sepet','Sepetime dön'),404);
  const member = (req,res,next) => req.user ? next() : res.redirect(303,'/hesabim');
  const checkoutMember = (req,res,next) => req.user ? next() : res.redirect(303,checkoutLoginPath);
  async function attemptFor(key, reference) {
    if (!key || !/^[a-f0-9]{32}$/.test(reference)) return null;
    const [[attempt]] = await pool.execute(`SELECT a.*, DATE_FORMAT(a.reserved_until,'%Y-%m-%dT%H:%i:%s.%fZ') AS expires_at,
      a.reserved_until>UTC_TIMESTAMP(6) AS within_hold FROM payment_attempts a WHERE a.owner_key=? AND a.reference=?`,[key,reference]);
    return attempt;
  }

  async function orderForAttempt(attempt) {
    if (!attempt?.order_id) return null;
    const [[order]] = await pool.execute(orderSelect + ' WHERE id=?',[attempt.order_id]);
    return order;
  }

  function paymentItems(reference) {
    return pool.execute(`SELECT ${itemFields},i.variant_id,i.discount,p.status,${itemPhoto} FROM payment_items i
      LEFT JOIN products p ON p.id=i.product_id AND p.status='published' WHERE i.reference=? ORDER BY i.variant_id`,[reference]);
  }

  function returnOptions(req,res,action,error) {
    return {action,token:res.locals.csrfToken,draft:error instanceof ReturnError ? req.body : undefined,
      saved:req.query.iade === 'kaydedildi'};
  }

  async function requestReturn(req,res,reference,path,identity,showError) {
    try {
      await openReturn(pool,reference,identity,req.body || {});
      return res.redirect(303,path+'?iade=kaydedildi#iadeler');
    } catch (error) {
      if (!(error instanceof ReturnError)) throw error;
      if (error.status === 404) return missing(req,res);
      return showError(req,res,error);
    }
  }

  async function checkout(req,res,error,addressEditor = null) {
    const key = owner(req,res);
    const [cart,[recent],addresses] = await Promise.all([readCart(pool,key),pool.execute(`SELECT reference,total,shipping_fee,discount,coupon_code,coupon_mode,currency,status,
      DATE_FORMAT(reserved_until,'%Y-%m-%dT%H:%i:%s.%fZ') AS expires_at FROM payment_attempts
      WHERE owner_key=? ORDER BY created_at DESC,reference DESC LIMIT 10`,[key]),addressesFor(pool,key)]);
    const pending = recent.find(a => a.status === 'pending' && a.expires_at === cart.expiresAt);
    const [pendingItems] = pending ? await paymentItems(pending.reference) : [[]];
    const quote = cart.items.length && !pending ? await quoteCart(pool,cart.items,cart.couponId,{userId:req.user.id}) : null;
    const selected = addressId(req.query.adres);
    const selectedAddressId = selected && addresses.some(address=>Number(address.id)===selected) ? String(selected) : undefined;
    return checkoutPage({req,res,siteUrl:config.siteUrl,cart,recent,pending,error,gateway,paymentLabels,amount,statusPath,
      addresses,addressEditor,selectedAddressId,quote,pendingItems});
  }
  router.get('/odeme',checkoutMember,(req,res) => checkout(req,res));
  router.get('/odeme/adres-verisi',async (req,res) => {
    res.set('Cache-Control','private, no-store');
    try {
      const items = await addressOptions(pool,req.query.level,req.query.parent);
      return res.json({items});
    } catch (error) {
      if (!(error instanceof AddressError)) throw error;
      return res.status(error.status).json({error:error.message});
    }
  });
  router.post('/odeme/adresler',checkoutMember,async (req,res) => {
    const values = req.body || {};
    try {
      const id = await createAddress(pool,owner(req,res),values);
      return res.redirect(303,'/odeme?adres='+id+'#teslimat-adresleri');
    } catch (error) {
      if (!(error instanceof AddressError)) throw error;
      return checkout(req,res,error,{values,errors:error.fields,message:error.message});
    }
  });
  router.post('/odeme/adresler/kaldir',checkoutMember,async (req,res) => {
    try {
      await removeAddress(pool,owner(req,res),req.body?.address_id);
      return res.redirect(303,'/odeme#teslimat-adresleri');
    } catch (error) {
      if (!(error instanceof AddressError)) throw error;
      return checkout(req,res,error);
    }
  });

  async function sendToGateway(req,res,attempt) {
    const statusUrl = statusPath(attempt.reference);
    if (attempt.status !== 'pending') return res.redirect(303,statusUrl);
    try {
      const session = await gateway.createCheckout({attempt,req});
      return res.redirect(303,continuation(session.url,attempt.reference));
    } catch {
      return render(req,res,'Ödeme ekranı açılamadı',`<p>Ödeme kaydınız saklandı. Durumunu kontrol edip aynı ödemeyi yeniden açabilirsiniz.</p>
        ${link(statusUrl,'Ödeme durumunu gör')}`,503);
    }
  }
  router.post('/odeme',checkoutMember,async (req,res) => {
    if (!gateway) return checkout(req,res,new CartError('Ödeme sağlayıcısı henüz etkin değil.',503));
    const key = owner(req,res);
    try {
      const form = req.body || {};
      const contact = form.address_format === 'saved' ? await savedCheckoutContact(pool,key,form) : checkoutContact(form);
      if (form.currency !== 'TRY') throw new CartError('Para birimi değişti. Güncel toplamı kontrol edin.',409);
      const attempt = await startPayment(pool,key,{...contact,
        expectedTotal:form.expected_total,expectedDiscount:form.expected_discount,
        expectedCouponCode:form.expected_coupon_code,expectedCouponMode:form.expected_coupon_mode,
        expectedAllocation:form.expected_allocation,expiresAt:form.expires_at});
      return sendToGateway(req,res,attempt);
    } catch (error) {
      if (!(error instanceof CartError)) throw error;
      return checkout(req,res,error);
    }
  });

  async function showStatus(req,res,error) {
    const key = owner(req,res);
    const attempt = await attemptFor(key,req.params.reference);
    if (!attempt && !req.user && req.query.giris==='1' && memberOrderLocation(req.originalUrl)) {
      rememberOrder(req,res,config.production);
      return res.redirect(303,'/hesabim');
    }
    if (!attempt) return missing(req,res);
    const here = statusPath(attempt.reference);
    const order = await orderForAttempt(attempt);
    const itemsQuery = order ? pool.execute(`SELECT ${itemFields},i.discount,${itemPhoto}
      ${customerItemsSource} WHERE i.order_id=? ORDER BY i.id`,[order.id])
      : paymentItems(attempt.reference);
    const [[items],returns] = await Promise.all([itemsQuery,order ? orderReturns(pool,order,returnOptions(req,res,here+'/iade',error)) : '']);
    const testPayment = gateway?.mode === 'local-test';
    const canResume = Boolean(req.user && attempt.status === 'pending' && attempt.within_hold && gateway && !testPayment);
    const localApprovalPath = hasManagementAccess(req.user?.role) && testPayment && attempt.status==='pending' && canApproveLocalTest(config,gateway,req)
      ? '/yonetim/odeme-incelemeleri/'+encodeURIComponent(attempt.reference)+'?durum=pending' : '';
    return paymentStatusPage({req,res,attempt,order,items,here,canResume,testPayment,amount,returns,error,
      localApprovalPath,shipment:order ? shipmentDetails(order) : ''});
  }
  router.get('/odeme/durum/:reference',(req,res) => showStatus(req,res));
  router.post('/odeme/durum/:reference/iade',async (req,res) => {
    const key = owner(req,res);
    const a = await attemptFor(key,req.params.reference);
    const order = await orderForAttempt(a);
    if (!order) return missing(req,res);
    const identity = {userId:req.user?.id ?? null,guestKey:req.user ? null : key};
    return requestReturn(req,res,order.reference,statusPath(a.reference),identity,showStatus);
  });
  router.post('/odeme/durum/:reference/devam',checkoutMember,async (req,res) => {
    const key = owner(req,res);
    const a = await attemptFor(key,req.params.reference);
    if (!a) return missing(req,res);
    if (a.status !== 'pending' || !gateway) return res.redirect(303,statusPath(a.reference));
    try {
      const attempt = await startPayment(pool,key,{email:a.customer_email,shippingAddress:a.shipping_address,billingAddress:a.billing_address,
        expectedTotal:a.total,expectedDiscount:a.discount,expectedCouponCode:a.coupon_code ?? '',expiresAt:a.expires_at});
      return sendToGateway(req,res,attempt);
    } catch (error) {
      if (!(error instanceof CartError)) throw error;
      return showStatus(req,res,error);
    }
  });

  router.get(memberOrdersPath,member,async (req,res)=>{
    const no = pageNumber(req.query.sayfa);
    const [orders] = await pool.execute(`SELECT o.reference,o.total,o.currency,o.payment_status,o.fulfillment_status,
      o.shipping_carrier,o.tracking_code,UNIX_TIMESTAMP(o.created_at) AS created_epoch,i.product_name,${itemPhoto},
      (SELECT SUM(q.quantity) FROM order_items q WHERE q.order_id=o.id) AS total_quantity
      FROM orders o LEFT JOIN order_items i ON i.id=(SELECT ri.id FROM order_items ri WHERE ri.order_id=o.id ORDER BY ri.id LIMIT 1)
      LEFT JOIN variants v ON v.id=i.variant_id AND v.color=i.color
      LEFT JOIN products p ON p.id=v.product_id AND p.status='published'
      WHERE o.user_id=? ORDER BY o.id DESC LIMIT 31 OFFSET ${(no-1)*30}`,[req.user.id]);
    if (no>1 && !orders.length) return missing(req,res);
    return accountFrame(req,res,{section:'orders',title:'Siparişlerim',head:accountOrdersStyle,
      body:ordersPage(orders.slice(0,30),no,orders.length>30)});
  });
  async function memberDetail(req,res,error) {
    const [[order]] = await pool.execute(orderSelect+' WHERE reference=? AND user_id=?',[req.params.reference,req.user.id]);
    if (!order) return missing(req,res);
    const location = memberOrderLocation(req.originalUrl);
    if (location && location !== req.originalUrl) return res.redirect(303,location);
    const path = memberOrdersPath+'/'+encodeURIComponent(order.reference);
    const settings = returnOptions(req,res,path+'/iade',error);
    const [[items],returns] = await Promise.all([
      pool.execute(`SELECT ${itemFields},i.discount,i.unit_price*i.quantity AS line_total,${itemPhoto}
        ${customerItemsSource} WHERE i.order_id=? ORDER BY i.id`,[order.id]),
      orderReturns(pool,order,{...settings,account:true,errorMessage:error?.message})
    ]);
    return accountFrame(req,res,{section:'orders',title:'Sipariş ayrıntısı',status:error?.status,
      head:accountOrdersStyle+'<link rel="stylesheet" href="/account-order-returns.css?v=1">',body:orderDetailPage(order,items,returns)});
  }
  router.get(memberOrdersPath+'/:reference',(req,res)=>{
    if (req.user) return memberDetail(req,res);
    rememberOrder(req,res,config.production);
    return res.redirect(303,'/hesabim');
  });
  router.post(memberOrdersPath+'/:reference/iade',member,(req,res)=>{
    const reference = req.params.reference;
    return requestReturn(req,res,reference,memberOrdersPath+'/'+encodeURIComponent(reference),{userId:req.user.id,guestKey:null},memberDetail);
  });
  createAdminOrders(router,pool);
  createAdminPaymentReviews(router,pool,{config,gateway});
  return router;
}

module.exports = { createCheckout };
