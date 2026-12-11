'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword, accountDetails } = require('../src/auth-password');
const { page } = require('../src/view');

test('only owners get the account dropdown in the storefront navbar', () => {
  const headerFor = user => page({ title:'Kaya Sneakers', body:'', user }).split('</header>')[0];
  const owner = headerFor({role:'owner'});
  assert.match(owner, /<summary[^>]*>[\s\S]*?Hesabım[\s\S]*?<\/summary>/);
  assert.match(owner, /href="\/hesabim\/profil"[^>]*>[\s\S]*?Profilim<\/span>/);
  assert.match(owner, /href="\/yonetim"[^>]*>[\s\S]*?Yönetim Paneli<\/span>/);
  for (const user of [null, {role:'customer'}]) {
    const navbar = headerFor(user);
    assert.match(navbar, /<a href="\/hesabim"[^>]*>[\s\S]*?<span>Hesabım<\/span><\/a>/);
    assert.doesNotMatch(navbar, /<summary|href="\/yonetim"/);
  }
});

test('stored passwords use separate salts and distinguish the exact password', async () => {
  const password = ' örnek hesap parolası ';
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.ok(!first.includes(password));
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword(password.trim(), first), false);
  assert.equal(await verifyPassword(password, 'invalid-hash'), false);
});

test('customer and owner creation normalize email and reject invalid input', () => {
  assert.deepEqual(accountDetails({ name: ' Kaya ', email: '  KAYA@EXAMPLE.ORG ', password: '123456789012' }),
    { name: 'Kaya', email: 'kaya@example.org', password: '123456789012' });
  for (const change of [{ name: '' }, { email: ['some@example.org'] }, { password: 'short' }]) {
    assert.equal(accountDetails({ name: 'Kaya', email: 'ad@example.org', password: '123456789012', ...change }), null);
  }
});

test('the account form works without MySQL, anonymous management redirects and a missing CSRF token blocks submission', async t => {
  const express = require('express');
  const { createAuth, requireOwner } = require('../src/auth');
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(createAuth({ pool: {}, config: { production: false, siteUrl: 'http://localhost' } }));
  app.get('/yonetim', requireOwner, (req, res) => res.send('Yönetim'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const management = await fetch(base + '/yonetim', { redirect: 'manual' });
  assert.equal(management.headers.get('location'), '/hesabim');
  const account = await fetch(base + '/hesabim');
  assert.equal(account.status, 200);
  assert.match(account.headers.get('cache-control'), /no-store/);
  assert.match(account.headers.get('set-cookie'), /HttpOnly/);
  const html = await account.text();
  assert.match(html, /Google ile giriş yap/);
  assert.match(html, /\/hesabim\?mod=kayit/);
  const token = html.match(/name="_csrf" value="([a-f0-9]{64})"/)[1];
  const cookie = account.headers.get('set-cookie').split(';')[0];
  const post = (values, headers = {}) => fetch(base + '/hesabim/kayit', {
    method: 'POST', headers: { cookie, ...headers }, body: new URLSearchParams(values)
  });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ _csrf: token }, { origin: 'https://example.org' })).status, 403);
  assert.equal((await post({ _csrf: token, name: '', password: 'tiny' })).status, 422);
});
