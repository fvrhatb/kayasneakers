'use strict';

const {escapeHtml:e} = require('./view');

function productRow({id,name,brand,status}) {
  const state = {draft:'Taslak',archived:'Arşivlendi'}[status];
  const details = [brand,state].filter(Boolean).join(' · ');
  return `<li class="coupon-product-selection">
    <input type="hidden" name="product_ids" value="${e(id)}">
    <div class="coupon-product-copy"><strong>${e(name)}</strong>${details ? `<small>${e(details)}</small>` : ''}</div>
    <button class="coupon-product-remove" type="button" data-coupon-remove aria-label="Kaldır — ${e(name)}" hidden>Kaldır</button>
  </li>`;
}

function couponProductPicker({products=[],error}={}) {
  return `<fieldset id="coupon-product_ids" class="coupon-scope coupon-product-picker" data-coupon-product-picker tabindex="-1"${error ? ' aria-describedby="coupon-product-error"' : ''}>
    <legend>Belirli ürünler</legend>
    <div class="coupon-product-workspace">
      <div class="coupon-product-search" data-coupon-search hidden>
        <div class="checkout-field">
          <label for="coupon-product-query">Ürün ara</label>
          <input id="coupon-product-query" type="search" maxlength="100" autocomplete="off" placeholder="Ürün adı, marka veya SKU" aria-describedby="coupon-product-search-status${error ? ' coupon-product-error' : ''}"${error ? ' aria-invalid="true"' : ''}>
        </div>
        <p class="checkout-note coupon-product-status" id="coupon-product-search-status" data-coupon-search-status role="status">Aramak için en az 2 karakter yazın.</p>
        <button class="coupon-product-retry" type="button" data-coupon-retry hidden>Tekrar dene</button>
        <ul class="coupon-product-results" data-coupon-results aria-label="Arama sonuçları" hidden></ul>
      </div>
      <div class="coupon-product-picked">
        <p class="coupon-product-caption">Seçilen ürünler <span data-coupon-count>${products.length}</span></p>
        <p class="checkout-note coupon-product-status" data-coupon-empty${products.length ? ' hidden' : ''}>Henüz ürün seçilmedi.</p>
        <ul class="coupon-product-selected" data-coupon-selected aria-label="Seçilen ürünler">${products.map(productRow).join('')}</ul>
        <span class="shop-visually-hidden" data-coupon-selection-status role="status"></span>
      </div>
    </div>
    <noscript><p class="checkout-note coupon-hint">Ürün aramak ve seçimi değiştirmek için JavaScript’i etkinleştirin.</p></noscript>
    ${error ? `<p class="checkout-field-error" id="coupon-product-error">${e(error)}</p>` : ''}
  </fieldset>`;
}

module.exports = {couponProductPicker};
