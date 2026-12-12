const express = require('express');
const pool = require('../db');
const { requireRoles } = require('../middleware/auth');

const router = express.Router();

const VALID_TYPES = ['percent', 'nominal'];

function computeCampaignStatus(row, now = new Date()) {
  if (!row.is_active) return 'inactive';
  const start = new Date(row.start_at);
  const end = new Date(row.end_at);
  if (now < start) return 'scheduled';
  if (now > end) return 'expired';
  return 'active';
}

function validateCampaignBody(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 120) {
    return { error: 'Nama/label periode diskon wajib diisi (maksimal 120 karakter).' };
  }

  const discountType = typeof body?.discount_type === 'string' ? body.discount_type.trim().toLowerCase() : '';
  if (!VALID_TYPES.includes(discountType)) {
    return { error: "Jenis diskon harus 'percent' atau 'nominal'." };
  }

  const discountValue = Number(body?.discount_value);
  if (!Number.isInteger(discountValue) || discountValue <= 0) {
    return { error: 'Nilai diskon harus bilangan bulat lebih dari 0.' };
  }
  if (discountType === 'percent' && discountValue > 100) {
    return { error: 'Diskon persen maksimal 100%.' };
  }

  const startDate = body?.start_at ? new Date(body.start_at) : null;
  const endDate = body?.end_at ? new Date(body.end_at) : null;
  if (!startDate || Number.isNaN(startDate.getTime())) {
    return { error: 'Tanggal mulai periode diskon wajib diisi dan valid.' };
  }
  if (!endDate || Number.isNaN(endDate.getTime())) {
    return { error: 'Tanggal selesai periode diskon wajib diisi dan valid.' };
  }
  if (endDate <= startDate) {
    return { error: 'Tanggal selesai harus lebih besar dari tanggal mulai.' };
  }

  const isActive = body?.is_active !== undefined ? Boolean(body.is_active) : true;
  const rawIds = Array.isArray(body?.item_ids) ? body.item_ids : [];
  const itemIds = [
    ...new Set(
      rawIds
        .map((v) => Number(v))
        .filter((id) => Number.isInteger(id) && id > 0)
    ),
  ];

  return {
    data: {
      name,
      discountType,
      discountValue,
      startAt: startDate.toISOString(),
      endAt: endDate.toISOString(),
      isActive,
      itemIds,
    },
  };
}

async function fetchCampaignsList(dbClient, singleId = null) {
  const params = [];
  let whereSql = '';
  if (singleId !== null) {
    params.push(singleId);
    whereSql = 'WHERE c.id = $1';
  }

  const res = await dbClient.query(
    `SELECT
       c.id,
       c.name,
       c.discount_type,
       c.discount_value,
       c.start_at,
       c.end_at,
       c.is_active,
       c.created_at,
       COALESCE(
         json_agg(
           json_build_object(
             'id', m.id,
             'name', m.name,
             'category', m.category,
             'price', m.price,
             'station', m.station
           )
           ORDER BY m.name ASC
         ) FILTER (WHERE m.id IS NOT NULL),
         '[]'::json
       ) AS items
     FROM discount_campaigns c
     LEFT JOIN discount_campaign_items ci ON ci.campaign_id = c.id
     LEFT JOIN menu_items m ON m.id = ci.menu_item_id
     ${whereSql}
     GROUP BY c.id
     ORDER BY c.is_active DESC, c.start_at DESC, c.id DESC`,
    params
  );

  const now = new Date();
  return res.rows.map((row) => ({
    ...row,
    discount_value: Number(row.discount_value),
    item_ids: (row.items || []).map((i) => i.id),
    status: computeCampaignStatus(row, now),
  }));
}

/**
 * GET /api/discounts
 * Daftar seluruh kampanye/periode diskon beserta daftar menu yang termasuk di dalamnya.
 */
router.get('/', requireRoles('manager', 'kasir'), async (req, res, next) => {
  try {
    await pool.ensureDiscountSchema();
    const list = await fetchCampaignsList(pool);
    return res.json(list);
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/discounts
 * Membuat kampanye/periode diskon baru beserta daftar menu awalnya (khusus Manager).
 */
router.post('/', requireRoles('manager'), async (req, res, next) => {
  const { error, data } = validateCampaignBody(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  const client = await pool.connect();
  try {
    await pool.ensureDiscountSchema();
    await client.query('BEGIN');

    const insertRes = await client.query(
      `INSERT INTO discount_campaigns (name, discount_type, discount_value, start_at, end_at, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [data.name, data.discountType, data.discountValue, data.startAt, data.endAt, data.isActive]
    );
    const campaignId = insertRes.rows[0].id;

    if (data.itemIds.length > 0) {
      const pkgCheck = await client.query(
        `SELECT name FROM menu_items WHERE id = ANY($1::int[]) AND category = 'Menu Paket'`,
        [data.itemIds]
      );
      if (pkgCheck.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Menu Paket (${pkgCheck.rows.map((r) => r.name).join(', ')}) tidak dapat dimasukkan ke dalam periode diskon.`,
        });
      }

      await client.query(
        `INSERT INTO discount_campaign_items (campaign_id, menu_item_id)
         SELECT $1, id FROM menu_items WHERE id = ANY($2::int[]) AND category <> 'Menu Paket'
         ON CONFLICT DO NOTHING`,
        [campaignId, data.itemIds]
      );
    }

    await client.query('COMMIT');
    const [created] = await fetchCampaignsList(pool, campaignId);
    return res.status(201).json(created);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

/**
 * PUT /api/discounts/:id
 * Mengubah kampanye/periode diskon sekaligus menambah atau mengeluarkan item menu (khusus Manager).
 */
router.put('/:id', requireRoles('manager'), async (req, res, next) => {
  const campaignId = Number(req.params.id);
  if (!Number.isInteger(campaignId) || campaignId <= 0) {
    return res.status(400).json({ error: 'ID kampanye diskon tidak valid.' });
  }

  const { error, data } = validateCampaignBody(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  const client = await pool.connect();
  try {
    await pool.ensureDiscountSchema();
    await client.query('BEGIN');

    const updateRes = await client.query(
      `UPDATE discount_campaigns
       SET name = $1,
           discount_type = $2,
           discount_value = $3,
           start_at = $4,
           end_at = $5,
           is_active = $6
       WHERE id = $7
       RETURNING id`,
      [data.name, data.discountType, data.discountValue, data.startAt, data.endAt, data.isActive, campaignId]
    );

    if (updateRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Kampanye diskon tidak ditemukan.' });
    }

    await client.query('DELETE FROM discount_campaign_items WHERE campaign_id = $1', [campaignId]);

    if (data.itemIds.length > 0) {
      const pkgCheck = await client.query(
        `SELECT name FROM menu_items WHERE id = ANY($1::int[]) AND category = 'Menu Paket'`,
        [data.itemIds]
      );
      if (pkgCheck.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Menu Paket (${pkgCheck.rows.map((r) => r.name).join(', ')}) tidak dapat dimasukkan ke dalam periode diskon.`,
        });
      }

      await client.query(
        `INSERT INTO discount_campaign_items (campaign_id, menu_item_id)
         SELECT $1, id FROM menu_items WHERE id = ANY($2::int[]) AND category <> 'Menu Paket'
         ON CONFLICT DO NOTHING`,
        [campaignId, data.itemIds]
      );
    }

    await client.query('COMMIT');
    const [updated] = await fetchCampaignsList(pool, campaignId);
    return res.json(updated);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/discounts/:id
 * Menghapus kampanye/periode diskon (khusus Manager).
 */
router.delete('/:id', requireRoles('manager'), async (req, res, next) => {
  const campaignId = Number(req.params.id);
  if (!Number.isInteger(campaignId) || campaignId <= 0) {
    return res.status(400).json({ error: 'ID kampanye diskon tidak valid.' });
  }

  try {
    await pool.ensureDiscountSchema();
    const delRes = await pool.query(
      'DELETE FROM discount_campaigns WHERE id = $1 RETURNING id, name',
      [campaignId]
    );
    if (delRes.rows.length === 0) {
      return res.status(404).json({ error: 'Kampanye diskon tidak ditemukan.' });
    }
    return res.json({ deleted: true, id: campaignId, name: delRes.rows[0].name });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
