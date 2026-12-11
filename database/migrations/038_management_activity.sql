CREATE TABLE management_activity (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    kind ENUM('price','fulfillment','payment') NOT NULL,
    actor_id INT UNSIGNED NULL,
    actor_name VARCHAR(120) NULL,
    subject_id INT UNSIGNED NOT NULL,
    subject_label VARCHAR(180) NOT NULL,
    subject_reference VARCHAR(180) NOT NULL,
    before_value VARCHAR(40) NOT NULL,
    after_value VARCHAR(40) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    KEY idx_management_activity_recent (created_at,id),
    KEY idx_management_activity_kind (kind,created_at,id),
    CONSTRAINT fk_management_activity_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('038_management_activity');
