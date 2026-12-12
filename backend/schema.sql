-- Skema Database Order & Kitchen Display System (OrangeBox Food Corner - Revisi)
-- Catatan: Jika sebelumnya sudah pernah menjalankan schema.sql versi lama,
-- hapus tabel lama terlebih dahulu dengan DROP TABLE IF EXISTS order_items, order_tickets, orders, menu_items CASCADE;

CREATE TABLE IF NOT EXISTS menu_items (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    category VARCHAR(100) NOT NULL,
    price INTEGER NOT NULL CHECK (price >= 0),
    station VARCHAR(20) NOT NULL CHECK (station IN ('kitchen', 'bar')),
    image_url TEXT
);

ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'none';
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_value INTEGER NOT NULL DEFAULT 0;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_start TIMESTAMPTZ;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_end TIMESTAMPTZ;
ALTER TABLE menu_items DROP CONSTRAINT IF EXISTS menu_items_discount_type_check;
ALTER TABLE menu_items ADD CONSTRAINT menu_items_discount_type_check CHECK (discount_type IN ('none', 'percent', 'nominal'));

CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    daily_number INTEGER,
    table_number VARCHAR(20) NOT NULL,
    customer_name VARCHAR(100),
    tab_status VARCHAR(10) NOT NULL DEFAULT 'open'
        CHECK (tab_status IN ('open', 'closed')),
    closed_at TIMESTAMPTZ,
    estimated_minutes INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS daily_number INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tab_status VARCHAR(10) NOT NULL DEFAULT 'open';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_breakdown JSONB;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_tab_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_tab_status_check CHECK (tab_status IN ('open', 'closed', 'cancelled'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'none';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_value INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_discount_type_check;
ALTER TABLE orders ADD CONSTRAINT orders_discount_type_check CHECK (discount_type IN ('none', 'percent', 'nominal'));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check
    CHECK (payment_method IS NULL OR payment_method IN ('qris', 'debit', 'cash', 'gopay', 'shopeepay', 'mixed'));

CREATE TABLE IF NOT EXISTS order_tickets (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    station VARCHAR(20) NOT NULL CHECK (station IN ('kitchen', 'bar')),
    status VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Cooking', 'Ready to Serve')),
    served_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE order_tickets ADD COLUMN IF NOT EXISTS served_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS order_items (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    ticket_id INTEGER NOT NULL REFERENCES order_tickets(id) ON DELETE CASCADE,
    menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price INTEGER,
    notes TEXT
);

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS unit_price INTEGER;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS original_price INTEGER;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS promo_name VARCHAR(120);

CREATE TABLE IF NOT EXISTS discount_campaigns (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    discount_type VARCHAR(10) NOT NULL CHECK (discount_type IN ('percent', 'nominal')),
    discount_value INTEGER NOT NULL CHECK (discount_value > 0),
    start_at TIMESTAMPTZ NOT NULL,
    end_at TIMESTAMPTZ NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discount_campaign_items (
    campaign_id INTEGER NOT NULL REFERENCES discount_campaigns(id) ON DELETE CASCADE,
    menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
    PRIMARY KEY (campaign_id, menu_item_id)
);

CREATE INDEX IF NOT EXISTS idx_discount_campaigns_period ON discount_campaigns(is_active, start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_discount_campaign_items_menu ON discount_campaign_items(menu_item_id);

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    display_name VARCHAR(100) NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (role IN ('kasir', 'kitchen', 'manager')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at ASC);
CREATE INDEX IF NOT EXISTS idx_order_tickets_station_created_at ON order_tickets(station, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_ticket_id ON order_items(ticket_id);

-- Pengaturan aplikasi (key-value), diubah manager lewat Dashboard
CREATE TABLE IF NOT EXISTS app_settings (
    key VARCHAR(50) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Jam tutup buku (menit sejak 00:00 WIB). 0 = pergantian hari tepat jam 00:00.
INSERT INTO app_settings (key, value) VALUES ('day_cutoff_minutes', '0')
ON CONFLICT (key) DO NOTHING;

-- Tanggal hari operasional (WIB) untuk sebuah timestamp, memperhitungkan jam tutup buku.
-- Contoh: jam tutup buku 03:00, transaksi 8 Des 01:30 WIB -> hari operasional 7 Des.
CREATE OR REPLACE FUNCTION business_date(ts TIMESTAMPTZ) RETURNS DATE AS $$
    SELECT ((ts AT TIME ZONE 'Asia/Jakarta')
            - make_interval(mins => COALESCE(
                (SELECT value::int FROM app_settings WHERE key = 'day_cutoff_minutes'), 0)))::date
$$ LANGUAGE sql STABLE;
