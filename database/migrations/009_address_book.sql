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
