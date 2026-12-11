ALTER TABLE coupons
    MODIFY COLUMN kind ENUM('fixed', 'percent', 'buy_x_pay_y') NOT NULL,
    MODIFY COLUMN value DECIMAL(12,2) NULL,
    ADD COLUMN buy_quantity INT UNSIGNED NULL AFTER value,
    ADD COLUMN pay_quantity INT UNSIGNED NULL AFTER buy_quantity,
    ADD CONSTRAINT ck_coupon_quantity_rule CHECK (
        (kind = 'buy_x_pay_y' AND application_mode = 'automatic' AND value IS NULL
            AND buy_quantity IS NOT NULL AND pay_quantity IS NOT NULL
            AND buy_quantity >= 2 AND pay_quantity >= 1 AND pay_quantity < buy_quantity)
        OR (kind <> 'buy_x_pay_y' AND value IS NOT NULL AND buy_quantity IS NULL AND pay_quantity IS NULL)
    );

INSERT INTO schema_migrations (version) VALUES ('022_quantity_campaigns');
