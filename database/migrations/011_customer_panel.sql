-- Preserve existing addresses and store the original fields for editable entries.
ALTER TABLE customer_addresses ADD COLUMN address_fields JSON NULL;

CREATE TABLE customer_favorites (
    user_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, product_id),
    KEY idx_customer_favorites_order (user_id, created_at, product_id),
    KEY idx_customer_favorites_product (product_id),
    CONSTRAINT fk_customer_favorites_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_customer_favorites_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('011_customer_panel');
