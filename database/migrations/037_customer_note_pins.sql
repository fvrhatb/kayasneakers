ALTER TABLE customer_notes
    ADD COLUMN pinned_at DATETIME(6) NULL AFTER deleted_at,
    DROP KEY idx_customer_notes_visible,
    ADD KEY idx_customer_notes_visible (customer_id,deleted_at,pinned_at,id);

INSERT INTO schema_migrations (version) VALUES ('037_customer_note_pins');
