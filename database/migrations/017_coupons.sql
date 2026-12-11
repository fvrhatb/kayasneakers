CREATE TABLE coupons (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    kind ENUM('fixed', 'percent') NOT NULL,
    value DECIMAL(12,2) NOT NULL,
    minimum_subtotal DECIMAL(12,2) NOT NULL DEFAULT 0,
    starts_at DATETIME(6) NOT NULL,
    ends_at DATETIME(6) NOT NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    revision INT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uq_coupon_code (code),
    CONSTRAINT ck_coupon_value CHECK (value > 0 AND (kind <> 'percent' OR value < 100)),
    CONSTRAINT ck_coupon_minimum CHECK (minimum_subtotal >= 0),
    CONSTRAINT ck_coupon_dates CHECK (ends_at > starts_at),
    CONSTRAINT ck_coupon_active CHECK (active IN (0, 1)),
    CONSTRAINT ck_coupon_revision CHECK (revision > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE carts
    ADD COLUMN coupon_id INT UNSIGNED NULL AFTER owner_key,
    ADD KEY idx_carts_coupon (coupon_id),
    ADD CONSTRAINT fk_carts_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id) ON DELETE SET NULL;

ALTER TABLE payment_attempts
    ADD COLUMN discount DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER shipping_fee,
    ADD COLUMN coupon_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER discount,
    ADD CONSTRAINT ck_payment_attempt_coupon CHECK (
        (discount = 0 AND coupon_code IS NULL) OR (discount > 0 AND coupon_code IS NOT NULL)
    );

ALTER TABLE orders
    ADD COLUMN coupon_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER discount;

ALTER TABLE order_items
    ADD COLUMN discount DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER quantity,
    ADD CONSTRAINT ck_order_items_discount CHECK (discount >= 0 AND discount <= unit_price * quantity);

INSERT INTO schema_migrations (version) VALUES ('017_coupons');
