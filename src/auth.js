'use strict';

const express = require('express');
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { hashPassword, verifyPassword, accountDetails, normalizedEmail, normalizedName, validNewPassword,
  replacePasswordAndRevokeSessions,lockActiveSession } = require('./auth-password');
const { accountPage, forbidden } = require('./auth-view');
const { guestIdentity } = require('./cart');
const { adoptGuestCart, reserveCart, transaction, CartError } = require('./cart-service');
const { callbackPath, newGoogleFlow, googleAuthorizationUrl, exchangeGoogleCode, saveGoogleFlow,
  consumeGoogleFlow, linkGoogleAccount, googleAccount } = require('./google-auth');
const { consumeOrderReturn } = require('./order-login');
const { consumeStockAlertReturn } = require('./stock-alerts');
const { verificationPage } = require('./email-verification-view');
const { verificationPath,verificationProfile,emailVerified,emailVerificationInfo,queueEmailVerification,
  resendEmailVerification,confirmEmailVerification } = require('./email-verification');
const { orderMailAddress } = require('./order-mail-transport');
const { passwordResetPage } = require('./password-reset-view');
const { forgotPasswordPath,resetPasswordPath,queuePasswordReset,resetPassword } = require('./password-reset');
const { emailChangePage } = require('./email-change-view');
const { emailChangeConfirmPath,emailChangeProfile,emailChangeMailEnabled,emailChangeInfo,
  requestEmailChange,confirmEmailChange } = require('./email-change');
const { accountSessionsPage } = require('./account-sessions-view');
const { accountSessionsPath,sessionPage,sessionDeviceLabel,sessionTouchInterval,validSessionControlId,
  activeSessions,revokeAccountSession,revokeOtherSessions } = require('./account-sessions');
const { knownDeviceLifetime,registerLoginDevice } = require('./login-devices');
const { loginReportPath,reportUnrecognizedLogin } = require('./login-report');
const { loginReportPage } = require('./login-report-view');
const { emailOtpPage } = require('./email-otp-view');
const { emailOtpPath,emailOtpSettingsPath,emailOtpLifetimeMinutes,emailOtpAvailable,createEmailOtp,readEmailOtp,consumeEmailOtp } = require('./email-otp');
const { hasManagementAccess } = require('./roles');

const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const localClients=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const sessionTouchDue=`(last_seen_at IS NULL OR last_seen_at<=TIMESTAMPADD(MINUTE,-${sessionTouchInterval},UTC_TIMESTAMP(6)))`;
const makeToken = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest('hex');

function validToken(value) {
  return typeof value === 'string' && value.length === 64 && /^[0-9a-f]+$/.test(value);
}

function cookieToken(req, name) {
  const values = (req.get('Cookie') || '').split(';').map(part => part.trim()).filter(part => part.startsWith(name + '='));
  if (values.length !== 1) return '';
  const value = values[0].slice(name.length + 1);
  return validToken(value) ? value : '';
}

async function takeAttempt(pool, scope, identifier, limit) {
  const key = digest(scope + ':' + identifier);
  await pool.execute(`INSERT INTO login_limits (key_hash, attempts, expires_at)
    VALUES (?, 1, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE))
    ON DUPLICATE KEY UPDATE attempts = IF(expires_at <= UTC_TIMESTAMP(), 1, LEAST(attempts + 1, 100000)),
    expires_at = IF(expires_at <= UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE), expires_at)`, [key]);
  const [[row]] = await pool.execute('SELECT attempts FROM login_limits WHERE key_hash = ?', [key]);
  return row && row.attempts <= limit;
}

function requireOwner(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.user) return res.redirect(303, '/hesabim');
  if (req.user.role !== 'owner') return forbidden(req, res, 'Bu alana yalnızca mağaza sahibi erişebilir.');
  return next();
}

function requireManagementAccess(req,res,next) {
  res.set('Cache-Control','private, no-store');
  if (!req.user) return res.redirect(303,'/hesabim');
  if (!hasManagementAccess(req.user.role)) return forbidden(req,res,'Bu alanı açmak için yönetim yetkisi gerekir.');
  return next();
}

function createAuth({ pool, config, googleExchange = exchangeGoogleCode }) {
  const router = express.Router();
  const prefix = config.production ? '__Host-' : '';
  const sessionName = prefix + 'kaya-session';
  const formName = prefix + 'kaya-form';
  const deviceName = prefix + 'kaya-device';
  const otpName = prefix + 'kaya-email-otp';
  const deviceToken = req=>cookieToken(req,deviceName) || makeToken();
  const cookieOptions = { httpOnly: true, secure: config.production, sameSite: 'lax', path: '/' };
  const site = new URL(config.siteUrl);
  const origins = new Map([[site.host, site.origin]]);
  if (!config.production && ['localhost','127.0.0.1'].includes(site.hostname)) {
    const alias = new URL(site);
    alias.hostname = site.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    origins.set(alias.host, alias.origin);
  }
  const requestSite = req => origins.get(req.get('Host')) || site.origin;

  router.use(async (req, res, next) => {
    req.user = null;
    const session = cookieToken(req, sessionName);
    const formToken = cookieToken(req, formName);
    res.locals.csrfToken = formToken;
    res.locals.googleAvailable = Boolean(config.google);
    const personal = /^\/(?:hesabim|yonetim|odeme|sepet)(?:\/|$)/i.test(req.path);
    if (personal || session || !['GET', 'HEAD'].includes(req.method)) res.set('Cache-Control', 'private, no-store');
    if (session) {
      const sessionHash=digest(session);
      const [[row]] = await pool.execute(`SELECT u.id, u.email, u.name, u.role, u.google_subject IS NOT NULL AS google_connected, s.csrf_token,
        ${emailVerified} AS email_verified,u.email_otp_enabled,u.password_hash IS NOT NULL AS has_password,${sessionTouchDue} AS touch_due
        FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP()`, [sessionHash]);
      if (row) {
        const {csrf_token,touch_due,...user}=row;
        req.user = user;
        req.sessionHash = sessionHash;
        res.locals.csrfToken = csrf_token;
        if (touch_due) await pool.execute(`UPDATE sessions SET last_seen_at=UTC_TIMESTAMP(6),device_label=COALESCE(device_label,?)
          WHERE token_hash=? AND expires_at>UTC_TIMESTAMP() AND ${sessionTouchDue}`,
        [sessionDeviceLabel(req.get('User-Agent')),sessionHash]);
      }
      // A stale request must not clear a cookie issued by a concurrent sign-in or password change.
    }
    if (req.method === 'GET' && /^\/(?:hesabim(?:\/|$)|urun\/|sepet(?:\/|$)|odeme(?:\/|$))/i.test(req.path)) {
      if (!res.locals.csrfToken) {
        res.locals.csrfToken = makeToken();
        res.cookie(formName, res.locals.csrfToken, { ...cookieOptions, maxAge: 3600000 });
      }
      if (!req.user && /^\/(?:urun\/|sepet(?:\/|$))/i.test(req.path)) guestIdentity(req,res,config,true);
    }
    if (req.method==='GET' && !req.user && /^\/hesabim\/?$/i.test(req.path) && !cookieToken(req,deviceName)) {
      res.cookie(deviceName,makeToken(),{...cookieOptions,maxAge:knownDeviceLifetime});
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const supplied = req.body?._csrf ?? req.get('X-CSRF-Token');
      const expected = res.locals.csrfToken;
      const requestOrigin = req.get('Origin');
      if ((requestOrigin && requestOrigin !== requestSite(req)) || !validToken(supplied) || !validToken(expected) ||
          !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
        return forbidden(req, res, 'Formun süresi dolmuş olabilir. Sayfayı yenileyip yeniden dene.');
      }
    }
    return next();
  });

  async function showAccount(req,res,options={}) {
    if (!req.user) return accountPage(req,res,options);
    const [verification,emailChange]=await Promise.all([
      emailVerificationInfo(pool,req.user,config),emailChangeInfo(pool,req.user,config)
    ]);
    return accountPage(req,res,{verification,...options,emailChange:{...emailChange,...options.emailChange},
      twoStep:{available:emailOtpAvailable(config),...options.twoStep}});
  }

  router.get('/hesabim', (req, res, next) => {
    if (req.user && req.query.devam === 'odeme' && !req.query.google) return res.redirect(303,'/odeme');
    if (req.user && !req.query.google && req.query.kaydedildi !== '1') return next();
    return showAccount(req,res,{active:req.query.mod === 'kayit' ? 'kayit' : 'giris',
      saved:req.query.kaydedildi === '1',googleStatus:req.query.google});
  });

  router.get('/hesabim/profil',(req,res)=>req.user ? showAccount(req,res,{saved:req.query.kaydedildi === '1',googleStatus:req.query.google,
    passwordChange:{saved:req.query.sifre === 'guncellendi'},emailChange:{saved:req.query.eposta === 'guncellendi'},
    twoStep:{saved:req.query.ikiAdim}})
    : res.redirect(303,'/hesabim'));

  async function showSessions(req,res,pageNumber,feedback={}) {
    const currentHash=digest(cookieToken(req,sessionName));
    const result=await activeSessions(pool,{userId:req.user.id,currentHash,pageNumber});
    if (pageNumber>1 && !result.sessions.length && !feedback.error) {
      return res.redirect(303,accountSessionsPath+(feedback.notice?'?sonuc=kapandi':''));
    }
    return accountSessionsPage(req,res,{...result,pageNumber,...feedback});
  }

  router.get(accountSessionsPath,(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    const result=req.query.sonuc;
    if (result==='digerleri-kapandi') return showSessions(req,res,1,{notice:'Diğer tüm oturumlar kapatıldı.'});
    return showSessions(req,res,sessionPage(req.query.sayfa),{notice:result==='kapandi' ? 'Oturum kapatıldı.' : ''});
  });

  router.post(accountSessionsPath+'/kapat',async(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    const targetId=req.body?.id;
    const pageNumber=sessionPage(req.body?.sayfa);
    if (!validSessionControlId(targetId)) return showSessions(req,res,pageNumber,{status:422,error:'Oturum seçimini kontrol et.'});
    const outcome=await revokeAccountSession(pool,{userId:req.user.id,currentHash:digest(cookieToken(req,sessionName)),targetId});
    if (outcome==='stale') return res.redirect(303,'/hesabim');
    if (outcome==='current') {
      res.clearCookie(sessionName,cookieOptions);
      res.clearCookie(formName,cookieOptions);
      return res.redirect(303,'/hesabim');
    }
    if (outcome==='missing') return showSessions(req,res,pageNumber,{status:404,error:'Bu oturum artık açık değil.'});
    return res.redirect(303,accountSessionsPath+'?sonuc=kapandi'+(pageNumber>1?'&sayfa='+pageNumber:''));
  });

  router.post(accountSessionsPath+'/digerlerini-kapat',async(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    const currentHash=digest(cookieToken(req,sessionName));
    const result=await revokeOtherSessions(pool,{userId:req.user.id,currentHash});
    return res.redirect(303,result==='stale' ? '/hesabim' : accountSessionsPath+'?sonuc=digerleri-kapandi');
  });

  const otpProfile='/hesabim/profil#iki-adimli-dogrulama';
  const otpActor=req=>req.user ? {id:req.user.id,sessionHash:digest(cookieToken(req,sessionName))} : null;
  const otpUnavailable='Doğrulama e-postası şu anda gönderilemiyor. Biraz sonra yeniden dene.';

  function sendToOtp(res,token,resumeCheckout=false) {
    res.cookie(otpName,token,{...cookieOptions,maxAge:emailOtpLifetimeMinutes*60000});
    return res.redirect(303,emailOtpPath+(resumeCheckout?'?devam=odeme':''));
  }

  async function showOtp(req,res,options={}) {
    const pending=await readEmailOtp(pool,cookieToken(req,otpName),otpActor(req),config);
    const previewCode=localClients.has(req.ip) ? pending?.previewCode : undefined;
    return emailOtpPage(req,res,{purpose:req.user?'enable':'login',expired:!pending,resumeCheckout:req.query.devam==='odeme',
      ...pending,previewCode,...options});
  }

  router.get(emailOtpPath,(req,res)=>showOtp(req,res));

  router.post(emailOtpSettingsPath,async(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    const actor=otpActor(req);
    const purpose=req.body?.action;
    const error=(status,message)=>showAccount(req,res,{status,twoStep:{error:message}});
    if (!['enable','disable'].includes(purpose)) return error(422,'İki adımlı doğrulama işlemini kontrol et.');
    if (!emailOtpAvailable(config)) return error(503,otpUnavailable);
    const token=makeToken();
    await pool.execute('DELETE FROM login_limits WHERE expires_at<=UTC_TIMESTAMP() LIMIT 32');
    const result=await transaction(pool,async db=>{
      const [[user]]=await db.execute(`SELECT u.id,u.email,u.email_otp_enabled,${emailVerified} AS email_verified
        FROM users u WHERE u.id=? FOR UPDATE`,[actor.id]);
      if (!user || !await lockActiveSession(db,actor.id,actor.sessionHash)) return 'stale';
      if (!user.email_verified || !orderMailAddress(user.email)) return 'unverified';
      if (Boolean(user.email_otp_enabled)===(purpose==='enable')) return 'unchanged';
      if (!await takeAttempt(db,'email-otp:issue:user',actor.id,8)) return 'limited';
      await createEmailOtp(db,{user,token,purpose,actorSessionHash:actor.sessionHash});
      return 'queued';
    });
    if (result==='stale') return res.redirect(303,'/hesabim');
    if (result==='unverified') return error(422,'Önce hesabındaki e-posta adresini doğrula.');
    if (result==='unchanged') return res.redirect(303,otpProfile);
    if (result==='limited') {
      res.set('Retry-After','900');
      return error(429,'Çok fazla kod istendi. 15 dakika sonra yeniden dene.');
    }
    return sendToOtp(res,token);
  });

  router.post(emailOtpPath,async(req,res)=>{
    const token=cookieToken(req,otpName);
    const code=req.body?.code;
    if (!token) return showOtp(req,res,{status:422});
    if (typeof code!=='string' || !/^[0-9]{6}$/.test(code)) {
      return showOtp(req,res,{status:422,error:'E-postandaki altı basamaklı kodu gir.'});
    }
    const device=deviceToken(req);
    const confirmed=await consumeEmailOtp(pool,{token,code,actor:otpActor(req)},async(db,{user,purpose,resumeCheckout})=>{
      if (purpose==='login') return {user,session:await createLoginSession(db,req,user,device),resumeCheckout};
      const enabled=purpose==='enable';
      await db.execute('UPDATE users SET email_otp_enabled=? WHERE id=?',[Number(enabled),user.id]);
      await db.execute('DELETE FROM email_otp_challenges WHERE user_id=?',[user.id]);
      if (enabled) await db.execute('DELETE FROM email_changes WHERE user_id=?',[user.id]);
      await db.execute('DELETE FROM sessions WHERE user_id=?',[user.id]);
      return {session:await saveSession(db,user.id,req),enabled};
    });
    if (confirmed.outcome==='wrong') return showOtp(req,res,{status:422,error:'Doğrulama kodu hatalı. Tekrar dene.'});
    if (confirmed.outcome!=='success') return emailOtpPage(req,res,{status:422,expired:true,purpose:confirmed.purpose ?? (req.user?'enable':'login'),
      resumeCheckout:req.query.devam==='odeme',error:confirmed.outcome==='locked' ? 'Beş hatalı deneme yapıldı. Yeni bir kod iste.' : ''});
    res.clearCookie(otpName,cookieOptions);
    const {result}=confirmed;
    if (result.user) return signedIn(req,res,result.session,result.user.role,result.user.id,result.resumeCheckout,device);
    res.cookie(sessionName,result.session,{...cookieOptions,maxAge:sessionLifetime});
    return res.redirect(303,'/hesabim/profil?ikiAdim='+(result.enabled?'enabled':'disabled')+'#iki-adimli-dogrulama');
  });

  router.get(loginReportPath,(req,res)=>loginReportPage(req,res));

  router.post(loginReportPath,async(req,res)=>{
    const invalid=()=>loginReportPage(req,res,{invalid:true,status:422});
    const token=req.body?.token;
    if (!validToken(token)) return invalid();
    const result=await reportUnrecognizedLogin(pool,token);
    if (!result) return invalid();
    return res.redirect(303,forgotPasswordPath+'?guvenlik='+(result.hasPassword?'oturum':'google'));
  });

  router.get(forgotPasswordPath,(req,res)=>passwordResetPage(req,res,{
    stage:req.query.gonderildi === '1' ? 'sent' : 'request',resumeCheckout:req.query.devam === 'odeme',security:req.query.guvenlik
  }));

  router.post(forgotPasswordPath,async(req,res)=>{
    const email=normalizedEmail(req.body?.email);
    const resumeCheckout=req.body?.devam === 'odeme';
    if (!orderMailAddress(email)) return passwordResetPage(req,res,{status:422,email,resumeCheckout,
      error:'Geçerli bir e-posta adresi gir.'});
    if (!['smtp','local-smtp','preview'].includes(config.mail?.mode)) {
      return passwordResetPage(req,res,{status:503,email,resumeCheckout,
        error:'Şifre sıfırlama e-postası şu anda gönderilemiyor. Biraz sonra yeniden dene.'});
    }
    await pool.execute('DELETE FROM login_limits WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
    if (await takeAttempt(pool,'password-reset:ip',req.ip,20) && await takeAttempt(pool,'password-reset:email',email,4)) {
      await queuePasswordReset(pool,email);
    }
    return res.redirect(303,forgotPasswordPath+'?gonderildi=1'+(resumeCheckout?'&devam=odeme':''));
  });

  router.get(resetPasswordPath,(req,res)=>passwordResetPage(req,res,{
    stage:req.query.tamam === '1' ? 'success' : 'reset'
  }));

  router.post(resetPasswordPath,async(req,res)=>{
    const {token,password,password_confirmation:repeat}=req.body ?? {};
    if (!validToken(token)) return passwordResetPage(req,res,{stage:'invalid',status:422});
    if (!validNewPassword(password) || password!==repeat) return passwordResetPage(req,res,{stage:'reset',status:422,token,
      error:'12–128 karakterlik yeni bir parola gir ve iki alana aynı parolayı yaz.'});
    await pool.execute('DELETE FROM login_limits WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
    if (!await takeAttempt(pool,'password-reset:confirm-ip',req.ip,30)) {
      res.set('Retry-After','900');
      return passwordResetPage(req,res,{stage:'reset',status:429,token,error:'Çok fazla deneme yapıldı. 15 dakika sonra yeniden dene.'});
    }
    const userId=await resetPassword(pool,token,password);
    if (!userId) return passwordResetPage(req,res,{stage:'invalid',status:422});
    if (req.user?.id === userId) res.clearCookie(sessionName,cookieOptions);
    return res.redirect(303,resetPasswordPath+'?tamam=1');
  });

  router.get(verificationPath,(req,res)=>verificationPage(req,res,{
    stage:req.user?.email_verified ? 'verified' : 'confirm'
  }));

  router.post(verificationPath,async(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    if (!await confirmEmailVerification(pool,req.user.id,req.body?.token)) {
      return verificationPage(req,res,{stage:'invalid',status:422,
        message:'Bağlantı geçersiz, süresi dolmuş veya daha önce kullanılmış. Profilinden yeni bağlantı isteyebilirsin.'});
    }
    const returnPath=consumeStockAlertReturn(req,res,config.production);
    return res.redirect(303,returnPath ?? verificationPath);
  });

  router.post(verificationPath+'/yeniden-gonder',async(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    if (req.user.email_verified) return res.redirect(303,verificationProfile);
    const info=await emailVerificationInfo(pool,req.user,config);
    if (info.status==='disabled') return res.redirect(303,verificationProfile);
    await pool.execute('DELETE FROM login_limits WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
    const allowed=await takeAttempt(pool,'verify:ip',req.ip,20);
    const result=allowed ? await resendEmailVerification(pool,req.user.id) : 'limited';
    if (result==='limited') {
      res.set('Retry-After',allowed ? '120' : '900');
      const notice=allowed ? 'Yeni bağlantı istemek için iki dakika bekle.' : 'Çok fazla deneme yapıldı. 15 dakika sonra yeniden dene.';
      return accountPage(req,res,{status:429,verification:{...info,notice,error:true}});
    }
    return res.redirect(303,verificationProfile);
  });

  async function checkLimit(req, res, action, email) {
    await pool.execute('DELETE FROM login_limits WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
    if (await takeAttempt(pool, action + ':ip', req.ip, action === 'kayit' ? 15 : 80) &&
        await takeAttempt(pool, action + ':email', email, 10)) return true;
    res.set('Retry-After', '900');
    accountPage(req, res, { active: action, status: 429, error: 'Çok fazla deneme yapıldı. 15 dakika sonra yeniden dene.' });
    return false;
  }

  async function saveSession(connection,id,req) {
    const session = makeToken();
    await connection.execute('DELETE FROM sessions WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
    await connection.execute(`INSERT INTO sessions (token_hash,user_id,csrf_token,expires_at,device_label,last_seen_at)
      VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY),?,UTC_TIMESTAMP(6))`,
    [digest(session),id,makeToken(),sessionDeviceLabel(req.get('User-Agent'))]);
    return session;
  }

  async function createLoginSession(db,req,account,device) {
    const session=await saveSession(db,account.id,req);
    await registerLoginDevice(db,{userId:account.id,deviceHash:digest(`kaya-login-device:${account.id}:${device}`),sessionHash:digest(session),
      deviceLabel:sessionDeviceLabel(req.get('User-Agent')),email:account.email,verified:account.email_verified,mailMode:config.mail?.mode});
    return session;
  }

  async function beginLogin(db,req,user,device,resumeCheckout) {
    if (!user.email_otp_enabled) return {session:await createLoginSession(db,req,user,device),role:user.role};
    if (!emailOtpAvailable(config) || !user.email_verified || !orderMailAddress(user.email)) return {otpIssue:'unavailable'};
    if (!await takeAttempt(db,'email-otp:issue:user',user.id,8)) return {otpIssue:'limited'};
    const token=makeToken();
    await createEmailOtp(db,{user,token,purpose:'login',resumeCheckout});
    return {otpToken:token};
  }

  function finishLogin(req,res,signed,userId,resumeCheckout,device) {
    if (signed.otpToken) return sendToOtp(res,signed.otpToken,resumeCheckout);
    if (signed.otpIssue) {
      const limited=signed.otpIssue==='limited';
      if (limited) res.set('Retry-After','900');
      return emailOtpPage(req,res,{status:limited?429:503,expired:true,purpose:'login',resumeCheckout,
        error:limited?'Çok fazla kod istendi. 15 dakika sonra yeniden dene.':otpUnavailable});
    }
    return signedIn(req,res,signed.session,signed.role,userId,resumeCheckout,device);
  }

  async function signedIn(req,res,session,role,id,resumeCheckout,device,newAccount=false) {
    res.cookie(sessionName, session, { ...cookieOptions, maxAge: sessionLifetime });
    res.cookie(deviceName, device, { ...cookieOptions, maxAge: knownDeviceLifetime });
    res.clearCookie(formName, cookieOptions);
    const guest = guestIdentity(req,res,config);
    const owner = 'u:'+id;
    const merged = await adoptGuestCart(pool,guest,owner);
    res.clearCookie(prefix+'kaya-cart',cookieOptions);
    const orderLocation = consumeOrderReturn(req,res,config.production);
    const stockLocation = consumeStockAlertReturn(req,res,config.production);
    if (resumeCheckout) {
      try {
        await reserveCart(pool,owner);
        return res.redirect(303,'/odeme');
      } catch (error) {
        if (!(error instanceof CartError)) throw error;
        return res.redirect(303,'/sepet?stok=kontrol');
      }
    }
    if (orderLocation) return res.redirect(303,orderLocation);
    if (stockLocation) return res.redirect(303,stockLocation);
    return res.redirect(303, merged ? '/sepet?birlesti=1' : hasManagementAccess(role) ? '/yonetim' : newAccount ? verificationProfile : '/hesabim');
  }

  const googleResult = (res, status, resumeCheckout) => res.redirect(303,'/hesabim?google='+status+(resumeCheckout ? '&devam=odeme' : ''));
  router.post('/hesabim/google', async (req,res) => {
    const resumeCheckout = !req.user && req.body?.devam === 'odeme';
    if (!config.google) return googleResult(res,'kapali',resumeCheckout);
    if (req.user && (req.user.role !== 'customer' || req.user.google_connected)) return res.redirect(303,'/hesabim');
    await pool.execute('DELETE FROM login_limits WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
    if (!await takeAttempt(pool,'google:ip',req.ip,50)) {
      res.set('Retry-After','900');
      return accountPage(req,res,{status:429,error:'Çok fazla deneme yapıldı. 15 dakika sonra yeniden dene.'});
    }
    const origin = requestSite(req);
    const flow = newGoogleFlow();
    await saveGoogleFlow(pool,flow,origin,res.locals.csrfToken,req.user?.id ?? null,resumeCheckout);
    res.set('Referrer-Policy','no-referrer');
    return res.redirect(303,googleAuthorizationUrl(config.google,origin+callbackPath,flow));
  });

  router.get(callbackPath, async (req,res) => {
    res.set('Referrer-Policy','no-referrer');
    if (!config.google) return googleResult(res,'kapali');
    const {state,code,error} = req.query;
    if (!validToken(state) || !validToken(res.locals.csrfToken)) return googleResult(res,'oturum');
    const origin = requestSite(req);
    const flow = await consumeGoogleFlow(pool,state,origin,res.locals.csrfToken,req.user?.id ?? null);
    if (!flow) return googleResult(res,'oturum');
    const resumeCheckout = Boolean(flow.resume_checkout);
    if (error === 'access_denied') return googleResult(res,'iptal',resumeCheckout);
    if (error || typeof code !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(code)) return googleResult(res,'hata',resumeCheckout);
    let identity;
    try {
      identity = await googleExchange(config.google,origin+callbackPath,code,flow);
    } catch {
      return googleResult(res,'hata',resumeCheckout);
    }
    if (req.user) return googleResult(res,await linkGoogleAccount(pool,req.user,identity) ? 'baglandi' : 'eslesmedi');
    const user = await googleAccount(pool,identity);
    if (!user) return googleResult(res,'kayitli',resumeCheckout);
    const device=deviceToken(req);
    const signed=await transaction(pool,async db=>{
      const [[current]]=await db.execute(`SELECT u.id,u.role,u.email,u.email_otp_enabled,${emailVerified} AS email_verified
        FROM users u WHERE u.id=? AND u.google_subject=? FOR UPDATE`,[user.id,identity.subject]);
      if (!current) return null;
      return beginLogin(db,req,current,device,resumeCheckout);
    });
    if (!signed) return googleResult(res,'hata',resumeCheckout);
    return finishLogin(req,res,signed,user.id,resumeCheckout,device);
  });

  router.post('/hesabim/kayit', async (req, res) => {
    if (req.user) return res.redirect(303, '/hesabim');
    const details = accountDetails(req.body);
    if (!details || !orderMailAddress(details.email)) return accountPage(req, res, { status: 422, active: 'kayit', values: req.body,
      error: 'Ad soyad, geçerli bir e-posta adresi ve 12–128 karakterlik bir parola gir.' });
    if (!await checkLimit(req, res, 'kayit', details.email)) return;
    const passwordHash = await hashPassword(details.password);
    const connection = await pool.getConnection();
    const device=deviceToken(req);
    let session;
    let userId;
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(
        "INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, 'customer')",
        [details.email, details.name, passwordHash]);
      userId = result.insertId;
      await queueEmailVerification(connection,userId,details.email);
      session=await createLoginSession(connection,req,{id:userId,email:details.email,email_verified:false},device);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error.code === 'ER_DUP_ENTRY') return accountPage(req, res, { status: 409, active: 'kayit', values: req.body,
        error: 'Bu bilgilerle kayıt tamamlanamadı. Daha önce kaydolduysan giriş yap.' });
      throw error;
    } finally {
      connection.release();
    }
    return signedIn(req,res,session,'customer',userId,req.body.devam === 'odeme',device,true);
  });

  router.post('/hesabim/giris', async (req, res) => {
    if (req.user) return res.redirect(303, '/hesabim');
    const email = normalizedEmail(req.body.email);
    const password = req.body.password;
    const denied = () => accountPage(req, res, { status: 401, values: req.body, error: 'E-posta adresi veya parola hatalı.' });
    if (!email || typeof password !== 'string' || !password || password.length > 128) return denied();
    if (!await checkLimit(req, res, 'giris', email)) return;
    const [[user]] = await pool.execute('SELECT id, role, password_hash FROM users WHERE email = ?', [email]);
    if (!await verifyPassword(password, user?.password_hash)) return denied();
    const device=deviceToken(req);
    const resumeCheckout=req.body.devam === 'odeme';
    const signed=await transaction(pool,async db=>{
      const [[current]]=await db.execute(`SELECT u.id,u.role,u.email,u.password_hash,u.email_otp_enabled,${emailVerified} AS email_verified
        FROM users u WHERE u.id=? AND u.email=? FOR UPDATE`,[user.id,email]);
      if (current?.password_hash !== user.password_hash) return null;
      return beginLogin(db,req,current,device,resumeCheckout);
    });
    if (!signed) return denied();
    return finishLogin(req,res,signed,user.id,resumeCheckout,device);
  });

  router.post('/hesabim/profil', async (req, res) => {
    if (!req.user) return res.redirect(303, '/hesabim');
    const name = normalizedName(req.body.name);
    if (!name) return showAccount(req, res, { status: 422, error: 'Ad soyad alanına 1–120 karakter gir.' });
    await pool.execute('UPDATE users SET name = ? WHERE id = ?', [name, req.user.id]);
    return res.redirect(303, '/hesabim/profil?kaydedildi=1');
  });

  router.post('/hesabim/profil/eposta',async(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    const {id:userId,email:oldEmail,has_password:hasPassword}=req.user;
    const email=normalizedEmail(req.body?.email);
    const current=req.body?.current_password;
    const showError=(status,error)=>showAccount(req,res,{status,emailChange:{email,error}});
    if (!hasPassword) return showError(403,'Kaya Sneakers hesabında e-posta değiştirmek için mevcut şifren gerekir.');
    const otpEmailChange='E-posta değiştirmek için önce iki adımlı doğrulamayı mevcut e-posta koduyla kapat.';
    if (req.user.email_otp_enabled) return showError(409,otpEmailChange);
    if (!emailChangeMailEnabled(config)) return showError(503,'Doğrulama e-postası şu anda gönderilemiyor. Biraz sonra yeniden dene.');
    if (!orderMailAddress(email) || email===oldEmail) return showError(422,'Mevcut adresinden farklı, geçerli bir e-posta adresi gir.');
    if (typeof current!=='string' || !current || current.length>128) return showError(422,'Mevcut şifreni gir.');
    const limited=()=>{
      res.set('Retry-After','900');
      return showError(429,'Çok fazla deneme yapıldı. 15 dakika sonra yeniden dene.');
    };
    await pool.execute('DELETE FROM login_limits WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
    if (!await takeAttempt(pool,'email-change:ip',req.ip,40) || !await takeAttempt(pool,'email-change:user',userId,8)) return limited();
    const [[account]]=await pool.execute('SELECT password_hash FROM users WHERE id=?',[userId]);
    if (!await verifyPassword(current,account?.password_hash)) return showError(422,'Mevcut şifren hatalı.');
    if (!await takeAttempt(pool,'email-change:target',email,6)) return limited();
    const result=await requestEmailChange(pool,{userId,oldEmail,newEmail:email,passwordHash:account.password_hash,
      sessionHash:digest(cookieToken(req,sessionName))});
    if (result==='stale') return showError(409,'Oturumun veya şifren değişti. Hesabına yeniden giriş yapıp tekrar dene.');
    if (result==='otp_enabled') return showError(409,otpEmailChange);
    if (result==='unavailable') return showError(409,'Bu e-posta adresi kullanılamıyor. Farklı bir adres gir.');
    return res.redirect(303,emailChangeProfile);
  });

  router.get(emailChangeConfirmPath,(req,res)=>emailChangePage(req,res));

  router.post(emailChangeConfirmPath,async(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    const token=req.body?.token;
    const invalid=()=>emailChangePage(req,res,{stage:'invalid',status:422});
    if (!validToken(token)) return invalid();
    const userId=req.user.id;
    const result=await transaction(pool,async db=>{
      const outcome=await confirmEmailChange(db,{userId,token,sessionHash:digest(cookieToken(req,sessionName))});
      return {outcome,session:outcome==='changed' ? await saveSession(db,userId,req) : null};
    });
    if (result.outcome==='unavailable') return emailChangePage(req,res,{stage:'invalid',status:409,
      error:'Bu e-posta adresi artık kullanılamıyor. Profilinden farklı bir adres için bağlantı iste.'});
    if (result.outcome==='otp_enabled') return emailChangePage(req,res,{stage:'invalid',status:409,
      error:'E-posta değiştirmek için önce profilinden iki adımlı doğrulamayı mevcut e-posta koduyla kapat.'});
    if (!result.session) return invalid();
    res.cookie(sessionName,result.session,{...cookieOptions,maxAge:sessionLifetime});
    return res.redirect(303,'/hesabim/profil?eposta=guncellendi#eposta-degistir');
  });

  router.post('/hesabim/profil/sifre',async(req,res)=>{
    if (!req.user) return res.redirect(303,'/hesabim');
    const showError=(status,error)=>showAccount(req,res,{status,passwordChange:{error}});
    if (!req.user.has_password) return showError(403,'Bu hesap Google ile giriş yapıyor. Şifreni Google hesabından yönetebilirsin.');
    const {current_password:current,password,password_confirmation:repeat}=req.body ?? {};
    if (typeof current!=='string' || !current || current.length>128) return showError(422,'Mevcut şifreni gir.');
    if (!validNewPassword(password) || password!==repeat) {
      return showError(422,'12–128 karakterlik yeni bir şifre gir ve iki alana aynı şifreyi yaz.');
    }
    if (current===password) return showError(422,'Mevcut şifrenden farklı bir şifre belirle.');

    await pool.execute('DELETE FROM login_limits WHERE expires_at <= UTC_TIMESTAMP() LIMIT 32');
    const userId=req.user.id;
    if (!await takeAttempt(pool,'password-change:ip',req.ip,40) || !await takeAttempt(pool,'password-change:user',userId,8)) {
      res.set('Retry-After','900');
      return showError(429,'Çok fazla deneme yapıldı. 15 dakika sonra yeniden dene.');
    }
    const [[account]]=await pool.execute('SELECT password_hash FROM users WHERE id=?',[userId]);
    if (!await verifyPassword(current,account?.password_hash)) return showError(422,'Mevcut şifren hatalı.');
    const hash=await hashPassword(password);
    const existingSession=digest(cookieToken(req,sessionName));
    const nextSession=await transaction(pool,async db=>{
      const [[locked]]=await db.execute('SELECT password_hash FROM users WHERE id=? FOR UPDATE',[userId]);
      if (locked?.password_hash!==account.password_hash) return null;
      if (!await lockActiveSession(db,userId,existingSession)) return null;

      await replacePasswordAndRevokeSessions(db,userId,hash);
      return saveSession(db,userId,req);
    });
    if (!nextSession) return showError(409,'Oturumun veya şifren değişti. Hesabına yeniden giriş yapıp tekrar dene.');
    res.cookie(sessionName,nextSession,{...cookieOptions,maxAge:sessionLifetime});
    return res.redirect(303,'/hesabim/profil?sifre=guncellendi#sifre-degistir');
  });

  router.post('/hesabim/cikis', async (req, res) => {
    if (req.user) await pool.execute('DELETE FROM sessions WHERE token_hash = ?', [digest(cookieToken(req, sessionName))]);
    res.clearCookie(sessionName, cookieOptions);
    res.clearCookie(formName, cookieOptions);
    return res.redirect(303, '/hesabim');
  });
  return router;
}

module.exports = { createAuth, requireOwner, requireManagementAccess };
