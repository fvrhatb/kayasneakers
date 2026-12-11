'use strict';

const {createWriteStream} = require('node:fs');
const {finished} = require('node:stream/promises');
const {stream:{xlsx:{WorkbookWriter}}} = require('exceljs');

const rowLimit = 1048576;
const moneyFormat = '#,##0.00 "₺"';
const dateFormat = 'dd.mm.yyyy hh:mm:ss';
const wallFormat = new Intl.DateTimeFormat('en-CA',{
  timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
});

function excelTime(epoch) {
  // Excel dates are timezone-free. Encode Istanbul wall time in the spreadsheet serial.
  const {year,month,day,hour,minute,second} = Object.fromEntries(wallFormat.formatToParts(Number(epoch)*1000)
    .map(({type,value})=>[type,value]));
  return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
}

function text(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'');
}

const worksheets = [
  {
    name:'Satışlar',source:'sales',
    columns:[['Satış zamanı',24,dateFormat],['Sipariş no',37],['Satılan çift',15],['Ürün ara toplamı',21,moneyFormat],
      ['Kargo',16,moneyFormat],['İndirim',16,moneyFormat],['Tahsilat',18,moneyFormat]],
    values:r=>[excelTime(r.epoch),text(r.reference),Number(r.units),Number(r.subtotal),Number(r.shippingFee),Number(r.discount),Number(r.total)]
  },
  {
    name:'İadeler',source:'refunds',
    columns:[['İade zamanı',24,dateFormat],['Sipariş no',37],['Ürün',35],['SKU',24],['İade edilen çift',19],['İade tutarı',18,moneyFormat]],
    values:r=>[excelTime(r.epoch),text(r.reference),text(r.productName),text(r.sku),Number(r.quantity),Number(r.amount)]
  },
  {
    name:'En çok satan ürünler',source:'topProducts',
    columns:[['Sıra',10],['Ürün',40],['Satılan çift',16],['İndirim sonrası ürün tutarı',31,moneyFormat]],
    values:(r,index)=>[index,text(r.name),Number(r.units),Number(r.total)]
  },
  {
    name:'Stok hareketleri',source:'movements',
    columns:[['Hareket zamanı',24,dateFormat],['Ürün',35],['SKU',24],['Renk',20],['Numara',14],['Önceki stok',16],['Sonraki stok',16],['Fark',11],['İşlem nedeni',40]],
    values:r=>[excelTime(r.epoch),text(r.name),text(r.sku),text(r.color),text(r.sizeLabel),Number(r.before),Number(r.after),
      Number(r.after)-Number(r.before),text(r.reason)]
  }
];

async function writeSheets(book,filters,report,signal) {
  for (const definition of worksheets) {
    signal.throwIfAborted();
    const sheet = book.addWorksheet(definition.name,{views:[{state:'frozen',ySplit:4}]});
    sheet.columns = definition.columns.map(([,width,numFmt])=>({width,...(numFmt ? {style:{numFmt}} : {})}));
    const heading = sheet.addRow([definition.name]);
    heading.font = {size:15,bold:true,color:{argb:'FF302521'}};
    heading.height = 24;
    heading.commit();
    sheet.mergeCells(2,1,2,definition.columns.length);
    sheet.getCell('A2').value = `${filters.start} – ${filters.end} · İstanbul saati`;
    sheet.getRow(2).commit();
    const fields = sheet.getRow(4);
    fields.values = definition.columns.map(([label])=>label);
    fields.height = 20;
    fields.eachCell(cell=>{
      cell.fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FF302521'}};
      cell.font = {bold:true,color:{argb:'FFFFFFFF'}};
    });
    fields.commit();
    let records = 0;
    for await (const record of report[definition.source]) {
      signal.throwIfAborted();
      if (records === rowLimit-4) throw Object.assign(new Error('Excel satır sınırı aşıldı.'),{status:422});
      // Text fields are literal Excel strings, even when their contents begin with '='.
      sheet.addRow(definition.values(record,++records)).commit();
    }
    if (records) sheet.autoFilter = {from:{row:4,column:1},to:{row:records+4,column:definition.columns.length}};
    sheet.commit();
  }
}

async function writeReportWorkbook(filename,filters,report,signal) {
  const output = createWriteStream(filename,{flags:'wx',mode:0o600});
  const closed = finished(output);
  const outputFailure = new AbortController();
  const writing = AbortSignal.any([signal,outputFailure.signal]);
  closed.catch(error=>outputFailure.abort(error));
  try {
    const book = new WorkbookWriter({stream:output,useStyles:true});
    await writeSheets(book,filters,report,writing);
    writing.throwIfAborted();
    await Promise.race([book.commit(),closed]);
    await closed;
  } catch (error) {
    output.destroy();
    await closed.catch(()=>{});
    throw error;
  }
}

module.exports = {writeReportWorkbook};
