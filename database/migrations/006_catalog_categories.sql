CREATE TABLE categories (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(120) NOT NULL,
    slug VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_categories_name (name),
    UNIQUE KEY uq_categories_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE products
    ADD COLUMN category_id INT UNSIGNED NULL AFTER brand_id,
    ADD COLUMN published_at DATETIME(6) NULL AFTER status,
    ADD KEY idx_products_category (category_id),
    ADD KEY idx_products_publication (status, published_at, id),
    ADD CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories (id);

INSERT INTO schema_migrations (version) VALUES ('006_catalog_categories');
