'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

function render(options) {
  const { accountSessionsPage } = require('../src/account-sessions-view');
  const req={user:{id:2,name:'Kaya Müşterisi',email:'kaya@example.test',role:'customer'}};
  const res={
    headers:{},locals:{csrfToken:'session-csrf'},
    status(code) { this.code=code; return this; },
    set(key,value) { this.headers[key]=value; return this; },
    send(html) { this.html=html; return this; }
  };
  return accountSessionsPage(req,res,options);
}

test('aktif oturum görünümü cihazları, mevcut tarayıcıyı ve kapatma formlarını gösterir',()=>{
  const response=render({sessions:[
    {id:'first',deviceLabel:'Chrome · Android',current:true,createdEpoch:1796936400,lastSeenEpoch:1796943600},
    {id:'second',deviceLabel:'Firefox <Desktop>',current:false,expiresEpoch:1797019200,token_hash:'do-not-expose'}
  ],more:true,notice:'Oturum kapatıldı.'});
  const {html}=response;
  assert.equal(response.headers['Cache-Control'],'private, no-store');
  assert.match(html,/href="\/hesabim\/oturumlar" aria-current="page"/);
  assert.match(html,/Bu cihaz/);
  assert.match(html,/name="id" value="first"/);
  assert.match(html,/name="id" value="second"/);
  assert.match(html,/name="_csrf" value="session-csrf"/);
  assert.match(html,/action="\/hesabim\/oturumlar\/kapat"/);
  assert.match(html,/aria-label="Bu oturumu kapat \(Chrome · Android\)"/);
  assert.match(html,/Firefox &lt;Desktop&gt;/);
  assert.match(html,/<time datetime="2026-12-/);
  assert.match(html,/Son etkinlik/);
  assert.match(html,/role="status">Oturum kapatıldı\./);
  assert.match(html,/href="\/hesabim\/oturumlar\?sayfa=2"/);
  assert.doesNotMatch(html,/token_hash|do-not-expose/);
});

test('oturum görünümü eski cihazlar, boş liste ve yükleme hataları için anlaşılır geri bildirim verir',()=>{
  assert.match(render({sessions:[{id:'legacy'}]}).html,/Cihaz bilgisi yok/);
  assert.match(render().html,/Görüntülenecek aktif oturum yok/);
  const failed=render({error:'Oturum bilgileri şu anda alınamadı.',status:503});
  assert.equal(failed.code,503);
  assert.match(failed.html,/role="alert">Oturum bilgileri/);
  assert.match(failed.html,/href="\/hesabim\/oturumlar">Tekrar dene/);
  assert.doesNotMatch(failed.html,/Görüntülenecek aktif oturum yok/);
});
