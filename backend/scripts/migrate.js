require('../src/env');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function migrate() {
  // Gunakan koneksi direct/unpooled untuk migrasi skema (sesuai best practice Neon)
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

  const schemaPath = path.resolve(__dirname, '../schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');

  try {
    await client.connect();
    await client.query(sql);
    console.log('Migrasi schema.sql ke Neon Postgres berhasil.');
  } finally {
    await client.end();
  }
}

migrate().catch((err) => {
  console.error('Migrasi gagal:', err);
  process.exit(1);
});
