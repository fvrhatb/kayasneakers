'use strict';

const { escapeHtml: e, icon } = require('./view');

const fits = new Map([['small', 'Dar'], ['true', 'Tam'], ['large', 'Geniş']]);
const ratings = [1, 2, 3, 4, 5];
const numberFormat = new Intl.NumberFormat('tr-TR');
const scoreFormat = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeZone: 'Europe/Istanbul' });
const emptySummary = { count: 0, average: 0, small: 0, true: 0, large: 0 };

function reviewSummary(summary) {
  const { count, average } = summary;
  return `<div class="pdp-review-summary">
    ${count > 0 ? `<p class="pdp-review-average"><span aria-hidden="true">★</span><strong>${scoreFormat.format(average)}</strong> <span>5 üzerinden</span></p>` : ''}
    <p class="pdp-review-count">${numberFormat.format(count)} değerlendirme</p>
    <h3>Kalıp dağılımı</h3>
    <dl class="pdp-review-fits">${[...fits].map(([value, label]) => `<div>
      <dt>${label}</dt><dd><meter min="0" value="${summary[value]}" max="${count || 1}" aria-hidden="true"></meter><span>${numberFormat.format(summary[value])}</span></dd>
    </div>`).join('')}</dl>
  </div>`;
}

function reviewPhoto(url, label) {
  return `<a class="pdp-review-photo" href="${e(url)}">
    <img src="${e(url)}" alt="${e(label)}" width="80" height="80" loading="lazy" decoding="async">
  </a>`;
}

function reviewEntry(row) {
  const created = new Date(Number(row.created_epoch) * 1000);
  const showDate = row.created_epoch != null && Number.isFinite(created.getTime());
  return `<li class="pdp-review-entry">
    <div class="pdp-review-entry-meta">
      <span class="pdp-review-buyer">${icon('check')} Doğrulanmış alıcı</span>
      ${showDate ? `<time datetime="${created.toISOString()}">${dateFormat.format(created)}</time>` : ''}
    </div>
    <p class="pdp-review-entry-score"><span class="pdp-review-stars" aria-hidden="true">${'★'.repeat(row.rating)}${'☆'.repeat(5 - row.rating)}</span>
      <strong>${e(row.rating)} / 5</strong><span class="pdp-review-fit">Kalıp ${fits.get(row.fit)}</span></p>
    ${row.body ? `<p class="pdp-review-text">${e(row.body)}</p>` : ''}
    ${row.photo_url ? reviewPhoto(row.photo_url, 'Yorum fotoğrafını aç') : ''}
  </li>`;
}

function reviewPagination(path, page, more) {
  if (page === 1 && !more) return '';
  const href = number => `${e(path)}?yorum-sayfa=${number}#degerlendirmeler`;
  return `<nav class="pdp-review-pagination" aria-label="Değerlendirme sayfaları">
    ${page > 1 ? `<a href="${href(page - 1)}" rel="prev">Önceki</a>` : ''}
    <span aria-current="page">Sayfa ${numberFormat.format(page)}</span>
    ${more ? `<a href="${href(page + 1)}" rel="next">Sonraki</a>` : ''}
  </nav>`;
}

function reviewForm(path, csrfToken, own, draft) {
  const values = draft ?? own ?? {};
  const rating = Number(values.rating);
  return `<form class="pdp-review-form" method="post" action="${e(path)}/yorum#degerlendirmeler" enctype="multipart/form-data" aria-labelledby="yorum-form-baslik">
    <input type="hidden" name="_csrf" value="${e(csrfToken)}">
    <h3 id="yorum-form-baslik" tabindex="-1">${own ? 'Değerlendirmen' : 'Ürünü değerlendir'}</h3>
    <div class="pdp-review-fields">
      <div>
        <label for="yorum-puan">Puan</label>
        <select id="yorum-puan" name="rating" required>
          <option value="" disabled${ratings.includes(rating) ? '' : ' selected'}>Puan seç</option>
          ${ratings.map(value => `<option value="${value}"${rating === value ? ' selected' : ''}>${value} / 5</option>`).join('')}
        </select>
      </div>
      <div>
        <label for="yorum-kalip">Kalıp</label>
        <select id="yorum-kalip" name="fit" required>
          <option value="" disabled${fits.has(values.fit) ? '' : ' selected'}>Kalıp seç</option>
          ${[...fits].map(([value, label]) => `<option value="${value}"${values.fit === value ? ' selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
    </div>
    <div>
      <label for="yorum-metin">Yorum</label>
      <textarea id="yorum-metin" name="body" maxlength="1000" rows="4" aria-describedby="yorum-metin-aciklama">${e(values.body)}</textarea>
      <small id="yorum-metin-aciklama">İsteğe bağlı · En fazla 1000 karakter</small>
    </div>
    <div>
      <label for="yorum-fotograf">Fotoğraf</label>
      <input id="yorum-fotograf" name="photo" type="file" accept="image/jpeg,image/png,image/webp" data-max-bytes="2097152" aria-describedby="yorum-fotograf-aciklama">
      <small id="yorum-fotograf-aciklama">İsteğe bağlı · JPG, PNG veya WebP · En fazla 2 MB. Fotoğraflı değerlendirmeler onaydan sonra yayımlanır.${own?.photo_url ? ' Yeni bir dosya seçersen mevcut fotoğraf değiştirilir.' : ''}</small>
      ${own?.photo_url ? `<div class="pdp-review-photo-current">
        ${reviewPhoto(own.photo_url, 'Mevcut fotoğrafı aç')}
        <label class="pdp-review-photo-remove"><input type="checkbox" name="remove_photo" value="1"> Mevcut fotoğrafı kaldır</label>
      </div>` : ''}
    </div>
    <button type="submit">${own?.moderation_status==='rejected' ? 'Tekrar onaya gönder' : own ? 'Değerlendirmeyi güncelle' : 'Değerlendirmeyi gönder'}</button>
  </form>`;
}

function productReviewsSection({ path, csrfToken, summary = emptySummary, rows = [], page = 1, more = false,
  eligible = false, own, notice, error, draft }) {
  return `<section id="degerlendirmeler" class="pdp-reviews" aria-labelledby="degerlendirmeler-baslik" tabindex="-1">
    <h2 id="degerlendirmeler-baslik">Ürün değerlendirmeleri</h2>
    ${notice ? `<p class="pdp-review-notice" role="status">${e(notice)}</p>` : ''}
    ${error ? `<p class="pdp-review-notice" role="alert">${e(error)}</p>` : ''}
    <div class="pdp-review-layout">
      ${reviewSummary(summary)}
      <div class="pdp-review-content">
        ${rows.length ? `<ul class="pdp-review-list" role="list">${rows.map(reviewEntry).join('')}</ul>` :
          `<p class="pdp-review-empty">${page > 1 ? 'Bu sayfada değerlendirme yok.' : 'Henüz değerlendirme yok.'}</p>`}
        ${reviewPagination(path, page, more)}
        ${own?.moderation_status==='pending' ? '<p class="pdp-review-hidden">Değerlendirmen onay bekliyor. Onaylandıktan sonra yayımlanabilir.</p>' : ''}
        ${own?.moderation_status==='rejected' ? `<div class="pdp-review-hidden pdp-review-rejected">
          <strong>Değerlendirmen reddedildi.</strong>
          ${own.rejection_reason ? `<dl><dt>Ret nedeni</dt><dd>${e(own.rejection_reason)}</dd></dl>` : ''}
          <p>Düzenleyip tekrar onaya gönderebilirsin.</p>
        </div>` : ''}
        ${own?.hidden_at && !['pending','rejected'].includes(own.moderation_status) ? '<p class="pdp-review-hidden">Değerlendirmen şu anda gizli ve ürün sayfasında herkese açık olarak gösterilmiyor.</p>' : ''}
        ${eligible ? reviewForm(path, csrfToken, own, draft) : '<p class="pdp-review-access" id="yorum-form-baslik" tabindex="-1">Bu ürünü teslim alan müşteriler değerlendirme yazabilir.</p>'}
      </div>
    </div>
  </section>`;
}

module.exports = { productReviewsSection };
