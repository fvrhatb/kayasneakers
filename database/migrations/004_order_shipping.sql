ALTER TABLE orders
    ADD COLUMN shipping_carrier VARCHAR(120) NULL,
    ADD COLUMN tracking_code VARCHAR(128) NULL,
    ADD COLUMN shipped_at TIMESTAMP NULL DEFAULT NULL,
    ADD COLUMN delivered_at TIMESTAMP NULL DEFAULT NULL,
    ADD COLUMN fulfillment_version INT UNSIGNED NOT NULL DEFAULT 0;

INSERT INTO schema_migrations (version) VALUES ('004_order_shipping');
