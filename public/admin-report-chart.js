'use strict';

(() => {
  const chart = document.querySelector('[data-report-chart]');
  if (!chart) return;
  const canvas = chart.querySelector('[data-report-plot]');
  const dateInput = chart.querySelector('[data-report-date]');
  const saleOutput = chart.querySelector('[data-report-sale]');
  const refundOutput = chart.querySelector('[data-report-refund]');
  const context = canvas?.getContext('2d');
  if (!context || !dateInput || !saleOutput || !refundOutput) return;

  const day = 86400000;
  const indexOf = date => Date.parse(`${date}T00:00:00Z`)/day;
  const first = indexOf(chart.dataset.start), last = indexOf(chart.dataset.end);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return;
  const range = last-first;
  const amounts = new Map(JSON.parse(chart.dataset.series).map(([date,sale,refund])=>[indexOf(date),[sale,refund]]));
  const zero = ['0.00','0.00'];
  const axisDates = new Intl.DateTimeFormat('tr-TR',{timeZone:'UTC',day:'numeric',month:range>365?'2-digit':'short',
    ...(range>365 ? {year:'2-digit'} : {})});
  const lira = new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'});
  const shortLira = new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY',notation:'compact',maximumFractionDigits:1});
  const colors = {sales:'#a1372a',refunds:'#156967',ink:'#5b4d47',grid:'#e8dbd3',axis:'#b9a69a',guide:'#89756a',paper:'#fffcfa'};

  // Draw zeros immediately before and after active dates instead of allocating the whole calendar range.
  const days = new Set([first,last]);
  let peak = 0;
  for (const [index,[sale,refund]] of amounts) {
    days.add(index);
    if (index>first && !amounts.has(index-1)) days.add(index-1);
    if (index<last && !amounts.has(index+1)) days.add(index+1);
    peak = Math.max(peak,Number(sale),Number(refund));
  }
  const points = [...days].sort((a,b)=>a-b);
  const step = axisStep(peak);
  let selected = first;
  let frame;

  function axisStep(maximum) {
    const raw = Math.max(.01,maximum/4);
    if (maximum===0) return 1;
    const power = 10**Math.floor(Math.log10(raw));
    const scale = [1,2,2.5,5,10].find(value=>value>=raw/power) ?? 10;
    return scale*power;
  }

  function line(x1,y1,x2,y2,color,dashes=[]) {
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.setLineDash(dashes);
    context.beginPath();
    context.moveTo(x1,y1);
    context.lineTo(x2,y2);
    context.stroke();
  }

  function series(column,color,dashes) {
    const {x,y} = frame;
    context.strokeStyle = color;
    context.lineWidth = 2.6;
    context.lineJoin = 'round';
    context.setLineDash(dashes);
    context.beginPath();
    points.forEach((index,position)=>{
      const value = Number((amounts.get(index) ?? zero)[column]);
      if (position) context.lineTo(x(index),y(value));
      else context.moveTo(x(index),y(value));
    });
    context.stroke();
  }

  function marker(x,y,color,diamond) {
    context.strokeStyle = color;
    context.fillStyle = colors.paper;
    context.lineWidth = 2;
    context.setLineDash([]);
    context.beginPath();
    if (diamond) {
      context.moveTo(x,y-4);
      context.lineTo(x+4,y);
      context.lineTo(x,y+4);
      context.lineTo(x-4,y);
      context.closePath();
    } else context.arc(x,y,5.5,0,Math.PI*2);
    context.fill();
    context.stroke();
  }

  function draw() {
    const {width,height} = canvas.getBoundingClientRect();
    if (width<160 || height<120) return;
    const ratio = Math.min(3,window.devicePixelRatio || 1);
    const pixelWidth = Math.round(width*ratio), pixelHeight = Math.round(height*ratio);
    if (canvas.width!==pixelWidth) canvas.width = pixelWidth;
    if (canvas.height!==pixelHeight) canvas.height = pixelHeight;
    context.setTransform(ratio,0,0,ratio,0,0);
    context.clearRect(0,0,width,height);
    context.font = `600 ${width < 420 ? 10 : 11}px system-ui, sans-serif`;

    const ceiling = step*4;
    const formatter = ceiling>=100_000 ? shortLira : lira;
    const ticks = [0,1,2,3,4].map(value=>formatter.format(value*step));
    const plotLeft = Math.max(...ticks.map(value=>context.measureText(value).width))+14;
    const plotRight = width-11, plotTop = 14, plotBottom = height-28;
    const x = index=>range ? plotLeft+(plotRight-plotLeft)*(index-first)/range : (plotLeft+plotRight)/2;
    const y = value=>plotBottom-(plotBottom-plotTop)*value/ceiling;
    frame = {x,y,plotLeft,plotRight,plotTop,plotBottom};

    context.textAlign = 'right';
    context.textBaseline = 'middle';
    ticks.forEach((label,index)=>{
      const row = y(step*index);
      line(plotLeft,row,plotRight,row,index ? colors.grid : colors.axis);
      context.fillStyle = colors.ink;
      context.fillText(label,plotLeft-8,row);
    });

    const intervals = Math.min(range,Math.max(1,Math.min(6,Math.floor((plotRight-plotLeft)/78))));
    context.textBaseline = 'top';
    for (let index=0;index<=intervals;index++) {
      const position = intervals ? first+Math.round(range*index/intervals) : first;
      context.textAlign = !range ? 'center' : index===0 ? 'left' : index===intervals ? 'right' : 'center';
      context.fillText(axisDates.format(position*day),x(position),plotBottom+11);
    }

    const point = x(selected);
    line(point,plotTop,point,plotBottom,colors.guide,[3,4]);
    series(0,colors.sales,[]);
    series(1,colors.refunds,[6,4]);
    const [sale,refund] = amounts.get(selected) ?? zero;
    marker(point,y(Number(sale)),colors.sales,false);
    marker(point,y(Number(refund)),colors.refunds,true);
  }

  function select(index) {
    if (!Number.isFinite(index) || index<first || index>last) return;
    selected = index;
    const date = new Date(index*day).toISOString().slice(0,10);
    if (dateInput.value!==date) dateInput.value = date;
    const [sale,refund] = amounts.get(index) ?? zero;
    saleOutput.textContent = lira.format(sale);
    refundOutput.textContent = lira.format(refund);
    draw();
  }

  function inspect(event) {
    if (!frame) return;
    const {left,top} = canvas.getBoundingClientRect();
    if (event.clientY<top+frame.plotTop || event.clientY>top+frame.plotBottom) return;
    const ratio = (event.clientX-left-frame.plotLeft)/(frame.plotRight-frame.plotLeft);
    const index = first+Math.round(range*Math.min(1,Math.max(0,ratio)));
    if (index!==selected) select(index);
  }

  chart.dataset.ready = '';
  dateInput.disabled = false;
  select(Number.isFinite(indexOf(dateInput.value)) ? indexOf(dateInput.value) : last);
  dateInput.addEventListener('input',()=>select(indexOf(dateInput.value)));
  canvas.addEventListener('pointermove',event=>{
    if (event.pointerType!=='touch' && document.activeElement!==dateInput) inspect(event);
  });
  canvas.addEventListener('pointerdown',inspect);
  if (typeof ResizeObserver==='function') new ResizeObserver(draw).observe(canvas);
  else window.addEventListener('resize',draw);
})();
