ALTER TABLE users
    MODIFY COLUMN role ENUM('customer','owner','admin') NOT NULL DEFAULT 'customer',
    ADD COLUMN staff_role_version INT UNSIGNED NOT NULL DEFAULT 0;

ALTER TABLE management_activity
    MODIFY COLUMN kind ENUM('price','fulfillment','payment','cache_clear','staff_role') NOT NULL,
    MODIFY COLUMN subject_reference VARCHAR(254) NOT NULL;

INSERT INTO schema_migrations (version) VALUES ('049_staff_roles');
