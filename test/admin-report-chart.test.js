'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');

function mount({start,end,points,selected=end,width=500}) {
  const chartEvents = new Map(), dateEvents = new Map(), strokes=[];
  const sale = {}, refund = {};
  const date = {value:selected,disabled:true,addEventListener:(event,callback)=>dateEvents.set(event,callback)};
  const plot = {width,height:250,getBoundingClientRect:()=>({left:0,top:0,width,height:250}),
    addEventListener:(event,callback)=>chartEvents.set(event,callback),
    getContext:()=>({
      setTransform(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},arc(){},fill(){},
      stroke(){strokes.push(this.dash);},setLineDash(dashes){this.dash=Array.from(dashes);},fillText(){},
      measureText(text){return {width:text.length*7};}
    })};
  const elements={'[data-report-plot]':plot,'[data-report-date]':date,'[data-report-sale]':sale,'[data-report-refund]':refund};
  const root={dataset:{start,end,series:JSON.stringify(points)},querySelector:selector=>elements[selector]};
  const window={devicePixelRatio:2,addEventListener(){}};
  const document={activeElement:null,querySelector:()=>root};
  runInNewContext(readFileSync(require.resolve('../public/admin-report-chart.js'),'utf8'),{document,window});
  return {sale,refund,date,plot,strokes,chartEvents,dateEvents,document};
}

test('date inspection shows both exact daily amounts and reports zero on an inactive day',()=>{
  const chart=mount({start:'2026-12-01',end:'2026-12-10',selected:'2026-12-07',points:[['2026-12-07','350.25','75.10']]});
  assert.equal(chart.date.disabled,false);
  assert.equal(chart.sale.textContent,'₺350,25');
  assert.equal(chart.refund.textContent,'₺75,10');
  assert.ok(chart.strokes.some(pattern=>pattern.length>0));
  chart.date.value='2026-12-08';
  chart.dateEvents.get('input')();
  assert.equal(chart.sale.textContent,'₺0,00');
  assert.equal(chart.refund.textContent,'₺0,00');
  chart.chartEvents.get('pointerdown')({clientX:490,clientY:130});
  assert.equal(chart.date.value,'2026-12-10');
});

test('one-day view keeps the selected date and uses device pixel ratio',()=>{
  const chart=mount({start:'2026-12-07',end:'2026-12-07',points:[['2026-12-07','100.00','0.00']],width:330});
  chart.chartEvents.get('pointerdown')({clientX:160,clientY:130});
  assert.equal(chart.date.value,'2026-12-07');
  assert.equal(chart.sale.textContent,'₺100,00');
  assert.equal(chart.plot.width,660);
  assert.equal(chart.plot.height,500);
});
