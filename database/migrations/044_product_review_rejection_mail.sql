ALTER TABLE order_emails
    ADD COLUMN review_id BIGINT UNSIGNED NULL,
    ADD COLUMN review_version INT UNSIGNED NULL,
    MODIFY COLUMN kind ENUM('order_confirmed','order_shipped','return_outcome','test_payment_rejected','product_review_rejected') NOT NULL,
    ADD KEY idx_order_mail_review (review_id),
    ADD CONSTRAINT fk_order_mail_review FOREIGN KEY (review_id) REFERENCES product_reviews(id) ON DELETE CASCADE;

INSERT INTO schema_migrations (version) VALUES ('044_product_review_rejection_mail');
