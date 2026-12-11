ALTER TABLE stock_movements
    ADD COLUMN product_name VARCHAR(180) NULL,
    ADD COLUMN sku VARCHAR(100) NULL,
    ADD COLUMN color VARCHAR(80) NULL,
    ADD COLUMN size_label VARCHAR(32) NULL,
    ADD COLUMN actor_name VARCHAR(120) NULL;

INSERT INTO schema_migrations (version) VALUES ('039_stock_movement_identity');
