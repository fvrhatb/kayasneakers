'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

test('only canonical member order links set the secure login return cookie', async t => {
  const app = createApp({pool:{},config:{siteUrl:'https://sneakers.example.test',production:true}});
  const server = await new Promise(done=>{const s=app.listen(0,'127.0.0.1',()=>done(s));});
  t.after(()=>new Promise(done=>server.close(done)));
  const origin = 'http://127.0.0.1:'+server.address().port;
  const path = '/hesabim/siparisler/0123456789abcdef0123456789abcdef';
  const send = (path,method='GET') => fetch(origin+path,{method,redirect:'manual'});
  const orderCookie = response => response.headers.getSetCookie().find(value=>value.startsWith('__Host-kaya-order-return='));

  for (const destination of [path,path+'?bolum=kargo',path+'?bolum=iade']) {
    const response = await send(destination);
    assert.equal(response.headers.get('location'),'/hesabim');
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    const cookie = orderCookie(response);
    assert.match(cookie,/; Path=\/;/);
    assert.match(cookie,/; HttpOnly;/);
    assert.match(cookie,/; Secure;/);
    assert.match(cookie,/; SameSite=Lax(?:;|$)/);
  }

  for (const destination of ['/hesabim/siparisler',path+'/',path+'?bolum=%2F%2Fevil.example',
    path+'?bolum=kargo&bolum=iade',path+'?devam=https://evil.example',path+'/iade',path.replace(/f$/,'g')]) {
    assert.equal(orderCookie(await send(destination)),undefined,destination);
  }
  assert.equal(orderCookie(await send(path,'HEAD')),undefined);
});
