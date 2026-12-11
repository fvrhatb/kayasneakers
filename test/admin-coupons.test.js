'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const express = require('express');

const base = '/yonetim/kuponlar';
const fields = {
  code:'  kaya-10  ',kind:'percent',value:'12,50',minimum_subtotal:'600,25',
  starts_at:'2030-02-28T08:30',ends_at:'2030-03-01T14:25',active:'1'
};

async function openRoutes(t,execute) {
  const { createAdminCoupons } = require('../src/admin-coupons');
  const app = express();
  app.use(express.urlencoded({extended:false}));
  app.use((req,res,next)=>{
    if (req.headers['x-test-role']) req.user = {role:req.headers['x-test-role'],name:'Test'};
    res.locals.csrfToken = 'test-csrf';
    next();
  });
  const run = (sql,params) => {
    if (typeof execute === 'function') {
      if (/^SELECT id,name FROM (?:brands|categories)\b/.test(sql) || /^SELECT s\.coupon_id/.test(sql)) return [[]];
      if (/^DELETE FROM coupon_(?:brands|categories|products)\b/.test(sql)) return [{affectedRows:0}];
      return execute(sql,params);
    }
    return execute.query(sql,params);
  };
  const connection = {
    execute:run,query:async()=>{},beginTransaction:async()=>execute.begin?.(),
    commit:async()=>execute.commit?.(),rollback:async()=>execute.rollback?.(),release:()=>{}
  };
  app.use(createAdminCoupons({pool:{execute:run,getConnection:async()=>connection},config:{}}));
  const server = app.listen(0,'127.0.0.1');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await once(server,'listening');
  return (path,{body,role='owner'}={})=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{
    ...(role ? {headers:{'x-test-role':role}} : {}),redirect:'manual',
    ...(body ? {method:'POST',body:new URLSearchParams(body)} : {})
  });
}

test('coupon management requires the owner on list, create and edit routes',async t=>{
  const request = await openRoutes(t,()=>assert.fail('unauthorized requests must not query coupons'));
  for (const [path,body] of [[base],[base+'/yeni'],[base+'/yeni?tur=otomatik'],[base+'/1'],[base+'/urun-ara?q=koşu'],[base,fields],[base+'/1',fields]]) {
    assert.equal((await request(path,{body,role:null})).headers.get('location'),'/hesabim');
    assert.equal((await request(path,{body,role:'customer'})).status,403);
  }
});

test('automatic campaign creation is preselected, persisted, listed and editable',async t=>{
  let row;
  const request = await openRoutes(t,async(sql,params)=>{
    if (/^\s*SELECT\b/i.test(sql)) return [row ? [row] : []];
    assert.match(sql,/application_mode/);
    const [code,kind,value,minimum_subtotal,,,,,,application_mode,,,id,revision]=params;
    if (id) assert.equal(revision,row.revision);
    row={id:4,code,kind,value,minimum_subtotal,application_mode,revision:id ? 2 : 1,active:1,
      starts_at:'2030-02-28T05:30:00Z',ends_at:'2030-03-01T11:25:00Z',effective_status:'scheduled',usage_count:0};
    return [id ? {affectedRows:1} : {insertId:4}];
  });
  const list=await (await request(base)).text();
  assert.match(list,/href="\/yonetim\/kuponlar\/yeni\?tur=otomatik"[^>]*>[^<]*(?:<svg[\s\S]*?<\/svg>)?\s*Yeni kampanya/);
  const newCampaign=await (await request(base+'/yeni?tur=otomatik')).text();
  assert.match(newCampaign,/name="application_mode"[\s\S]*<option value="automatic" selected>/);
  const response=await request(base,{body:{...fields,application_mode:'automatic'}});
  assert.equal(response.status,303);
  assert.equal(row.application_mode,'automatic');
  assert.match(await (await request(response.headers.get('location'))).text(),/KAYA-10[\s\S]*Otomatik kampanya/);
  const edit=base+'/4';
  assert.match(await (await request(edit)).text(),/<option value="automatic" selected>/);
  const invalid=await request(edit,{body:{...fields,revision:'1',application_mode:'unsupported'}});
  assert.equal(invalid.status,422);
  assert.match(await invalid.text(),/id="coupon-application_mode-error"/);
  const duplicated=new URLSearchParams({...fields,revision:'1',application_mode:'automatic'});
  duplicated.append('application_mode','code');
  assert.equal((await request(edit,{body:duplicated})).status,422);
  assert.equal(row.application_mode,'automatic');
  assert.equal((await request(edit,{body:{...fields,revision:'1',application_mode:'code'}})).status,303);
  assert.match(await (await request(edit)).text(),/<option value="code" selected>/);
});

test('quantity campaigns save both counts, use the existing scope, and reopen for editing',async t=>{
  let row;
  let productParams;
  const request=await openRoutes(t,async(sql,params)=>{
    if (sql.startsWith('SELECT p.id')) return [[{id:31,name:'Koşu modeli',brand:'Kaya',status:'published'}]];
    if (sql.startsWith('SELECT')) return [[row]];
    if (sql.startsWith('INSERT INTO coupon_products')) {
      productParams=params;
      return [{affectedRows:1}];
    }
    assert.match(sql,/buy_quantity,pay_quantity/);
    assert.equal(params[2],null);
    assert.deepEqual(params.slice(9),['automatic',3,2]);
    row={id:4,code:params[0],kind:params[1],value:params[2],minimum_subtotal:params[3],application_mode:params[9],
      buy_quantity:params[10],pay_quantity:params[11],revision:1,active:1,starts_at:'2030-02-28T05:30:00Z',
      ends_at:'2030-03-01T11:25:00Z',effective_status:'scheduled',usage_count:0};
    return [{insertId:4}];
  });
  const path=base+'/yeni?tur=otomatik&kural=adet';
  const form=await (await request(path)).text();
  assert.match(form,/<option value="buy_x_pay_y" selected>/);
  assert.match(form,/<option value="automatic" selected>/);
  assert.match(form,/for="coupon-buy_quantity"/);
  assert.match(form,/for="coupon-pay_quantity"/);
  const response=await request(base,{body:{...fields,kind:'buy_x_pay_y',application_mode:'automatic',
    buy_quantity:'3',pay_quantity:'2',product_ids:'31',value:''}});
  assert.equal(response.status,303);
  assert.deepEqual(productParams,[4,31]);
  assert.match(await (await request(base)).text(),/<dt>İndirim<\/dt><dd>3 al 2 öde<\/dd>/);
  const edit=await (await request(base+'/4')).text();
  assert.match(edit,/name="buy_quantity"[^>]*value="3"/);
  assert.match(edit,/name="pay_quantity"[^>]*value="2"/);
});

test('quantity campaigns reject manual mode and invalid counts without discarding valid draft values',async t=>{
  const request=await openRoutes(t,()=>assert.fail('invalid quantity rule must not write'));
  const valid={...fields,kind:'buy_x_pay_y',application_mode:'automatic',buy_quantity:'3',pay_quantity:'2',value:''};
  for (const [field,value] of [['buy_quantity','1'],['buy_quantity','4294967296'],['pay_quantity','3'],
    ['pay_quantity','0'],['pay_quantity','1.5'],['application_mode','code']]) {
    const response=await request(base,{body:{...valid,[field]:value}});
    assert.equal(response.status,422);
    const form=await response.text();
    assert.match(form,new RegExp(`href="#coupon-${field}"`));
    if (field!=='buy_quantity') assert.match(form,/name="buy_quantity"[^>]*value="3"/);
    assert.match(form,/<option value="buy_x_pay_y" selected>/);
  }
  const duplicate=new URLSearchParams(valid);
  duplicate.append('buy_quantity','4');
  assert.equal((await request(base,{body:duplicate})).status,422);
});

test('coupon creation converts Istanbul times and accepts Turkish decimals',async t=>{
  const writes = [];
  const request = await openRoutes(t,async(sql,params)=>{
    if (!/^\s*INSERT INTO coupons\b/i.test(sql)) return [[]];
    writes.push(params);
    if (writes.length > 1) throw Object.assign(new Error('Duplicate entry'),{code:'ER_DUP_ENTRY'});
    return [{insertId:4}];
  });
  const list = await request(base);
  assert.match(list.headers.get('cache-control'),/private, no-store/);
  assert.match(await list.text(),/href="\/yonetim\/kuponlar\/yeni"/);
  const form = await request(base+'/yeni');
  assert.equal(form.status,200);
  const html = await form.text();
  assert.match(html,/name="_csrf" value="test-csrf"/);
  assert.match(html,/type="datetime-local"[^>]*name="starts_at"/);
  for (const name of ['total_usage_limit','per_user_usage_limit']) {
    assert.match(html,new RegExp(`for="coupon-${name}"`));
    assert.match(html,new RegExp(`name="${name}"[^>]*value=""[^>]*inputmode="numeric"`));
  }
  const created = await request(base,{body:fields});
  assert.equal(created.status,303);
  assert.equal(created.headers.get('location'),base+'?kaydedildi=1');
  assert.deepEqual(writes[0],['KAYA-10','percent','12.50','600.25','2030-02-28 05:30:00','2030-03-01 11:25:00',1,null,null,'code',null,null]);
  const duplicate = await request(base,{body:{...fields,code:'KAYA-10'}});
  assert.equal(duplicate.status,422);
  assert.match(await duplicate.text(),/id="coupon-code-error"/);
});

test('coupon limits accept positive whole numbers and report invalid or repeated fields',async t=>{
  const writes = [];
  const request = await openRoutes(t,async(sql,params)=>{
    writes.push(params);
    return [{insertId:4}];
  });
  const valid = {...fields,total_usage_limit:'4294967295',per_user_usage_limit:'1'};
  assert.equal((await request(base,{body:valid})).status,303);
  assert.deepEqual(writes[0].slice(7,9),[4294967295,1]);
  for (const [name,value] of [
    ['total_usage_limit','4294967296'],['total_usage_limit','0'],['per_user_usage_limit','1.5'],
    ['per_user_usage_limit','-1'],['per_user_usage_limit','2e1']
  ]) {
    const response = await request(base,{body:{...valid,[name]:value}});
    assert.equal(response.status,422);
    const html = await response.text();
    assert.match(html,new RegExp(`name="${name}"[^>]*aria-invalid="true"[^>]*value="${value.replace('.','\\.')}"`));
    assert.match(html,new RegExp(`href="#coupon-${name}"`));
  }
  const duplicate = new URLSearchParams(valid);
  duplicate.append('per_user_usage_limit','2');
  const repeated = await request(base,{body:duplicate});
  assert.equal(repeated.status,422);
  assert.match(await repeated.text(),/id="coupon-per_user_usage_limit-error"/);
  assert.equal(writes.length,1);
});

test('invalid coupon rules keep draft values and link errors to their fields',async t=>{
  const request = await openRoutes(t,()=>assert.fail('invalid forms must not write to the database'));
  const response = await request(base,{body:{...fields,code:'bad code',value:'100',minimum_subtotal:'-1',starts_at:'2030-02-30T08:30'}});
  assert.equal(response.status,422);
  const html = await response.text();
  for (const name of ['code','value','minimum_subtotal','starts_at']) {
    assert.match(html,new RegExp(`href="#coupon-${name}"`));
    assert.match(html,new RegExp(`id="coupon-${name}-error"`));
  }
  assert.match(html,/value="bad code"/);
  const reversed = await request(base,{body:{...fields,ends_at:fields.starts_at}});
  assert.equal(reversed.status,422);
  assert.match(await reversed.text(),/id="coupon-ends_at-error"/);
});

test('Istanbul dates on either side of a historical clock change keep their own UTC offsets',async t=>{
  const writes = [];
  const request = await openRoutes(t,async(sql,params)=>{
    writes.push(params.slice(4,6));
    return [{insertId:1}];
  });
  const dates = {...fields,starts_at:'2015-03-29T02:30',ends_at:'2015-03-29T04:30'};
  assert.equal((await request(base,{body:dates})).status,303);
  assert.deepEqual(writes,[['2015-03-29 00:30:00','2015-03-29 01:30:00']]);
  assert.equal((await request(base,{body:{...dates,starts_at:'2015-03-29T03:30'}})).status,422);
  assert.equal(writes.length,1);
});

test('coupon edits display completed uses, save and clear limits, and preserve stale drafts',async t=>{
  const row = {id:4,code:'KAYA-10',kind:'percent',value:'12.50',minimum_subtotal:'600.25',revision:2,active:1,
    starts_at:'2030-02-28T05:30:00Z',ends_at:'2030-03-01T11:25:00Z',effective_status:'scheduled',
    total_usage_limit:20,per_user_usage_limit:3,usage_count:12};
  let revision = 2;
  const request = await openRoutes(t,async(sql,params)=>{
    if (/^\s*SELECT\b/i.test(sql)) {
      assert.match(sql,/FROM payment_attempts\b[\s\S]+coupon_id\s*=\s*c\.id\s+AND\s+a\.status\s*=\s*'paid'/i);
      return [[row]];
    }
    assert.match(sql,/where id\s*=\s*\?\s+and revision\s*=\s*\?/i);
    const [code,,value,,,,active,total_usage_limit,per_user_usage_limit,application_mode,,,id,requestedRevision] = params;
    assert.equal(id,4);
    if (requestedRevision !== revision) return [{affectedRows:0}];
    revision += 1;
    Object.assign(row,{code,value,active,revision,total_usage_limit,per_user_usage_limit,application_mode,effective_status:active ? 'scheduled' : 'paused'});
    return [{affectedRows:1}];
  });
  const edit = base+'/4';
  const opened = await request(edit);
  const form = await opened.text();
  assert.match(form,/name="revision"[^>]*value="2"/);
  assert.match(form,/name="starts_at"[^>]*value="2030-02-28T08:30"/);
  assert.match(form,/name="total_usage_limit"[^>]*value="20"/);
  assert.match(form,/name="per_user_usage_limit"[^>]*value="3"/);
  assert.match(form,/<strong>12<\/strong> kez kullanıldı/);
  const scheduled = await request(base);
  const list = await scheduled.text();
  assert.match(list,/Planlandı/);
  assert.match(list,/<dt>Kullanıldı<\/dt><dd>12 kez<\/dd>/);
  assert.match(list,/<dt>Toplam limit<\/dt><dd>20<\/dd>/);
  assert.match(list,/<dt>Kişi başı limit<\/dt><dd>3<\/dd>/);
  const {active,...paused} = fields;
  assert.equal((await request(edit,{body:{...paused,code:'KAYA-NEW',revision:'2',total_usage_limit:'',per_user_usage_limit:'2'}})).status,303);
  const updated = await request(base);
  const updatedList = await updated.text();
  assert.match(updatedList,/KAYA-NEW[\s\S]*Duraklatıldı/);
  assert.match(updatedList,/<dt>Toplam limit<\/dt><dd>Sınırsız<\/dd>/);
  assert.match(updatedList,/<dt>Kişi başı limit<\/dt><dd>2<\/dd>/);
  const stale = await request(edit,{body:{...paused,code:'ESKI-FORM',revision:'2'}});
  assert.equal(stale.status,409);
  const conflict = await stale.text();
  assert.match(conflict,/value="ESKI-FORM"/);
  assert.match(conflict,/href="\/yonetim\/kuponlar\/4"/);
  assert.doesNotMatch(conflict,/type="submit"[^>]*>Kuponu kaydet/);
});

test('coupon scope changes are atomic, validate catalog IDs, and keep selected values visible',async t=>{
  const row = {id:4,code:'KAYA-10',kind:'percent',value:'12.50',minimum_subtotal:'600.25',revision:2,active:1,
    starts_at:'2030-02-28T05:30:00Z',ends_at:'2030-03-01T11:25:00Z',effective_status:'scheduled',usage_count:0};
  const brands = [{id:1,name:'Bir & <İki>'},{id:2,name:'Kaya'}];
  const categories = [{id:3,name:'Bot'},{id:4,name:'Spor'}];
  const writes = [];
  const products = [{id:5,name:'Kaya & Koşu',brand:'Kaya',status:'published'},{id:6,name:'Rota',brand:'Kaya',status:'draft'}];
  let selected = {brand_ids:[1],category_ids:[3],product_ids:[5]};
  let staged;
  let failInsert = false;
  const request = await openRoutes(t,{
    begin(){ staged = {...selected}; },
    commit(){ selected = staged; staged = null; },
    rollback(){ staged = null; },
    async query(sql,params){
      if (sql.includes('FROM coupons c')) return [[row]];
      if (/FROM brands\b/.test(sql)) return [brands];
      if (/FROM categories\b/.test(sql)) return [categories];
      if (/FROM products p\b/.test(sql)) {
        assert.match(sql,/WHERE p\.id IN \(\?(,\?)*\)/);
        return [products.filter(option=>params.includes(option.id))];
      }
      if (/^UPDATE coupons\b/.test(sql)) {
        assert.ok(staged);
        writes.push('coupon');
        return [{affectedRows:1}];
      }
      for (const [table, field, options] of [
        ['coupon_brands','brand_ids',brands],['coupon_categories','category_ids',categories],['coupon_products','product_ids',products]
      ]) {
        if (sql.startsWith(`DELETE FROM ${table}`)) {
          assert.ok(staged);
          staged[field] = [];
          return [{affectedRows:1}];
        }
        if (sql.includes(`FROM ${table}`)) {
          return [options.filter(option=>selected[field].includes(option.id)).map(option=>({...option,coupon_id:4}))];
        }
        if (sql.includes(`INTO ${table}`)) {
          assert.ok(staged);
          if (failInsert && table === 'coupon_products') throw Object.assign(new Error('Catalog row removed'),{code:'ER_NO_REFERENCED_ROW_2'});
          assert.equal(params[0],4);
          staged[field] = [...new Set([...staged[field],...params.filter((value,index)=>index%2===1)])];
          writes.push(field);
          return [{affectedRows:1}];
        }
      }
      assert.fail(`Unexpected query ${sql}`);
    }
  });
  const edit = base+'/4';
  const opened = await request(edit);
  assert.equal(opened.status,200);
  const form = await opened.text();
  assert.match(form,/Ürün kapsamı/);
  assert.match(form,/name="brand_ids" value="1" checked/);
  assert.match(form,/name="category_ids" value="3" checked/);
  assert.match(form,/name="product_ids" value="5"/);
  assert.match(form,/Bir &amp; &lt;İki&gt;/);
  assert.match(await (await request(base)).text(),/Bir &amp; &lt;İki&gt;[\s\S]*Bot[\s\S]*Kaya &amp; Koşu/);

  const bad = new URLSearchParams({...fields,revision:'2',category_ids:'4'});
  bad.append('brand_ids','99');
  bad.append('brand_ids','2');
  bad.append('product_ids','99');
  bad.append('product_ids','6');
  const invalid = await request(edit,{body:bad});
  assert.equal(invalid.status,422);
  const invalidForm = await invalid.text();
  assert.match(invalidForm,/href="#coupon-brand_ids"/);
  assert.match(invalidForm,/name="brand_ids" value="2" checked/);
  assert.match(invalidForm,/name="category_ids" value="4" checked/);
  assert.match(invalidForm,/href="#coupon-product_ids"/);
  assert.match(invalidForm,/name="product_ids" value="6"/);
  assert.equal(writes.length,0);

  const valid = new URLSearchParams({...fields,revision:'2',category_ids:'4'});
  valid.append('brand_ids','1');
  valid.append('brand_ids','2');
  valid.append('product_ids','6');
  valid.append('product_ids','5');
  failInsert = true;
  assert.equal((await request(edit,{body:valid})).status,422);
  assert.deepEqual(selected,{brand_ids:[1],category_ids:[3],product_ids:[5]});
  failInsert = false;
  writes.length = 0;
  assert.equal((await request(edit,{body:valid})).status,303);
  assert.deepEqual(writes,['coupon','brand_ids','category_ids','product_ids']);
  assert.deepEqual(selected,{brand_ids:[1,2],category_ids:[4],product_ids:[5,6]});
  assert.equal((await request(edit,{body:{...fields,revision:'2'}})).status,303);
  assert.deepEqual(selected,{brand_ids:[],category_ids:[],product_ids:[]});
});

test('product lookup returns bounded private results and searches literal catalog text',async t=>{
  const matches=[{id:7,name:'Model %_!',brand:'Marka',status:'published'}];
  let searches=0;
  const request=await openRoutes(t,async(sql,params)=>{
    searches++;
    assert.match(sql,/FROM products p/);
    assert.match(sql,/LIKE \? ESCAPE '!'/);
    assert.match(sql,/LIMIT 25\b/);
    assert.deepEqual(params,['%Model !%!_!!%','%Model !%!_!!%','%Model !%!_!!%']);
    return [matches];
  });
  for (const query of ['', '?q=a','?q='+encodeURIComponent('a'.repeat(101)),'?q=one&q=two']) {
    const empty=await request(base+'/urun-ara'+query);
    assert.deepEqual(await empty.json(),{items:[]});
  }
  const found=await request(base+'/urun-ara?q='+encodeURIComponent(' Model %_! '));
  assert.equal(found.status,200);
  assert.match(found.headers.get('cache-control'),/private, no-store/);
  assert.deepEqual(await found.json(),{items:matches});
  assert.equal(searches,1);
});
