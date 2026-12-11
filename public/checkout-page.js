'use strict';

function focusInvalid(fields) {
  for (const field of fields) {
    if (field.getAttribute('aria-invalid') === 'true' && !field.matches(':disabled') && !field.closest('[hidden]')) {
      field.focus();
      return true;
    }
  }
  return false;
}

function initPayment(form) {
  const { same_billing: sameBilling, billing_address_id: billing } = form.elements;
  const submit = document.querySelector('[data-checkout-submit]');
  const caption = submit.querySelector('span');
  const originalCaption = caption.textContent;
  const addressRequired = submit.disabled;
  let submitting = false;

  function syncBilling() {
    if (!billing) return;
    billing.closest('.checkout-billing-address').hidden = billing.disabled = sameBilling.checked;
    billing.required = !sameBilling.checked;
  }

  sameBilling?.addEventListener('change',syncBilling);
  form.addEventListener('submit',event=>{
    if (addressRequired || submitting) {
      event.preventDefault();
      return;
    }
    submitting = true;
    submit.disabled = true;
    caption.textContent = 'Ödeme hazırlanıyor…';
  });
  window.addEventListener('pageshow',()=>{
    syncBilling();
    submitting = false;
    submit.disabled = addressRequired;
    caption.textContent = originalCaption;
  });
  syncBilling();
  focusInvalid(form.elements);
}

function initAddressEditor(editor) {
  const form = editor.querySelector('[data-address-editor-form]');
  const pickerGroup = form.querySelector('[data-location-pickers]');
  if (!pickerGroup) {
    if (editor.open) focusInvalid(form.elements);
    return;
  }
  const manualGroup = form.querySelector('#checkout-manual-location');
  const toggle = form.querySelector('[data-location-toggle]');
  const status = form.querySelector('[data-location-status]');
  const retry = form.querySelector('[data-location-retry]');
  const save = form.querySelector('[data-address-save]');
  const pickers = [...form.querySelectorAll('[data-location-level]')];
  const door = form.querySelector('[data-door-picker]');
  const doorNumber = form.querySelector('[data-door-number]');
  const doorNumberField = form.elements.door_number;
  const doorPicker = form.elements.door_id;
  const streetPicker = form.elements.street_id;
  const manualFields = pickers.slice(0,-1).map(picker=>form.elements[picker.dataset.locationLevel + '_text']);
  const restoreValues = pickers.map(picker=>picker.dataset.selected);
  let manual = form.elements.manual.dataset.initialManual === '1';
  let needsLoad = true;
  let request;
  let retryLoad;

  function setPlaceholder(picker, text) {
    picker.replaceChildren(new Option(text,''));
  }

  function resetPickers(from) {
    for (let index = from; index < pickers.length; index++) {
      const picker = pickers[index];
      const parentLabel = pickers[index-1]?.dataset.locationLabel.toLocaleLowerCase('tr');
      setPlaceholder(picker,parentLabel ? `Önce ${parentLabel} seçin` : 'İl seçin');
      picker.disabled = true;
      picker.removeAttribute('aria-busy');
    }
  }

  function updateControls() {
    const showDoors = !manual && !doorPicker.disabled;
    door.hidden = !showDoors;
    doorNumber.hidden = doorNumberField.disabled = showDoors && Boolean(doorPicker.value);
    save.disabled = !manual && (Boolean(request) || !streetPicker.value);
  }

  function setStatus(text, repeat) {
    status.textContent = text;
    retryLoad = repeat;
    retry.hidden = !retryLoad;
  }

  function cancelLookup() {
    request?.abort();
    request = null;
  }

  async function loadPickers(from, values = []) {
    cancelLookup();
    const controller = new AbortController();
    request = controller;
    let index = from;
    resetPickers(from);
    updateControls();

    try {
      for (; index < pickers.length; index++) {
        const picker = pickers[index];
        const parent = pickers[index-1]?.value;
        const {locationLevel: level, locationLabel: label} = picker.dataset;
        const query = new URLSearchParams({level});
        if (parent) query.set('parent',parent);

        setStatus(`${label} seçenekleri yükleniyor…`);
        setPlaceholder(picker,'Yükleniyor…');
        picker.setAttribute('aria-busy','true');
        const response = await fetch('/odeme/adres-verisi?' + query,{signal:controller.signal});
        if (!response.ok) throw new Error('Address options unavailable');
        const {items} = await response.json();
        if (controller.signal.aborted) return;

        picker.removeAttribute('aria-busy');
        if (!items.length) {
          setPlaceholder(picker,'Seçenek bulunamadı');
          setStatus(level === 'door' ? 'Bu cadde veya sokak için kapı numarasını elle gir.' :
            `${label} listesinde seçenek bulunamadı. Adresini elle girebilirsin.`);
          return;
        }
        setPlaceholder(picker,level === 'door' ? 'Numaramı elle gireceğim' : `${label} seçin`);
        picker.append(...items.map(({id,name})=>new Option(name,id)));
        picker.disabled = false;
        const restoredValue = values[index] || '';
        picker.value = items.some(({id})=>id === restoredValue) ? restoredValue : '';
        if (!picker.value) {
          setStatus(restoredValue ? 'Önceki seçimin listede bulunamadı. Yeniden seçebilir veya adresini elle girebilirsin.' : '');
          return;
        }
      }
      setStatus('');
    } catch {
      if (controller.signal.aborted) return;
      const picker = pickers[index];
      picker.removeAttribute('aria-busy');
      setPlaceholder(picker,'Seçenekler yüklenemedi');
      setStatus(picker === doorPicker ? 'Kapı numaraları yüklenemedi. Numarayı elle girebilirsin.' :
        'Adres seçenekleri yüklenemedi. Tekrar deneyebilir veya adresini elle girebilirsin.',
      ()=>loadPickers(index,values));
    } finally {
      if (request === controller) {
        request = null;
        updateControls();
      }
    }
  }

  function loadOnOpen() {
    if (!editor.open || manual || !needsLoad) return;
    needsLoad = false;
    const loading = loadPickers(0,restoreValues);
    if (!focusInvalid(form.elements)) {
      const focusBeforeLoad = document.activeElement;
      loading.then(()=>{
        if (editor.open && document.activeElement === focusBeforeLoad) focusInvalid(form.elements);
      });
    }
  }

  function updateMode() {
    pickerGroup.hidden = pickerGroup.disabled = manual;
    manualGroup.hidden = manualGroup.disabled = !manual;
    form.elements.manual.value = manual ? '1' : '0';
    toggle.textContent = manual ? 'Adresimi listeden seç' : 'Adresimi elle gireceğim';
    toggle.setAttribute('aria-expanded',String(manual));
    updateControls();
    loadOnOpen();
  }

  pickers.forEach((picker,index)=>{
    picker.addEventListener('change',()=>{
      const next = index + 1;
      restoreValues[index] = picker.value;
      restoreValues.fill('',next);
      if (next === pickers.length) {
        updateControls();
        return;
      }
      doorNumberField.value = doorNumberField.defaultValue = '';
      for (const field of manualFields.slice(next)) {
        if (field.value === field.defaultValue) field.value = field.defaultValue = '';
      }
      if (picker.value) {
        loadPickers(next);
      } else {
        cancelLookup();
        resetPickers(next);
        setStatus('');
        updateControls();
      }
    });
  });
  retry.addEventListener('click',()=>{
    status.focus();
    retryLoad?.();
  });
  toggle.addEventListener('click',()=>{
    if (!manual) {
      for (const [index,field] of manualFields.entries()) {
        const picker = pickers[index];
        if (picker.value && field.value === field.defaultValue) {
          field.value = field.defaultValue = picker.selectedOptions[0].text;
        }
      }
      if (doorPicker.value) doorNumberField.value = doorPicker.selectedOptions[0].text;
      cancelLookup();
      needsLoad = true;
    }
    manual = !manual;
    updateMode();
  });
  editor.addEventListener('toggle',loadOnOpen);
  toggle.hidden = false;
  updateMode();
  if (manual && editor.open) focusInvalid(form.elements);
}

const paymentForm = document.querySelector('#checkout-address-form');
if (paymentForm) initPayment(paymentForm);

const editor = document.querySelector('#checkout-address-editor');
if (editor) initAddressEditor(editor);
