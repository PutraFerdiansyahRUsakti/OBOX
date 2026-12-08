const express = require('express');
const pool = require('../db');
const { requireRoles } = require('../middleware/auth');

const router = express.Router();

const VALID_STATIONS = ['kitchen', 'bar'];
const VALID_STATUSES = ['Pending', 'Cooking', 'Ready to Serve'];
const NEXT_STATUS = {
  Pending: 'Cooking',
  Cooking: 'Ready to Serve',
};

/**
 * Mengambil detail lengkap satu tiket beserta informasi order dan daftar item-nya.
 */
async function getTicketById(ticketId) {
  const result = await pool.query(
    `SELECT
       t.id,
       t.order_id,
       o.daily_number,
       o.table_number,
       o.customer_name,
       o.tab_status,
       o.estimated_minutes,
       t.station,
       t.status,
       t.served_at,
       t.created_at,
       COALESCE(
         json_agg(
           json_build_object(
             'id', oi.id,
             'menu_item_id', oi.menu_item_id,
             'name', m.name,
             'category', m.category,
             'price', m.price,
             'quantity', oi.quantity,
             'notes', oi.notes
           )
           ORDER BY oi.id ASC
         ) FILTER (WHERE oi.id IS NOT NULL),
         '[]'::json
       ) AS items
     FROM order_tickets t
     JOIN orders o ON o.id = t.order_id
     LEFT JOIN order_items oi ON oi.ticket_id = t.id
     LEFT JOIN menu_items m ON m.id = oi.menu_item_id
     WHERE t.id = $1
     GROUP BY t.id, o.id`,
    [ticketId]
  );
  return result.rows[0] || null;
}

/**
 * GET /api/tickets?station=kitchen|bar
 * Mengambil daftar tiket antrean (terbaru di atas, created_at DESC), bisa difilter per stasiun.
 */
router.get('/', async (req, res, next) => {
  try {
    const { station } = req.query;

    if (station !== undefined && !VALID_STATIONS.includes(station)) {
      return res.status(400).json({
        error: "Parameter station tidak valid. Gunakan 'kitchen' atau 'bar'.",
      });
    }

    const params = [];
    // Hanya tiket dari Open Tab atau yang dibuat pada hari operasional ini agar antrean tidak terus membesar
    const conditions = [
      "o.tab_status <> 'cancelled'",
      `(o.tab_status = 'open' OR business_date(t.created_at) = business_date(NOW()))`,
    ];
    if (station) {
      params.push(station);
      conditions.push(`t.station = $${params.length}`);
    }
    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const result = await pool.query(
      `SELECT
         t.id,
         t.order_id,
         o.daily_number,
         o.table_number,
         o.customer_name,
         o.tab_status,
         o.estimated_minutes,
         t.station,
         t.status,
         t.served_at,
         t.created_at,
         COALESCE(
           json_agg(
             json_build_object(
               'id', oi.id,
               'menu_item_id', oi.menu_item_id,
               'name', m.name,
               'category', m.category,
               'price', COALESCE(oi.unit_price, m.price),
               'quantity', oi.quantity,
               'notes', oi.notes
             )
             ORDER BY oi.id ASC
           ) FILTER (WHERE oi.id IS NOT NULL),
           '[]'::json
         ) AS items
       FROM order_tickets t
       JOIN orders o ON o.id = t.order_id
       LEFT JOIN order_items oi ON oi.ticket_id = t.id
       LEFT JOIN menu_items m ON m.id = oi.menu_item_id
       ${whereClause}
       GROUP BY t.id, o.id
       ORDER BY t.created_at DESC, t.id DESC`,
      params
    );

    return res.json(result.rows);
  } catch (err) {
    return next(err);
  }
});

/**
 * PATCH /api/tickets/:id/status
 * Mengubah status tiket satu langkah maju: Pending -> Cooking -> Ready to Serve.
 */
router.patch('/:id/status', async (req, res, next) => {
  const ticketId = Number(req.params.id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return res.status(400).json({ error: 'ID tiket tidak valid.' });
  }

  const targetStatus =
    typeof req.body?.status === 'string' ? req.body.status.trim() : '';

  if (!VALID_STATUSES.includes(targetStatus)) {
    return res.status(400).json({
      error: "Status tidak valid. Gunakan 'Pending', 'Cooking', atau 'Ready to Serve'.",
    });
  }

  try {
    const existingRes = await pool.query(
      'SELECT id, status, station FROM order_tickets WHERE id = $1',
      [ticketId]
    );

    if (existingRes.rows.length === 0) {
      return res.status(404).json({ error: 'Tiket tidak ditemukan.' });
    }

    const currentStatus = existingRes.rows[0].status;
    const ticketStation = existingRes.rows[0].station;

    if (req.user?.role === 'kitchen' && ticketStation !== 'kitchen') {
      return res.status(403).json({ error: 'Staf Kitchen hanya dapat mengubah tiket stasiun Kitchen.' });
    }
    if (req.user?.role === 'kasir' && ticketStation !== 'bar') {
      return res.status(403).json({ error: 'Kasir hanya dapat mengubah tiket stasiun Bar.' });
    }

    const allowedNext = NEXT_STATUS[currentStatus];

    if (!allowedNext) {
      return res.status(400).json({
        error: `Tiket sudah berstatus '${currentStatus}' dan tidak dapat diubah lagi.`,
      });
    }

    if (targetStatus !== allowedNext) {
      return res.status(400).json({
        error: `Transisi status tidak valid: dari '${currentStatus}' hanya boleh maju ke '${allowedNext}'.`,
      });
    }

    // Atomic: hanya update jika status belum diubah oleh perangkat lain sejak dibaca
    const updateRes = await pool.query(
      'UPDATE order_tickets SET status = $1 WHERE id = $2 AND status = $3 RETURNING id',
      [targetStatus, ticketId, currentStatus]
    );
    if (updateRes.rowCount === 0) {
      return res.status(409).json({
        error: 'Status tiket sudah diubah dari perangkat lain. Muat ulang daftar tiket.',
      });
    }

    const updatedTicket = await getTicketById(ticketId);

    const io = req.app.get('io');
    if (io && updatedTicket) {
      io.to('waiter')
        .to(updatedTicket.station)
        .to('dashboard')
        .emit('ticket:updated', updatedTicket);
    }

    return res.json(updatedTicket);
  } catch (err) {
    return next(err);
  }
});

/**
 * PATCH /api/tickets/serve-all
 * Menandai semua tiket Ready to Serve sebagai sudah diantar (sinkron antar perangkat).
 */
router.patch('/serve-all', requireRoles('kasir', 'manager'), async (req, res, next) => {
  try {
    await pool.query(
      `UPDATE order_tickets
       SET served_at = NOW()
       WHERE status = 'Ready to Serve' AND served_at IS NULL`
    );
    const io = req.app.get('io');
    if (io) {
      io.to('waiter').to('kitchen').to('bar').to('dashboard').emit('order:updated', { served_all: true });
    }
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

/**
 * PATCH /api/tickets/:id/serve
 * Menandai satu tiket Ready to Serve sebagai sudah diantar (sinkron antar perangkat).
 */
router.patch('/:id/serve', requireRoles('kasir', 'manager'), async (req, res, next) => {
  const ticketId = Number(req.params.id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return res.status(400).json({ error: 'ID tiket tidak valid.' });
  }

  try {
    const result = await pool.query(
      `UPDATE order_tickets
       SET served_at = NOW()
       WHERE id = $1
       RETURNING id`,
      [ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Tiket tidak ditemukan.' });
    }

    const updatedTicket = await getTicketById(ticketId);
    const io = req.app.get('io');
    if (io && updatedTicket) {
      io.to('waiter')
        .to(updatedTicket.station)
        .to('dashboard')
        .emit('ticket:updated', updatedTicket);
    }

    return res.json(updatedTicket);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
