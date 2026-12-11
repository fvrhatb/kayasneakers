CREATE TABLE catalog_cache_history (
    bucket_epoch BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    local_hits BIGINT UNSIGNED NOT NULL,
    local_misses BIGINT UNSIGNED NOT NULL,
    redis_hits BIGINT UNSIGNED NOT NULL,
    redis_misses BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB;

INSERT INTO schema_migrations (version) VALUES ('048_catalog_cache_history');
