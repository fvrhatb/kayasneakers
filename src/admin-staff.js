'use strict';

const express = require('express');
const {requireOwner} = require('./auth');
const {normalizedEmail,lockActiveSession,revokeAccountSessionsAndRequests} = require('./auth-password');
const {emailVerified} = require('./email-verification');
const {recordManagementActivity} = require('./admin-activity-data');
const {managementLayout} = require('./admin-overview');
const {transaction} = require('./cart-service');
const {escapeHtml: e,icon} = require('./view');

const base = '/yonetim/yoneticiler';
const head = '<link rel="stylesheet" href="/admin-staff.css">';
const notices = {
  eklendi: 'Yönetici yetkisi verildi. Hesabın açık oturumları kapatıldı.',
  kaldirildi: 'Yönetici yetkisi kaldırıldı. Hesap müşteri olarak kullanılabilir.'
};
const roleErrors = {
  missing: [404,'Bu hesap bulunamadı.'],
  self: [403,'Kendi hesabının yetkisini değiştiremezsin.'],
  owner: [403,'Mağaza sahibi hesaplarının yetkisi değiştirilemez.'],
  unverified: [422,'Bu hesabın e-posta adresi henüz doğrulanmamış.'],
  already_admin: [409,'Bu hesap zaten yönetici.'],
  changed: [409,'Hesabın yönetici yetkisi değişti. Listedeki son durumu kontrol et.']
};

function unsignedId(value) {
  if (typeof value !== 'string' || value.length > 10 || !/^(?:0|[1-9][0-9]*)$/.test(value)) return null;
  const parsed = Number(value);
  return parsed <= 4294967295 ? parsed : null;
}

function changeStaffRole(pool,{actorId,sessionHash,email,targetId,version}) {
  return transaction(pool,async db => {
    if (email) {
      const [[account]] = await db.execute('SELECT id FROM users WHERE email=?',[email]);
      targetId = account?.id;
    }
    if (!targetId) return 'missing';

    const [users] = await db.execute(`SELECT u.id,u.name,u.email,u.role,u.staff_role_version,${emailVerified} AS verified
      FROM users u WHERE u.id IN (?,?) ORDER BY u.id FOR UPDATE`,[actorId,targetId]);
    const actor = users.find(user => user.id === actorId);
    if (actor?.role !== 'owner' || !sessionHash || !await lockActiveSession(db,actorId,sessionHash)) return 'stale_session';
    if (actorId === targetId) return 'self';
    const target = users.find(user => user.id === targetId);
    if (!target || (email && normalizedEmail(target.email) !== email)) return 'missing';
    if (target.role === 'owner') return 'owner';

    if (email) {
      if (target.role !== 'customer') return 'already_admin';
      if (!target.verified) return 'unverified';
    } else if (target.role !== 'admin' || target.staff_role_version !== version) {
      return 'changed';
    }

    const newRole = email ? 'admin' : 'customer';
    await db.execute('UPDATE users SET role=?,staff_role_version=staff_role_version+1 WHERE id=?',[newRole,targetId]);
    await revokeAccountSessionsAndRequests(db,targetId);
    await db.execute('DELETE FROM google_signin_states WHERE user_id=?',[targetId]);
    await recordManagementActivity(db,{kind:'staff_role',actorId,subjectId:targetId,subjectLabel:target.name,
      subjectReference:target.email,before:target.role,after:newRole});
    return 'saved';
  });
}

function staffRow(member,csrfToken) {
  const {id,name,email,role,staff_role_version:version} = member;
  const owner = role === 'owner';
  return `<li class="admin-staff-row">
    <span class="checkout-icon">${icon('account')}</span>
    <div class="admin-staff-person"><strong>${e(name)}</strong><small>${e(email)}</small></div>
    <span class="admin-staff-role${owner ? ' admin-staff-role-owner' : ''}">${owner ? 'Mağaza sahibi' : 'Yönetici'}</span>
    ${owner ? '' : `<details class="admin-staff-remove">
      <summary aria-label="Yetkiyi kaldır (${e(name)})">Yetkiyi kaldır ${icon('chevron')}</summary>
      <form method="post" action="${base}/${id}/kaldir">
        <input type="hidden" name="_csrf" value="${e(csrfToken)}">
        <input type="hidden" name="version" value="${version}">
        <p>Bu hesap müşteri rolüne döner ve açık oturumları kapanır.</p>
        <button class="checkout-primary" name="confirm" value="1" type="submit">Yetkiyi kaldır ve oturumları kapat</button>
      </form>
    </details>`}
  </li>`;
}

function createAdminStaff({pool}) {
  const router = express.Router();
  router.use(base,requireOwner);

  async function show(req,res,{status=200,email='',emailError='',error='',notice=''}={}) {
    const [members] = await pool.execute(`SELECT id,name,email,role,staff_role_version FROM users
      WHERE role IN ('owner','admin') ORDER BY role='owner' DESC,name,id`);
    const csrfToken = res.locals.csrfToken;
    const body = `${notice ? `<p class="checkout-block checkout-block-body admin-staff-notice" role="status">${icon('check')}${e(notice)}</p>` : ''}
      ${error ? `<p class="checkout-notice admin-staff-error" role="alert">${e(error)}</p>` : ''}
      <section class="checkout-block" aria-labelledby="staff-grant-heading">
        <header class="checkout-block-heading"><span class="checkout-icon">${icon('plus')}</span><h2 id="staff-grant-heading">Yönetici ekle</h2></header>
        <form class="checkout-block-body admin-staff-grant" method="post" action="${base}/ekle">
          <input type="hidden" name="_csrf" value="${e(csrfToken)}">
          <div class="checkout-field"><label for="staff-email">Hesabın e-posta adresi</label>
            <input id="staff-email" name="email" type="email" maxlength="254" value="${e(email)}" required spellcheck="false"
              aria-describedby="staff-email-help${emailError ? ' staff-email-error' : ''}"${emailError ? ' aria-invalid="true"' : ''}>
          </div>
          <button class="checkout-primary" type="submit">Yönetici yetkisi ver</button>
          <p id="staff-email-help">Kişinin Kaya Sneakers hesabı olmalı ve e-posta adresi doğrulanmış olmalı.</p>
          ${emailError ? `<p id="staff-email-error" class="checkout-field-error" role="alert">${e(emailError)}</p>` : ''}
        </form>
      </section>
      <section class="checkout-block" aria-labelledby="staff-list-heading">
        <header class="checkout-block-heading"><span class="checkout-icon">${icon('account')}</span><h2 id="staff-list-heading">Yönetim erişimi olan hesaplar</h2></header>
        <ul class="admin-staff-list" role="list">${members.map(member => staffRow(member,csrfToken)).join('')}</ul>
      </section>
      <a class="management-shop admin-staff-audit" href="/yonetim/islem-gecmisi?tur=staff">Yetki değişikliklerini gör ${icon('arrow')}</a>`;
    return managementLayout(req,res,{title:'Yöneticiler',active:base,head,body,status});
  }

  router.get(base,(req,res) => {
    const result = req.query.sonuc;
    return show(req,res,{notice:typeof result === 'string' && Object.hasOwn(notices,result) ? notices[result] : ''});
  });

  router.post(base+'/ekle',async (req,res) => {
    const submitted = req.body?.email;
    const email = normalizedEmail(submitted);
    if (!email) return show(req,res,{status:422,email:typeof submitted === 'string' ? submitted.trim().slice(0,254) : '',
      emailError:'Geçerli bir e-posta adresi gir.'});
    const result = await changeStaffRole(pool,{actorId:req.user.id,sessionHash:req.sessionHash,email});
    if (result === 'saved') return res.redirect(303,base+'?sonuc=eklendi');
    if (result === 'stale_session') return res.redirect(303,'/hesabim');
    const [status,emailError] = roleErrors[result];
    return show(req,res,{status,email,emailError});
  });

  router.post(base+'/:id/kaldir',async (req,res) => {
    const targetId = unsignedId(req.params.id);
    const version = unsignedId(req.body?.version);
    if (!targetId || version === null || req.body?.confirm !== '1') {
      return show(req,res,{status:422,error:'Yetkiyi kaldırmak için listedeki hesabı seçip işlemi onayla.'});
    }
    const result = await changeStaffRole(pool,{actorId:req.user.id,sessionHash:req.sessionHash,targetId,version});
    if (result === 'saved') return res.redirect(303,base+'?sonuc=kaldirildi');
    if (result === 'stale_session') return res.redirect(303,'/hesabim');
    const [status,error] = roleErrors[result];
    return show(req,res,{status,error});
  });

  return router;
}

module.exports = {createAdminStaff};
