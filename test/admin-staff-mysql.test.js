'use strict';

const assert = require('node:assert/strict');
const {createHash,randomBytes} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const test = require('node:test');
const mysql = require('mysql2/promise');
const {createApp} = require('../src/app');
const {createEmailOtp} = require('../src/email-otp');
const {newGoogleFlow,saveGoogleFlow} = require('../src/google-auth');

const staff = '/yonetim/yoneticiler';
const token = () => randomBytes(32).toString('hex');
const sessionDigest = value => createHash('sha256').update(value).digest('hex');

test('mağaza sahibi ekip erişimini mevcut müşteri hesaplarına verir ve geri alır', {
  skip: !process.env.KAYA_SCHEMA_TEST_PORT && 'Yerel MariaDB bağlantısı gerekir'
}, async t => {
  const settings = {host:'127.0.0.1',port:Number(process.env.KAYA_SCHEMA_TEST_PORT),user:process.env.KAYA_SCHEMA_TEST_USER,
    password:process.env.KAYA_SCHEMA_TEST_PASSWORD,timezone:'Z'};
  const database = 'kaya_test_staff_' + randomBytes(6).toString('hex');
  const db = await mysql.createConnection({...settings,multipleStatements:true});
  let server, pool, created = false;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) await pool.end();
    try { if (created) await db.query('DROP DATABASE ??',[database]); }
    finally { await db.end(); }
  });
  await db.query('CREATE DATABASE ??',[database]);
  created = true;
  await db.query('USE ??',[database]);
  await db.query(await readFile(require.resolve('../database/schema.sql'),'utf8'));
  await db.query(`INSERT INTO users(email,name,role,email_verified_at,google_subject) VALUES
    ('sahip@example.test','Kaya Sahibi','owner',UTC_TIMESTAMP(),NULL),
    ('ekip@example.test','Ekip & Bir','customer',UTC_TIMESTAMP(),NULL),
    ('dogrulanmamis@example.test','Doğrulanmamış Müşteri','customer',NULL,NULL),
    ('baska-sahip@example.test','Diğer Sahip','owner',UTC_TIMESTAMP(),NULL),
    ('google@example.test','Google Müşterisi','customer',NULL,'kaya-test-google-subject');`);

  pool = mysql.createPool({...settings,database,connectionLimit:4});
  const app = createApp({pool,config:{siteUrl:'http://127.0.0.1',production:false}});
  server = await new Promise(resolve => { const listener = app.listen(0,'127.0.0.1',() => resolve(listener)); });
  const origin = 'http://127.0.0.1:'+server.address().port;
  async function signInAs(userId) {
    const raw = token();
    const csrf = token();
    await db.execute('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [sessionDigest(raw),userId,csrf]);
    return {Cookie:'kaya-session='+raw,'X-CSRF-Token':csrf};
  }
  const request = (path,headers,form) => fetch(origin+path,{headers,method:form ? 'POST' : 'GET',redirect:'manual',
    body:form ? new URLSearchParams(form) : undefined});
  const owner = await signInAs(1);
  const customer = await signInAs(2);
  const grant = (email,headers=owner) => request(staff+'/ekle',headers,{email});
  const remove = (id,version,headers=owner) => request(`${staff}/${id}/kaldir`,headers,{version,confirm:'1'});
  const role = async id => (await db.execute('SELECT role FROM users WHERE id=?',[id]))[0][0]?.role;

  await t.test('ziyaretçi, müşteri ve geçersiz CSRF istekleri ekip yetkisini değiştiremez',async () => {
    assert.equal((await request(staff)).headers.get('location'),'/hesabim');
    assert.equal((await request(staff,customer)).status,403);
    assert.equal((await grant('ekip@example.test',customer)).status,403);
    assert.equal((await grant('ekip@example.test',{Cookie:owner.Cookie})).status,403);
    assert.equal((await grant('ekip@example.test',{...owner,Origin:'https://example.test'})).status,403);
    assert.equal(await role(2),'customer');
  });

  await t.test('mağaza sahibi hesapları korunur, doğrulanmamış ve bulunamayan hesaplara yetki verilmez',async () => {
    const page = await request(staff,owner);
    assert.equal(page.status,200);
    assert.match(page.headers.get('cache-control'),/no-store/);
    const html = await page.text();
    assert.match(html,/sahip@example\.test/);
    assert.doesNotMatch(html,/action="\/yonetim\/yoneticiler\/(?:1|4)\/kaldir"/);
    assert.equal((await grant('SAHIP@example.test')).status,403);
    assert.equal((await remove(1,'0')).status,403);
    assert.equal((await grant('baska-sahip@example.test')).status,403);
    assert.equal((await remove(4,'0')).status,403);
    assert.equal((await grant('dogrulanmamis@example.test')).status,422);
    assert.equal((await grant('olmayan@example.test')).status,404);
    assert.equal((await grant('geçersiz')).status,422);
    assert.equal(await role(1),'owner');
    assert.equal(await role(4),'owner');
    assert.equal(await role(3),'customer');
  });

  let admin;
  await t.test('eşzamanlı yetki verme tek değişiklik üretir ve mevcut oturumları ile bekleyen doğrulamaları iptal eder',async () => {
    await signInAs(2);
    await db.execute(`INSERT INTO password_resets(user_id,email,request_key,token_hash,requested_at,available_at,expires_at)
      VALUES(2,'ekip@example.test',?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP(),UTC_TIMESTAMP()+INTERVAL 1 HOUR)`,[token().slice(0,32),token()]);
    await db.execute(`INSERT INTO email_changes(user_id,old_email,new_email,request_key,token_hash,requested_at,available_at,expires_at)
      VALUES(2,'ekip@example.test','yeni@example.test',?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP(),UTC_TIMESTAMP()+INTERVAL 1 HOUR)`,
    [token().slice(0,32),token()]);
    await createEmailOtp(db,{user:{id:2,email:'ekip@example.test'},token:token(),purpose:'login'});
    await saveGoogleFlow(db,newGoogleFlow(),origin,token(),2,false);
    const results = await Promise.all([
      grant('  EKIP@EXAMPLE.TEST  '),
      request(staff+'/ekle',owner,{email:'ekip@example.test',role:'owner',user_id:'4'})
    ]);
    assert.deepEqual(results.map(response => response.status).sort(),[303,409]);
    assert.equal(await role(2),'admin');
    assert.equal(await role(4),'owner');
    const [[pending]] = await db.execute(`SELECT
      (SELECT COUNT(*) FROM sessions WHERE user_id=2) AS sessions,
      (SELECT COUNT(*) FROM password_resets WHERE user_id=2) AS password_resets,
      (SELECT COUNT(*) FROM email_changes WHERE user_id=2) AS email_changes,
      (SELECT COUNT(*) FROM email_otp_challenges WHERE user_id=2) AS email_otp_challenges,
      (SELECT COUNT(*) FROM google_signin_states WHERE user_id=2) AS google_signin_states`);
    assert.deepEqual(Object.values(pending),[0,0,0,0,0]);
    assert.equal((await request('/yonetim',customer)).headers.get('location'),'/hesabim');
    const [events] = await db.execute(`SELECT actor_id,actor_name,subject_id,subject_label,subject_reference,before_value,after_value
      FROM management_activity WHERE kind='staff_role'`);
    assert.deepEqual(events,[{actor_id:1,actor_name:'Kaya Sahibi',subject_id:2,subject_label:'Ekip & Bir',subject_reference:'ekip@example.test',
      before_value:'customer',after_value:'admin'}]);
    admin = await signInAs(2);
  });

  await t.test('yeni yönetici paneli kullanır, ekip yönetimi ve rol kayıtlarını açamaz',async () => {
    for (const path of ['/yonetim', '/yonetim/urunler','/yonetim/siparisler','/yonetim/musteriler','/yonetim/islem-gecmisi']) {
      const response = await request(path,admin);
      assert.equal(response.status,200,path);
      assert.doesNotMatch(await response.text(),/href="\/yonetim\/yoneticiler"|ekip@example\.test|value="staff"/,path);
    }
    const note = '/yonetim/musteriler/3/notlar';
    assert.equal((await request(note,admin,{note:'Yönetici destek notu',request_key:'a'.repeat(32)})).status,303);
    assert.equal((await request(staff,admin)).status,403);
    assert.equal((await remove(2,'1',admin)).status,403);
    assert.equal((await grant('google@example.test',admin)).status,403);
    const hidden = await request('/yonetim/islem-gecmisi?tur=staff&q=ekip@example.test',admin);
    assert.equal(hidden.status,200);
    assert.doesNotMatch(await hidden.text(),/Ekip &amp; Bir|Yönetici yetkisi/);
    const visible = await request('/yonetim/islem-gecmisi?tur=staff&q=ekip@example.test',owner);
    assert.equal(visible.status,200);
    assert.match(await visible.text(),/Ekip &amp; Bir/);
  });

  await t.test('yetkinin kaldırılması hesap ve kimlik bağlarını korur, eski form yeni atamayı geri alamaz',async () => {
    const page = await (await request(staff,owner)).text();
    assert.match(page,/action="\/yonetim\/yoneticiler\/2\/kaldir"[\s\S]*name="version" value="1"/);
    assert.match(page,/Ekip &amp; Bir/);
    assert.equal((await request(staff+'/2/kaldir',owner,{version:'1'})).status,422);
    const results = await Promise.all([remove(2,'1'),remove(2,'1')]);
    assert.deepEqual(results.map(response => response.status).sort(),[303,409]);
    assert.equal(await role(2),'customer');
    assert.equal((await request('/yonetim',admin)).headers.get('location'),'/hesabim');
    assert.equal((await request('/yonetim',await signInAs(2))).status,403);
    assert.equal((await grant('ekip@example.test')).status,303);
    assert.equal((await remove(2,'1')).status,409);
    assert.equal(await role(2),'admin');
    assert.equal((await grant('google@example.test')).status,303);
    assert.equal((await remove(5,'1')).status,303);
    const [[account]] = await db.execute('SELECT role,google_subject FROM users WHERE id=5');
    assert.deepEqual(account,{role:'customer',google_subject:'kaya-test-google-subject'});
    const [events] = await db.execute(`SELECT before_value,after_value FROM management_activity
      WHERE kind='staff_role' AND subject_id=2 ORDER BY id`);
    assert.deepEqual(events,[{before_value:'customer',after_value:'admin'},{before_value:'admin',after_value:'customer'},
      {before_value:'customer',after_value:'admin'}]);
  });
});
