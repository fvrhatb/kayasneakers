'use strict';

for (const form of document.querySelectorAll('[data-cart-quantity]')) {
  const quantity = form.elements.quantity;
  const update = form.querySelector('.cart-update');
  const [minus,plus] = form.querySelectorAll('[data-step]');
  const min = Number(quantity.min);
  const max = Number(quantity.max);
  let submitting = false;

  function sync() {
    const value = quantity.valueAsNumber;
    minus.disabled = submitting || !Number.isFinite(value) || value <= min;
    plus.disabled = submitting || !Number.isFinite(value) || value >= max;
  }
  function step(delta) {
    const next = quantity.valueAsNumber + delta;
    quantity.value = Math.min(max,Math.max(min,next));
    form.requestSubmit(update);
  }

  minus.hidden = plus.hidden = false;
  minus.addEventListener('click',()=>step(-1));
  plus.addEventListener('click',()=>step(1));
  quantity.addEventListener('input',sync);
  form.addEventListener('submit',event=>{
    if (submitting) {
      event.preventDefault();
      return;
    }
    submitting = true;
    update.textContent = 'Güncelleniyor…';
    update.disabled = true;
    sync();
  });
  window.addEventListener('pageshow',()=>{
    submitting = false;
    update.textContent = 'Güncelle';
    update.disabled = false;
    sync();
  });
  sync();
}
