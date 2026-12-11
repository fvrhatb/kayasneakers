'use strict';

const shopAccount = document.querySelector('.shop-account');
if (shopAccount) {
  const summary = shopAccount.querySelector('summary');
  document.addEventListener('click', event => {
    if (shopAccount.open && !shopAccount.contains(event.target)) shopAccount.open = false;
  });
  document.addEventListener('focusin', event => {
    if (shopAccount.open && !shopAccount.contains(event.target)) shopAccount.open = false;
  });
  shopAccount.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !shopAccount.open) return;
    event.preventDefault();
    shopAccount.open = false;
    summary.focus();
  });
}
