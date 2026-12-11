'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const filters = {start:'2026-12-01',end:'2026-12-10'};
const example = {
  sales:{orders:'4',units:'8',total:'1750.70'},
  refunds:{requests:3,units:'6',total:'2000.80'},
  topProducts:[
    {productId:7,name:'Koşu & yürüyüş',units:'5',total:'1200.60'},
    {productId:null,name:'Eski model',units:'3',total:'550.10'}
  ],
  stock:{added:'10',removed:'6',movements:4,onHand:'21',reserved:'2',sellable:'19'},
  movements:[{id:1,productId:7,name:'Koşu & yürüyüş',sku:'A-42',color:'Siyah',sizeLabel:'42',before:4,after:2,
    reason:'Satış',epoch:1796851800}]
};

function render(options) {
  const {reportsPage} = require('../src/admin-reports-view');
  const headers = {};
  const res = {
    status(status) { this.code = status;return this; },
    set(key,value) { headers[key] = value;return this; },
    send(html) { return {status:this.code,headers,html}; }
  };
  return reportsPage({user:{role:'owner'}},res,options);
}

test('report separates period figures and live stock and shows a negative collections difference correctly',()=>{
  const {status,headers,html} = render({filters,report:example});
  assert.equal(status,200);
  assert.match(headers['Cache-Control'],/private.*no-store/);
  assert.match(html,/<h1>Satış ve stok raporları<\/h1>/);
  assert.match(html,/name="baslangic" value="2026-12-01"/);
  assert.match(html,/name="bitis" value="2026-12-10"/);
  assert.match(html,/data-report-metric="difference"[\s\S]*?−₺250,10/);
  assert.match(html,/class="report-top-products">[\s\S]*?Koşu &amp; yürüyüş[\s\S]*?5 çift[\s\S]*?Eski model/);
  assert.match(html,/Güncel stok[\s\S]*?19[\s\S]*?Son stok hareketleri/);
  assert.match(html,/Siyah · 42 numara · A-42/);
  assert.match(html,/4 → 2/);
  assert.match(html,/−2 çift/);
});

test('report date errors identify the field and skip totals',()=>{
  const {status,html} = render({filters,errors:{end:'Bitiş, başlangıçtan önce olamaz.'}});
  assert.equal(status,422);
  assert.match(html,/name="bitis"[^>]*aria-invalid="true"[^>]*aria-describedby="report-period-help report-end-error"/);
  assert.match(html,/id="report-end-error">Bitiş, başlangıçtan önce olamaz\./);
  assert.doesNotMatch(html,/data-report-metric=/);
});

test('Excel export submits the live required date fields while preserving the report action',()=>{
  const {html} = render({filters,report:example});
  const dateForm = html.match(/<form class="report-date-form" method="get" action="\/yonetim\/raporlar">[\s\S]*?<\/form>/)?.[0];
  assert.ok(dateForm);
  assert.match(dateForm,/<input type="date"[^>]*name="baslangic"[^>]*required/);
  assert.match(dateForm,/<input type="date"[^>]*name="bitis"[^>]*required/);
  assert.match(dateForm,/<button type="submit" class="checkout-primary">Raporu göster[\s\S]+?<button type="submit"[^>]*formaction="\/yonetim\/raporlar\/excel"[^>]*>Excel indir/);
  assert.doesNotMatch(dateForm,/novalidate|target=/);
});

test('report empty sections show useful period feedback',()=>{
  const {html} = render({filters,report:{...example,topProducts:[],movements:[]}});
  assert.match(html,/Bu tarih aralığında satış kaydı yok\./);
  assert.match(html,/Bu tarih aralığında stok hareketi yok\./);
  assert.doesNotMatch(html,/undefined|NaN/);
});

test('daily report labels sale and refund amounts, preserving dates between pages',()=>{
  const {html} = render({filters,report:example,daily:{rows:[{
    date:'2026-12-07',sales:{orders:2,units:4,total:'350.00'},refunds:{requests:1,units:1,total:'75.00'}
  }],page:2,pages:3,totalDays:7}});
  assert.match(html,/Günlük satış ve iadeler/);
  assert.match(html,/<th scope="col">Satış tahsilatı<\/th>[\s\S]*?<th scope="col">Tamamlanan iade<\/th>/);
  assert.match(html,/<th scope="row"><time datetime="2026-12-07">7 Ara 2026<\/time><\/th>/);
  assert.match(html,/₺350,00[\s\S]*?2 sipariş · 4 çift[\s\S]*?₺75,00[\s\S]*?1 iade · 1 çift/);
  assert.match(html,/baslangic=2026-12-01&amp;bitis=2026-12-10&amp;gun-sayfa=3#rapor-gunluk/);
});

test('date presets show the selected range and daily reports handle inactivity',()=>{
  const presets=[{label:'Bugün',start:'2026-12-10',end:'2026-12-10'},
    {label:'Son 7 gün',start:'2026-12-04',end:'2026-12-10'}];
  const {html} = render({filters:{start:'2026-12-04',end:'2026-12-10'},report:example,presets,
    daily:{rows:[],page:1,pages:0,totalDays:0}});
  assert.match(html,/href="\/yonetim\/raporlar\?baslangic=2026-12-10&amp;bitis=2026-12-10">Bugün/);
  assert.match(html,/href="\/yonetim\/raporlar\?baslangic=2026-12-04&amp;bitis=2026-12-10" aria-current="true">Son 7 gün/);
  assert.match(html,/Bu tarih aralığında günlük satış veya iade kaydı yok\./);
  assert.doesNotMatch(html,/gun-sayfa/);
});

test('sales and refunds are available in one chart across the full selected period',()=>{
  const date='2026-12-02';
  const {html}=render({filters,report:{...example,daily:[{
    date,sales:{total:'180.35'},refunds:{total:'250.90'}
  }]},daily:{rows:[],page:2,pages:2,totalDays:31}});
  assert.match(html,/id="rapor-grafik"[^>]*data-start="2026-12-01"[^>]*data-end="2026-12-10"/);
  assert.match(html,/data-series="\[\[&quot;2026-12-02&quot;,&quot;180\.35&quot;,&quot;250\.90&quot;\]\]"/);
  assert.match(html,/<canvas[^>]*data-report-plot/);
  assert.match(html,/data-report-sale>₺180,35/);
  assert.match(html,/data-report-refund>₺250,90/);
});

test('an inactive date range shows chart empty feedback without an interactive plot',()=>{
  const {html}=render({filters,report:{...example,daily:[]}});
  assert.match(html,/Bu tarih aralığında grafiğe yansıyacak satış veya iade kaydı yok\./);
  assert.doesNotMatch(html,/<canvas/);
});
