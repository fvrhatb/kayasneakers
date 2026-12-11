CREATE TABLE catalog_cache_stats (
    worker_id BINARY(16) NOT NULL PRIMARY KEY,
    local_hits BIGINT UNSIGNED NOT NULL,
    local_misses BIGINT UNSIGNED NOT NULL,
    redis_hits BIGINT UNSIGNED NOT NULL,
    redis_misses BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB;

INSERT INTO schema_migrations (version) VALUES ('047_catalog_cache_stats');
