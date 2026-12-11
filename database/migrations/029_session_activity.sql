ALTER TABLE sessions
    ADD COLUMN device_label VARCHAR(64) NULL,
    ADD COLUMN last_seen_at DATETIME(6) NULL;

INSERT INTO schema_migrations (version) VALUES ('029_session_activity');
