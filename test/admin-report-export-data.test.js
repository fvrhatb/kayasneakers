'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {withReportExport} = require('../src/admin-report-data');

test('export consumes all movement batches in a single read-only snapshot',async()=>{
  const calls=[];
  const period={startEpoch:100,endEpoch:900};
  const db = {
    query:async sql=>calls.push(sql),
    execute:async (sql,params)=>{
      if (sql.includes('AS productId') && sql.includes('LIMIT 10')) return [[{name:'Sıralanan ürün'}]];
      assert.match(sql,/FROM stock_movements m/);
      assert.match(sql,/ORDER BY m\.created_at DESC,m\.id DESC/);
      calls.push(params);
      if (params.length===2) return [Array.from({length:500},(_,index)=>({id:900-index,epoch:500}))];
      return [[{id:400,epoch:500}]];
    },
    commit:async()=>calls.push('commit'),
    rollback:async()=>calls.push('rollback'),
    release:()=>calls.push('release')
  };
  const pool={getConnection:async()=>db};
  const result = await withReportExport(pool,period,async ({topProducts,movements})=>{
    assert.deepEqual(topProducts,[{name:'Sıralanan ürün'}]);
    const rows=[];
    for await (const row of movements) rows.push(row);
    return rows;
  });
  assert.equal(result.length,501);
  assert.deepEqual(result.at(-1),{id:400,epoch:500});
  assert.deepEqual(calls,['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ','START TRANSACTION READ ONLY',
    [100,900],[100,900,500,500,401],'commit','release']);
});
