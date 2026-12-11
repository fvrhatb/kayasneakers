ALTER TABLE product_reviews
    ADD COLUMN rejection_reason VARCHAR(500) NULL AFTER moderation_status;

INSERT INTO schema_migrations (version) VALUES ('043_product_review_rejection_reason');
