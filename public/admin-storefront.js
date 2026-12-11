'use strict';

document.querySelectorAll('.admin-storefront-banner').forEach(group => {
  const clear = group.querySelector('[data-clear-banner]');
  const title = group.querySelector('[data-banner-title-input]');
  const summaryTitle = group.querySelector('[data-banner-title]');
  const address = group.querySelector('[data-photo-url]');
  const feedback = group.querySelector('[data-upload-feedback]');
  const refreshTitle = () => { summaryTitle.textContent = title.value.trim() || 'Boş'; };

  title.addEventListener('input', refreshTitle);
  clear.hidden = false;
  clear.addEventListener('click', () => {
    if (address.disabled) return;
    for (const field of group.querySelectorAll('input, textarea')) field.value = '';
    address.dispatchEvent(new Event('change', { bubbles: true }));
    refreshTitle();
    title.focus();
    feedback.textContent = 'Banner alanları temizlendi.';
  });
});
