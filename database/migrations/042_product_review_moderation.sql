ALTER TABLE product_reviews
    ADD COLUMN moderation_status ENUM('not_required','pending','approved','rejected') NOT NULL DEFAULT 'not_required',
    ADD COLUMN review_version INT UNSIGNED NOT NULL DEFAULT 0,
    ADD KEY idx_product_reviews_moderation (moderation_status,created_at,id);

UPDATE product_reviews r JOIN product_review_photos p ON p.review_id=r.id
SET r.moderation_status='pending';

INSERT INTO schema_migrations (version) VALUES ('042_product_review_moderation');
