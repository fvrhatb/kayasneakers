'use strict';

const assert=require('node:assert/strict');
const {createHash,createHmac}=require('node:crypto');
const test=require('node:test');

const token='a'.repeat(64);
const digest=createHash('sha256').update(token).digest('hex');
const sessionHash='b'.repeat(64);
const code='012345';
const makeHash=value=>createHmac('sha256',token).update(value).digest('hex');

function fixture({purpose='login',expired=false,verified=true,email='account@example.test',actorActive=true,mailStatus='previewed'}={}) {
  const user={id:7,email,role:'customer',email_verified:Number(verified),email_otp_enabled:Number(purpose!=='enable')};
  let challenge={user_id:user.id,recipient:'account@example.test',purpose,code_hash:makeHash(code),delivery_code:code,
    delivery_status:mailStatus,failed_attempts:0,expired:Number(expired),actor_active:Number(actorActive),
    actor_session_hash:purpose==='login'?null:sessionHash,resume_checkout:1};
  const operations=[];
  const db={
    async execute(sql,parameters) {
      if (/FROM users u\b/.test(sql)) { operations.push('user lock'); return [[{...user}]]; }
      if (sql.startsWith('SELECT') && /FROM email_otp_challenges\b/.test(sql)) {
        operations.push('challenge lock');
        return [[challenge]];
      }
      if (/FROM sessions\b/.test(sql)) { operations.push('session lock'); return [[actorActive?{user_id:user.id}:null]]; }
      if (sql.startsWith('UPDATE email_otp_challenges')) {
        assert.ok(parameters.includes(digest));
        operations.push('attempt');
        challenge.failed_attempts++;
        return [];
      }
      assert.match(sql,/^DELETE FROM email_otp_challenges/);
      assert.ok(parameters.includes(digest));
      operations.push('deleted');
      challenge=null;
      return [];
    },
    async query(){},async beginTransaction(){},async commit(){},async rollback(){},release(){}
  };
  const pool={
    async execute(sql,parameters) {
      assert.match(sql,/FROM email_otp_challenges/);
      assert.equal(parameters[0],digest);
      if (!challenge || sql.includes('JOIN users') && (!verified || email!==challenge.recipient || expired)) return [[]];
      return [[challenge]];
    },
    async getConnection(){return db;}
  };
  return {pool,operations};
}

test('doğrulama kodu özeti çereze bağlıdır ve gönderim için altı rakam saklanır',async()=>{
  const {createEmailOtp}=require('../src/email-otp');
  const db={async execute(sql,parameters) {
    assert.match(sql,/INSERT INTO email_otp_challenges/);
    const [storedHash,userId,email,purpose,codeHash,deliveryCode]=parameters;
    assert.deepEqual([storedHash,userId,email,purpose],[digest,7,'account@example.test','login']);
    assert.match(deliveryCode,/^\d{6}$/);
    assert.equal(codeHash,makeHash(deliveryCode));
    assert.ok(!parameters.includes(token));
  }};
  await createEmailOtp(db,{user:{id:7,email:'account@example.test',email_verified:1,email_otp_enabled:1},token,purpose:'login'});
});

test('kod yalnız eşleşen giriş işlemi veya oturum için ve bir kez kullanılabilir',async()=>{
  const {consumeEmailOtp}=require('../src/email-otp');
  const assertNoCompletion=()=>assert.fail('giriş tamamlanmamalı');
  const {pool,operations}=fixture({purpose:'disable'});
  const invalidActor=await consumeEmailOtp(pool,{token,code,actor:{id:7,sessionHash:'c'.repeat(64)}},assertNoCompletion);
  assert.equal(invalidActor.outcome,'invalid');
  const actor={id:7,sessionHash};
  const result=await consumeEmailOtp(pool,{token,code,actor},async(_db,{user,purpose,resumeCheckout})=>{
    assert.equal(user.id,7);
    assert.equal(purpose,'disable');
    assert.equal(resumeCheckout,true);
    assert.deepEqual(operations.slice(-4),['user lock','challenge lock','session lock','deleted']);
    return 'done';
  });
  assert.deepEqual(result,{outcome:'success',purpose:'disable',result:'done'});
  assert.equal((await consumeEmailOtp(pool,{token,code,actor},assertNoCompletion)).outcome,'invalid');
  const guest=fixture();
  assert.equal((await consumeEmailOtp(guest.pool,{token,code,actor},assertNoCompletion)).outcome,'invalid');
});

test('beş hatalı deneme veya geçmiş süre tek kullanımlık kodu engeller',async()=>{
  const {consumeEmailOtp}=require('../src/email-otp');
  const assertNoCompletion=()=>assert.fail('giriş tamamlanmamalı');
  const {pool}=fixture();
  for(let i=0;i<4;i++) {
    assert.equal((await consumeEmailOtp(pool,{token,code:'999999'},assertNoCompletion)).outcome,'wrong');
  }
  assert.equal((await consumeEmailOtp(pool,{token,code:'999999'},assertNoCompletion)).outcome,'locked');
  assert.equal((await consumeEmailOtp(pool,{token,code},assertNoCompletion)).outcome,'invalid');
  assert.equal((await consumeEmailOtp(fixture({expired:true}).pool,{token,code},assertNoCompletion)).outcome,'expired');
  assert.equal((await consumeEmailOtp(fixture({email:'new@example.test'}).pool,{token,code},assertNoCompletion)).outcome,'invalid');
});

test('e-posta kodunun önizlemesi yalnız yerel önizleme ve geçerli oturum için gösterilir',async()=>{
  const {emailOtpAvailable,readEmailOtp}=require('../src/email-otp');
  const config={siteUrl:'http://127.0.0.1:3217',mail:{mode:'preview'}};
  const {pool}=fixture({purpose:'enable'});
  const actor={id:7,sessionHash};
  assert.equal(emailOtpAvailable(config),true);
  assert.equal(emailOtpAvailable({...config,production:true}),false);
  assert.equal(emailOtpAvailable({...config,siteUrl:'https://shop.example.test'}),false);
  assert.equal(emailOtpAvailable({...config,db:{host:'db.example.test'}}),false);
  assert.deepEqual(await readEmailOtp(pool,token,actor,config),{purpose:'enable',mailStatus:'previewed',previewCode:code});
  assert.deepEqual(await readEmailOtp(pool,token,actor,{...config,production:true}),{purpose:'enable',mailStatus:'previewed'});
  assert.deepEqual(await readEmailOtp(pool,token,actor,{...config,mail:{mode:'local-smtp',testTo:'account@example.test'}}),
    {purpose:'enable',mailStatus:'previewed'});
  assert.equal(await readEmailOtp(pool,token,{id:8,sessionHash},config),null);
  assert.equal(await readEmailOtp(fixture({purpose:'enable',actorActive:false}).pool,token,actor,config),null);
});
