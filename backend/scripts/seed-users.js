require('../src/env');
const { Client } = require('pg');
const { hashPassword } = require('../src/middleware/auth');

const DEFAULT_USERS = [
  {
    username: 'kasir',
    display_name: 'Waiter / Kasir',
    password: process.env.SEED_KASIR_PIN || '1234',
    role: 'kasir',
  },
  {
    username: 'kitchen',
    display_name: 'Kitchen Crew',
    password: process.env.SEED_KITCHEN_PIN || '1234',
    role: 'kitchen',
  },
  {
    username: 'manager',
    display_name: 'Manager OrangeBox',
    password: process.env.SEED_MANAGER_PIN || 'admin123',
    role: 'manager',
  },
];

async function seedUsers() {
  const connectionString =
    process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

  if (!connectionString) {
    console.error('ERROR: DATABASE_URL_UNPOOLED atau DATABASE_URL belum diatur.');
    process.exit(1);
  }

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');

  const client = new Client({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  try {
    await client.connect();
    await client.query('BEGIN');

    for (const u of DEFAULT_USERS) {
      const passwordHash = hashPassword(u.password);
      await client.query(
        `INSERT INTO users (username, display_name, password_hash, role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (username) DO UPDATE
         SET display_name = EXCLUDED.display_name,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role`,
        [u.username, u.display_name, passwordHash, u.role]
      );
    }

    await client.query('COMMIT');
    console.log('Seed akun default selesai: kasir, kitchen, manager.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

seedUsers().catch((err) => {
  console.error('Gagal membuat akun default:', err.message);
  process.exit(1);
});
