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
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'none';
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_value INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_start TIMESTAMPTZ;
        ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS discount_end TIMESTAMPTZ;
        ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'none';
        ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_value INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_amount INTEGER NOT NULL DEFAULT 0;
      `)
      .catch((err) => {
        discountSchemaPromise = null;
        throw err;
      });
  }
  return discountSchemaPromise;
};

module.exports = pool;
