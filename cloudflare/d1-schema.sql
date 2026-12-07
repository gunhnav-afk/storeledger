-- =============================================================================
-- YoDẻo Retail Storefront — Cloudflare D1 (SQLite Edge Database) Schema
-- Chạy local:  npx wrangler d1 execute yodeo-db --local  --file=cloudflare/d1-schema.sql
-- Chạy remote: npx wrangler d1 execute yodeo-db --remote --file=cloudflare/d1-schema.sql
-- =============================================================================

CREATE TABLE IF NOT EXISTS yodeo_settings (
  id                  TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  name                TEXT NOT NULL DEFAULT 'YoDẻo',
  phone               TEXT DEFAULT '0984 932 183',
  instagram           TEXT DEFAULT 'yodeo.sg',
  threads             TEXT DEFAULT 'yodeo.sg',
  tagline             TEXT DEFAULT 'Sữa chua dẻo ủ tươi mỗi ngày — mua lẻ hoặc chọn set 4 hũ tự phối vị, giao nhanh tận nơi.',
  delivery_area       TEXT DEFAULT 'Freeship 3km quanh 08 Hoàng Văn Thái (Q.7) & Tân Thới Nhất 01 (Q.12)',
  delivery_note       TEXT DEFAULT 'Freeship trong bán kính 3km từ 08 Hoàng Văn Thái (Quận 7) và Tân Thới Nhất 01 (Quận 12). Ngoài 3km tính phí ship theo khoảng cách thực tế.',
  freeship_km         REAL NOT NULL DEFAULT 3 CHECK (freeship_km >= 0),
  shipping_fee_per_km REAL NOT NULL DEFAULT 5000 CHECK (shipping_fee_per_km >= 0),
  bank_code           TEXT,
  bank_account        TEXT,
  bank_holder         TEXT,
  qr_payload          TEXT,
  qr_label            TEXT,
  is_open             INTEGER NOT NULL DEFAULT 1 CHECK (is_open IN (0, 1)),
  disabled_categories TEXT NOT NULL DEFAULT '[]',
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS yodeo_products (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Sữa chua',
  description TEXT,
  price       REAL NOT NULL CHECK (price > 0),
  sale_mode   TEXT NOT NULL DEFAULT 'both' CHECK (sale_mode IN ('both', 'set', 'single')),
  image_url   TEXT,
  image_x     REAL,
  image_y     REAL,
  image_zoom  REAL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_sold_out INTEGER NOT NULL DEFAULT 0 CHECK (is_sold_out IN (0, 1)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS yodeo_products_active_sort_idx
  ON yodeo_products (is_active, sort_order, name);

CREATE TABLE IF NOT EXISTS yodeo_set_prices (
  id         TEXT PRIMARY KEY,
  set_size   INTEGER NOT NULL CHECK (set_size = 4),
  product_id TEXT REFERENCES yodeo_products(id) ON DELETE CASCADE,
  category   TEXT,
  price      REAL NOT NULL CHECK (price > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS yodeo_orders (
  id                   TEXT PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE,
  customer_name        TEXT NOT NULL,
  customer_phone       TEXT NOT NULL,
  delivery_address     TEXT NOT NULL,
  note                 TEXT,
  payment              TEXT NOT NULL CHECK (payment IN ('transfer', 'cash')),
  lines                TEXT NOT NULL,
  subtotal             REAL NOT NULL CHECK (subtotal > 0),
  shipping_hub         TEXT,
  shipping_distance_km REAL CHECK (shipping_distance_km IS NULL OR shipping_distance_km >= 0),
  shipping_fee         REAL NOT NULL DEFAULT 0 CHECK (shipping_fee >= 0),
  total                REAL NOT NULL CHECK (total > 0),
  status               TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'confirmed', 'paid', 'shipping', 'delivered', 'cancelled')),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS yodeo_orders_created_idx ON yodeo_orders (created_at DESC);
CREATE INDEX IF NOT EXISTS yodeo_orders_phone_created_idx ON yodeo_orders (customer_phone, created_at DESC);
CREATE INDEX IF NOT EXISTS yodeo_orders_status_created_idx ON yodeo_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS yodeo_orders_code_phone_idx ON yodeo_orders (code, customer_phone);

-- Seed dữ liệu mặc định (idempotent)
INSERT OR IGNORE INTO yodeo_settings (id, name, phone, instagram, threads)
VALUES ('default', 'YoDẻo', '0984 932 183', 'yodeo.sg', 'yodeo.sg');

INSERT INTO yodeo_products (id, slug, name, category, description, price, sale_mode, image_x, image_y, image_zoom, sort_order)
VALUES
  ('yd-sc-truyenthong', 'sua-chua-truyen-thong', 'Truyền thống', 'Sữa chua', 'Vị sữa tươi nguyên bản, dẻo mịn, chua thanh béo dịu', 13000, 'both', 50, 68, 1, 10),
  ('yd-sc-matcha',      'sua-chua-matcha',       'Matcha',       'Sữa chua', 'Vị Matcha Đài Loan thơm dịu, đậm vị trà xanh',         15000, 'both', 50, 56, 1, 20),
  ('yd-sc-phomai',      'sua-chua-pho-mai',      'Phô mai',      'Sữa chua', 'Béo thơm mịn mượt làm từ bột phô mai nhập khẩu',       15000, 'both', 50, 30, 1, 30),
  ('yd-sc-nepcam',      'sua-chua-nep-cam',      'Nếp cẩm',      'Sữa chua', 'Nếp cẩm dẻo thơm nấu mềm quyện sữa chua dẻo mịn',      15000, 'both', 0,  45, 1, 40)
ON CONFLICT(slug) DO UPDATE SET
  description = excluded.description,
  price = excluded.price,
  sale_mode = excluded.sale_mode;

INSERT OR IGNORE INTO yodeo_set_prices (id, set_size, product_id, category, price)
VALUES
  ('yd-set4-tt',  4, 'yd-sc-truyenthong', NULL,       50000),
  ('yd-set4-mix', 4, NULL,                'Sữa chua', 55000);
