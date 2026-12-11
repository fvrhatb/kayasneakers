'use strict';

const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const test = require('node:test');
const {setTimeout} = require('node:timers/promises');
const {writeReportWorkbook} = require('../src/admin-report-workbook');

test('workbook write failure closes the active row source before reporting failure',async()=>{
  let started=false,closed=false;
  async function* sales() {
    started=true;
    try {
      await setTimeout(100);
      yield {epoch:1796851800,reference:'test',units:1,subtotal:'20.00',shippingFee:'0.00',discount:'0.00',total:'20.00'};
    } finally { closed=true; }
  }
  const nonexistent=join(tmpdir(),'missing-kaya-report-'+randomUUID(),'report.xlsx');
  await assert.rejects(writeReportWorkbook(nonexistent,{start:'2026-12-10',end:'2026-12-10'},
    {sales:sales(),refunds:[],topProducts:[],movements:[]},new AbortController().signal),{code:'ENOENT'});
  assert.equal(closed,started);
});
