ALTER TABLE management_activity
    MODIFY COLUMN kind ENUM('price','fulfillment','payment','cache_clear') NOT NULL;

INSERT INTO schema_migrations (version) VALUES ('046_catalog_cache_activity');
