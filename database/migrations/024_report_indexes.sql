ALTER TABLE orders ADD KEY idx_orders_report (payment_status, created_at);
ALTER TABLE return_events ADD KEY idx_return_events_report (action, created_at, return_request_id);
ALTER TABLE stock_movements ADD KEY idx_stock_movements_report (created_at, id);

INSERT INTO schema_migrations (version) VALUES ('024_report_indexes');
