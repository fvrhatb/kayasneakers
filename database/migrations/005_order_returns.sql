CREATE TABLE return_requests (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    order_item_id INT UNSIGNED NOT NULL,
    kind ENUM('refund', 'exchange') NOT NULL,
    quantity INT UNSIGNED NOT NULL,
    reason VARCHAR(1000) NOT NULL,
    replacement_variant_id INT UNSIGNED NULL,
    replacement_sku VARCHAR(100) NULL,
    replacement_size VARCHAR(32) NULL,
    status ENUM('requested', 'approved', 'received', 'rejected', 'completed') NOT NULL DEFAULT 'requested',
    admin_note VARCHAR(1000) NULL,
    refund_amount DECIMAL(12,2) NULL,
    shipping_carrier VARCHAR(120) NULL,
    tracking_code VARCHAR(128) NULL,
    restocked_at TIMESTAMP NULL DEFAULT NULL,
    request_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version INT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_return_requests_item_key (order_item_id, request_key),
    KEY idx_return_requests_item_status (order_item_id, status),
    KEY idx_return_requests_status (status, id),
    KEY idx_return_requests_replacement (replacement_variant_id),
    CONSTRAINT ck_return_requests_quantity CHECK (quantity > 0),
    CONSTRAINT ck_return_requests_refund_amount CHECK (refund_amount >= 0),
    CONSTRAINT fk_return_requests_item FOREIGN KEY (order_item_id) REFERENCES order_items (id),
    CONSTRAINT fk_return_requests_replacement FOREIGN KEY (replacement_variant_id) REFERENCES variants (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE return_events (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    return_request_id INT UNSIGNED NOT NULL,
    actor_id INT UNSIGNED NOT NULL,
    action VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    notes VARCHAR(1000) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_return_events_request (return_request_id, id),
    KEY idx_return_events_actor (actor_id),
    CONSTRAINT fk_return_events_request FOREIGN KEY (return_request_id) REFERENCES return_requests (id),
    CONSTRAINT fk_return_events_actor FOREIGN KEY (actor_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE stock_movements
    ADD COLUMN return_request_id INT UNSIGNED NULL,
    ADD UNIQUE KEY uq_stock_movement_return_variant (return_request_id, variant_id),
    ADD CONSTRAINT fk_stock_movement_return FOREIGN KEY (return_request_id) REFERENCES return_requests (id);

INSERT INTO schema_migrations (version) VALUES ('005_order_returns');
