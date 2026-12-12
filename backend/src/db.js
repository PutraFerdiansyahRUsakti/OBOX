const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error('ERROR: DATABASE_URL belum diatur di file .env');
  process.exit(1);
}

const isLocal =
  connectionString.includes('localhost') ||
  connectionString.includes('127.0.0.1');

const pool = new Pool({
  connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err);
});

let discountSchemaPromise = null;

pool.ensureDiscountSchema = function ensureDiscountSchema() {
  if (!discountSchemaPromise) {
    discountSchemaPromise = pool
      .query(`
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'none';
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_value INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_start TIMESTAMPTZ;
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_end TIMESTAMPTZ;
        ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'none';
        ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_value INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_amount INTEGER NOT NULL DEFAULT 0;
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
      `)
      .catch((err) => {
        discountSchemaPromise = null;
        throw err;
      });
  }
  return discountSchemaPromise;
};

module.exports = pool;
