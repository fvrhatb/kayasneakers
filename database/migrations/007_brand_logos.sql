ALTER TABLE brands ADD COLUMN logo_url VARCHAR(2048) NULL AFTER name;

INSERT INTO schema_migrations (version) VALUES ('007_brand_logos');
