CREATE TABLE stock_alerts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id INT UNSIGNED NOT NULL,
    variant_id INT UNSIGNED NOT NULL,
    wanted_color VARCHAR(80) NOT NULL,
    wanted_size VARCHAR(32) NOT NULL,
    delivery_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    status ENUM('waiting','sent','previewed','failed') NOT NULL DEFAULT 'waiting',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    available_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    sent_at DATETIME(6) NULL,
    last_error VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_stock_alert_user_variant (user_id,variant_id),
    KEY idx_stock_alert_delivery (status,available_at,id),
    CONSTRAINT fk_stock_alert_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_stock_alert_variant FOREIGN KEY (variant_id) REFERENCES variants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('025_stock_alerts');
