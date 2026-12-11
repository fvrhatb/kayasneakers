-- Import into an empty, previously selected database.
CREATE TABLE schema_migrations (
    version VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE users (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    name VARCHAR(120) NOT NULL,
    password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    role ENUM('customer', 'owner') NOT NULL DEFAULT 'customer',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sessions (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NULL,
    csrf_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (token_hash),
    KEY idx_sessions_user (user_id),
    KEY idx_sessions_expiry (expires_at),
    CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE login_limits (
    key_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    attempts INT UNSIGNED NOT NULL,
    expires_at DATETIME NOT NULL,
    PRIMARY KEY (key_hash),
    KEY idx_login_limits_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE brands (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(120) NOT NULL,
    logo_url VARCHAR(2048) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_brands_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE categories (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(120) NOT NULL,
    slug VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_categories_name (name),
    UNIQUE KEY uq_categories_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE products (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    brand_id INT UNSIGNED NOT NULL,
    category_id INT UNSIGNED NULL,
    name VARCHAR(180) NOT NULL,
    slug VARCHAR(180) NOT NULL,
    description TEXT NOT NULL,
    image_url VARCHAR(2048) NULL,
    price DECIMAL(12,2) NOT NULL,
    currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'TRY',
    status ENUM('draft', 'published', 'archived') NOT NULL DEFAULT 'draft',
    published_at DATETIME(6) NULL,
    seo_title VARCHAR(120) NULL,
    seo_description VARCHAR(320) NULL,
    seo_image_url VARCHAR(2048) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_products_slug (slug),
    KEY idx_products_brand (brand_id),
    KEY idx_products_status (status, id),
    KEY idx_products_category (category_id),
    KEY idx_products_publication (status, published_at, id),
    CONSTRAINT ck_products_price CHECK (price >= 0),
    CONSTRAINT ck_products_currency CHECK (currency = 'TRY'),
    CONSTRAINT fk_products_brand FOREIGN KEY (brand_id) REFERENCES brands (id),
    CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE product_images (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    product_id INT UNSIGNED NOT NULL,
    image_url VARCHAR(2048) NOT NULL,
    alt_text VARCHAR(240) NULL,
    color VARCHAR(80) NULL,
    sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    KEY idx_product_images_order (product_id, sort_order, id),
    CONSTRAINT fk_product_images_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE variants (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    product_id INT UNSIGNED NOT NULL,
    sku VARCHAR(100) NOT NULL,
    color VARCHAR(80) NOT NULL,
    size_label VARCHAR(32) NOT NULL,
    stock INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    UNIQUE KEY uq_variants_sku (sku),
    UNIQUE KEY uq_variants_selection (product_id, color, size_label),
    KEY idx_variants_size_stock (size_label, stock, product_id),
    CONSTRAINT fk_variants_product FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE stock_movements (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    variant_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    stock_before INT UNSIGNED NOT NULL,
    stock_after INT UNSIGNED NOT NULL,
    reason VARCHAR(255) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_stock_movements_variant (variant_id, id),
    KEY idx_stock_movements_user (user_id),
    CONSTRAINT fk_stock_movements_variant FOREIGN KEY (variant_id) REFERENCES variants (id),
    CONSTRAINT fk_stock_movements_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE orders (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    reference VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NULL,
    customer_email VARCHAR(254) NOT NULL,
    shipping_address TEXT NOT NULL,
    billing_address TEXT NOT NULL,
    currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'TRY',
    subtotal DECIMAL(12,2) NOT NULL,
    shipping_fee DECIMAL(12,2) NOT NULL DEFAULT 0,
    discount DECIMAL(12,2) NOT NULL DEFAULT 0,
    coupon_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    coupon_mode ENUM('code', 'automatic') NOT NULL DEFAULT 'code',
    total DECIMAL(12,2) NOT NULL,
    payment_status ENUM('pending', 'paid', 'failed', 'refunded') NOT NULL DEFAULT 'pending',
    fulfillment_status ENUM('unfulfilled', 'preparing', 'shipped', 'delivered', 'cancelled') NOT NULL DEFAULT 'unfulfilled',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_orders_reference (reference),
    KEY idx_orders_user (user_id, id),
    CONSTRAINT ck_orders_amounts CHECK (
        subtotal >= 0 AND shipping_fee >= 0 AND discount >= 0
        AND total >= 0 AND total = subtotal + shipping_fee - discount
    ),
    CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE order_items (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    order_id INT UNSIGNED NOT NULL,
    variant_id INT UNSIGNED NULL,
    product_id INT UNSIGNED NULL,
    product_name VARCHAR(180) NOT NULL,
    sku VARCHAR(100) NOT NULL,
    color VARCHAR(80) NOT NULL,
    size_label VARCHAR(32) NOT NULL,
    unit_price DECIMAL(12,2) NOT NULL,
    quantity INT UNSIGNED NOT NULL,
    discount DECIMAL(12,2) NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    KEY idx_order_items_order (order_id),
    KEY idx_order_items_variant (variant_id),
    KEY idx_order_items_product (product_id,order_id),
    CONSTRAINT ck_order_items_price CHECK (unit_price >= 0),
    CONSTRAINT ck_order_items_quantity CHECK (quantity > 0),
    CONSTRAINT ck_order_items_discount CHECK (discount >= 0 AND discount <= unit_price * quantity),
    CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (id),
    CONSTRAINT fk_order_items_variant FOREIGN KEY (variant_id) REFERENCES variants (id) ON DELETE SET NULL,
    CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('001_initial');

CREATE TABLE coupons (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    application_mode ENUM('code', 'automatic') NOT NULL DEFAULT 'code',
    kind ENUM('fixed', 'percent', 'buy_x_pay_y') NOT NULL,
    value DECIMAL(12,2) NULL,
    buy_quantity INT UNSIGNED NULL,
    pay_quantity INT UNSIGNED NULL,
    minimum_subtotal DECIMAL(12,2) NOT NULL DEFAULT 0,
    total_usage_limit INT UNSIGNED NULL,
    per_user_usage_limit INT UNSIGNED NULL,
    starts_at DATETIME(6) NOT NULL,
    ends_at DATETIME(6) NOT NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    revision INT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uq_coupon_code (code),
    KEY idx_coupon_automatic (application_mode, active, starts_at, id),
    CONSTRAINT ck_coupon_value CHECK (value > 0 AND (kind <> 'percent' OR value < 100)),
    CONSTRAINT ck_coupon_minimum CHECK (minimum_subtotal >= 0),
    CONSTRAINT ck_coupon_dates CHECK (ends_at > starts_at),
    CONSTRAINT ck_coupon_active CHECK (active IN (0, 1)),
    CONSTRAINT ck_coupon_revision CHECK (revision > 0),
    CONSTRAINT ck_coupon_total_usage_limit CHECK (total_usage_limit > 0),
    CONSTRAINT ck_coupon_per_user_usage_limit CHECK (per_user_usage_limit > 0),
    CONSTRAINT ck_coupon_quantity_rule CHECK (
        (kind = 'buy_x_pay_y' AND application_mode = 'automatic' AND value IS NULL
            AND buy_quantity IS NOT NULL AND pay_quantity IS NOT NULL
            AND buy_quantity >= 2 AND pay_quantity >= 1 AND pay_quantity < buy_quantity)
        OR (kind <> 'buy_x_pay_y' AND value IS NOT NULL AND buy_quantity IS NULL AND pay_quantity IS NULL)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE coupon_brands (
    coupon_id INT UNSIGNED NOT NULL,
    brand_id INT UNSIGNED NOT NULL,
    PRIMARY KEY (coupon_id, brand_id),
    CONSTRAINT fk_coupon_brand_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id) ON DELETE CASCADE,
    CONSTRAINT fk_coupon_brand_brand FOREIGN KEY (brand_id) REFERENCES brands (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE coupon_categories (
    coupon_id INT UNSIGNED NOT NULL,
    category_id INT UNSIGNED NOT NULL,
    PRIMARY KEY (coupon_id, category_id),
    CONSTRAINT fk_coupon_category_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id) ON DELETE CASCADE,
    CONSTRAINT fk_coupon_category_category FOREIGN KEY (category_id) REFERENCES categories (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE coupon_products (
    coupon_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    PRIMARY KEY (coupon_id, product_id),
    CONSTRAINT fk_coupon_product_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id) ON DELETE CASCADE,
    CONSTRAINT fk_coupon_product_product FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE carts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    owner_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    coupon_id INT UNSIGNED NULL,
    KEY idx_carts_coupon (coupon_id),
    CONSTRAINT fk_carts_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cart_items (
    cart_id INT UNSIGNED NOT NULL,
    variant_id INT UNSIGNED NOT NULL,
    quantity INT UNSIGNED NOT NULL,
    PRIMARY KEY (cart_id, variant_id),
    CONSTRAINT ck_cart_quantity CHECK (quantity > 0),
    CONSTRAINT fk_cart_item_cart FOREIGN KEY (cart_id) REFERENCES carts (id) ON DELETE CASCADE,
    CONSTRAINT fk_cart_item_variant FOREIGN KEY (variant_id) REFERENCES variants (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE stock_reservations (
    cart_id INT UNSIGNED NOT NULL,
    variant_id INT UNSIGNED NOT NULL,
    quantity INT UNSIGNED NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    PRIMARY KEY (cart_id, variant_id),
    KEY idx_reservations_variant_expiry (variant_id, expires_at),
    CONSTRAINT ck_reservation_quantity CHECK (quantity > 0),
    CONSTRAINT fk_reservation_item FOREIGN KEY (cart_id, variant_id) REFERENCES cart_items (cart_id, variant_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('002_cart_reservations');

-- Payment attempts retain the checkout snapshot after a cart or catalog item changes.
CREATE TABLE payment_attempts (
    reference CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    cart_id INT UNSIGNED NOT NULL,
    owner_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NULL,
    customer_email VARCHAR(254) NOT NULL,
    shipping_address TEXT NOT NULL,
    billing_address TEXT NOT NULL,
    total DECIMAL(12,2) NOT NULL,
    shipping_fee DECIMAL(12,2) NOT NULL DEFAULT 0,
    discount DECIMAL(12,2) NOT NULL DEFAULT 0,
    coupon_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    coupon_mode ENUM('code', 'automatic') NOT NULL DEFAULT 'code',
    coupon_id INT UNSIGNED NULL,
    currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    reserved_until DATETIME(6) NOT NULL,
    status ENUM('pending', 'paid', 'failed', 'review', 'cancelled') NOT NULL DEFAULT 'pending',
    review_reason VARCHAR(255) NULL,
    rejection_reason VARCHAR(500) NULL,
    received_amount_cents BIGINT UNSIGNED NULL,
    received_currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL,
    received_outcome ENUM('success', 'failed') NULL,
    order_id INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (reference),
    UNIQUE KEY uq_payment_attempt_reservation (cart_id, reserved_until),
    UNIQUE KEY uq_payment_attempt_order (order_id),
    KEY idx_payment_attempt_status (status, created_at),
    KEY idx_payment_attempt_owner (owner_key, created_at),
    KEY fk_payment_attempt_user (user_id),
    KEY idx_payment_attempt_coupon_usage (coupon_id, status, reserved_until, user_id),
    CONSTRAINT ck_payment_attempt_total CHECK (total >= 0),
    CONSTRAINT ck_payment_attempt_shipping_fee CHECK (shipping_fee >= 0 AND shipping_fee <= total),
    CONSTRAINT ck_payment_attempt_coupon CHECK (
        (discount = 0 AND coupon_code IS NULL) OR (discount > 0 AND coupon_code IS NOT NULL)
    ),
    CONSTRAINT fk_payment_attempt_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_payment_attempt_coupon FOREIGN KEY (coupon_id) REFERENCES coupons (id),
    CONSTRAINT fk_payment_attempt_order FOREIGN KEY (order_id) REFERENCES orders (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payment_items (
    reference CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    variant_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    product_name VARCHAR(180) NOT NULL,
    sku VARCHAR(100) NOT NULL,
    color VARCHAR(80) NOT NULL,
    size_label VARCHAR(32) NOT NULL,
    unit_price DECIMAL(12,2) NOT NULL,
    quantity INT UNSIGNED NOT NULL,
    discount DECIMAL(12,2) NULL,
    free_quantity INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (reference, variant_id),
    CONSTRAINT ck_payment_items_price CHECK (unit_price >= 0),
    CONSTRAINT ck_payment_items_quantity CHECK (quantity > 0),
    CONSTRAINT fk_payment_items_attempt FOREIGN KEY (reference) REFERENCES payment_attempts (reference),
    CONSTRAINT ck_payment_items_discount CHECK (discount >= 0 AND discount <= unit_price * quantity),
    CONSTRAINT ck_payment_items_free_quantity CHECK (free_quantity <= quantity AND (
        free_quantity = 0 OR (discount IS NOT NULL AND discount = free_quantity * unit_price)
    ))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE stock_movements
    MODIFY COLUMN user_id INT UNSIGNED NULL,
    ADD COLUMN order_id INT UNSIGNED NULL,
    ADD UNIQUE KEY uq_stock_movement_order_variant (order_id, variant_id),
    ADD CONSTRAINT fk_stock_movement_order FOREIGN KEY (order_id) REFERENCES orders (id);

INSERT INTO schema_migrations (version) VALUES ('003_payments_orders');

ALTER TABLE orders
    ADD COLUMN shipping_carrier VARCHAR(120) NULL,
    ADD COLUMN tracking_code VARCHAR(128) NULL,
    ADD COLUMN shipped_at TIMESTAMP NULL DEFAULT NULL,
    ADD COLUMN delivered_at TIMESTAMP NULL DEFAULT NULL,
    ADD COLUMN fulfillment_version INT UNSIGNED NOT NULL DEFAULT 0;

INSERT INTO schema_migrations (version) VALUES ('004_order_shipping');

CREATE TABLE return_requests (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    order_item_id INT UNSIGNED NOT NULL,
    kind ENUM('refund', 'exchange') NOT NULL,
    quantity INT UNSIGNED NOT NULL,
    reason VARCHAR(1000) NOT NULL,
    replacement_variant_id INT UNSIGNED NULL,
    replacement_sku VARCHAR(100) NULL,
    replacement_size VARCHAR(32) NULL,
    status ENUM('requested', 'approved', 'received', 'rejected', 'completed') NOT NULL DEFAULT 'requested',
    admin_note VARCHAR(1000) NULL,
    refund_amount DECIMAL(12,2) NULL,
    shipping_carrier VARCHAR(120) NULL,
    tracking_code VARCHAR(128) NULL,
    restocked_at TIMESTAMP NULL DEFAULT NULL,
    request_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version INT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_return_requests_item_key (order_item_id, request_key),
    KEY idx_return_requests_item_status (order_item_id, status),
    KEY idx_return_requests_status (status, id),
    KEY idx_return_requests_replacement (replacement_variant_id),
    CONSTRAINT ck_return_requests_quantity CHECK (quantity > 0),
    CONSTRAINT ck_return_requests_refund_amount CHECK (refund_amount >= 0),
    CONSTRAINT fk_return_requests_item FOREIGN KEY (order_item_id) REFERENCES order_items (id),
    CONSTRAINT fk_return_requests_replacement FOREIGN KEY (replacement_variant_id) REFERENCES variants (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE return_events (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    return_request_id INT UNSIGNED NOT NULL,
    actor_id INT UNSIGNED NOT NULL,
    action VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    notes VARCHAR(1000) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_return_events_request (return_request_id, id),
    KEY idx_return_events_actor (actor_id),
    CONSTRAINT fk_return_events_request FOREIGN KEY (return_request_id) REFERENCES return_requests (id),
    CONSTRAINT fk_return_events_actor FOREIGN KEY (actor_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE stock_movements
    ADD COLUMN return_request_id INT UNSIGNED NULL,
    ADD UNIQUE KEY uq_stock_movement_return_variant (return_request_id, variant_id),
    ADD CONSTRAINT fk_stock_movement_return FOREIGN KEY (return_request_id) REFERENCES return_requests (id);

INSERT INTO schema_migrations (version) VALUES ('005_order_returns');

INSERT INTO schema_migrations (version) VALUES ('006_catalog_categories');
INSERT INTO schema_migrations (version) VALUES ('007_brand_logos');
INSERT INTO schema_migrations (version) VALUES ('008_product_gallery');

CREATE TABLE address_places (
    id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    parent_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    level ENUM('province', 'district', 'neighborhood', 'street', 'door') NOT NULL,
    name VARCHAR(180) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_address_places_parent_level_name (parent_id, level, name, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE customer_addresses (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    owner_key VARCHAR(66) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    label VARCHAR(60) NOT NULL,
    recipient VARCHAR(120) NOT NULL,
    address_text TEXT NOT NULL,
    address_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uq_customer_addresses_owner_hash (owner_key, address_hash),
    KEY idx_customer_addresses_owner_id (owner_key, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('009_address_book');

ALTER TABLE users
    MODIFY password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN google_subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD UNIQUE KEY uq_users_google_subject (google_subject);

CREATE TABLE google_signin_states (
    state_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    browser_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    nonce CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    verifier CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NULL,
    expires_at DATETIME NOT NULL,
    PRIMARY KEY (state_hash),
    KEY idx_google_signin_expiry (expires_at),
    CONSTRAINT fk_google_signin_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('010_google_signin');

ALTER TABLE customer_addresses ADD COLUMN address_fields JSON NULL;

CREATE TABLE customer_favorites (
    user_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, product_id),
    KEY idx_customer_favorites_order (user_id, created_at, product_id),
    KEY idx_customer_favorites_product (product_id),
    CONSTRAINT fk_customer_favorites_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_customer_favorites_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('011_customer_panel');

CREATE TABLE guest_favorites (
    cart_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (cart_id, product_id),
    KEY idx_guest_favorites_expiry (created_at),
    KEY idx_guest_favorites_product (product_id),
    CONSTRAINT fk_guest_favorites_cart FOREIGN KEY (cart_id) REFERENCES carts (id) ON DELETE CASCADE,
    CONSTRAINT fk_guest_favorites_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE google_signin_states ADD COLUMN resume_checkout TINYINT(1) NOT NULL DEFAULT 0;

INSERT INTO schema_migrations (version) VALUES ('012_member_checkout');

CREATE TABLE storefront_settings (
    id TINYINT UNSIGNED NOT NULL,
    revision INT UNSIGNED NOT NULL,
    settings JSON NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_storefront_singleton CHECK (id = 1),
    CONSTRAINT ck_storefront_revision CHECK (revision > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('013_storefront_settings');

CREATE TABLE shipping_settings (
    id TINYINT UNSIGNED NOT NULL,
    flat_fee DECIMAL(12,2) NOT NULL,
    free_threshold DECIMAL(12,2) NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_shipping_settings_singleton CHECK (id = 1),
    CONSTRAINT ck_shipping_settings_fee CHECK (flat_fee >= 0),
    CONSTRAINT ck_shipping_settings_threshold CHECK (free_threshold IS NULL OR free_threshold > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('014_shipping_settings');

CREATE TABLE order_emails (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    order_id INT UNSIGNED NULL,
    payment_reference CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    event_key VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    kind ENUM('order_confirmed', 'order_shipped', 'return_outcome', 'test_payment_rejected') NOT NULL,
    payload JSON NOT NULL,
    status ENUM('queued', 'sent', 'failed', 'previewed') NOT NULL DEFAULT 'queued',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    available_at DATETIME(6) NOT NULL,
    last_error VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TIMESTAMP NULL DEFAULT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_order_mail_event (event_key),
    KEY idx_order_mail_queue (status, available_at, id),
    KEY idx_order_mail_order (order_id),
    KEY idx_order_mail_payment (payment_reference),
    CONSTRAINT fk_order_mail_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
    CONSTRAINT fk_order_mail_payment FOREIGN KEY (payment_reference) REFERENCES payment_attempts (reference) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('015_order_emails');

CREATE TABLE shop_pages (
    page_key VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    revision INT UNSIGNED NOT NULL,
    title VARCHAR(120) NOT NULL,
    intro VARCHAR(320) NULL,
    body TEXT NOT NULL,
    contact_email VARCHAR(254) NULL,
    contact_phone VARCHAR(32) NULL,
    PRIMARY KEY (page_key),
    CONSTRAINT ck_shop_page_key CHECK (page_key IN ('delivery', 'returns', 'contact')),
    CONSTRAINT ck_shop_page_revision CHECK (revision > 0),
    CONSTRAINT ck_shop_page_contact CHECK (page_key = 'contact' OR (contact_email IS NULL AND contact_phone IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('016_seo_shop_pages');
INSERT INTO schema_migrations (version) VALUES ('017_coupons');
INSERT INTO schema_migrations (version) VALUES ('018_coupon_usage_limits');
INSERT INTO schema_migrations (version) VALUES ('019_coupon_catalog_scope');
INSERT INTO schema_migrations (version) VALUES ('020_coupon_product_scope');
INSERT INTO schema_migrations (version) VALUES ('021_automatic_campaigns');
INSERT INTO schema_migrations (version) VALUES ('022_quantity_campaigns');
INSERT INTO schema_migrations (version) VALUES ('023_campaign_free_quantities');

ALTER TABLE orders ADD KEY idx_orders_report (payment_status, created_at);
ALTER TABLE return_events ADD KEY idx_return_events_report (action, created_at, return_request_id);
ALTER TABLE stock_movements ADD KEY idx_stock_movements_report (created_at, id);

INSERT INTO schema_migrations (version) VALUES ('024_report_indexes');

CREATE TABLE stock_alerts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id INT UNSIGNED NOT NULL,
    variant_id INT UNSIGNED NOT NULL,
    wanted_color VARCHAR(80) NOT NULL,
    wanted_size VARCHAR(32) NOT NULL,
    delivery_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    status ENUM('waiting','sent','previewed','failed') NOT NULL DEFAULT 'waiting',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    available_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    sent_at DATETIME(6) NULL,
    last_error VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_stock_alert_user_variant (user_id,variant_id),
    KEY idx_stock_alert_delivery (status,available_at,id),
    CONSTRAINT fk_stock_alert_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_stock_alert_variant FOREIGN KEY (variant_id) REFERENCES variants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('025_stock_alerts');

ALTER TABLE users ADD COLUMN email_verified_at DATETIME(6) NULL;

CREATE TABLE email_verifications (
    user_id INT UNSIGNED NOT NULL,
    email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    request_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    delivery_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    status ENUM('queued','sent','previewed','failed') NOT NULL DEFAULT 'queued',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    requested_at DATETIME(6) NOT NULL,
    available_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    PRIMARY KEY (user_id),
    KEY idx_email_verification_queue (status,available_at,user_id),
    KEY idx_email_verification_expiry (expires_at),
    CONSTRAINT fk_email_verification_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('026_email_verification');

CREATE TABLE password_resets (
    user_id INT UNSIGNED NOT NULL,
    email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    request_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    delivery_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    status ENUM('queued','sent','previewed','failed') NOT NULL DEFAULT 'queued',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    requested_at DATETIME(6) NOT NULL,
    available_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    PRIMARY KEY (user_id),
    UNIQUE KEY uq_password_reset_token (token_hash),
    KEY idx_password_reset_queue (status,available_at,user_id),
    KEY idx_password_reset_expiry (expires_at),
    CONSTRAINT fk_password_reset_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('027_password_reset');

CREATE TABLE email_changes (
    user_id INT UNSIGNED NOT NULL,
    old_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    new_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    request_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    delivery_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    status ENUM('queued','sent','previewed','failed') NOT NULL DEFAULT 'queued',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    requested_at DATETIME(6) NOT NULL,
    available_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    PRIMARY KEY (user_id),
    KEY idx_email_change_queue (status,available_at,user_id),
    KEY idx_email_change_expiry (expires_at),
    CONSTRAINT fk_email_change_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('028_email_change');

ALTER TABLE sessions
    ADD COLUMN device_label VARCHAR(64) NULL,
    ADD COLUMN last_seen_at DATETIME(6) NULL;

INSERT INTO schema_migrations (version) VALUES ('029_session_activity');

CREATE TABLE login_devices (
    user_id INT UNSIGNED NOT NULL,
    device_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    last_seen_at DATETIME(6) NOT NULL,
    PRIMARY KEY (user_id,device_hash),
    KEY idx_login_device_activity (last_seen_at),
    CONSTRAINT fk_login_device_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE login_alerts (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id INT UNSIGNED NOT NULL,
    recipient VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    device_label VARCHAR(64) NULL,
    signed_in_at DATETIME(6) NOT NULL,
    status ENUM('queued','sent','previewed','failed','superseded') NOT NULL DEFAULT 'queued',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    available_at DATETIME(6) NOT NULL,
    request_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_login_alert_request (request_key),
    KEY idx_login_alert_queue (status,available_at,id),
    KEY idx_login_alert_retention (signed_in_at),
    CONSTRAINT fk_login_alert_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('030_login_alerts');

ALTER TABLE login_alerts
    ADD COLUMN target_session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN target_device_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN report_token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN report_delivery_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN reported_at DATETIME(6) NULL,
    ADD UNIQUE KEY uq_login_alert_report (report_token_hash);

INSERT INTO schema_migrations (version) VALUES ('031_unrecognized_login');

ALTER TABLE users ADD COLUMN email_otp_enabled TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE email_otp_challenges (
    challenge_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    recipient VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    purpose ENUM('login','enable','disable') NOT NULL,
    code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    delivery_code CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NULL,
    requested_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    available_at DATETIME(6) NOT NULL,
    failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    delivery_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    delivery_status ENUM('queued','sent','previewed','failed') NOT NULL DEFAULT 'queued',
    actor_session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    resume_checkout TINYINT(1) NOT NULL DEFAULT 0,
    PRIMARY KEY (challenge_hash),
    KEY idx_email_otp_user (user_id),
    KEY idx_email_otp_queue (delivery_status,available_at,challenge_hash),
    KEY idx_email_otp_expiry (expires_at),
    CONSTRAINT fk_email_otp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('032_email_otp');

CREATE TABLE customer_notes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    customer_id INT UNSIGNED NOT NULL,
    author_id INT UNSIGNED NULL,
    body VARCHAR(1000) NOT NULL,
    request_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_customer_note_request (customer_id,request_key),
    KEY idx_customer_notes_customer (customer_id,id),
    KEY idx_customer_notes_author (author_id),
    CONSTRAINT fk_customer_notes_customer FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_customer_notes_author FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('033_customer_notes');

ALTER TABLE customer_notes
    ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN deleted_at DATETIME(6) NULL,
    DROP KEY idx_customer_notes_customer,
    ADD KEY idx_customer_notes_visible (customer_id,deleted_at,id);

INSERT INTO schema_migrations (version) VALUES ('034_customer_note_actions');

INSERT INTO schema_migrations (version) VALUES ('035_payment_rejection_reason');

INSERT INTO schema_migrations (version) VALUES ('036_test_payment_rejection_mail');

ALTER TABLE customer_notes
    ADD COLUMN pinned_at DATETIME(6) NULL AFTER deleted_at,
    DROP KEY idx_customer_notes_visible,
    ADD KEY idx_customer_notes_visible (customer_id,deleted_at,pinned_at,id);

INSERT INTO schema_migrations (version) VALUES ('037_customer_note_pins');

CREATE TABLE management_activity (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    kind ENUM('price','fulfillment','payment') NOT NULL,
    actor_id INT UNSIGNED NULL,
    actor_name VARCHAR(120) NULL,
    subject_id INT UNSIGNED NOT NULL,
    subject_label VARCHAR(180) NOT NULL,
    subject_reference VARCHAR(180) NOT NULL,
    before_value VARCHAR(40) NOT NULL,
    after_value VARCHAR(40) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    KEY idx_management_activity_recent (created_at,id),
    KEY idx_management_activity_kind (kind,created_at,id),
    CONSTRAINT fk_management_activity_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('038_management_activity');

ALTER TABLE stock_movements
    ADD COLUMN product_name VARCHAR(180) NULL,
    ADD COLUMN sku VARCHAR(100) NULL,
    ADD COLUMN color VARCHAR(80) NULL,
    ADD COLUMN size_label VARCHAR(32) NULL,
    ADD COLUMN actor_name VARCHAR(120) NULL;

INSERT INTO schema_migrations (version) VALUES ('039_stock_movement_identity');

CREATE TABLE product_reviews (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    product_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    rating TINYINT UNSIGNED NOT NULL,
    fit ENUM('small','true','large') NOT NULL,
    body VARCHAR(1000) NOT NULL DEFAULT '',
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    hidden_at DATETIME(6) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_product_reviews_customer (product_id,user_id),
    KEY idx_product_reviews_visible (product_id,hidden_at,created_at,id),
    CONSTRAINT ck_product_reviews_rating CHECK (rating BETWEEN 1 AND 5),
    CONSTRAINT fk_product_reviews_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    CONSTRAINT fk_product_reviews_customer FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('040_product_reviews');

CREATE TABLE product_review_photos (
    review_id BIGINT UNSIGNED NOT NULL,
    content_type ENUM('image/jpeg','image/png','image/webp') NOT NULL,
    image_data MEDIUMBLOB NOT NULL,
    PRIMARY KEY (review_id),
    CONSTRAINT ck_product_review_photo_size CHECK (OCTET_LENGTH(image_data) BETWEEN 1 AND 2097152),
    CONSTRAINT fk_product_review_photo_review FOREIGN KEY (review_id) REFERENCES product_reviews(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('041_product_review_photos');

ALTER TABLE product_reviews
    ADD COLUMN moderation_status ENUM('not_required','pending','approved','rejected') NOT NULL DEFAULT 'not_required',
    ADD COLUMN review_version INT UNSIGNED NOT NULL DEFAULT 0,
    ADD KEY idx_product_reviews_moderation (moderation_status,created_at,id);

INSERT INTO schema_migrations (version) VALUES ('042_product_review_moderation');

ALTER TABLE product_reviews
    ADD COLUMN rejection_reason VARCHAR(500) NULL AFTER moderation_status;

INSERT INTO schema_migrations (version) VALUES ('043_product_review_rejection_reason');

ALTER TABLE order_emails
    ADD COLUMN review_id BIGINT UNSIGNED NULL,
    ADD COLUMN review_version INT UNSIGNED NULL,
    MODIFY COLUMN kind ENUM('order_confirmed','order_shipped','return_outcome','test_payment_rejected','product_review_rejected') NOT NULL,
    ADD KEY idx_order_mail_review (review_id),
    ADD CONSTRAINT fk_order_mail_review FOREIGN KEY (review_id) REFERENCES product_reviews(id) ON DELETE CASCADE;

INSERT INTO schema_migrations (version) VALUES ('044_product_review_rejection_mail');

CREATE TABLE catalog_cache_revision (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    revision BIGINT UNSIGNED NOT NULL,
    CONSTRAINT chk_catalog_cache_singleton CHECK (id = 1)
) ENGINE=InnoDB;

INSERT INTO schema_migrations (version) VALUES ('045_catalog_cache_revision');

ALTER TABLE management_activity
    MODIFY COLUMN kind ENUM('price','fulfillment','payment','cache_clear') NOT NULL;

INSERT INTO schema_migrations (version) VALUES ('046_catalog_cache_activity');

CREATE TABLE catalog_cache_stats (
    worker_id BINARY(16) NOT NULL PRIMARY KEY,
    local_hits BIGINT UNSIGNED NOT NULL,
    local_misses BIGINT UNSIGNED NOT NULL,
    redis_hits BIGINT UNSIGNED NOT NULL,
    redis_misses BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB;

INSERT INTO schema_migrations (version) VALUES ('047_catalog_cache_stats');

CREATE TABLE catalog_cache_history (
    bucket_epoch BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    local_hits BIGINT UNSIGNED NOT NULL,
    local_misses BIGINT UNSIGNED NOT NULL,
    redis_hits BIGINT UNSIGNED NOT NULL,
    redis_misses BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB;

INSERT INTO schema_migrations (version) VALUES ('048_catalog_cache_history');

ALTER TABLE users
    MODIFY COLUMN role ENUM('customer','owner','admin') NOT NULL DEFAULT 'customer',
    ADD COLUMN staff_role_version INT UNSIGNED NOT NULL DEFAULT 0;

ALTER TABLE management_activity
    MODIFY COLUMN kind ENUM('price','fulfillment','payment','cache_clear','staff_role') NOT NULL,
    MODIFY COLUMN subject_reference VARCHAR(254) NOT NULL;

INSERT INTO schema_migrations (version) VALUES ('049_staff_roles');
