const express = require('express');
const pool = require('../db');
const { requireRoles } = require('../middleware/auth');

const router = express.Router();

const CUTOFF_KEY = 'day_cutoff_minutes';
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutesToTime(minutes) {
  const h = String(Math.floor(minutes / 60)).padStart(2, '0');
  const m = String(minutes % 60).padStart(2, '0');
  return `${h}:${m}`;
}

async function readSettings() {
  const result = await pool.query(
    `SELECT
       COALESCE((SELECT value::int FROM app_settings WHERE key = $1), 0) AS cutoff_minutes,
       business_date(NOW())::text AS business_date`,
    [CUTOFF_KEY]
  );
  const row = result.rows[0];
  return {
    day_cutoff: minutesToTime(row.cutoff_minutes),
    business_date: row.business_date,
  };
}

/**
 * GET /api/settings
 * Mengembalikan jam tutup buku (HH:MM WIB) dan tanggal hari operasional saat ini.
 */
router.get('/', requireRoles('manager'), async (req, res, next) => {
  try {
    return res.json(await readSettings());
  } catch (err) {
    return next(err);
  }
});

/**
 * PUT /api/settings/day-cutoff
 * Body: { "day_cutoff": "HH:MM" } (WIB). Khusus manager.
 * Transaksi yang ditutup sebelum jam ini dihitung ke hari operasional sebelumnya.
 */
router.put('/day-cutoff', requireRoles('manager'), async (req, res, next) => {
  const raw = typeof req.body?.day_cutoff === 'string' ? req.body.day_cutoff.trim() : '';
  const match = TIME_PATTERN.exec(raw);
  if (!match) {
    return res.status(400).json({ error: 'Format jam tutup buku harus HH:MM, contoh 00:00 atau 03:00.' });
  }

  const minutes = Number(match[1]) * 60 + Number(match[2]);

  try {
    await pool.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [CUTOFF_KEY, String(minutes)]
    );
    return res.json(await readSettings());
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
