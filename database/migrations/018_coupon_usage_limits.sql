ALTER TABLE coupons
    ADD COLUMN total_usage_limit INT UNSIGNED NULL AFTER minimum_subtotal,
    ADD COLUMN per_user_usage_limit INT UNSIGNED NULL AFTER total_usage_limit,
    ADD CONSTRAINT ck_coupon_total_usage_limit CHECK (total_usage_limit > 0),
    ADD CONSTRAINT ck_coupon_per_user_usage_limit CHECK (per_user_usage_limit > 0);

ALTER TABLE payment_attempts
    ADD COLUMN coupon_id INT UNSIGNED NULL AFTER coupon_code,
    ADD KEY idx_payment_attempt_coupon_usage (coupon_id, status, reserved_until, user_id),
    ADD CONSTRAINT fk_payment_attempt_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id);

-- Previous versions only stored the code. Link attempts whose code still exists.
UPDATE payment_attempts a JOIN coupons c ON c.code=a.coupon_code
    SET a.coupon_id=c.id WHERE a.status IN ('paid', 'pending');

INSERT INTO schema_migrations (version) VALUES ('018_coupon_usage_limits');
