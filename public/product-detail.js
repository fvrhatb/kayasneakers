'use strict';

function setupProductGallery() {
  const stage = document.querySelector('[data-pdp-stage]');
  const image = stage?.querySelector('img');
  if (!image) return () => {};

  const error = stage.querySelector('[data-pdp-photo-error]');
  const list = document.querySelector('.pdp-photo-list');
  const thumbs = [...(list?.querySelectorAll('[data-pdp-thumb]') || [])];
  const controls = stage.querySelector('.pdp-photo-controls');
  const counter = stage.querySelector('.pdp-photo-count');
  const status = document.querySelector('[data-pdp-photo-status]');
  let visible = thumbs;
  let current = thumbs[0];

  const imageFailed = () => {
    image.hidden = true;
    error.textContent = 'Bu fotoğraf yüklenemedi.';
    error.hidden = false;
  };
  image.addEventListener('error',imageFailed);
  if (image.complete && !image.naturalWidth) imageFailed();

  function display(thumb, announce = false) {
    if (!thumb) {
      image.hidden = true;
      error.textContent = 'Bu renge ait fotoğraf bulunamadı.';
      error.hidden = false;
      return;
    }
    image.alt = thumb.dataset.photoAlt;
    const newImage = image.src !== thumb.href;
    if (newImage || image.naturalWidth) {
      image.hidden = false;
      error.hidden = true;
    }
    if (newImage) image.src = thumb.href;
    current = thumb;
    for (const link of thumbs) {
      if (link === thumb) link.setAttribute('aria-current','true');
      else link.removeAttribute('aria-current');
    }
    const position = `${visible.indexOf(thumb)+1} / ${visible.length}`;
    counter.textContent = position;
    if (announce) status.textContent = `Fotoğraf ${position} · ${thumb.dataset.photoAlt}`;
  }

  for (const thumb of thumbs) {
    thumb.addEventListener('click',event=>{
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      display(thumb,true);
    });
  }
  function move(step) {
    const index = visible.indexOf(current);
    display(visible[(index+step+visible.length)%visible.length],true);
  }
  controls?.querySelector('.pdp-photo-prev').addEventListener('click',()=>move(-1));
  controls?.querySelector('.pdp-photo-next').addEventListener('click',()=>move(1));

  return (color, preferColor = false) => {
    if (!thumbs.length) return;
    visible = thumbs.filter(thumb=>!thumb.dataset.photoColor || thumb.dataset.photoColor===color);
    for (const thumb of thumbs) thumb.parentElement.hidden = !visible.includes(thumb);
    controls.hidden = counter.hidden = list.hidden = visible.length < 2;
    const preferred = preferColor && visible.find(thumb=>thumb.dataset.photoColor===color);
    display(preferred || (visible.includes(current) ? current : visible[0]));
  };
}

function setupProductPurchase(selectGalleryColor) {
  const form = document.querySelector('[data-pdp-purchase]');
  if (!form) return;
  const groups = [...form.querySelectorAll('[data-pdp-size-color]')];
  if (!groups.length) {
    selectGalleryColor('');
    return;
  }
  const colors = form.querySelector('.pdp-colors');
  const currentColor = form.querySelector('[data-pdp-current-color]');
  const message = form.querySelector('[data-pdp-stock-message]');
  const button = form.querySelector('.pdp-add');
  const caption = button.querySelector('span');
  form.classList.add('pdp-purchase-enhanced');
  currentColor.parentElement.hidden = false;
  if (colors) colors.hidden = false;

  function refreshPurchase() {
    const selected = form.querySelector('input[name="variant_id"]:checked:not(:disabled)');
    const available = Boolean(form.querySelector('input[name="variant_id"]:not(:disabled)'));
    button.disabled = !selected;
    caption.textContent = available ? 'Sepete ekle' : 'Tükendi';
    if (selected) message.textContent = `${selected.dataset.sizeLabel} numara stokta.`;
    else message.textContent = available ? 'Bir numara seç.' : 'Bu renk şu anda tükendi.';
    message.dataset.stock = selected ? 'available' : '';
  }

  function showColor(color, preferColor) {
    for (const group of groups) {
      const visible = group.dataset.pdpSizeColor === color;
      group.hidden = !visible;
      for (const radio of group.querySelectorAll('input')) {
        radio.disabled = !visible || !radio.required;
        if (!visible) radio.checked = false;
      }
    }
    currentColor.textContent = color;
    selectGalleryColor(color,preferColor);
    refreshPurchase();
  }

  function applyHash() {
    const hash = window.location.hash;
    if (!/^#sku-\d+$/.test(hash)) return false;
    const variant = document.getElementById(hash.slice(1))?.querySelector('input[name="variant_id"]');
    if (!variant) return false;
    const color = variant.closest('[data-pdp-size-color]').dataset.pdpSizeColor;
    for (const radio of form.querySelectorAll('input[name="renk"]')) radio.checked = radio.value === color;
    showColor(color,true);
    if (!variant.disabled) variant.checked = true;
    refreshPurchase();
    return true;
  }

  form.addEventListener('change',event=>{
    if (event.target.name === 'renk') showColor(event.target.value,true);
    else if (event.target.name === 'variant_id') refreshPurchase();
  });
  window.addEventListener('hashchange',applyHash);
  window.addEventListener('pageshow',refreshPurchase);
  if (!applyHash()) showColor(form.querySelector('input[name="renk"]:checked')?.value || groups[0].dataset.pdpSizeColor,false);
}

setupProductPurchase(setupProductGallery());

const reviewPhoto = document.getElementById('yorum-fotograf');
if (reviewPhoto) {
  reviewPhoto.addEventListener('change',()=>{
    const tooLarge=reviewPhoto.files[0]?.size>Number(reviewPhoto.dataset.maxBytes);
    reviewPhoto.setCustomValidity(tooLarge ? 'En fazla 2 MB boyutunda bir fotoğraf seç.' : '');
    if (tooLarge) reviewPhoto.reportValidity();
  });
}
