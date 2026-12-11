CREATE TABLE catalog_cache_revision (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    revision BIGINT UNSIGNED NOT NULL,
    CONSTRAINT chk_catalog_cache_singleton CHECK (id = 1)
) ENGINE=InnoDB;

INSERT INTO schema_migrations (version) VALUES ('045_catalog_cache_revision');
