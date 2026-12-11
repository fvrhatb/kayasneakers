CREATE TABLE product_review_photos (
    review_id BIGINT UNSIGNED NOT NULL,
    content_type ENUM('image/jpeg','image/png','image/webp') NOT NULL,
    image_data MEDIUMBLOB NOT NULL,
    PRIMARY KEY (review_id),
    CONSTRAINT ck_product_review_photo_size CHECK (OCTET_LENGTH(image_data) BETWEEN 1 AND 2097152),
    CONSTRAINT fk_product_review_photo_review FOREIGN KEY (review_id) REFERENCES product_reviews(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('041_product_review_photos');
