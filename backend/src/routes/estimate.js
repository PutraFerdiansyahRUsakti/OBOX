const express = require('express');
const pool = require('../db');
const {
  getActiveQueueCount,
  getJakartaHour,
  requestParseOrder,
  requestPrepTimePrediction,
} = require('../utils/aiClient');
const { getActiveCampaignMapByMenuId, enrichMenuItemWithCampaigns } = require('../utils/discount');

const router = express.Router();

function normalizeMenuName(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findMatchingMenu(namaMenu, menuRows) {
  const rawLower = String(namaMenu || '').trim().toLowerCase();
  if (!rawLower) return null;

  // 1. Exact case-insensitive match
  const exact = menuRows.find((m) => m.name.toLowerCase() === rawLower);
  if (exact) return exact;

  // 2. Normalized exact match (mengabaikan tanda kurung / tanda baca)
  const normTarget = normalizeMenuName(namaMenu);
  if (!normTarget) return null;

  const normExact = menuRows.find((m) => normalizeMenuName(m.name) === normTarget);
  if (normExact) return normExact;

  // 3. Substring match terbaik
  const partial = menuRows.find(
    (m) =>
      normalizeMenuName(m.name).includes(normTarget) ||
      normTarget.includes(normalizeMenuName(m.name))
  );
  return partial || null;
}

/**
 * POST /api/estimate
 * Memanggil layanan AI (/predict-prep-time) dengan antrean dapur aktual & jam WIB.
 * Jika layanan AI sedang tidak aktif/belum dikonfigurasi, otomatis fallback ke estimasi stub.
 */
router.post('/', async (req, res) => {
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  if (rawItems.length === 0) {
    return res.status(400).json({ error: 'Pilih minimal 1 item menu untuk dihitung estimasinya.' });
  }

  const totalQty = rawItems.reduce((sum, item) => {
    const q = Number(item?.quantity ?? item?.qty);
    return sum + (Number.isFinite(q) && q > 0 ? q : 1);
  }, 0);

  const fallbackEstimate = Math.max(5, Math.min(45, 8 + totalQty * 2));

  try {
    // Ambil nama menu dari DB bila hanya dikirim menu_item_id
    const ids = [
      ...new Set(
        rawItems
          .map((i) => Number(i?.menu_item_id))
          .filter((id) => Number.isInteger(id) && id > 0)
      ),
    ];

    let menuMap = new Map();
    if (ids.length > 0) {
      const menuRes = await pool.query(
        'SELECT id, name FROM menu_items WHERE id = ANY($1::int[])',
        [ids]
      );
      menuMap = new Map(menuRes.rows.map((r) => [r.id, r.name]));
    }

    const aiItems = rawItems
      .map((item) => {
        const nameFromDb = menuMap.get(Number(item?.menu_item_id));
        const name = (item?.nama_menu || item?.name || nameFromDb || '').trim();
        const qty = Math.max(1, Math.min(50, Number(item?.quantity ?? item?.qty) || 1));
        return name ? { nama_menu: name, qty } : null;
      })
      .filter(Boolean);

    if (aiItems.length === 0) {
      return res.json({
        estimated_minutes: fallbackEstimate,
        source: 'stub',
        message: 'Nama menu tidak ditemukan; menggunakan estimasi cadangan.',
      });
    }

    const currentQueue = await getActiveQueueCount(pool);
    const orderHour = getJakartaHour();

    const aiRes = await requestPrepTimePrediction({
      items: aiItems,
      orderHour,
      currentQueue,
    });

    return res.json({
      estimated_minutes: Math.max(1, Math.round(Number(aiRes.estimated_minutes))),
      estimated_minutes_exact: aiRes.estimated_minutes,
      estimated_range: aiRes.estimated_range || null,
      model_used: aiRes.model_used || 'ML Model',
      current_queue: currentQueue,
      order_hour: orderHour,
      unknown_items: aiRes.unknown_items || [],
      source: 'ai',
    });
  } catch (err) {
    return res.json({
      estimated_minutes: fallbackEstimate,
      source: 'stub',
      fallback_reason: err.message,
      message: 'Layanan AI belum aktif/terjangkau, menggunakan estimasi cadangan.',
    });
  }
});

/**
 * POST /api/estimate/parse-order
 * Mengekstrak catatan teks bebas (misal: "Meja 5 pesan 2 nasgor telor sama 1 es teh")
 * melalui layanan AI (/parse-order / Gemini) lalu memetakannya ke menu_items di database.
 */
router.post('/parse-order', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (text.length < 2 || text.length > 500) {
    return res.status(400).json({ error: 'Masukkan teks pesanan antara 2 hingga 500 karakter.' });
  }

  try {
    const aiParsed = await requestParseOrder({ text });

    await pool.ensureDiscountSchema();
    const [menuRes, campaignMap] = await Promise.all([
      pool.query(
        'SELECT id, name, category, price, station, image_url FROM menu_items WHERE is_active = TRUE ORDER BY id ASC'
      ),
      getActiveCampaignMapByMenuId(pool),
    ]);

    const enrichedMenu = menuRes.rows.map((r) => enrichMenuItemWithCampaigns(r, campaignMap));
    const matchedItems = [];
    const unmatchedText = Array.isArray(aiParsed.unmatched_text) ? [...aiParsed.unmatched_text] : [];

    for (const parsed of aiParsed.items || []) {
      const match = findMatchingMenu(parsed.nama_menu, enrichedMenu);
      if (match) {
        matchedItems.push({
          menu_item_id: match.id,
          name: match.name,
          category: match.category,
          price: match.price,
          effective_price: match.effective_price,
          discount_active: match.discount_active,
          station: match.station,
          quantity: Math.max(1, Math.min(50, Number(parsed.qty) || 1)),
        });
      } else if (parsed.nama_menu) {
        unmatchedText.push(`${parsed.qty || 1}x ${parsed.nama_menu}`);
      }
    }

    return res.json({
      table_number: aiParsed.table_number ?? null,
      items: matchedItems,
      unmatched_text: unmatchedText,
      source: aiParsed.source || 'gemini',
      fallback_reason: aiParsed.fallback_reason || null,
    });
  } catch (err) {
    return res.status(503).json({
      error: `Layanan AI Parse Order belum aktif atau tidak dapat dijangkau (${err.message}).`,
    });
  }
});

module.exports = router;
