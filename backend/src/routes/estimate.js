const express = require('express');

const router = express.Router();

/**
 * POST /api/estimate (Stub)
 * Mengembalikan estimasi waktu penyiapan dummy sebelum layanan model AI dihubungkan.
 */
router.post('/', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const totalQty = items.reduce((sum, item) => {
    const q = Number(item?.quantity);
    return sum + (Number.isFinite(q) && q > 0 ? q : 1);
  }, 0);

  const estimatedMinutes = Math.max(5, Math.min(45, 8 + totalQty * 2));

  return res.json({
    estimated_minutes: estimatedMinutes,
    source: 'stub',
    message: 'Estimasi sementara (stub) sebelum layanan AI aktif.',
  });
});

module.exports = router;
