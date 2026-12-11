ALTER TABLE payment_attempts
    ADD COLUMN rejection_reason VARCHAR(500) NULL AFTER review_reason;

INSERT INTO schema_migrations (version) VALUES ('035_payment_rejection_reason');
