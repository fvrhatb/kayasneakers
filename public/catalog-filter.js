'use strict';

const sortForm = document.querySelector('#catalog-sort');
if (sortForm) {
  sortForm.querySelector('button').hidden = true;
  sortForm.querySelector('select').addEventListener('change', () => sortForm.requestSubmit());
}

const filterPanel = document.querySelector('#filtreler');
const filterDialog = document.querySelector('#catalog-filter-dialog');
const filterToggle = document.querySelector('.catalog-filter-toggle');
if (filterPanel && filterToggle && typeof filterDialog?.showModal === 'function') {
  const home = filterPanel.parentElement;
  const content = filterDialog.querySelector('.catalog-dialog-content');
  const closeButton = filterDialog.querySelector('button');
  const mobile = matchMedia('(max-width: 820px)');
  function syncLayout() {
    filterToggle.hidden = !mobile.matches;
    if (mobile.matches) {
      content.append(filterPanel);
      home.hidden = true;
    } else {
      if (filterDialog.open) filterDialog.close();
      home.append(filterPanel);
      home.hidden = false;
    }
  }
  filterToggle.addEventListener('click', () => filterDialog.showModal());
  closeButton.addEventListener('click', () => filterDialog.close());
  filterDialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const focusable = [...filterDialog.querySelectorAll('button, a[href], input, summary, select')]
      .filter(element => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length);
    const first = focusable[0];
    const last = focusable.at(-1);
    const atBoundary = event.shiftKey ? document.activeElement === first : document.activeElement === last;
    if (atBoundary) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });
  filterDialog.addEventListener('click', event => {
    if (event.target === filterDialog) {
      const bounds = filterDialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) filterDialog.close();
    }
  });
  filterDialog.addEventListener('close', () => {
    if (mobile.matches) filterToggle.focus({preventScroll:true});
  });
  mobile.addEventListener('change', syncLayout);
  syncLayout();
}
