'use strict';

const express = require('express');
const { requireManagementAccess } = require('./auth');
const { managementLayout } = require('./admin-overview');
const { escapeHtml: e, icon } = require('./view');
const { shopPages, shopPageFields, readPageForm, readShopPage, readShopPages, publishShopPage } = require('./shop-pages-data');

const base = '/yonetim/magaza-sayfalari';
const head = '<link rel="stylesheet" href="/admin-shop-pages.css">';

function editorUrl(definition) {
  return base+'/'+definition.key;
}

function list(req,res,pages) {
  const body = `<section class="checkout-block" aria-labelledby="shop-pages-title">
    <header class="checkout-block-heading"><h2 id="shop-pages-title">Mağaza bilgi sayfaları</h2></header>
    <ul class="admin-shop-pages-list checkout-block-body">${pages.map(([definition,current]) => `<li>
      <div class="admin-shop-pages-identity">
        <span class="checkout-icon">${icon(definition.icon)}</span>
        <div><strong>${e(definition.name)}</strong>
          <small>${e(current.title === definition.name ? definition.path : current.title)}</small></div>
      </div>
      <div class="admin-shop-pages-links">
        <a href="${editorUrl(definition)}" aria-label="${e(definition.name)} sayfasını düzenle">Düzenle ${icon('edit')}</a>
        <a href="${definition.path}" aria-label="${e(definition.name)} sayfasını vitrinde aç">Vitrinde aç ${icon('arrow')}</a>
      </div>
    </li>`).join('')}</ul>
  </section>`;
  return managementLayout(req,res,{title:'Mağaza sayfaları',active:base,body,head});
}

function field({name,label,max,required,multiline,type='text',hint},value,error) {
  const id = 'shop-page-'+name;
  const describedBy = [hint && id+'-hint',error && id+'-error'].filter(Boolean).join(' ');
  const attrs = `id="${id}" name="${name}" maxlength="${max}"${required ? ' required' : ''}${error ? ' aria-invalid="true"' : ''}${describedBy ?
    ` aria-describedby="${describedBy}"` : ''}`;
  const input = multiline ? `<textarea ${attrs} rows="12">${e(value)}</textarea>` :
    `<input type="${type}" ${attrs} value="${e(value)}">`;
  return `<div class="checkout-field checkout-field-wide">
    <label for="${id}">${label}${required ? '' : ' <small>(isteğe bağlı)</small>'}</label>
    ${hint ? `<p class="admin-shop-pages-hint" id="${id}-hint">${hint}</p>` : ''}
    ${input}
    ${error ? `<strong class="checkout-field-error" id="${id}-error">${e(error)}</strong>` : ''}
  </div>`;
}

function editor(req,res,definition,values,{errors={},status=200}={}) {
  const here = editorUrl(definition);
  const fields = shopPageFields(definition);
  const reload = status === 409 || errors.revision;
  const report = reload ? `<div class="checkout-notice" role="alert">
    <p>${status === 409 ? 'Sayfa siz düzenlerken güncellendi. Değişiklikleriniz yayımlanmadı.' : e(errors.revision)}
      Buradaki metni kopyalayıp güncel sürümde yeniden düzenleyebilirsiniz.</p>
    <a href="${here}" target="_blank" rel="noopener">Güncel düzenlemeyi yeni sekmede aç ${icon('arrow')}</a>
  </div>` : status === 422 ? `<div class="checkout-notice" role="alert">
    <p>Aşağıdaki alanları gözden geçirin.</p>
    <ul>${fields.filter(({name}) => errors[name]).map(({name,label}) =>
      `<li><a href="#shop-page-${name}">${label}</a></li>`).join('')}</ul>
  </div>` : req.query.kaydedildi === '1'
    ? `<p class="checkout-notice admin-shop-pages-saved" role="status">${icon('check')} Değişiklikler yayımlandı.</p>` : '';
  const body = `<div class="admin-shop-pages-editor">
    <a class="management-shop" href="${base}">Tüm mağaza sayfaları</a>
    ${report}
    <section class="checkout-block" aria-labelledby="shop-page-editor-title">
      <header class="checkout-block-heading management-card-head">
        <h2 id="shop-page-editor-title">Sayfa içeriği</h2>
        <a href="${definition.path}">Yayımdaki sayfayı aç ${icon('arrow')}</a>
      </header>
      <form class="checkout-block-body admin-shop-pages-form" method="post" action="${here}">
        <input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">
        <input type="hidden" name="revision" value="${e(values.revision)}">
        ${fields.map(spec => field(spec,values[spec.name],errors[spec.name])).join('')}
        ${reload ? '' : '<button class="checkout-primary" type="submit">Kaydet ve yayımla '+icon('check')+'</button>'}
      </form>
    </section>
  </div>`;
  return managementLayout(req,res,{title:definition.name,active:base,body,head,status});
}

function createAdminShopPages({pool}) {
  const router = express.Router();
  router.get(base,requireManagementAccess,async (req,res) => list(req,res,await readShopPages(pool)));
  for (const definition of shopPages) {
    const path = editorUrl(definition);
    router.get(path,requireManagementAccess,async (req,res) => editor(req,res,definition,await readShopPage(pool,definition)));
    router.post(path,requireManagementAccess,async (req,res) => {
      const {revision,values,errors} = readPageForm(definition,req.body);
      const draft = {...values,revision:Number.isInteger(revision) ? revision : ''};
      if (Object.keys(errors).length) return editor(req,res,definition,draft,{errors,status:422});
      if (!await publishShopPage(pool,definition.key,revision,values)) return editor(req,res,definition,draft,{status:409});
      return res.redirect(303,path+'?kaydedildi=1');
    });
  }
  return router;
}

module.exports = { createAdminShopPages };
