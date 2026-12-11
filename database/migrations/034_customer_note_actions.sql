ALTER TABLE customer_notes
    ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN deleted_at DATETIME(6) NULL,
    DROP KEY idx_customer_notes_customer,
    ADD KEY idx_customer_notes_visible (customer_id,deleted_at,id);

INSERT INTO schema_migrations (version) VALUES ('034_customer_note_actions');
