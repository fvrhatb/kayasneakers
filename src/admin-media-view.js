'use strict';

const { escapeHtml: e, icon } = require('./view');
const { managementLayout } = require('./admin-overview');

const base = '/yonetim/medya';
const head = '<link rel="stylesheet" href="/admin-media.css?v=1"><script src="/admin-media.js?v=1" defer></script>';
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeZone: 'Europe/Istanbul' });

const csrf = token => `<input type="hidden" name="_csrf" value="${e(token)}">`;
const pageQuery = pageNo => pageNo > 1 ? `?sayfa=${pageNo}` : '';
const mediaUrl = name => `/media/${encodeURIComponent(name)}`;

function sizeLabel(bytes) {
  if (bytes < 1024) return `${number.format(bytes)} B`;
  if (bytes < 1024 ** 2) return `${number.format(bytes / 1024)} KB`;
  return `${number.format(bytes / 1024 ** 2)} MB`;
}

function copyButton(url, name) {
  return `<button class="admin-media-button" type="button" data-media-copy="${e(url)}" aria-label="Bağlantıyı kopyala — ${e(name)}" hidden>Bağlantıyı kopyala</button>`;
}

function addressField(id, url, name = '') {
  return `<label class="admin-media-address" for="${id}">Görsel adresi
    <input id="${id}" ${name ? `name="${name}" ` : ''}value="${e(url)}" readonly spellcheck="false" dir="ltr">
  </label>`;
}

function uploadForm(token, uploaded) {
  const url = uploaded ? mediaUrl(uploaded.name) : '';
  return `<section class="checkout-block" aria-labelledby="admin-media-upload-heading">
    <header class="checkout-block-heading">
      <span class="checkout-icon">${icon('plus')}</span><h2 id="admin-media-upload-heading">Görsel yükle</h2>
    </header>
    <form class="checkout-block-body admin-media-upload" method="post" action="${base}" data-photo-only data-media-library>
      ${csrf(token)}
      <label class="admin-media-file" for="admin-media-file">Fotoğraf seç
        <input id="admin-media-file" type="file" data-product-photo accept="image/jpeg,image/png,image/webp" aria-describedby="admin-media-file-help">
      </label>
      <p id="admin-media-file-help" class="admin-media-help">JPEG, PNG veya WebP · En fazla 5 MB. Dosya seçildiğinde yükleme başlar.</p>
      <p class="admin-media-notice" role="status" data-upload-feedback>${uploaded ? 'Fotoğraf yüklendi.' : ''}</p>
      <noscript><p class="admin-media-help">Fotoğraf yüklemek için JavaScript’i etkinleştirin.</p></noscript>
      <div class="admin-media-upload-result" data-media-copy-scope${uploaded ? '' : ' hidden'}>
        <div class="admin-media-upload-thumb">
          ${uploaded ? `<a href="${e(url)}" data-media-preview="${e(uploaded.name)}" aria-label="${e(uploaded.name)} önizlemesini aç"><img src="${e(url)}" alt="" width="80" height="80"></a>` : ''}
        </div>
        <div class="admin-media-upload-address">
          ${addressField('admin-media-upload-address', url, 'image_url')}
          ${uploaded ? copyButton(url, uploaded.name) : ''}
          <p class="admin-media-copy-status" role="status" data-media-copy-status></p>
        </div>
      </div>
    </form>
  </section>`;
}

function deleteControl(file, token, pageNo) {
  if (file.used) return '<span class="admin-media-used">Kullanımda</span>';
  const action = `${base}/${encodeURIComponent(file.name)}/sil${pageQuery(pageNo)}`;
  return `<details class="admin-media-delete">
    <summary class="admin-media-button">${icon('trash')}<span>Sil</span><span>Vazgeç</span><span class="shop-visually-hidden"> — ${e(file.name)}</span></summary>
    <form method="post" action="${e(action)}">
      ${csrf(token)}
      <p>Bu görsel kalıcı olarak silinecek.</p>
      <button type="submit" class="checkout-primary">Görseli sil</button>
    </form>
  </details>`;
}

function mediaCard(file, index, token, pageNo) {
  const url = mediaUrl(file.name);
  const updated = new Date(file.mtimeMs);
  return `<li class="admin-media-card" data-media-card data-media-copy-scope>
    <a class="admin-media-thumb" href="${e(url)}" data-media-preview="${e(file.name)}" aria-label="Önizle — ${e(file.name)}">
      <img src="${e(url)}" alt="" width="320" height="240" loading="lazy" decoding="async">
      <span>Önizle ${icon('arrow')}</span>
    </a>
    <div class="admin-media-card-body">
      <h3>${e(file.name)}</h3>
      <p class="admin-media-meta">${sizeLabel(file.size)} · <time datetime="${updated.toISOString()}">${date.format(updated)}</time></p>
      <div class="admin-media-actions">
        ${copyButton(url, file.name)}
        ${deleteControl(file, token, pageNo)}
      </div>
      <div class="admin-media-copy-fallback" data-media-copy-fallback hidden>${addressField(`admin-media-address-${index}`, url)}</div>
      <p class="admin-media-copy-status" role="status" data-media-copy-status></p>
    </div>
  </li>`;
}

function mediaList({ files, total, pageNo, pageSize, token, unavailable }) {
  const pages = Math.ceil(total / pageSize);
  return `<section class="checkout-block" aria-labelledby="admin-media-library-heading">
    <header class="checkout-block-heading admin-media-library-heading">
      <span class="checkout-icon">${icon('grid')}</span><h2 id="admin-media-library-heading">Medya kütüphanesi</h2>
      ${unavailable ? '' : `<p>${number.format(total)} görsel</p>`}
    </header>
    ${files.length ? `<ul class="checkout-block-body admin-media-grid" role="list">${files.map((file, index) => mediaCard(file, index, token, pageNo)).join('')}</ul>` :
    `<div class="checkout-block-body admin-media-empty">
      ${unavailable ? `<a href="${base}${pageQuery(pageNo)}">Kütüphaneyi yeniden yükle</a>` : `<p>Henüz görsel yüklenmedi.</p><a href="#admin-media-file">İlk görseli yükle ${icon('arrow')}</a>`}
    </div>`}
  </section>
  ${pages > 1 ? `<nav class="management-pagination admin-media-pagination" aria-label="Medya sayfaları">
    ${pageNo > 1 ? `<a href="${base}${pageQuery(pageNo - 1)}">Önceki sayfa</a>` : ''}
    <span aria-current="page">Sayfa ${number.format(pageNo)} / ${number.format(pages)}</span>
    ${pageNo < pages ? `<a href="${base}${pageQuery(pageNo + 1)}">Sonraki sayfa</a>` : ''}
  </nav>` : ''}`;
}

function renderMedia(req, res, { files, total, pageNo, pageSize, uploaded, deleted, error, status = 200 }) {
  const token = res.locals.csrfToken;
  const notice = error ? `<p class="admin-media-notice" role="alert" data-upload-state="error">${e(error)}</p>` :
    deleted ? '<p class="admin-media-notice" role="status">Görsel silindi.</p>' : '';
  return managementLayout(req, res, { title: 'Medya', active: base, head, status, body: `
    ${notice}${uploadForm(token, uploaded)}
    ${mediaList({ files, total, pageNo, pageSize, token, unavailable: Boolean(error) && status >= 500 })}
    <dialog class="admin-media-dialog" data-media-dialog aria-labelledby="admin-media-preview-heading">
      <header class="admin-media-dialog-heading">
        <h2 id="admin-media-preview-heading">Görsel önizlemesi</h2>
        <form method="dialog"><button class="admin-media-button" type="submit" autofocus aria-label="Önizlemeyi kapat">${icon('cross')}</button></form>
      </header>
      <div class="admin-media-dialog-image"><img alt=""></div>
      <footer><a data-media-original>Görsel dosyasını aç ${icon('arrow')}</a></footer>
    </dialog>` });
}

module.exports = { renderMedia };
