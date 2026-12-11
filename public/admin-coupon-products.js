'use strict';

for (const picker of document.querySelectorAll('[data-coupon-product-picker]')) {
  const search = picker.querySelector('[data-coupon-search]');
  const input = search.querySelector('input');
  const status = search.querySelector('[data-coupon-search-status]');
  const retry = search.querySelector('[data-coupon-retry]');
  const results = search.querySelector('[data-coupon-results]');
  const selected = picker.querySelector('[data-coupon-selected]');
  const count = picker.querySelector('[data-coupon-count]');
  const empty = picker.querySelector('[data-coupon-empty]');
  const selectionStatus = picker.querySelector('[data-coupon-selection-status]');
  const selection = new Map();
  const resultButtons = new Map();
  const copyStates = {draft:'Taslak',archived:'Arşivlendi'};
  let timer;
  let request;

  function productCopy(product) {
    const copy = document.createElement('span');
    copy.className = 'coupon-product-copy';
    const name = document.createElement('strong');
    name.textContent = product.name;
    const state = Object.hasOwn(copyStates,product.status) ? copyStates[product.status] : '';
    const details = document.createElement('small');
    details.textContent = [product.brand,state].filter(Boolean).join(' · ');
    copy.append(name,details);
    return copy;
  }

  function updateSelection(id,announcement) {
    count.textContent = selection.size;
    empty.hidden = selection.size !== 0;
    resultButtons.get(id)?.setAttribute('aria-pressed',String(selection.has(id)));
    selectionStatus.textContent = announcement;
  }

  function addProduct(id,product) {
    const row = document.createElement('li');
    row.className = 'coupon-product-selection';
    const value = document.createElement('input');
    value.type = 'hidden';
    value.name = 'product_ids';
    value.value = id;
    const remove = document.createElement('button');
    remove.className = 'coupon-product-remove';
    remove.type = 'button';
    remove.dataset.couponRemove = '';
    remove.textContent = 'Kaldır';
    remove.setAttribute('aria-label','Kaldır — '+product.name);
    row.append(value,productCopy(product),remove);
    selected.append(row);
    selection.set(id,row);
    updateSelection(id,product.name+' seçildi.');
  }

  function removeProduct(id,restoreFocus=false) {
    const row = selection.get(id);
    const name = row.querySelector('strong').textContent;
    if (restoreFocus) {
      const neighbor = row.nextElementSibling ?? row.previousElementSibling;
      (neighbor?.querySelector('[data-coupon-remove]') ?? input).focus();
    }
    row.remove();
    selection.delete(id);
    updateSelection(id,name+' seçimden kaldırıldı.');
  }

  function renderResults(items) {
    const rows = document.createDocumentFragment();
    for (const product of items) {
      const id = String(product?.id ?? '');
      if (!/^[1-9]\d{0,9}$/.test(id) || typeof product.name !== 'string' || resultButtons.has(id)) continue;
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.className = 'coupon-product-option';
      button.type = 'button';
      button.setAttribute('aria-pressed',String(selection.has(id)));
      const indicator = document.createElement('span');
      indicator.className = 'coupon-product-indicator';
      indicator.setAttribute('aria-hidden','true');
      button.append(productCopy(product),indicator);
      button.addEventListener('click',()=>{
        if (selection.has(id)) removeProduct(id);
        else addProduct(id,product);
      });
      resultButtons.set(id,button);
      row.append(button);
      rows.append(row);
    }
    results.replaceChildren(rows);
    results.hidden = resultButtons.size === 0;
    if (!resultButtons.size) status.textContent = 'Aramanıza uygun ürün bulunamadı.';
    else if (items.length === 25) status.textContent = 'İlk 25 ürün gösteriliyor. Aramayı daraltabilirsiniz.';
    else status.textContent = resultButtons.size+' ürün bulundu.';
  }

  async function findProducts(query) {
    const controller = new AbortController();
    request = controller;
    status.textContent = 'Ürünler aranıyor…';
    try {
      const response = await fetch('/yonetim/kuponlar/urun-ara?q='+encodeURIComponent(query),{
        signal:controller.signal,headers:{Accept:'application/json'}
      });
      if (!response.ok) throw new Error('Ürün araması başarısız.');
      const data = await response.json();
      if (!Array.isArray(data.items)) throw new Error('Ürün listesi alınamadı.');
      if (!controller.signal.aborted) renderResults(data.items);
    } catch {
      if (controller.signal.aborted) return;
      status.textContent = 'Ürünler yüklenemedi.';
      retry.hidden = false;
    }
  }

  function queueSearch(immediate=false) {
    clearTimeout(timer);
    request?.abort();
    const query = input.value.trim();
    results.replaceChildren();
    results.hidden = true;
    resultButtons.clear();
    retry.hidden = true;
    if (query.length < 2) {
      status.textContent = 'Aramak için en az 2 karakter yazın.';
      return;
    }
    status.textContent = 'Ürünler aranıyor…';
    if (immediate) void findProducts(query);
    else timer = setTimeout(()=>findProducts(query),220);
  }

  for (const row of selected.children) {
    selection.set(row.querySelector('input').value,row);
    row.querySelector('[data-coupon-remove]').hidden = false;
  }
  selected.addEventListener('click',event=>{
    const button = event.target.closest('[data-coupon-remove]');
    if (button) removeProduct(button.closest('li').querySelector('input').value,true);
  });
  input.addEventListener('input',event=>{ if (!event.isComposing) queueSearch(); });
  input.addEventListener('compositionend',()=>queueSearch());
  input.addEventListener('keydown',event=>{
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      queueSearch(true);
    }
  });
  retry.addEventListener('click',()=>{
    input.focus();
    queueSearch(true);
  });
  search.hidden = false;
}
