'use strict';

const {escapeHtml} = require('./view');

function discountLabel(mode, code) {
  if (mode === 'automatic') return 'Otomatik kampanya';
  return code ? `İndirim (${escapeHtml(code)})` : 'İndirim';
}

function lineDiscountLabel(mode) {
  return mode === 'automatic' ? 'Otomatik kampanya indirimi' : 'Kupon indirimi';
}

module.exports = {discountLabel,lineDiscountLabel};
