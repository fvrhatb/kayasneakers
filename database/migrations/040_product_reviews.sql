ALTER TABLE order_items
    ADD COLUMN product_id INT UNSIGNED NULL AFTER variant_id,
    ADD KEY idx_order_items_product (product_id,order_id),
    ADD CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;

UPDATE order_items i JOIN variants v ON v.id=i.variant_id
SET i.product_id=v.product_id WHERE i.product_id IS NULL;

CREATE TABLE product_reviews (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    product_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    rating TINYINT UNSIGNED NOT NULL,
    fit ENUM('small','true','large') NOT NULL,
    body VARCHAR(1000) NOT NULL DEFAULT '',
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    hidden_at DATETIME(6) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_product_reviews_customer (product_id,user_id),
    KEY idx_product_reviews_visible (product_id,hidden_at,created_at,id),
    CONSTRAINT ck_product_reviews_rating CHECK (rating BETWEEN 1 AND 5),
    CONSTRAINT fk_product_reviews_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    CONSTRAINT fk_product_reviews_customer FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('040_product_reviews');
