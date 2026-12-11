ALTER TABLE payment_attempts
    ADD COLUMN shipping_fee DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER total,
    ADD CONSTRAINT ck_payment_attempt_shipping_fee CHECK (shipping_fee >= 0 AND shipping_fee <= total);

CREATE TABLE shipping_settings (
    id TINYINT UNSIGNED NOT NULL,
    flat_fee DECIMAL(12,2) NOT NULL,
    free_threshold DECIMAL(12,2) NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_shipping_settings_singleton CHECK (id = 1),
    CONSTRAINT ck_shipping_settings_fee CHECK (flat_fee >= 0),
    CONSTRAINT ck_shipping_settings_threshold CHECK (free_threshold IS NULL OR free_threshold > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('014_shipping_settings');
