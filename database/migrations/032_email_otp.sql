ALTER TABLE users ADD COLUMN email_otp_enabled TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE email_otp_challenges (
    challenge_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    recipient VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    purpose ENUM('login','enable','disable') NOT NULL,
    code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    delivery_code CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NULL,
    requested_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    available_at DATETIME(6) NOT NULL,
    failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    delivery_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    delivery_status ENUM('queued','sent','previewed','failed') NOT NULL DEFAULT 'queued',
    actor_session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    resume_checkout TINYINT(1) NOT NULL DEFAULT 0,
    PRIMARY KEY (challenge_hash),
    KEY idx_email_otp_user (user_id),
    KEY idx_email_otp_queue (delivery_status,available_at,challenge_hash),
    KEY idx_email_otp_expiry (expires_at),
    CONSTRAINT fk_email_otp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('032_email_otp');
