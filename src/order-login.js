'use strict';

const memberOrdersPath = '/hesabim/siparisler';
const orderLink = /^\/hesabim\/siparisler\/([a-f0-9]{32})(?:\?bolum=(kargo|iade))?$/;
const paymentMailLink = /^\/odeme\/durum\/([a-f0-9]{32})\?giris=1$/;
const reviewMailLink = /^\/yorumlar\/([1-9]\d{0,19})\/duzenle$/;
const anchors = new Map([['kargo','#kargo-takibi'],['iade','#iadeler']]);
const returnLifetime = 60 * 60 * 1000;
const cookieName = production => (production ? '__Host-' : '') + 'kaya-order-return';
const cookieOptions = production => ({httpOnly:true,secure:production,sameSite:'lax',path:'/'});

function reviewEditPath(id) {
  if (typeof id!=='string' || !/^[1-9]\d{0,19}$/.test(id) || id.trim()!==id || BigInt(id)>18446744073709551615n) return null;
  return '/yorumlar/'+id+'/duzenle';
}

function memberOrderLocation(path) {
  const review=reviewMailLink.exec(path);
  if (review && review[0]===path) return reviewEditPath(review[1]);
  const payment=paymentMailLink.exec(path);
  if (payment && payment[0]===path) return '/odeme/durum/'+payment[1];
  const match = orderLink.exec(path);
  if (!match || match[0] !== path) return null;
  return memberOrdersPath+'/'+match[1]+(anchors.get(match[2]) || '');
}

function rememberOrder(req,res,production) {
  if (req.method === 'GET' && memberOrderLocation(req.originalUrl)) {
    res.cookie(cookieName(production),req.originalUrl,{...cookieOptions(production),maxAge:returnLifetime});
  }
}

function consumeOrderReturn(req,res,production) {
  const name = cookieName(production);
  const cookies = (req.get('Cookie') || '').split(';').map(part=>part.trim()).filter(part=>part.startsWith(name+'='));
  if (!cookies.length) return null;
  res.clearCookie(name,cookieOptions(production));
  if (cookies.length !== 1) return null;
  try {
    return memberOrderLocation(decodeURIComponent(cookies[0].slice(name.length+1)));
  } catch {
    return null;
  }
}

module.exports = { memberOrdersPath, memberOrderLocation, rememberOrder, consumeOrderReturn, reviewEditPath };
