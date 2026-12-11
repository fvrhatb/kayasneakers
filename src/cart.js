'use strict';
const express = require('express');
const { createHash, randomBytes } = require('node:crypto');
const { CartError, HOLD_MINUTES, readCart, changeItem, reserveCart, cancelReservation } = require('./cart-service');
const { quoteCart, changeCartCoupon } = require('./coupon-service');
const { page, escapeHtml: e, icon } = require('./view');
const { currency,priceCents } = require('./money');
const { discountLabel,lineDiscountLabel } = require('./discount-view');
const cartTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const checkoutLoginPath = '/hesabim?devam=odeme';

function guestIdentity(req, res, config, create=false) {
  const name = (config.production ? '__Host-' : '') + 'kaya-cart';
  const tokens = (req.get('Cookie') || '').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
  let token = tokens.length === 1 ? tokens[0].slice(name.length+1) : '';
  if (!/^[0-9a-f]{64}$/.test(token)) {
    if (!create) return null;
    token = randomBytes(32).toString('hex');
    res.cookie(name,token,{httpOnly:true,secure:config.production,sameSite:'lax',path:'/',maxAge:30*86400000});
  }
  return 'g:'+createHash('sha256').update(token).digest('hex');
}

function cartLine(item, csrf, reserved, cents, discount=0n, couponMode, freeQuantity=0) {
  const published = item.status === 'published';
  const available = published ? Number(item.stock) : 0;
  const productUrl = '/urun/' + encodeURIComponent(item.slug);
  const variant = `<input type="hidden" name="variant_id" value="${e(item.variant_id)}">`;
  const fieldId = 'cart-qty-' + item.variant_id;
  const warning = !published ? 'Bu ürün şu anda satışta değil.' :
    available === 0 ? 'Bu renk ve numara tükendi.' :
      available < item.quantity ? `Stokta ${available} çift kaldı. Adedi düşürün.` : '';
  const gross = cents * BigInt(item.quantity);
  const price = currency(gross);
  const free = freeQuantity > 0 && discount > 0n;
  const lineDiscount = free ? `<p class="cart-line-coupon cart-line-free"><span class="cart-free-label">${icon('check')} ${freeQuantity} çift ücretsiz</span>
    <span>−${currency(discount)}</span></p>` :
    discount > 0n ? `<p class="cart-line-coupon">${lineDiscountLabel(couponMode)} <span>−${currency(discount)}</span></p>` : '';
  const thumbnail = item.image_url && published ? `<img src="${e(item.image_url)}" alt="" width="112" height="104" loading="lazy">` : icon('bag');
  return `<li class="cart-line">
    <div class="cart-line-photo">${thumbnail}</div>
    <div class="cart-line-info">
      <p class="cart-line-brand">${e(item.brand_name)}</p>
      <h3>${published ? `<a href="${e(productUrl)}">${e(item.name)}</a>` : e(item.name)}</h3>
      <dl class="cart-line-variant"><div><dt>Renk</dt><dd>${e(item.color)}</dd></div><div><dt>Numara</dt><dd>${e(item.size_label)}</dd></div></dl>
      ${lineDiscount}
      ${warning ? `<p class="cart-line-warning">${e(warning)}</p>` : ''}
    </div>
    <div class="cart-line-price">${free ? `<span class="shop-visually-hidden">İndirim öncesi</span><s class="cart-line-original">${price}</s>
      <span class="shop-visually-hidden">İndirimli tutar</span><strong>${currency(gross-discount)}</strong>` : `<strong>${price}</strong>`}
      ${item.quantity > 1 ? `<small>${currency(cents)} / çift</small>` : ''}</div>
    <div class="cart-actions">
      ${reserved || !available ? `<span class="cart-line-quantity">${e(item.quantity)} çift</span>` : `
      <form class="cart-quantity" method="post" action="/sepet/guncelle" data-cart-quantity>${csrf}${variant}
        <label for="${fieldId}" class="shop-visually-hidden">${e(item.name)} adedi</label>
        <span class="cart-stepper">
          <button type="button" data-step="-1" aria-label="Adedi azalt" hidden>${icon('minus')}</button>
          <input id="${fieldId}" type="number" inputmode="numeric" min="1" max="${available}" step="1" name="quantity" required value="${e(item.quantity)}">
          <button type="button" data-step="1" aria-label="Adedi artır" hidden>${icon('plus')}</button>
        </span>
        <button class="cart-update" type="submit">Güncelle</button>
      </form>`}
      ${reserved ? '' : `<form class="cart-remove" method="post" action="/sepet/kaldir">${csrf}${variant}
        <button type="submit">${icon('trash')} Kaldır</button></form>`}
    </div>
  </li>`;
}

function campaignNotice(progress,reserved) {
  if (!progress) return '';
  const {campaignId,buyQuantity,payQuantity,remainingQuantity,remainingSubtotal,applied} = progress;
  const quantityHint = reserved ? `Kampanyaya ${remainingQuantity} uygun çift kaldı.` : `${remainingQuantity} uygun çift daha ekleyin.`;
  const quantityMessage = remainingQuantity > 0 ? `<p><strong>${quantityHint}</strong></p>` : '';
  const minimumMessage = remainingSubtotal > 0n ? `<p>Uygun ürünlerin ara toplamına <strong>${currency(remainingSubtotal)}</strong> daha gerekli.</p>` : '';
  return `<section class="cart-campaign${applied?' is-applied':''}" aria-labelledby="cart-campaign-title">
    <span class="cart-campaign-icon">${icon(applied?'check':'parcel')}</span>
    <div class="cart-campaign-copy">
      <h3 id="cart-campaign-title">${buyQuantity} al ${payQuantity} öde</h3>
      ${applied ? '<p>Kampanya uygulandı.</p>' : `${quantityMessage}${minimumMessage}
        ${remainingQuantity > 0 ? `<progress max="${buyQuantity}" value="${buyQuantity-remainingQuantity}" aria-label="Kampanya için uygun çift sayısı"></progress>` : ''}
        <a class="cart-campaign-link" href="/ayakkabilar?kampanya=${encodeURIComponent(campaignId)}">Kampanyalı ürünleri gör ${icon('arrow')}</a>`}
    </div>
  </section>`;
}

function couponControls({discount,couponCode,couponMode,couponError,rejectedCouponCode}, hasCoupon, until, csrf, rejectedCode) {
  const errorCode = rejectedCouponCode ?? (couponMode === 'automatic' ? null : couponCode);
  const error = couponError ? `<p class="cart-notice cart-coupon-error" role="alert">${errorCode ? `<strong>${e(errorCode)}</strong> · ` : ''}${e(couponError)}</p>` : '';
  const hasManualDiscount = discount > 0n && couponMode !== 'automatic';
  if (until) return error;
  return `<div class="cart-coupon">
    ${error}
    ${hasManualDiscount && rejectedCode === undefined ? '' : `<form method="post" action="/sepet/kupon">${csrf}
      <label for="cart-coupon-code">Kupon kodu</label>
      <div class="cart-coupon-input">
        <input type="text" id="cart-coupon-code" name="code" maxlength="32" required autocomplete="off" autocapitalize="characters" spellcheck="false"${
          rejectedCode === undefined ? '' : ` value="${e(rejectedCode)}" aria-invalid="true" aria-describedby="cart-notice"`}>
        <button type="submit">Uygula</button>
      </div>
    </form>`}
    ${hasCoupon ? `<form method="post" action="/sepet/kupon/kaldir">${csrf}
      <button class="cart-reservation-cancel" type="submit">Kuponu kaldır</button>
    </form>` : ''}
  </div>`;
}

function orderSummary(quote, count, until, ready, csrf, user, hasCoupon, rejectedCode) {
  const checkoutLink = `<a class="cart-primary" href="${user ? '/odeme' : checkoutLoginPath}">${user ? 'Ödemeye geç' : 'Giriş yap ve ödemeye geç'} ${icon('arrow')}</a>`;
  const { subtotal,fee,total,remaining,threshold,discount,couponCode,couponMode } = quote;
  return `<aside class="cart-summary" aria-labelledby="cart-summary-title">
    <h2 id="cart-summary-title">Sipariş özeti</h2>
    ${remaining === null ? '' : `<div class="cart-shipping-progress${remaining===0n?' is-free':''}">
      <p>${remaining === 0n ? icon('check')+' Ücretsiz kargo kazandın' :
        'Ücretsiz kargoya <strong>'+currency(remaining)+'</strong> kaldı.'}</p>
      <progress max="${threshold}" value="${threshold-remaining}" aria-label="Ücretsiz kargo limitine ilerleme"></progress>
    </div>`}
    <dl class="cart-totals">
      <div><dt>Ara toplam <small>(${count} çift)</small></dt><dd>${currency(subtotal)}</dd></div>
      <div><dt>Kargo</dt><dd>${fee===0n?'Ücretsiz':currency(fee)}</dd></div>
      ${discount > 0n ? `<div><dt>${discountLabel(couponMode,couponCode)}</dt><dd>−${currency(discount)}</dd></div>` : ''}
      <div class="cart-total"><dt>Sepet toplamı</dt><dd>${currency(total)}</dd></div>
    </dl>
    ${couponControls(quote,hasCoupon,until,csrf,rejectedCode)}
    ${until ? `
      <div class="cart-reservation">${icon('clock')} <span>Rezervasyon bitişi <time datetime="${e(until)}">${e(cartTime.format(new Date(until)))}</time> (İstanbul)</span></div>
      ${checkoutLink}
      <form method="post" action="/sepet/iptal">${csrf}
        <input type="hidden" name="expires_at" value="${e(until)}"><button class="cart-reservation-cancel" type="submit">Rezervasyonu iptal et</button>
      </form>
      <p class="cart-summary-note">Sepeti düzenlemek için rezervasyonu iptal edin.</p>` : user ? `
      <form method="post" action="/sepet/rezerve">${csrf}
        <button class="cart-primary" type="submit"${ready ? '' : ' disabled'}>Stok rezervasyonu başlat ${icon('arrow')}</button>
      </form>
      <p class="cart-summary-note">${ready ? `Rezervasyon stoktaki çiftleri ${HOLD_MINUTES} dakika ayırır.` : 'Devam etmek için stok uyarısı olan ürünleri güncelleyin.'}</p>
      <a class="cart-payment-status" href="/odeme">Son ödeme durumlarını gör</a>` : checkoutLink}
  </aside>`;
}

function renderCart(cart, quote, token, message, status, user, rejectedCode) {
  const csrf = `<input type="hidden" name="_csrf" value="${e(token)}">`;
  const until = cart.expiresAt;
  const notice = message ? `<p id="cart-notice" class="cart-notice" role="${status>=400?'alert':'status'}">${e(message)}</p>` : '';
  let count = 0;
  let ready = true;
  const rows = cart.items.map(item=>{
    const variantId = Number(item.variant_id);
    const cents = quote?.lineUnitPrices?.get(variantId) ?? priceCents(item.price);
    count += Number(item.quantity);
    ready = ready && item.status === 'published' && Number(item.stock) >= item.quantity;
    return cartLine(item,csrf,Boolean(until),cents,quote?.lineDiscounts?.get(variantId),quote?.couponMode,quote?.freeQuantities?.get(variantId));
  }).join('');
  return `<section class="wrap cart-page">
    <nav class="cart-breadcrumb" aria-label="Sayfa yolu"><a href="/">Ana sayfa</a><span aria-hidden="true">/</span><span aria-current="page">Sepetim</span></nav>
    <header class="cart-heading">
      <h1>Sepetim</h1>
      ${count ? `<a class="cart-continue" href="/ayakkabilar">Alışverişe devam et ${icon('arrow')}</a>` : ''}
    </header>
    ${notice}
    ${count ? `<div class="cart-layout">
      <section class="cart-products" aria-labelledby="cart-products-title"><h2 id="cart-products-title">Sepetindeki ürünler <small>${count} çift</small></h2>
        ${campaignNotice(quote.campaignProgress,Boolean(until))}
        <ul class="cart-lines">${rows}</ul>
      </section>
      ${orderSummary(quote,count,until,ready,csrf,user,Boolean(cart.couponId),rejectedCode)}
    </div>` : `<section class="cart-empty" aria-labelledby="cart-empty-title">
      <span class="cart-empty-icon">${icon('bag')}</span><h2 id="cart-empty-title">Sepetiniz boş.</h2>
      <a class="cart-primary" href="/ayakkabilar">Ayakkabılara göz at ${icon('arrow')}</a>
      ${user ? '<a class="cart-payment-status" href="/odeme">Son ödeme durumlarını gör</a>' : ''}
    </section>`}
  </section>`;
}

function createCart({pool,config}) {
  const router = express.Router();
  function owner(req,res,create=false) {
    return req.user ? 'u:'+req.user.id : guestIdentity(req,res,config,create);
  }
  async function show(req,res,status=200,message='',rejectedCode) {
    const key = owner(req,res);
    const cart = await readCart(pool,key);
    const quote = cart.items.length ? await quoteCart(pool,cart.items,cart.couponId,
      {userId:req.user?.id,holdOwnerKey:cart.expiresAt ? key : null}) : null;
    if (!message && req.method === 'GET') {
      if (req.query.kupon === 'uygulandi' && quote?.discount > 0n && quote.couponMode !== 'automatic') message = 'Kupon sepetinize uygulandı.';
      if (req.query.kupon === 'kaldirildi' && !cart.couponId) message = 'Kupon sepetinizden kaldırıldı.';
    }
    res.status(status).set('Cache-Control','private, no-store').send(page({title:'Sepetim',path:'/sepet',noindex:true,user:req.user,siteUrl:config.siteUrl,
      bodyClass:'shop-cart-page',head:'<link rel="stylesheet" href="/font/sora.css"><link rel="stylesheet" href="/cart.css?v=7"><script src="/shop-cart.js" defer></script>',
      body:renderCart(cart,quote,res.locals.csrfToken,message,status,req.user,rejectedCode)}));
  }
  router.get('/sepet',(req,res)=>{
    const message = req.query.stok === 'kontrol' ? 'Ödemeye geçmek için sepetinizdeki ürünleri ve stok durumunu kontrol edin.' :
      req.query.birlesti === '1' ? 'Sepetleriniz birleştirildi. Güncel adetleri kontrol edip rezervasyonu yeniden başlatabilirsiniz.' : '';
    return show(req,res,200,message);
  });
  async function updateCoupon(req,res,remove) {
    const code = remove ? null : req.body?.code;
    try {
      const key = owner(req,res);
      if (!key) throw new CartError('Bu tarayıcıda sepet bulunamadı. Ürün sayfasından tekrar deneyin.');
      if (!remove && typeof code !== 'string') throw new CartError('Geçerli bir kupon kodu girin.',422);
      await changeCartCoupon(pool,key,code);
      return res.redirect(303,remove ? '/sepet?kupon=kaldirildi' : '/sepet?kupon=uygulandi');
    } catch (error) {
      if (!(error instanceof CartError)) throw error;
      const rejectedCode = !remove && error.status === 422 ? (typeof code === 'string' ? code.slice(0,32) : '') : undefined;
      return show(req,res,error.status,error.message,rejectedCode);
    }
  }
  router.post('/sepet/kupon',(req,res)=>updateCoupon(req,res,false));
  router.post('/sepet/kupon/kaldir',(req,res)=>updateCoupon(req,res,true));
  const routes = {'/sepet/ekle':'add','/sepet/guncelle':'set','/sepet/kaldir':'remove','/sepet/rezerve':'reserve','/sepet/iptal':'cancel'};
  for (const [path,action] of Object.entries(routes)) {
    router.post(path,async(req,res)=>{
      if (action === 'reserve' && !req.user) return res.redirect(303,checkoutLoginPath);
      try {
        const key = owner(req,res,action==='add');
        if (!key) throw new CartError('Bu tarayıcıda sepet bulunamadı. Ürün sayfasından tekrar deneyin.');
        if (action === 'reserve') await reserveCart(pool,key);
        else if (action === 'cancel') {
          if (typeof req.body.expires_at !== 'string' || !req.body.expires_at) throw new CartError('Önce sepeti yenileyin.',422);
          await cancelReservation(pool,key,req.body.expires_at);
        }
        else {
          const rawId = req.body.variant_id;
          const rawQty = action === 'remove' ? '0' : req.body.quantity;
          if (typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId) ||
              typeof rawQty !== 'string' || (action !== 'remove' && !/^[1-9]\d*$/.test(rawQty))) throw new CartError('Geçerli bir numara ve adet seçin.',422);
          await changeItem(pool,key,Number(rawId),Number(rawQty),action==='add'?'add':'set');
        }
        return res.redirect(303,'/sepet');
      } catch(err) {
        if (!(err instanceof CartError)) throw err;
        return show(req,res,err.status,err.message);
      }
    });
  }
  return router;
}
module.exports = { createCart, guestIdentity, currency, priceCents, checkoutLoginPath };
