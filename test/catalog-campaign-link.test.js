'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { collection } = require('../src/catalog-view');
const { page } = require('../src/view');

const product = {id:17,slug:'runner',name:'Runner',brand_name:'Kaya',price:'100.00',image_url:'/runner.webp'};

test('campaign badge links to the selected campaign without nesting inside the product link',()=>{
  const html = collection([product],'h2',new Map([[17,{id:83,label:'3 al 2 öde'}]]));
  const anchors = [...html.matchAll(/<a\b([^>]*)>((?:(?!<a\b)[\s\S])*?)<\/a>/g)];
  assert.equal(anchors.length,2);
  assert.match(anchors[0][1],/class="ks-card" href="\/urun\/runner"/);
  assert.match(anchors[0][2],/<h2>Runner<\/h2>/);
  assert.doesNotMatch(anchors[0][2],/ks-campaign-badge/);
  assert.match(anchors[1][1],/class="ks-campaign-badge" href="\/ayakkabilar\?kampanya=83"/);
  assert.match(anchors[1][1],/aria-label="3 al 2 öde kampanyasına dahil ürünleri göster"/);
  assert.match(anchors[1][2],/3 al 2 öde/);
});

test('a product outside the visible campaign keeps its original detail link',()=>{
  const html = collection([product],'h3',new Map());
  assert.match(html,/<a class="ks-card" href="\/urun\/runner">/);
  assert.doesNotMatch(html,/ks-campaign-badge|kampanya=/);
});

test('header search preserves the campaign and the selected brand',()=>{
  const render = options => page({title:'Ayakkabılar',body:'',...options}).match(/<form class="shop-search"[^]*?<\/form>/)[0];
  const scoped = render({campaignSearch:83,brandSearch:['Kaya'],brandName:'Kaya',query:'Runner'});
  assert.match(scoped,/type="hidden" name="kampanya" value="83"/);
  assert.match(scoped,/type="hidden" name="marka" value="Kaya"/);
  assert.match(scoped,/placeholder="Kampanyalı ürünlerde ara" value="Runner"/);
  assert.doesNotMatch(render({}),/name="kampanya"/);
});
