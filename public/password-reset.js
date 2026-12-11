'use strict';

const resetCode = document.querySelector('[data-password-reset-code]');
const resetToken = location.hash.slice(1);

if (resetCode && /^[0-9a-f]{64}$/.test(resetToken)) {
  const tokenField = resetCode.querySelector('input');
  tokenField.value = resetToken;
  tokenField.type = 'hidden';
  resetCode.hidden = true;
  history.replaceState(history.state,'',location.pathname+location.search);
}
