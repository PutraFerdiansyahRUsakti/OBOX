const express = require('express');
const pool = require('../db');
const { requireRoles } = require('../middleware/auth');
const { computeBestCampaignDiscount, getActiveCampaignMapByMenuId } = require('../utils/discount');
const { getActiveQueueCount, getAiServiceUrl, getJakartaHour, requestPrepTimePrediction } = require('../utils/aiClient');

const router = express.Router();

const VALID_DISCOUNT_TYPES = ['none', 'percent', 'nominal'];

const PACKAGE_DRINK_OPTIONS = {
  'Es Teh Manis': { menuName: 'Teh Manis/Tawar (Ice)', label: 'Es Teh Manis' },
  'Teh Manis': { menuName: 'Teh Manis/Tawar (Hot)', label: 'Teh Manis (Hangat)' },
  'Es Teh Tawar': { menuName: 'Teh Manis/Tawar (Ice)', label: 'Es Teh Tawar' },
  'Teh Tawar': { menuName: 'Teh Manis/Tawar (Hot)', label: 'Teh Tawar (Hangat)' },
};

const FIXED_PACKAGE_FOOD = {
  'OBOX 1': 'Nasi Chicken Katsu',
  'Sambal 1': 'Nasi Ayam Geprek',
  'Sambal 2': 'Nasi Ayam Bakar',
  BBC: 'Black Burger Chicken',
  BBB: 'Black Burger Beef',
};

const OBOX_2_CHOICES = new Set([
  'Nasi Goreng Telur',
  'Nasi Goreng Hijau',
  'Nasi Goreng Ayam',
]);

const SINGLE_PAYMENT_METHODS = ['qris', 'debit', 'cash', 'gopay', 'shopeepay'];
const VALID_PAYMENT_METHODS = [...SINGLE_PAYMENT_METHODS, 'mixed'];

/**
 * Validasi payload pembuatan pesanan baru.
 * Mengembalikan string pesan error (bahasa Indonesia) jika tidak valid, atau null jika valid.
 */
function validateCreateOrder(body) {
  if (!body || typeof body !== 'object') {
    return 'Data pesanan tidak valid.';
  }

  const existingOrderId =
    body.order_id !== undefined && body.order_id !== null
      ? Number(body.order_id)
      : null;

  if (existingOrderId !== null && (!Number.isInteger(existingOrderId) || existingOrderId <= 0)) {
    return 'order_id tidak valid.';
  }

  if (!existingOrderId) {
    const tableNumber =
      body.table_number !== undefined && body.table_number !== null
        ? String(body.table_number).trim()
        : '';

    if (!tableNumber) {
      return 'Nomor meja wajib diisi.';
    }
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return 'Pesanan harus berisi minimal 1 item menu.';
  }

  for (let i = 0; i < body.items.length; i++) {
    const item = body.items[i];
    if (!item || typeof item !== 'object') {
      return `Format item ke-${i + 1} tidak valid.`;
    }

    const menuItemId = Number(item.menu_item_id);
    if (!Number.isInteger(menuItemId) || menuItemId <= 0) {
      return `menu_item_id pada item ke-${i + 1} tidak valid.`;
    }

    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return `Jumlah (quantity) pada item ke-${i + 1} harus lebih dari 0.`;
    }
  }

  return null;
}

/**
 * POST /api/orders
 * Membuat pesanan baru dan otomatis memecahnya menjadi tiket per stasiun ('kitchen' / 'bar')
 * dalam satu transaksi database.
 */
router.post('/', requireRoles('kasir', 'manager'), async (req, res, next) => {
  const validationError = validateCreateOrder(req.body);
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }

  const existingOrderId =
    req.body.order_id !== undefined && req.body.order_id !== null
      ? Number(req.body.order_id)
      : null;
  const tableNumber = req.body.table_number ? String(req.body.table_number).trim() : '';
  const customerName = req.body.customer_name
    ? String(req.body.customer_name).trim()
    : null;
  const items = req.body.items.map((item) => ({
    menu_item_id: Number(item.menu_item_id),
    selected_menu_item_id:
      item.selected_menu_item_id !== undefined && item.selected_menu_item_id !== null
        ? Number(item.selected_menu_item_id)
        : null,
    selected_drink:
      typeof item.selected_drink === 'string' && item.selected_drink.trim()
        ? item.selected_drink.trim()
        : 'Es Teh Manis',
    quantity: Number(item.quantity),
    notes:
      typeof item.notes === 'string' && item.notes.trim()
        ? item.notes.trim().slice(0, 250)
        : null,
  }));

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    return next(err);
  }

  try {
    await pool.ensureDiscountSchema();
    await client.query('BEGIN');

    // Ambil data menu termasuk station ('kitchen' | 'bar') dan info diskon periode
    const uniqueMenuIds = [
      ...new Set(
        items
          .flatMap((i) => [i.menu_item_id, i.selected_menu_item_id])
          .filter((id) => Number.isInteger(id) && id > 0)
      ),
    ];
    const menuCheck = await client.query(
      'SELECT id, name, category, price, station FROM menu_items WHERE id = ANY($1::int[])',
      [uniqueMenuIds]
    );

    const foundMenuMap = new Map(menuCheck.rows.map((row) => [row.id, row]));
    const missingIds = uniqueMenuIds.filter((id) => !foundMenuMap.has(id));

    if (missingIds.length > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `Menu dengan ID ${missingIds.join(', ')} tidak ditemukan.`,
      });
    }

    // Jika ada Menu Paket, siapkan komponen makanan & varian Teh untuk dipecah ke Kitchen & Bar
    const hasPackage = items.some((i) => foundMenuMap.get(i.menu_item_id)?.category === 'Menu Paket');
    let componentByName = new Map();
    if (hasPackage) {
      const compRes = await client.query(
        `SELECT id, name, category, price, station
         FROM menu_items
         WHERE name = ANY($1::text[])`,
        [['Teh Manis/Tawar (Ice)', 'Teh Manis/Tawar (Hot)', ...Object.values(FIXED_PACKAGE_FOOD)]]
      );
      componentByName = new Map(compRes.rows.map((r) => [r.name, r]));
    }

    // Ekspansi item (menu biasa tetap 1 baris; Menu Paket dipecah ke komponen Kitchen + Bar)
    const now = new Date();
    const activeCampaignMap = await getActiveCampaignMapByMenuId(client, uniqueMenuIds, now);
    const expandedItems = [];
    for (const item of items) {
      const menuInfo = foundMenuMap.get(item.menu_item_id);
      if (menuInfo.category !== 'Menu Paket') {
        const disc = computeBestCampaignDiscount(menuInfo.price, activeCampaignMap.get(menuInfo.id));
        expandedItems.push({
          menu_item_id: item.menu_item_id,
          quantity: item.quantity,
          unit_price: disc.discount_active ? disc.effective_price : null,
          original_price: disc.discount_active ? menuInfo.price : null,
          promo_name: disc.discount_active ? disc.promo_name : null,
          notes: item.notes,
          menuInfo,
        });
        continue;
      }

      const drinkSpec = PACKAGE_DRINK_OPTIONS[item.selected_drink];
      if (!drinkSpec) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: "Pilihan minuman paket tidak valid. Pilih 'Es Teh Manis', 'Teh Manis', 'Es Teh Tawar', atau 'Teh Tawar'.",
        });
      }

      const drinkInfo = componentByName.get(drinkSpec.menuName);
      if (!drinkInfo) {
        await client.query('ROLLBACK');
        return res.status(500).json({
          error: `Komponen minuman '${drinkSpec.menuName}' belum ada di database.`,
        });
      }

      let foodInfo = null;
      if (FIXED_PACKAGE_FOOD[menuInfo.name]) {
        foodInfo = componentByName.get(FIXED_PACKAGE_FOOD[menuInfo.name]);
      } else if (menuInfo.name === 'OBOX 2') {
        const chosen = item.selected_menu_item_id ? foundMenuMap.get(item.selected_menu_item_id) : null;
        if (!chosen || !OBOX_2_CHOICES.has(chosen.name)) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: 'Pilih varian Nasi Goreng (Telur, Hijau, atau Ayam) untuk paket OBOX 2.',
          });
        }
        foodInfo = chosen;
      } else if (menuInfo.name === 'OBOX 3') {
        const chosen = item.selected_menu_item_id ? foundMenuMap.get(item.selected_menu_item_id) : null;
        if (!chosen || chosen.category !== 'Camilan' || chosen.price !== 15000) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: 'Pilih varian Camilan harga Rp 15.000 untuk paket OBOX 3.',
          });
        }
        foodInfo = chosen;
      }

      if (!foodInfo) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Komponen makanan untuk paket '${menuInfo.name}' tidak ditemukan.`,
        });
      }

      const pkgTag = `Paket ${menuInfo.name}`;
      const foodNote = item.notes ? `${pkgTag} - ${item.notes}` : pkgTag;

      // Menu Paket tidak mengikuti promo/kampanye diskon, selalu memakai harga paket resmi
      expandedItems.push({
        menu_item_id: foodInfo.id,
        quantity: item.quantity,
        unit_price: menuInfo.price,
        original_price: null,
        promo_name: null,
        notes: foodNote,
        menuInfo: foodInfo,
      });
      expandedItems.push({
        menu_item_id: drinkInfo.id,
        quantity: item.quantity,
        unit_price: 0,
        original_price: null,
        promo_name: null,
        notes: `${pkgTag} - ${drinkSpec.label}`,
        menuInfo: drinkInfo,
      });
    }

    let createdOrder;

    if (existingOrderId) {
      const existingOrderRes = await client.query(
        `SELECT id, daily_number, table_number, customer_name, tab_status, closed_at, estimated_minutes, created_at
         FROM orders WHERE id = $1 FOR UPDATE`,
        [existingOrderId]
      );
      if (existingOrderRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Tab pesanan tidak ditemukan.' });
      }
      if (existingOrderRes.rows[0].tab_status !== 'open') {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'Tab pesanan sudah ditutup (Closed). Buka kembali tab jika ingin menambah item.',
        });
      }
      createdOrder = existingOrderRes.rows[0];
    } else {
      // 1. Hitung nomor urut harian (reset ke 1 setiap ganti hari operasional, sesuai jam tutup buku).
      // Advisory lock mencegah 2 pesanan bersamaan mendapat nomor yang sama.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('orders_daily_number'))");
      const dailyRes = await client.query(
        `SELECT COALESCE(MAX(daily_number), 0) + 1 AS next_num
         FROM orders
         WHERE business_date(created_at) = business_date(NOW())`
      );
      const dailyNumber = dailyRes.rows[0].next_num;

      // 2. Hitung estimasi waktu AI (gunakan nilai dari payload bila sudah dihitung, atau panggil AI service)
      let estimatedMinutes = null;
      const rawEst = Number(req.body?.estimated_minutes);
      if (Number.isInteger(rawEst) && rawEst >= 1 && rawEst <= 180) {
        estimatedMinutes = rawEst;
      } else if (getAiServiceUrl()) {
        try {
          const aiItems = expandedItems
            .filter((entry) => entry.menuInfo?.name)
            .map((entry) => ({ nama_menu: entry.menuInfo.name, qty: entry.quantity }));
          if (aiItems.length > 0) {
            const currentQueue = await getActiveQueueCount(client);
            const aiRes = await requestPrepTimePrediction({
              items: aiItems,
              orderHour: getJakartaHour(),
              currentQueue,
              timeoutMs: 3500,
            });
            const pred = Math.max(1, Math.round(Number(aiRes.estimated_minutes)));
            if (Number.isInteger(pred) && pred >= 1 && pred <= 180) {
              estimatedMinutes = pred;
            }
          }
        } catch {
          // Non-blocking: order tetap dibuat meski AI service sedang offline
        }
      }

      // 3. Simpan order induk (default tab_status = 'open')
      const orderResult = await client.query(
        `INSERT INTO orders (daily_number, table_number, customer_name, estimated_minutes)
         VALUES ($1, $2, $3, $4)
         RETURNING id, daily_number, table_number, customer_name, tab_status, closed_at, estimated_minutes, created_at`,
        [dailyNumber, tableNumber, customerName, estimatedMinutes]
      );
      createdOrder = orderResult.rows[0];
    }

    // 2. Kelompokkan item (hasil ekspansi paket) berdasarkan station ('kitchen' atau 'bar')
    const itemsByStation = new Map();
    for (const entry of expandedItems) {
      const station = entry.menuInfo.station;
      if (!itemsByStation.has(station)) {
        itemsByStation.set(station, []);
      }
      itemsByStation.get(station).push(entry);
    }

    // 3. Buat tiket per stasiun dan simpan order_items yang terhubung ke tiket tersebut
    const createdTickets = [];
    for (const [station, stationItems] of itemsByStation.entries()) {
      const ticketResult = await client.query(
        `INSERT INTO order_tickets (order_id, station)
         VALUES ($1, $2)
         RETURNING id, order_id, station, status, created_at`,
        [createdOrder.id, station]
      );
      const createdTicket = ticketResult.rows[0];

      const insertedItems = [];
      for (const entry of stationItems) {
        const itemResult = await client.query(
          `INSERT INTO order_items (order_id, ticket_id, menu_item_id, quantity, unit_price, original_price, promo_name, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, menu_item_id, quantity, unit_price, original_price, promo_name, notes`,
          [
            createdOrder.id,
            createdTicket.id,
            entry.menu_item_id,
            entry.quantity,
            entry.unit_price,
            entry.original_price || null,
            entry.promo_name || null,
            entry.notes,
          ]
        );
        insertedItems.push({
          ...itemResult.rows[0],
          price: entry.unit_price !== null ? entry.unit_price : entry.menuInfo.price,
          name: entry.menuInfo.name,
          category: entry.menuInfo.category,
          station: entry.menuInfo.station,
        });
      }

      createdTickets.push({
        ...createdTicket,
        daily_number: createdOrder.daily_number,
        table_number: createdOrder.table_number,
        customer_name: createdOrder.customer_name,
        estimated_minutes: createdOrder.estimated_minutes,
        items: insertedItems,
      });
    }

    await client.query('COMMIT');

    const payload = {
      ...createdOrder,
      tickets: createdTickets,
    };

    const io = req.app.get('io');
    if (io) {
      for (const ticket of createdTickets) {
        io.to(ticket.station).to('dashboard').emit('ticket:new', ticket);
      }
      io.to('waiter').to('dashboard').emit(existingOrderId ? 'order:updated' : 'order:new', payload);
    }

    return res.status(201).json(payload);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

/**
 * GET /api/orders/stats
 * Ringkasan rekap penghasilan kotor (Closed Tab) & tagihan berjalan (Open Tab) + top 5 menu bulan ini.
 * Closed Tab dihitung berdasarkan waktu ditutup (closed_at) pada hari operasional,
 * yaitu memperhitungkan jam tutup buku di app_settings.
 */
router.get('/stats', requireRoles('manager'), async (req, res, next) => {
  try {
    await pool.ensureDiscountSchema();
    const summaryRes = await pool.query(
      `WITH today AS (SELECT business_date(NOW()) AS d),
       order_totals AS (
         SELECT
           o.id,
           o.tab_status,
           o.created_at,
           o.closed_at,
           COALESCE(o.discount_amount, 0)::bigint AS discount_amount,
           COALESCE(SUM(oi.quantity * COALESCE(oi.unit_price, m.price)), 0)::bigint AS subtotal
         FROM orders o
         LEFT JOIN order_items oi ON oi.order_id = o.id
         LEFT JOIN menu_items m ON m.id = oi.menu_item_id
         GROUP BY o.id
       )
       SELECT
         COUNT(CASE
           WHEN ot.tab_status = 'closed'
            AND business_date(COALESCE(ot.closed_at, ot.created_at)) = today.d
           THEN 1 END)::int AS orders_today,
         COUNT(CASE
           WHEN ot.tab_status = 'closed'
            AND date_trunc('month', business_date(COALESCE(ot.closed_at, ot.created_at))) = date_trunc('month', today.d)
           THEN 1 END)::int AS orders_month,
         COALESCE(SUM(CASE
           WHEN ot.tab_status = 'closed'
            AND business_date(COALESCE(ot.closed_at, ot.created_at)) = today.d
           THEN GREATEST(0, ot.subtotal - ot.discount_amount) ELSE 0 END), 0)::bigint AS gross_revenue_today,
         COALESCE(SUM(CASE
           WHEN ot.tab_status = 'closed'
            AND date_trunc('month', business_date(COALESCE(ot.closed_at, ot.created_at))) = date_trunc('month', today.d)
           THEN GREATEST(0, ot.subtotal - ot.discount_amount) ELSE 0 END), 0)::bigint AS gross_revenue_month,
         COUNT(CASE WHEN ot.tab_status = 'open' THEN 1 END)::int AS open_tabs_count,
         COALESCE(SUM(CASE
           WHEN ot.tab_status = 'open'
           THEN ot.subtotal ELSE 0 END), 0)::bigint AS open_tabs_revenue
       FROM order_totals ot
       CROSS JOIN today`
    );

    const topMenuRes = await pool.query(
      `SELECT
         m.id AS menu_item_id,
         m.name,
         m.category,
         m.station,
         SUM(oi.quantity)::int AS total_qty,
         SUM(oi.quantity * COALESCE(oi.unit_price, m.price))::bigint AS total_revenue
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN menu_items m ON m.id = oi.menu_item_id
       WHERE o.tab_status = 'closed'
         AND date_trunc('month', business_date(COALESCE(o.closed_at, o.created_at))) = date_trunc('month', business_date(NOW()))
       GROUP BY m.id
       ORDER BY total_qty DESC, total_revenue DESC
       LIMIT 5`
    );

    const paymentBreakdownRes = await pool.query(
      `WITH today AS (SELECT business_date(NOW()) AS d),
       closed_orders AS (
         SELECT
           o.id,
           o.payment_breakdown,
           business_date(COALESCE(o.closed_at, o.created_at)) = today.d AS is_today,
           GREATEST(0, COALESCE((
             SELECT SUM(oi2.quantity * COALESCE(oi2.unit_price, m2.price))::bigint
             FROM order_items oi2
             JOIN menu_items m2 ON m2.id = oi2.menu_item_id
             WHERE oi2.order_id = o.id
           ), 0) - COALESCE(o.discount_amount, 0)) AS order_total
         FROM orders o
         CROSS JOIN today
         WHERE o.tab_status = 'closed'
           AND date_trunc('month', business_date(COALESCE(o.closed_at, o.created_at))) = date_trunc('month', today.d)
       ),
       entries AS (
         SELECT
           co.is_today,
           elem->>'method' AS method,
           (elem->>'amount')::bigint AS amount
         FROM closed_orders co,
         LATERAL jsonb_array_elements(co.payment_breakdown) AS elem
         WHERE co.payment_breakdown IS NOT NULL AND jsonb_typeof(co.payment_breakdown) = 'array'
         UNION ALL
         SELECT
           co.is_today,
           'unspecified' AS method,
           co.order_total AS amount
         FROM closed_orders co
         WHERE co.payment_breakdown IS NULL
       )
       SELECT
         method,
         COALESCE(SUM(CASE WHEN is_today THEN amount ELSE 0 END), 0)::bigint AS total_today,
         COALESCE(SUM(amount), 0)::bigint AS total_month
       FROM entries
       GROUP BY method`
    );

    const paymentSummaryToday = { qris: 0, debit: 0, cash: 0, gopay: 0, shopeepay: 0, unspecified: 0 };
    const paymentSummaryMonth = { qris: 0, debit: 0, cash: 0, gopay: 0, shopeepay: 0, unspecified: 0 };
    for (const r of paymentBreakdownRes.rows) {
      if (Object.prototype.hasOwnProperty.call(paymentSummaryToday, r.method)) {
        paymentSummaryToday[r.method] = Number(r.total_today);
        paymentSummaryMonth[r.method] = Number(r.total_month);
      }
    }

    const row = summaryRes.rows[0];
    return res.json({
      orders_today: row.orders_today,
      orders_month: row.orders_month,
      gross_revenue_today: Number(row.gross_revenue_today),
      gross_revenue_month: Number(row.gross_revenue_month),
      open_tabs_count: row.open_tabs_count,
      open_tabs_revenue: Number(row.open_tabs_revenue),
      payment_summary_today: paymentSummaryToday,
      payment_summary_month: paymentSummaryMonth,
      top_menu_month: topMenuRes.rows.map((r) => ({
        ...r,
        total_revenue: Number(r.total_revenue),
      })),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * PATCH /api/orders/:id/tab
 * Mengubah status tab pesanan antara 'open', 'closed', dan 'cancelled'.
 * Saat 'closed', wajib menyertakan payment_method ('qris'|'debit'|'cash'|'gopay'|'shopeepay'|'mixed')
 * dan (untuk 'mixed') payment_breakdown: [{ method, amount }, ...] yang jumlahnya sama dengan total tagihan.
 */
router.patch('/:id/tab', requireRoles('kasir', 'manager'), async (req, res, next) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return res.status(400).json({ error: 'ID pesanan tidak valid.' });
  }

  const tabStatus = typeof req.body?.tab_status === 'string' ? req.body.tab_status.trim() : '';
  if (!['open', 'closed', 'cancelled'].includes(tabStatus)) {
    return res.status(400).json({ error: "tab_status harus 'open', 'closed', atau 'cancelled'." });
  }

  try {
    await pool.ensureDiscountSchema();
    let paymentMethod = null;
    let paymentBreakdown = null;
    let discountType = 'none';
    let discountValue = 0;
    let discountAmount = 0;

    if (tabStatus === 'closed') {
      const totalRes = await pool.query(
        `SELECT
           o.id,
           COALESCE((
             SELECT SUM(oi.quantity * COALESCE(oi.unit_price, m.price))::bigint
             FROM order_items oi
             JOIN menu_items m ON m.id = oi.menu_item_id
             WHERE oi.order_id = o.id
           ), 0) AS total_price
         FROM orders o
         WHERE o.id = $1`,
        [orderId]
      );

      if (totalRes.rows.length === 0) {
        return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
      }

      const subtotal = Number(totalRes.rows[0].total_price);

      const rawDiscountType = typeof req.body?.discount_type === 'string'
        ? req.body.discount_type.trim().toLowerCase()
        : 'none';
      if (!VALID_DISCOUNT_TYPES.includes(rawDiscountType)) {
        return res.status(400).json({ error: "discount_type harus 'none', 'percent', atau 'nominal'." });
      }

      discountType = rawDiscountType;
      if (discountType !== 'none') {
        const parsedDiscVal = Number(req.body?.discount_value);
        if (!Number.isFinite(parsedDiscVal) || !Number.isInteger(parsedDiscVal) || parsedDiscVal <= 0) {
          return res.status(400).json({ error: 'Nilai diskon harus bilangan bulat lebih dari 0.' });
        }
        if (discountType === 'percent') {
          if (parsedDiscVal > 100) {
            return res.status(400).json({ error: 'Diskon persen maksimal 100%.' });
          }
          discountValue = parsedDiscVal;
          discountAmount = Math.round((subtotal * parsedDiscVal) / 100);
        } else {
          discountValue = parsedDiscVal;
          discountAmount = Math.min(subtotal, parsedDiscVal);
        }
      }

      const orderTotal = Math.max(0, subtotal - discountAmount);
      const rawMethod = typeof req.body?.payment_method === 'string'
        ? req.body.payment_method.trim().toLowerCase()
        : '';

      if (!VALID_PAYMENT_METHODS.includes(rawMethod)) {
        return res.status(400).json({
          error: 'Pilih metode pembayaran: QRIS, Debit, Cash, GoPay, ShopeePay, atau Mixed.',
        });
      }

      if (rawMethod === 'mixed') {
        const rawList = Array.isArray(req.body?.payment_breakdown) ? req.body.payment_breakdown : [];
        const merged = new Map();

        for (const entry of rawList) {
          const m = typeof entry?.method === 'string' ? entry.method.trim().toLowerCase() : '';
          const amt = Number(entry?.amount);
          if (!SINGLE_PAYMENT_METHODS.includes(m)) {
            return res.status(400).json({ error: `Metode pembayaran '${m || '-'}' tidak valid untuk Mixed.` });
          }
          if (!Number.isFinite(amt) || !Number.isInteger(amt) || amt < 0) {
            return res.status(400).json({ error: 'Nominal setiap metode pembayaran harus bilangan bulat >= 0.' });
          }
          if (amt > 0) {
            merged.set(m, (merged.get(m) || 0) + amt);
          }
        }

        const normalized = Array.from(merged.entries()).map(([method, amount]) => ({ method, amount }));
        if (normalized.length < 2) {
          return res.status(400).json({
            error: 'Pembayaran Mixed harus mengisi minimal 2 metode pembayaran dengan nominal lebih dari 0.',
          });
        }

        const sumAmount = normalized.reduce((acc, item) => acc + item.amount, 0);
        if (sumAmount !== orderTotal) {
          return res.status(400).json({
            error: `Total rincian Mixed (${sumAmount.toLocaleString('id-ID')}) harus sama dengan total tagihan (${orderTotal.toLocaleString('id-ID')}).`,
          });
        }

        paymentMethod = 'mixed';
        paymentBreakdown = normalized;
      } else {
        paymentMethod = rawMethod;
        paymentBreakdown = [{ method: rawMethod, amount: orderTotal }];
      }
    }

    const updatedRes = await pool.query(
      `UPDATE orders
       SET tab_status = $1::varchar,
           closed_at = CASE WHEN $1::text IN ('closed', 'cancelled') THEN NOW() ELSE NULL END,
           payment_method = $2::varchar,
           payment_breakdown = $3::jsonb,
           discount_type = $4::varchar,
           discount_value = $5::integer,
           discount_amount = $6::integer
       WHERE id = $7
       RETURNING id, daily_number, table_number, customer_name, tab_status, closed_at,
                 payment_method, payment_breakdown, discount_type, discount_value, discount_amount,
                 estimated_minutes, created_at`,
      [
        tabStatus,
        paymentMethod,
        paymentBreakdown ? JSON.stringify(paymentBreakdown) : null,
        discountType,
        discountValue,
        discountAmount,
        orderId,
      ]
    );

    if (updatedRes.rows.length === 0) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    }

    const updatedOrder = updatedRes.rows[0];
    const io = req.app.get('io');
    if (io) {
      io.to('waiter').to('kitchen').to('bar').to('dashboard').emit('order:tab_updated', updatedOrder);
    }

    return res.json(updatedOrder);
  } catch (err) {
    return next(err);
  }
});

/**
 * DELETE /api/orders/:orderId/items/:itemId
 * Membatalkan 1 item (atau mengurangi quantity sesuai ?qty=N) pada Open Tab.
 * Jika item terakhir pada tiket terhapus, tiket ikut dihapus.
 * Jika seluruh item pada tab habis, tab otomatis berstatus 'cancelled'.
 */
router.delete('/:orderId/items/:itemId', requireRoles('kasir', 'manager'), async (req, res, next) => {
  const orderId = Number(req.params.orderId);
  const itemId = Number(req.params.itemId);
  if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(itemId) || itemId <= 0) {
    return res.status(400).json({ error: 'ID pesanan atau item tidak valid.' });
  }

  const rawQty = req.query.qty !== undefined ? Number(req.query.qty) : 1;
  if (!Number.isInteger(rawQty) || rawQty <= 0) {
    return res.status(400).json({ error: 'Jumlah pembatalan harus bilangan bulat positif.' });
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    return next(err);
  }

  try {
    await client.query('BEGIN');

    const itemRes = await client.query(
      `SELECT oi.id, oi.order_id, oi.ticket_id, oi.quantity, o.tab_status, m.name AS item_name, t.station
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN order_tickets t ON t.id = oi.ticket_id
       JOIN menu_items m ON m.id = oi.menu_item_id
       WHERE oi.id = $1 AND oi.order_id = $2
       FOR UPDATE OF oi`,
      [itemId, orderId]
    );

    if (itemRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Item pesanan tidak ditemukan.' });
    }

    const item = itemRes.rows[0];
    if (item.tab_status !== 'open') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Hanya item pada Open Tab yang dapat dibatalkan.' });
    }

    let remainingQuantity = 0;
    let deletedItem = false;
    if (rawQty >= item.quantity) {
      await client.query('DELETE FROM order_items WHERE id = $1', [item.id]);
      deletedItem = true;
    } else {
      remainingQuantity = item.quantity - rawQty;
      await client.query('UPDATE order_items SET quantity = $1 WHERE id = $2', [remainingQuantity, item.id]);
    }

    const ticketCountRes = await client.query(
      'SELECT COUNT(*)::int AS cnt FROM order_items WHERE ticket_id = $1',
      [item.ticket_id]
    );
    let ticketDeleted = false;
    if (ticketCountRes.rows[0].cnt === 0) {
      await client.query('DELETE FROM order_tickets WHERE id = $1', [item.ticket_id]);
      ticketDeleted = true;
    }

    const orderCountRes = await client.query(
      'SELECT COUNT(*)::int AS cnt FROM order_items WHERE order_id = $1',
      [orderId]
    );
    let orderCancelled = false;
    if (orderCountRes.rows[0].cnt === 0) {
      await client.query(
        `UPDATE orders
         SET tab_status = 'cancelled',
             closed_at = NOW()
         WHERE id = $1`,
        [orderId]
      );
      orderCancelled = true;
    }

    await client.query('COMMIT');

    const io = req.app.get('io');
    if (io) {
      io.to('waiter').to(item.station).to('dashboard').emit('order:updated', { id: orderId });
      if (orderCancelled) {
        io.to('waiter').to('kitchen').to('bar').to('dashboard').emit('order:tab_updated', {
          id: orderId,
          tab_status: 'cancelled',
        });
      }
    }

    return res.json({
      order_id: orderId,
      item_id: itemId,
      item_name: item.item_name,
      deleted_item: deletedItem,
      remaining_quantity: remainingQuantity,
      ticket_deleted: ticketDeleted,
      order_cancelled: orderCancelled,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

/**
 * GET /api/orders
 * Mengambil seluruh pesanan beserta tiket dan item-nya, diurutkan terbaru di atas (created_at DESC).
 * Hanya Open Tab + pesanan yang dibuat/ditutup pada hari operasional ini (lihat jam tutup buku).
 * Mendukung filter opsional ?tab_status=open|closed|cancelled.
 */
router.get('/', requireRoles('kasir', 'manager'), async (req, res, next) => {
  try {
    await pool.ensureDiscountSchema();
    const { tab_status: tabStatus } = req.query;
    if (tabStatus !== undefined && !['open', 'closed', 'cancelled'].includes(tabStatus)) {
      return res.status(400).json({ error: "Parameter tab_status harus 'open', 'closed', atau 'cancelled'." });
    }

    // Batasi ke Open Tab + pesanan yang dibuat/ditutup pada hari operasional ini agar
    // payload polling tidak terus membesar. Rekap lengkap tetap dihitung di /stats.
    const params = [];
    const conditions = [
      `(o.tab_status = 'open'
        OR business_date(COALESCE(o.closed_at, o.created_at)) = business_date(NOW()))`,
    ];
    if (tabStatus) {
      params.push(tabStatus);
      conditions.push(`o.tab_status = $${params.length}`);
    }
    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const result = await pool.query(
      `SELECT
         o.id,
         o.daily_number,
         o.table_number,
         o.customer_name,
         o.tab_status,
         o.closed_at,
         o.payment_method,
         o.payment_breakdown,
         COALESCE(o.discount_type, 'none') AS discount_type,
         COALESCE(o.discount_value, 0) AS discount_value,
         COALESCE(o.discount_amount, 0) AS discount_amount,
         o.estimated_minutes,
         o.created_at,
         COALESCE((
           SELECT SUM(oi2.quantity * COALESCE(oi2.unit_price, m2.price))::bigint
           FROM order_items oi2
           JOIN menu_items m2 ON m2.id = oi2.menu_item_id
           WHERE oi2.order_id = o.id
         ), 0) AS subtotal,
         GREATEST(0, COALESCE((
           SELECT SUM(oi2.quantity * COALESCE(oi2.unit_price, m2.price))::bigint
           FROM order_items oi2
           JOIN menu_items m2 ON m2.id = oi2.menu_item_id
           WHERE oi2.order_id = o.id
         ), 0) - COALESCE(o.discount_amount, 0)) AS total_price,
         COALESCE(
           json_agg(
             json_build_object(
               'id', t.id,
               'station', t.station,
               'status', t.status,
               'served_at', t.served_at,
               'created_at', t.created_at,
               'items', COALESCE(t_items.items, '[]'::json)
             )
             ORDER BY t.id ASC
           ) FILTER (WHERE t.id IS NOT NULL),
           '[]'::json
         ) AS tickets
       FROM orders o
       LEFT JOIN order_tickets t ON t.order_id = o.id
       LEFT JOIN LATERAL (
         SELECT json_agg(
           json_build_object(
             'id', oi.id,
             'menu_item_id', oi.menu_item_id,
             'name', m.name,
             'category', m.category,
             'price', COALESCE(oi.unit_price, m.price),
             'original_price', oi.original_price,
             'promo_name', oi.promo_name,
             'station', m.station,
             'quantity', oi.quantity,
             'notes', oi.notes
           )
           ORDER BY oi.id ASC
         ) AS items
         FROM order_items oi
         JOIN menu_items m ON m.id = oi.menu_item_id
         WHERE oi.ticket_id = t.id
       ) t_items ON true
       ${whereClause}
       GROUP BY o.id
       ORDER BY o.created_at DESC, o.id DESC`,
      params
    );

    return res.json(
      result.rows.map((r) => ({
        ...r,
        subtotal: Number(r.subtotal),
        discount_value: Number(r.discount_value || 0),
        discount_amount: Number(r.discount_amount || 0),
        total_price: Number(r.total_price),
      }))
    );
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
