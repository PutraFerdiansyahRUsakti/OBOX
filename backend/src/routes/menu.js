const express = require('express');
const pool = require('../db');
const { requireRoles } = require('../middleware/auth');
const { getActiveCampaignMapByMenuId, enrichMenuItemWithCampaigns } = require('../utils/discount');

const router = express.Router();

const VALID_STATIONS = ['kitchen', 'bar'];

/**
 * GET /api/menu
 * Mengambil daftar menu beserta promo/kampanye diskon aktif (jika ada).
 * Mendukung filter opsional ?station=kitchen|bar dan ?category=...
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
    const [result, campaignMap] = await Promise.all([
      pool.query(
        `SELECT id, name, category, price, station, image_url
         FROM menu_items
         ${whereClause}
         ORDER BY category ASC, name ASC, id ASC`,
        params
      ),
      getActiveCampaignMapByMenuId(pool),
    ]);

    return res.json(result.rows.map((r) => enrichMenuItemWithCampaigns(r, campaignMap)));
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
       RETURNING id, name, category, price, station, image_url`,
      [imageUrl, menuId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Menu tidak ditemukan.' });
    }

    const campaignMap = await getActiveCampaignMapByMenuId(pool, [menuId]);
    return res.json(enrichMenuItemWithCampaigns(result.rows[0], campaignMap));
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
