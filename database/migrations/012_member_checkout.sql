CREATE TABLE guest_favorites (
    cart_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (cart_id, product_id),
    KEY idx_guest_favorites_expiry (created_at),
    KEY idx_guest_favorites_product (product_id),
    CONSTRAINT fk_guest_favorites_cart FOREIGN KEY (cart_id) REFERENCES carts (id) ON DELETE CASCADE,
    CONSTRAINT fk_guest_favorites_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE google_signin_states ADD COLUMN resume_checkout TINYINT(1) NOT NULL DEFAULT 0;

INSERT INTO schema_migrations (version) VALUES ('012_member_checkout');
