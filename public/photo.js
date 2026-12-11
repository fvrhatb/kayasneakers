'use strict';

const photoTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const mediaPhotoPath = /^\/media\/[\w.-]+\.(?:jpg|png|webp)$/i;

function showPhotoAddress(input) {
  const group = input.closest('[data-photo-group]') || input.form;
  const preview = group.querySelector('[data-photo-preview]');
  const feedback = group.querySelector('[data-upload-feedback]');
  if (!preview) return;
  const source = input.value.trim();
  let remote;
  try { remote = new URL(source); } catch {}
  const local = /^\/(?:[\w-]+\/)*[\w.-]+\.(?:avif|gif|jpe?g|png|webp)$/i.test(source);
  const bundled = Array.from(input.list?.options || []).some(option=>option.value===source);
  const https = remote && /^https:\/\//i.test(source) && !remote.username && !remote.password &&
    remote.href.length<=2048 && !/[\s\\\u0000-\u001f]/u.test(source);
  if (local || bundled || https) {
    preview.src = https ? remote.href : source;
    preview.hidden = false;
  } else {
    preview.removeAttribute('src');
    preview.hidden = true;
  }
  if (feedback) {
    feedback.textContent = '';
    delete feedback.dataset.uploadState;
  }
}

document.addEventListener('change', async event => {
  const input = event.target;
  if (input.matches('input[data-logo-address],input[data-photo-url]')) {
    showPhotoAddress(input);
    return;
  }
  if (!input.matches('input[data-product-photo]') || input.disabled || !input.files.length) return;
  const form = input.form;
  const group = input.closest('[data-photo-group]') || form;
  const urlField = group.querySelector('[data-photo-url]') || form.elements.image_url;
  const preview = group.querySelector('[data-photo-preview]');
  const isLogo = input.dataset.productPhoto === 'logo';
  const isGallery = input.dataset.productPhoto === 'gallery';
  const isBanner = input.dataset.productPhoto === 'banner';
  const isSeo = input.dataset.productPhoto === 'seo';
  const file = input.files[0];
  let feedback = group.querySelector('[data-upload-feedback]');
  if (!feedback) {
    feedback = document.createElement('p');
    feedback.dataset.uploadFeedback = '';
    feedback.setAttribute('role','status');
    input.parentElement.after(feedback);
  }

  function announce(state, message) {
    feedback.dataset.uploadState = state;
    feedback.textContent = message;
  }

  if (!photoTypes.has(file.type)) {
    announce('error', 'JPEG, PNG veya WebP biçiminde bir fotoğraf seçin.');
    input.value = '';
    return;
  }
  if (!file.size || file.size > 5 * 1024 * 1024) {
    announce('error', file.size ? 'En fazla 5 MB boyutunda bir görsel seçin.' : 'Dosya boş. Başka bir fotoğraf seçin.');
    input.value = '';
    return;
  }

  const preventSubmit = event => event.preventDefault();
  const submitControls = Array.from(form.elements).filter(control => control.type === 'submit' || control.type === 'image');
  const lockedControls = [...form.querySelectorAll('input[data-product-photo]'),urlField,...submitControls].filter(control => !control.disabled);
  const restoreFocus = (isLogo || isBanner || isSeo) && document.activeElement === input;
  form.addEventListener('submit', preventSubmit);
  for (const control of lockedControls) control.disabled = true;
  announce('pending', isLogo ? 'Logo yükleniyor…' : 'Fotoğraf yükleniyor…');
  try {
    const response = await fetch('/yonetim/medya', {
      method: 'POST',
      headers: { 'X-CSRF-Token': form.elements._csrf.value, 'Content-Type': file.type },
      body: file
    });
    if (!response.headers.get('content-type')?.includes('application/json')) {
      announce('error', 'Yükleme tamamlanamadı. Oturumu ve dosya boyutunu kontrol edip tekrar deneyin.');
      return;
    }
    const result = await response.json();
    if (!response.ok) {
      announce('error', result?.error || 'Fotoğraf yüklenemedi. Tekrar deneyin.');
      return;
    }
    if (typeof result?.url !== 'string' || !mediaPhotoPath.test(result.url)) {
      announce('error', 'Fotoğraf adresi alınamadı. Tekrar deneyin.');
      return;
    }

    if (form.hasAttribute('data-media-library')) {
      window.location.assign('/yonetim/medya?yuklendi='+encodeURIComponent(result.url.slice('/media/'.length)));
      return;
    }
    urlField.value = result.url;
    if (preview) {
      preview.src = result.url;
      preview.hidden = false;
    }
    const successMessage = isLogo ? 'Logo yüklendi. Kaydettiğinizde vitrinde görünür.' :
      isGallery ? 'Fotoğraf yüklendi. Formu kaydettiğinizde galeriye eklenir.' :
      isBanner ? 'Banner görseli yüklendi. Vitrin ayarlarını kaydettiğinde görünür.' :
      isSeo ? 'Görsel yüklendi. SEO bilgilerini kaydettiğinde sosyal paylaşımlarda kullanılır.' :
      form.hasAttribute('data-photo-only') ? 'Fotoğraf yüklendi. Adresi ürün formunda kullanabilirsiniz.' : 'Fotoğraf yüklendi. Ürünü kaydettiğinizde fotoğrafı görünür.';
    announce('success', successMessage);
  } catch {
    announce('error', 'Fotoğraf yüklenemedi. Bağlantıyı kontrol edip tekrar deneyin.');
  } finally {
    form.removeEventListener('submit', preventSubmit);
    input.value = '';
    for (const control of lockedControls) control.disabled = false;
    if (restoreFocus && document.activeElement === document.body) input.focus({preventScroll:true});
  }
});
