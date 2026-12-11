ALTER TABLE order_emails
    MODIFY COLUMN order_id INT UNSIGNED NULL,
    ADD COLUMN payment_reference CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER order_id,
    MODIFY COLUMN kind ENUM('order_confirmed', 'order_shipped', 'return_outcome', 'test_payment_rejected') NOT NULL,
    ADD KEY idx_order_mail_payment (payment_reference),
    ADD CONSTRAINT fk_order_mail_payment FOREIGN KEY (payment_reference) REFERENCES payment_attempts (reference) ON DELETE CASCADE;

INSERT INTO schema_migrations (version) VALUES ('036_test_payment_rejection_mail');
