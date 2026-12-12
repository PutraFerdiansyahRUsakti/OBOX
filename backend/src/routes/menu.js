const express = require('express');
const pool = require('../db');
const { requireRoles } = require('../middleware/auth');
const { enrichMenuItem } = require('../utils/discount');

const router = express.Router();

const VALID_STATIONS = ['kitchen', 'bar'];
const VALID_DISCOUNT_TYPES = ['none', 'percent', 'nominal'];

/**
 * GET /api/menu
 * Mengambil daftar menu, mendukung filter opsional ?station=kitchen|bar dan ?category=...
 */
router.get('/', async (req, res, next) => {
  try {
    const { station, category } = req.query;

    if (station !== undefined && !VALID_STATIONS.includes(station)) {
      return res.status(400).json({
        error: "Parameter station tidak valid. Gunakan 'kitchen' atau 'bar'.",
      });
    }

    const conditions = [];
    const params = [];

    if (station) {
      params.push(station);
      conditions.push(`station = $${params.length}`);
    }

    if (category) {
      params.push(category);
      conditions.push(`category = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    await pool.ensureDiscountSchema();
    const result = await pool.query(
      `SELECT id, name, category, price, station, image_url,
              discount_type, discount_value, discount_start, discount_end
       FROM menu_items
       ${whereClause}
       ORDER BY category ASC, name ASC, id ASC`,
      params
    );

    const now = new Date();
    return res.json(result.rows.map((r) => enrichMenuItem(r, now)));
  } catch (err) {
    return next(err);
  }
});

/**
 * PATCH /api/menu/:id/photo
 * Mengunggah atau menghapus foto menu (khusus role 'manager').
 */
router.patch('/:id/photo', requireRoles('manager'), async (req, res, next) => {
  const menuId = Number(req.params.id);
  if (!Number.isInteger(menuId) || menuId <= 0) {
    return res.status(400).json({ error: 'ID menu tidak valid.' });
  }

  const rawUrl = req.body?.image_url;
  let imageUrl = null;

  if (rawUrl !== null && rawUrl !== undefined && rawUrl !== '') {
    if (typeof rawUrl !== 'string') {
      return res.status(400).json({ error: 'Format foto tidak valid.' });
    }
    const trimmed = rawUrl.trim();
    const isValidPrefix =
      trimmed.startsWith('data:image/') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('http://');
    if (!isValidPrefix) {
      return res.status(400).json({ error: 'Foto harus berupa gambar (data:image/...) atau URL http/https.' });
    }
    if (trimmed.length > 450000) {
      return res.status(400).json({ error: 'Ukuran gambar terlalu besar. Gunakan gambar yang lebih kecil.' });
    }
    imageUrl = trimmed;
  }

  try {
    await pool.ensureDiscountSchema();
    const result = await pool.query(
      `UPDATE menu_items
       SET image_url = $1
       WHERE id = $2
       RETURNING id, name, category, price, station, image_url,
                 discount_type, discount_value, discount_start, discount_end`,
      [imageUrl, menuId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Menu tidak ditemukan.' });
    }

    return res.json(enrichMenuItem(result.rows[0]));
  } catch (err) {
    return next(err);
  }
});

/**
 * PATCH /api/menu/:id/discount
 * Mengatur diskon per item beserta periode aktifnya (khusus role 'manager').
 */
router.patch('/:id/discount', requireRoles('manager'), async (req, res, next) => {
  const menuId = Number(req.params.id);
  if (!Number.isInteger(menuId) || menuId <= 0) {
    return res.status(400).json({ error: 'ID menu tidak valid.' });
  }

  const discountType = typeof req.body?.discount_type === 'string'
    ? req.body.discount_type.trim().toLowerCase()
    : 'none';

  if (!VALID_DISCOUNT_TYPES.includes(discountType)) {
    return res.status(400).json({ error: "discount_type harus 'none', 'percent', atau 'nominal'." });
  }

  let discountValue = 0;
  let discountStart = null;
  let discountEnd = null;

  if (discountType !== 'none') {
    const parsedVal = Number(req.body?.discount_value);
    if (!Number.isInteger(parsedVal) || parsedVal <= 0) {
      return res.status(400).json({ error: 'Nilai diskon harus bilangan bulat lebih dari 0.' });
    }
    if (discountType === 'percent' && parsedVal > 100) {
      return res.status(400).json({ error: 'Diskon persen maksimal 100%.' });
    }
    discountValue = parsedVal;

    if (req.body?.discount_start) {
      const dStart = new Date(req.body.discount_start);
      if (Number.isNaN(dStart.getTime())) {
        return res.status(400).json({ error: 'Tanggal mulai diskon tidak valid.' });
      }
      discountStart = dStart.toISOString();
    }

    if (req.body?.discount_end) {
      const dEnd = new Date(req.body.discount_end);
      if (Number.isNaN(dEnd.getTime())) {
        return res.status(400).json({ error: 'Tanggal selesai diskon tidak valid.' });
      }
      discountEnd = dEnd.toISOString();
    }

    if (discountStart && discountEnd && new Date(discountEnd) < new Date(discountStart)) {
      return res.status(400).json({ error: 'Waktu selesai diskon harus setelah waktu mulai.' });
    }
  }

  try {
    await pool.ensureDiscountSchema();
    const result = await pool.query(
      `UPDATE menu_items
       SET discount_type = $1,
           discount_value = $2,
           discount_start = $3,
           discount_end = $4
       WHERE id = $5
       RETURNING id, name, category, price, station, image_url,
                 discount_type, discount_value, discount_start, discount_end`,
      [discountType, discountValue, discountStart, discountEnd, menuId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Menu tidak ditemukan.' });
    }

    return res.json(enrichMenuItem(result.rows[0]));
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
