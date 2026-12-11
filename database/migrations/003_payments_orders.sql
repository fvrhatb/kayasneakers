-- Payment attempts retain the checkout snapshot after a cart or catalog item changes.
CREATE TABLE payment_attempts (
    reference CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    cart_id INT UNSIGNED NOT NULL,
    owner_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NULL,
    customer_email VARCHAR(254) NOT NULL,
    shipping_address TEXT NOT NULL,
    billing_address TEXT NOT NULL,
    total DECIMAL(12,2) NOT NULL,
    currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    reserved_until DATETIME(6) NOT NULL,
    status ENUM('pending', 'paid', 'failed', 'review', 'cancelled') NOT NULL DEFAULT 'pending',
    review_reason VARCHAR(255) NULL,
    received_amount_cents BIGINT UNSIGNED NULL,
    received_currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL,
    received_outcome ENUM('success', 'failed') NULL,
    order_id INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (reference),
    UNIQUE KEY uq_payment_attempt_reservation (cart_id, reserved_until),
    UNIQUE KEY uq_payment_attempt_order (order_id),
    KEY idx_payment_attempt_status (status, created_at),
    KEY idx_payment_attempt_owner (owner_key, created_at),
    CONSTRAINT ck_payment_attempt_total CHECK (total >= 0),
    CONSTRAINT fk_payment_attempt_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_payment_attempt_order FOREIGN KEY (order_id) REFERENCES orders (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payment_items (
    reference CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    variant_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    product_name VARCHAR(180) NOT NULL,
    sku VARCHAR(100) NOT NULL,
    color VARCHAR(80) NOT NULL,
    size_label VARCHAR(32) NOT NULL,
    unit_price DECIMAL(12,2) NOT NULL,
    quantity INT UNSIGNED NOT NULL,
    PRIMARY KEY (reference, variant_id),
    CONSTRAINT ck_payment_items_price CHECK (unit_price >= 0),
    CONSTRAINT ck_payment_items_quantity CHECK (quantity > 0),
    CONSTRAINT fk_payment_items_attempt FOREIGN KEY (reference) REFERENCES payment_attempts (reference)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE stock_movements
    MODIFY COLUMN user_id INT UNSIGNED NULL,
    ADD COLUMN order_id INT UNSIGNED NULL,
    ADD UNIQUE KEY uq_stock_movement_order_variant (order_id, variant_id),
    ADD CONSTRAINT fk_stock_movement_order FOREIGN KEY (order_id) REFERENCES orders (id);

INSERT INTO schema_migrations (version) VALUES ('003_payments_orders');
