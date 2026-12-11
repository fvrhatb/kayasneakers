CREATE TABLE coupon_brands (
    coupon_id INT UNSIGNED NOT NULL,
    brand_id INT UNSIGNED NOT NULL,
    PRIMARY KEY (coupon_id, brand_id),
    CONSTRAINT fk_coupon_brand_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id) ON DELETE CASCADE,
    CONSTRAINT fk_coupon_brand_brand FOREIGN KEY (brand_id) REFERENCES brands (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE coupon_categories (
    coupon_id INT UNSIGNED NOT NULL,
    category_id INT UNSIGNED NOT NULL,
    PRIMARY KEY (coupon_id, category_id),
    CONSTRAINT fk_coupon_category_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id) ON DELETE CASCADE,
    CONSTRAINT fk_coupon_category_category FOREIGN KEY (category_id) REFERENCES categories (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- NULL identifies payment items created before line discounts were stored.
ALTER TABLE payment_items
    ADD COLUMN discount DECIMAL(12,2) NULL AFTER quantity,
    ADD CONSTRAINT ck_payment_items_discount CHECK (discount >= 0 AND discount <= unit_price * quantity);

INSERT INTO schema_migrations (version) VALUES ('019_coupon_catalog_scope');
