'use strict';

{
  const kind = document.getElementById('coupon-kind');
  if (kind?.form) {
    const form = kind.form;
    const amount = form.querySelector('[data-coupon-rule-value]');
    const quantity = form.querySelector('[data-coupon-rule-quantity]');
    const value = form.elements.namedItem('value');
    const buy = form.elements.namedItem('buy_quantity');
    const pay = form.elements.namedItem('pay_quantity');
    function updateRuleFields() {
      const usesQuantity = kind.value === 'buy_x_pay_y';
      amount.hidden = usesQuantity;
      value.disabled = usesQuantity;
      value.required = kind.value === 'fixed' || kind.value === 'percent';
      quantity.hidden = !usesQuantity;
      quantity.disabled = !usesQuantity;
      buy.required = usesQuantity;
      pay.required = usesQuantity;
    }
    kind.addEventListener('change',updateRuleFields);
    window.addEventListener('pageshow',updateRuleFields);
    updateRuleFields();
  }
}
