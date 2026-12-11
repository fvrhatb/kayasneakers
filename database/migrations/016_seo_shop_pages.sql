ALTER TABLE products
    ADD COLUMN seo_title VARCHAR(120) NULL AFTER published_at,
    ADD COLUMN seo_description VARCHAR(320) NULL AFTER seo_title,
    ADD COLUMN seo_image_url VARCHAR(2048) NULL AFTER seo_description;

CREATE TABLE shop_pages (
    page_key VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    revision INT UNSIGNED NOT NULL,
    title VARCHAR(120) NOT NULL,
    intro VARCHAR(320) NULL,
    body TEXT NOT NULL,
    contact_email VARCHAR(254) NULL,
    contact_phone VARCHAR(32) NULL,
    PRIMARY KEY (page_key),
    CONSTRAINT ck_shop_page_key CHECK (page_key IN ('delivery', 'returns', 'contact')),
    CONSTRAINT ck_shop_page_revision CHECK (revision > 0),
    CONSTRAINT ck_shop_page_contact CHECK (page_key = 'contact' OR (contact_email IS NULL AND contact_phone IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('016_seo_shop_pages');
