'use strict';

const mediaDialog = document.querySelector('[data-media-dialog]');
const mediaPreviewLinks = document.querySelectorAll('[data-media-preview]');
let mediaPreviewOpener;

document.querySelector('[data-media-library]')?.addEventListener('submit', event => event.preventDefault());

if (typeof mediaDialog?.showModal === 'function') {
  const previewImage = mediaDialog.querySelector('img');
  const originalLink = mediaDialog.querySelector('[data-media-original]');

  for (const link of mediaPreviewLinks) {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      mediaPreviewOpener = link;
      previewImage.src = link.href;
      previewImage.alt = link.dataset.mediaPreview;
      originalLink.href = link.href;
      mediaDialog.showModal();
    });
  }

  mediaDialog.addEventListener('close', () => {
    previewImage.removeAttribute('src');
    mediaPreviewOpener?.focus({ preventScroll: true });
  });
}

for (const button of document.querySelectorAll('[data-media-copy]')) {
  const scope = button.closest('[data-media-copy-scope]');
  const status = scope.querySelector('[data-media-copy-status]');
  const fallback = scope.querySelector('[data-media-copy-fallback]');
  const address = scope.querySelector('input[readonly]');

  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.mediaCopy);
      if (fallback) fallback.hidden = true;
      status.textContent = 'Bağlantı kopyalandı.';
    } catch {
      if (fallback) fallback.hidden = false;
      address.focus();
      address.select();
      status.textContent = 'Adresi klavyeden veya dokunarak kopyalayabilirsiniz.';
    }
  });
}
