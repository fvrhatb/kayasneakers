'use strict';

const express = require('express');
const { page, escapeHtml } = require('./view');
const { shopPages, readShopPage, contactEmailHref, contactPhoneHref } = require('./shop-pages-data');

const tracking = {
  path: '/siparis-takibi',
  title: 'Sipariş Takibi',
  intro: 'Siparişinizin durumunu ve kargo bilgilerini sipariş ayrıntısından görebilirsiniz.',
  topics: [
    ['Üye olarak verdiğiniz siparişler', 'Hesabınıza giriş yapın ve Siparişlerim bölümünden takip etmek istediğiniz siparişi açın.',
      ['/hesabim/siparisler', 'Siparişlerimi gör']],
    ['Daha önce verdiğiniz misafir siparişleri', 'Siparişin durum bağlantısını işlemi başlattığınız tarayıcıda açabilirsiniz. Aynı tarayıcıda hesabınıza giriş yaptığınızda eski siparişiniz Siparişlerim bölümüne taşınır.',
      ['/hesabim', 'Hesabımı aç']]
  ]
};

const shopHelpPages = [tracking.path,...shopPages.map(definition => definition.path)];
const e = escapeHtml;

function action([destination, label]) {
  return `<a class="button shop-help-action" href="${e(destination)}">${e(label)}</a>`;
}

function helpTopics(topics) {
  return `<div class="shop-help-topics">${topics.map(([heading,text,link]) =>
    `<section><h2>${e(heading)}</h2><p>${e(text)}</p>${link ? action(link) : ''}</section>`).join('')}</div>`;
}

function contactDetails(content) {
  const entries = [
    ['E-posta',contactEmailHref(content.contact_email),content.contact_email],
    ['Telefon',contactPhoneHref(content.contact_phone),content.contact_phone]
  ].filter(([,href]) => href);
  if (!entries.length) return '';
  return `<dl class="shop-help-contact">${entries.map(([label,href,text]) =>
    `<div><dt>${label}</dt><dd><a href="${e(href)}">${e(text)}</a></dd></div>`).join('')}</dl>`;
}

function helpCopy(definition,text) {
  if (definition.topics && text === definition.defaults?.body) return helpTopics(definition.topics);
  const paragraphs = text.split(/\n[ \t]*\n+/).map(part => part.trim()).filter(Boolean);
  return `<div class="shop-help-copy">${paragraphs.map(part => `<p>${e(part)}</p>`).join('')}</div>`;
}

function renderHelp(req,res,config,definition,content) {
  const {title,intro,body:text} = content;
  const contact = definition.key === 'contact';
  const link = definition.link ? action(definition.link) : '';
  const body = `<article class="wrap shop-help">
    <header class="shop-help-intro">
      <h1>${e(title)}</h1>
      ${intro ? `<p>${e(intro)}</p>` : ''}
      ${contact ? '' : link}
    </header>
    ${contact ? contactDetails(content) : ''}
    ${helpCopy(definition,text)}
    ${contact ? link : ''}
  </article>`;
  return res.send(page({title,description:intro || text?.replace(/\s+/g,' ').slice(0,160),body,path:definition.path,
    user:req.user,siteUrl:config.siteUrl,head:'<link rel="stylesheet" href="/shop-help.css">'}));
}

function createShopHelp(config,pool) {
  const router = express.Router();
  router.get(tracking.path,(req,res) => renderHelp(req,res,config,tracking,tracking));
  for (const definition of shopPages) {
    router.get(definition.path,async (req,res) =>
      renderHelp(req,res,config,definition,await readShopPage(pool,definition)));
  }
  return router;
}

module.exports = { createShopHelp, shopHelpPages };
