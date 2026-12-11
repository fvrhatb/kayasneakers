ALTER TABLE payment_items
    ADD COLUMN free_quantity INT UNSIGNED NOT NULL DEFAULT 0 AFTER discount,
    ADD CONSTRAINT ck_payment_items_free_quantity CHECK (free_quantity <= quantity AND (
        free_quantity = 0 OR (discount IS NOT NULL AND discount = free_quantity * unit_price)
    ));

INSERT INTO schema_migrations (version) VALUES ('023_campaign_free_quantities');
