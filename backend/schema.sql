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
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_tab_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_tab_status_check CHECK (tab_status IN ('open', 'closed', 'cancelled'));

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
