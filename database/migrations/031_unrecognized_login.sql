ALTER TABLE login_alerts
    ADD COLUMN target_session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN target_device_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN report_token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN report_delivery_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN reported_at DATETIME(6) NULL,
    ADD UNIQUE KEY uq_login_alert_report (report_token_hash);

INSERT INTO schema_migrations (version) VALUES ('031_unrecognized_login');
