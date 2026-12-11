'use strict';

const shippingForm = document.querySelector('[data-admin-shipping]');
if (shippingForm) {
  const status = shippingForm.elements.fulfillment_status;
  const tracking = shippingForm.querySelector('[data-tracking-fields]');
  const inputs = [shippingForm.elements.shipping_carrier, shippingForm.elements.tracking_code];

  function syncTrackingFields() {
    const required = status.value === 'shipped' || status.value === 'delivered';
    tracking.hidden = !required;
    for (const input of inputs) {
      input.required = required;
      input.disabled = !required;
    }
  }

  status.addEventListener('change',syncTrackingFields);
  window.addEventListener('pageshow',syncTrackingFields);
  syncTrackingFields();
}
