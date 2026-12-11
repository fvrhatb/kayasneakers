CREATE TABLE storefront_settings (
    id TINYINT UNSIGNED NOT NULL,
    revision INT UNSIGNED NOT NULL,
    settings JSON NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_storefront_singleton CHECK (id = 1),
    CONSTRAINT ck_storefront_revision CHECK (revision > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('013_storefront_settings');
