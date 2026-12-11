ALTER TABLE coupons
    ADD COLUMN application_mode ENUM('code', 'automatic') NOT NULL DEFAULT 'code' AFTER code,
    ADD KEY idx_coupon_automatic (application_mode, active, starts_at, id);

ALTER TABLE payment_attempts
    ADD COLUMN coupon_mode ENUM('code', 'automatic') NOT NULL DEFAULT 'code' AFTER coupon_code;

ALTER TABLE orders
    ADD COLUMN coupon_mode ENUM('code', 'automatic') NOT NULL DEFAULT 'code' AFTER coupon_code;

INSERT INTO schema_migrations (version) VALUES ('021_automatic_campaigns');
