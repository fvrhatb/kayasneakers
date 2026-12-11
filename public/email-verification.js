'use strict';

const verificationToken = location.hash.slice(1);
const verificationCode = document.querySelector('[data-verification-code]');

if (verificationCode && /^[0-9a-f]{64}$/.test(verificationToken)) {
  verificationCode.querySelector('input').value = verificationToken;
  verificationCode.hidden = true;
  history.replaceState(null,'',location.pathname+location.search);
}
