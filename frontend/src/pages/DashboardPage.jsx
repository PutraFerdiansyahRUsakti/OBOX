import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  PAYMENT_METHODS,
  fetchMenu,
  fetchOrders,
  fetchOrderStats,
  fetchSettings,
  formatPaymentSummary,
  formatRupiah,
  formatTableLabel,
  formatTime,
  updateDayCutoff,
  updateMenuDiscount,
  updateMenuPhoto,
} from '../api';
import { createRoomSocket } from '../socket';

function compressImageToDataUrl(file, maxWidth = 360, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const width = Math.round(img.width * scale);
        const height = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Gagal memuat file.'));
    reader.readAsDataURL(file);
  });
}

function formatBusinessDate(isoDate) {
  if (!isoDate) return '-';
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

const STATUS_BADGE = {
  Pending: 'badge-Pending',
  Cooking: 'badge-Cooking',
  'Ready to Serve': 'badge-Ready',
};

function toLocalDatetimeInput(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatShortDate(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function DashboardPage() {
  const [orders, setOrders] = useState([]);
  const [statsData, setStatsData] = useState(null);
  const [menuList, setMenuList] = useState([]);
  const [menuSearch, setMenuSearch] = useState('');
  const [photoUploadingId, setPhotoUploadingId] = useState(null);
  const [photoMessage, setPhotoMessage] = useState('');
  const [discountModal, setDiscountModal] = useState(null); // { item, type, value, start, end, error }
  const [discountSaving, setDiscountSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [settings, setSettings] = useState(null);
  const [cutoffInput, setCutoffInput] = useState('00:00');
  const [cutoffSaving, setCutoffSaving] = useState(false);
  const [cutoffMessage, setCutoffMessage] = useState('');
  const [cutoffError, setCutoffError] = useState('');

  useEffect(() => {
    fetchSettings()
      .then((data) => {
        setSettings(data);
        setCutoffInput(data.day_cutoff);
      })
      .catch((err) => setCutoffError(err.message));
  }, []);

  // Menu (berisi foto base64) cukup dimuat sekali, jangan ikut polling 3 detik.
  useEffect(() => {
    fetchMenu()
      .then(setMenuList)
      .catch((err) => setError(err.message));
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [ordersRes, salesRes] = await Promise.all([
        fetchOrders(),
        fetchOrderStats(),
      ]);
      setOrders(ordersRes);
      setStatsData(salesRes);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();

    const socket = createRoomSocket('dashboard');
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));

    socket.on('order:new', (newOrder) => {
      setOrders((prev) => {
        if (prev.some((o) => o.id === newOrder.id)) return prev;
        return [newOrder, ...prev];
      });
      fetchOrderStats().then(setStatsData).catch(() => {});
    });

    socket.on('order:updated', () => {
      loadAll();
    });

    socket.on('order:tab_updated', () => {
      loadAll();
    });

    socket.on('ticket:updated', (updatedTicket) => {
      setOrders((prev) =>
        prev.map((order) => {
          if (order.id !== updatedTicket.order_id) return order;
          return {
            ...order,
            tickets: (order.tickets || []).map((t) =>
              t.id === updatedTicket.id ? updatedTicket : t
            ),
          };
        })
      );
    });

    const interval = setInterval(() => {
      if (!socket.connected) {
        loadAll();
      }
    }, 3000);

    return () => {
      clearInterval(interval);
      socket.disconnect();
    };
  }, [loadAll]);

  const queueStats = useMemo(() => {
    const activeOrders = orders.filter((o) => o.tab_status !== 'cancelled');
    const openTickets = orders
      .filter((o) => o.tab_status === 'open')
      .flatMap((o) => o.tickets || []);
    return {
      totalOrders: activeOrders.length,
      kitchenActive: openTickets.filter((t) => t.station === 'kitchen' && t.status !== 'Ready to Serve').length,
      barActive: openTickets.filter((t) => t.station === 'bar' && t.status !== 'Ready to Serve').length,
      readyCount: openTickets.filter((t) => t.status === 'Ready to Serve' && !t.served_at).length,
    };
  }, [orders]);

  const filteredMenu = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    if (!q) return menuList.slice(0, 24);
    return menuList.filter(
      (m) => m.name.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
    );
  }, [menuList, menuSearch]);

  async function handleCutoffSubmit(event) {
    event.preventDefault();
    setCutoffSaving(true);
    setCutoffMessage('');
    setCutoffError('');
    try {
      const data = await updateDayCutoff(cutoffInput);
      setSettings(data);
      setCutoffInput(data.day_cutoff);
      setCutoffMessage(`Jam tutup buku disimpan: ${data.day_cutoff} WIB.`);
      loadAll();
    } catch (err) {
      setCutoffError(err.message);
    } finally {
      setCutoffSaving(false);
    }
  }

  async function handlePhotoUpload(menuItem, file) {
    if (!file) return;
    setPhotoUploadingId(menuItem.id);
    setPhotoMessage('');
    setError('');
    try {
      const dataUrl = await compressImageToDataUrl(file);
      const updated = await updateMenuPhoto(menuItem.id, dataUrl);
      setMenuList((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setPhotoMessage(`Foto menu "${updated.name}" berhasil disimpan.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setPhotoUploadingId(null);
    }
  }

  function openDiscountModal(menuItem) {
    setDiscountModal({
      item: menuItem,
      type: menuItem.discount_type && menuItem.discount_type !== 'none' ? menuItem.discount_type : 'none',
      value: menuItem.discount_value > 0 ? String(menuItem.discount_value) : '',
      start: toLocalDatetimeInput(menuItem.discount_start) || toLocalDatetimeInput(new Date().toISOString()),
      end: toLocalDatetimeInput(menuItem.discount_end),
      error: '',
    });
  }

  async function handleSaveDiscount(e) {
    e.preventDefault();
    if (!discountModal) return;
    const { item, type, value, start, end } = discountModal;

    if (type !== 'none') {
      const parsedVal = parseInt(String(value || '').replace(/\D/g, ''), 10) || 0;
      if (parsedVal <= 0) {
        setDiscountModal((prev) => ({ ...prev, error: 'Masukkan nilai diskon lebih dari 0.' }));
        return;
      }
      if (type === 'percent' && parsedVal > 100) {
        setDiscountModal((prev) => ({ ...prev, error: 'Diskon persen maksimal 100%.' }));
        return;
      }
      if (start && end && new Date(end) < new Date(start)) {
        setDiscountModal((prev) => ({ ...prev, error: 'Waktu selesai diskon harus setelah waktu mulai.' }));
        return;
      }
    }

    setDiscountSaving(true);
    setPhotoMessage('');
    setError('');
    try {
      const payload =
        type === 'none'
          ? { discount_type: 'none', discount_value: 0, discount_start: null, discount_end: null }
          : {
              discount_type: type,
              discount_value: parseInt(String(value || '').replace(/\D/g, ''), 10),
              discount_start: start ? new Date(start).toISOString() : null,
              discount_end: end ? new Date(end).toISOString() : null,
            };

      const updated = await updateMenuDiscount(item.id, payload);
      setMenuList((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setPhotoMessage(
        type === 'none'
          ? `Diskon untuk "${updated.name}" dinonaktifkan.`
          : `Diskon periode untuk "${updated.name}" berhasil disimpan.`
      );
      setDiscountModal(null);
    } catch (err) {
      setDiscountModal((prev) => ({ ...prev, error: err.message }));
    } finally {
      setDiscountSaving(false);
    }
  }

  async function handlePhotoRemove(menuItem) {
    setPhotoUploadingId(menuItem.id);
    setPhotoMessage('');
    setError('');
    try {
      const updated = await updateMenuPhoto(menuItem.id, null);
      setMenuList((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setPhotoMessage(`Foto menu "${updated.name}" dihapus.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setPhotoUploadingId(null);
    }
  }

  function openDiscountModal(menuItem) {
    setDiscountModal({
      item: menuItem,
      type: menuItem.discount_type && menuItem.discount_type !== 'none' ? menuItem.discount_type : 'none',
      value: menuItem.discount_value > 0 ? String(menuItem.discount_value) : '',
      start: toLocalDatetimeInput(menuItem.discount_start) || toLocalDatetimeInput(new Date().toISOString()),
      end: toLocalDatetimeInput(menuItem.discount_end),
      error: '',
    });
  }

  async function handleSaveDiscount(e) {
    e.preventDefault();
    if (!discountModal) return;
    const { item, type, value, start, end } = discountModal;

    if (type !== 'none') {
      const parsedVal = parseInt(String(value || '').replace(/\D/g, ''), 10) || 0;
      if (parsedVal <= 0) {
        setDiscountModal((prev) => ({ ...prev, error: 'Masukkan nilai diskon lebih dari 0.' }));
        return;
      }
      if (type === 'percent' && parsedVal > 100) {
        setDiscountModal((prev) => ({ ...prev, error: 'Diskon persen maksimal 100%.' }));
        return;
      }
      if (start && end && new Date(end) < new Date(start)) {
        setDiscountModal((prev) => ({ ...prev, error: 'Waktu selesai diskon harus setelah waktu mulai.' }));
        return;
      }
    }

    setDiscountSaving(true);
    setPhotoMessage('');
    setError('');
    try {
      const payload =
        type === 'none'
          ? { discount_type: 'none', discount_value: 0, discount_start: null, discount_end: null }
          : {
              discount_type: type,
              discount_value: parseInt(String(value || '').replace(/\D/g, ''), 10),
              discount_start: start ? new Date(start).toISOString() : null,
              discount_end: end ? new Date(end).toISOString() : null,
            };

      const updated = await updateMenuDiscount(item.id, payload);
      setMenuList((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setPhotoMessage(
        type === 'none'
          ? `Diskon untuk "${updated.name}" dinonaktifkan.`
          : `Diskon periode untuk "${updated.name}" berhasil disimpan.`
      );
      setDiscountModal(null);
    } catch (err) {
      setDiscountModal((prev) => ({ ...prev, error: err.message }));
    } finally {
      setDiscountSaving(false);
    }
  }

  return (
    <div className="container">
      <div className="page-header">
        <div>
          <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Dashboard Manager</h1>
          <div style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
            Pemantauan antrean Kitchen &amp; Bar serta ringkasan penjualan &bull;{' '}
            <strong style={{ color: connected ? '#059669' : '#b45309' }}>
              {connected ? 'Real-time Aktif' : 'Mode Polling Cadangan'}
            </strong>
          </div>
        </div>
        <button type="button" className="btn btn-secondary" onClick={loadAll} disabled={loading}>
          {loading ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="grid-stats">
        <div className="card stat-card">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Pesanan Hari Ini &amp; Open Tab</div>
          <div className="mono-num" style={{ fontSize: '1.85rem', fontWeight: 800 }}>{queueStats.totalOrders}</div>
        </div>
        <div className="card stat-card stat-card-orange">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Antrean Kitchen Aktif</div>
          <div className="mono-num" style={{ fontSize: '1.85rem', fontWeight: 800, color: '#9a3412' }}>{queueStats.kitchenActive}</div>
        </div>
        <div className="card stat-card stat-card-teal">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Antrean Bar Aktif</div>
          <div className="mono-num" style={{ fontSize: '1.85rem', fontWeight: 800, color: '#0f766e' }}>{queueStats.barActive}</div>
        </div>
        <div className="card stat-card stat-card-green">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Tiket Ready to Serve</div>
          <div className="mono-num" style={{ fontSize: '1.85rem', fontWeight: 800, color: '#065f46' }}>{queueStats.readyCount}</div>
        </div>
      </div>

      {loading ? (
        <div className="card">Memuat data pesanan...</div>
      ) : orders.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', color: 'var(--muted)', padding: '2rem', marginBottom: '1.5rem' }}>
          Belum ada pesanan masuk.
        </div>
      ) : (
        <div className="grid-tickets" style={{ marginBottom: '1.5rem' }}>
          {orders.map((order) => (
            <div key={order.id} className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                <strong style={{ fontSize: '1.05rem' }}>{formatTableLabel(order.table_number)}</strong>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span
                    className={`badge ${
                      order.tab_status === 'open'
                        ? 'badge-Cooking'
                        : order.tab_status === 'closed'
                        ? 'badge-Ready'
                        : 'badge-Cancelled'
                    }`}
                  >
                    {order.tab_status === 'open'
                      ? 'Open Tab'
                      : order.tab_status === 'closed'
                      ? 'Closed'
                      : 'Dibatalkan'}
                  </span>
                  <span className="mono-num" style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                    #{order.daily_number || order.id} &bull; {formatTime(order.created_at)}
                  </span>
                </div>
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--muted)', marginBottom: '0.75rem' }}>
                Pelanggan: <strong>{order.customer_name || '-'}</strong>
                {order.payment_method && (
                  <div style={{ color: '#065f46', marginTop: '0.2rem' }}>
                    Bayar: <strong>{formatPaymentSummary(order)}</strong>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                {(order.tickets || []).map((ticket) => (
                  <div
                    key={ticket.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: '8px',
                      padding: '0.6rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                      <span className={`badge ${ticket.station === 'kitchen' ? 'badge-kitchen' : 'badge-bar'}`}>
                        {ticket.station === 'kitchen' ? 'Kitchen' : 'Bar'} #{ticket.id}
                      </span>
                      <span className={`badge ${STATUS_BADGE[ticket.status] || ''}`}>
                        {ticket.served_at ? 'Sudah Diantar' : ticket.status}
                      </span>
                    </div>
                    <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.88rem' }}>
                      {(ticket.items || []).map((item) => (
                        <li key={item.id}>
                          {item.name} <strong>x{item.quantity}</strong>
                          {item.notes && (
                            <span style={{ color: '#b45309', fontSize: '0.8rem', marginLeft: '0.35rem' }}>
                              ({item.notes})
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Bagian Bawah: Ringkasan Penghasilan (Closed Tab) & Tagihan Berjalan (Open Tab) */}
      <h2 style={{ fontSize: '1.25rem', marginBottom: '0.75rem' }}>
        Rekap Penghasilan (Closed Tab) &amp; Penjualan Bulan Ini
      </h2>

      <form className="card" onSubmit={handleCutoffSubmit} style={{ marginBottom: '1rem' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '0.75rem' }}>
          <div style={{ flex: '1 1 260px' }}>
            <label htmlFor="day-cutoff" style={{ display: 'block', fontWeight: 700, fontSize: '0.92rem' }}>
              Jam Tutup Buku (WIB)
            </label>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)', margin: '0.2rem 0 0.45rem' }}>
              Tab yang ditutup sebelum jam ini masuk rekap hari sebelumnya, dan nomor antrean direset di jam ini.
              Contoh: kafe buka sampai 01:00, atur ke 03:00.
            </div>
            <input
              id="day-cutoff"
              type="time"
              className="input"
              style={{ maxWidth: '160px' }}
              value={cutoffInput}
              onChange={(e) => setCutoffInput(e.target.value)}
              required
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={cutoffSaving || !settings || cutoffInput === settings.day_cutoff}
          >
            {cutoffSaving ? 'Menyimpan...' : 'Simpan Jam Tutup Buku'}
          </button>
        </div>
        <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: '0.6rem' }}>
          Hari operasional saat ini: <strong>{formatBusinessDate(settings?.business_date)}</strong>
        </div>
        {cutoffMessage && <div className="alert alert-success" style={{ marginTop: '0.6rem', marginBottom: 0 }}>{cutoffMessage}</div>}
        {cutoffError && <div className="alert alert-error" style={{ marginTop: '0.6rem', marginBottom: 0 }}>{cutoffError}</div>}
      </form>

      <div className="grid-stats">
        <div className="card stat-card stat-card-green">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Rekap Kotor Hari Ini (Closed Tab)</div>
          <div className="mono-num" style={{ fontSize: '1.55rem', fontWeight: 800, color: '#047857' }}>
            {formatRupiah(statsData?.gross_revenue_today || 0)}
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
            {statsData?.orders_today || 0} tab selesai hari ini
          </div>
        </div>
        <div className="card stat-card stat-card-orange">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Rekap Kotor Bulan Ini (Closed Tab)</div>
          <div className="mono-num" style={{ fontSize: '1.55rem', fontWeight: 800, color: 'var(--primary-ink)' }}>
            {formatRupiah(statsData?.gross_revenue_month || 0)}
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
            {statsData?.orders_month || 0} tab selesai bulan ini
          </div>
        </div>
        <div className="card stat-card stat-card-blue">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Tagihan Berjalan (Open Tab)</div>
          <div className="mono-num" style={{ fontSize: '1.55rem', fontWeight: 800, color: '#1e40af' }}>
            {formatRupiah(statsData?.open_tabs_revenue || 0)}
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
            {statsData?.open_tabs_count || 0} tab masih terbuka
          </div>
        </div>
      </div>

      <div className="dashboard-analytics-grid">
        <div className="card">
          <h3 style={{ marginTop: 0, fontSize: '1.05rem' }}>Rincian Metode Pembayaran (Closed Tab)</h3>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr style={{ textAlign: 'left' }}>
                  <th>Metode</th>
                  <th style={{ textAlign: 'right' }}>Hari Ini</th>
                  <th style={{ textAlign: 'right' }}>Bulan Ini</th>
                </tr>
              </thead>
              <tbody>
                {PAYMENT_METHODS.map((m) => (
                  <tr key={m.key}>
                    <td style={{ fontWeight: 600 }}>{m.label}</td>
                    <td className="mono-num" style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatRupiah(statsData?.payment_summary_today?.[m.key] || 0)}
                    </td>
                    <td className="mono-num" style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatRupiah(statsData?.payment_summary_month?.[m.key] || 0)}
                    </td>
                  </tr>
                ))}
                {(statsData?.payment_summary_today?.unspecified > 0 || statsData?.payment_summary_month?.unspecified > 0) && (
                  <tr style={{ color: 'var(--muted)' }}>
                    <td>Belum Tercatat (Data Lama)</td>
                    <td className="mono-num" style={{ textAlign: 'right' }}>
                      {formatRupiah(statsData?.payment_summary_today?.unspecified || 0)}
                    </td>
                    <td className="mono-num" style={{ textAlign: 'right' }}>
                      {formatRupiah(statsData?.payment_summary_month?.unspecified || 0)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0, fontSize: '1.05rem' }}>Menu Paling Sering Dipesan Bulan Ini (Top 5)</h3>
          {!statsData?.top_menu_month?.length ? (
            <p style={{ color: 'var(--muted)', margin: 0 }}>Belum ada data penjualan bulan ini.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr style={{ textAlign: 'left' }}>
                    <th>#</th>
                    <th>Menu</th>
                    <th>Stasiun</th>
                    <th style={{ textAlign: 'right' }}>Terjual</th>
                    <th style={{ textAlign: 'right' }}>Total Kotor</th>
                  </tr>
                </thead>
                <tbody>
                  {statsData.top_menu_month.map((item, idx) => (
                    <tr key={item.menu_item_id}>
                      <td className="mono-num" style={{ fontWeight: 700 }}>{idx + 1}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.name}</div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>{item.category}</div>
                      </td>
                      <td>
                        <span className={`badge ${item.station === 'kitchen' ? 'badge-kitchen' : 'badge-bar'}`}>
                          {item.station === 'kitchen' ? 'Kitchen' : 'Bar'}
                        </span>
                      </td>
                      <td className="mono-num" style={{ textAlign: 'right', fontWeight: 700 }}>{item.total_qty}</td>
                      <td className="mono-num" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {formatRupiah(item.total_revenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Bagian Kelola Menu: Foto & Diskon Periode (Khusus Manager) */}
      <section style={{ marginTop: '1.75rem' }}>
        <div className="page-header">
          <div>
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Kelola Menu: Foto &amp; Diskon Periode (Khusus Manager)</h2>
            <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
              Atur foto menu atau diskon per item beserta lama periodenya. Item yang sedang dalam periode diskon otomatis terpotong saat dipesan kasir.
            </div>
          </div>
          <div style={{ minWidth: '240px' }}>
            <label htmlFor="manager-menu-search" className="sr-only">
              Cari menu untuk atur foto
            </label>
            <input
              id="manager-menu-search"
              type="text"
              className="input"
              placeholder="Cari nama atau kategori menu..."
              value={menuSearch}
              onChange={(e) => setMenuSearch(e.target.value)}
            />
          </div>
        </div>

        {photoMessage && <div className="alert alert-success">{photoMessage}</div>}

        <div className="menu-grid">
          {filteredMenu.map((item) => (
            <div key={item.id} className="menu-card">
              <div>
                {item.image_url ? (
                  <img
                    src={item.image_url}
                    alt={item.name}
                    width="320"
                    height="200"
                    className="menu-thumb"
                  />
                ) : (
                  <div className="menu-thumb-placeholder" aria-hidden="true">
                    <img
                      src="/logo-orangebox.png"
                      alt=""
                      width="76"
                      height="60"
                      className="menu-placeholder-logo"
                    />
                  </div>
                )}
                <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{item.name}</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '0.35rem' }}>
                  {item.category} &bull;{' '}
                  {item.discount_active ? (
                    <>
                      <span style={{ textDecoration: 'line-through' }}>{formatRupiah(item.price)}</span>{' '}
                      <strong style={{ color: '#dc2626' }}>{formatRupiah(item.effective_price)}</strong>
                    </>
                  ) : (
                    formatRupiah(item.price)
                  )}
                </div>
                {item.discount_type && item.discount_type !== 'none' && item.discount_value > 0 && (
                  <div
                    style={{
                      fontSize: '0.74rem',
                      background: item.discount_active ? '#fef2f2' : '#f3f4f6',
                      color: item.discount_active ? '#b91c1c' : 'var(--muted)',
                      border: `1px solid ${item.discount_active ? '#fecaca' : 'var(--border)'}`,
                      borderRadius: '6px',
                      padding: '0.25rem 0.45rem',
                      marginBottom: '0.5rem',
                    }}
                  >
                    <strong>
                      {item.discount_active ? 'Diskon Aktif: ' : 'Diskon Terjadwal/Selesai: '}
                      {item.discount_type === 'percent' ? `${item.discount_value}%` : formatRupiah(item.discount_value)}
                    </strong>
                    {(item.discount_start || item.discount_end) && (
                      <div style={{ fontSize: '0.7rem', marginTop: '0.1rem' }}>
                        {item.discount_start ? formatShortDate(item.discount_start) : 'Sekarang'} &ndash;{' '}
                        {item.discount_end ? formatShortDate(item.discount_end) : 'Tanpa batas'}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                <label
                  className="btn btn-primary btn-compact"
                  style={{ flex: 1, textAlign: 'center', opacity: photoUploadingId === item.id ? 0.6 : 1 }}
                >
                  {photoUploadingId === item.id ? 'Menyimpan...' : item.image_url ? 'Ganti Foto' : 'Upload Foto'}
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={photoUploadingId === item.id}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      handlePhotoUpload(item, file);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => openDiscountModal(item)}
                >
                  Atur Diskon
                </button>
                {item.image_url && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={photoUploadingId === item.id}
                    onClick={() => handlePhotoRemove(item)}
                  >
                    Hapus Foto
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {!menuSearch.trim() && menuList.length > 24 && (
          <p style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: '0.75rem' }}>
            Menampilkan 24 menu pertama. Gunakan kotak pencarian di atas untuk mencari menu lainnya (total {menuList.length} menu).
          </p>
        )}
      </section>

      {/* Modal Atur Diskon Per Item (Manager) */}
      {discountModal && (
        <div
          className="modal-backdrop"
          onClick={() => !discountSaving && setDiscountModal(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="discount-modal-title"
        >
          <form
            className="modal-box card-elevated"
            onSubmit={handleSaveDiscount}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="discount-modal-title" style={{ margin: '0 0 0.25rem 0', fontSize: '1.15rem' }}>
              Atur Diskon Item
            </h2>
            <div style={{ fontSize: '0.86rem', color: 'var(--muted)', marginBottom: '0.85rem' }}>
              <strong>{discountModal.item.name}</strong> &bull; Harga normal: {formatRupiah(discountModal.item.price)}
            </div>

            <div style={{ fontWeight: 700, fontSize: '0.86rem', marginBottom: '0.4rem' }}>
              Jenis Diskon (pilih salah satu):
            </div>
            <div className="table-chips" style={{ marginBottom: '0.85rem' }}>
              {[
                { key: 'none', label: 'Tanpa Diskon' },
                { key: 'percent', label: 'Persen (%)' },
                { key: 'nominal', label: 'Nominal (Rp)' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`chip ${discountModal.type === opt.key ? 'selected' : ''}`}
                  onClick={() =>
                    setDiscountModal((prev) => ({
                      ...prev,
                      type: opt.key,
                      value: opt.key === 'none' ? '' : prev.value,
                      error: '',
                    }))
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {discountModal.type !== 'none' && (
              <>
                <div style={{ marginBottom: '0.75rem' }}>
                  <label htmlFor="item-discount-value" style={{ display: 'block', fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.3rem' }}>
                    {discountModal.type === 'percent' ? 'Persentase Diskon (%)' : 'Nominal Potongan (Rp)'}
                  </label>
                  <input
                    id="item-discount-value"
                    type="number"
                    min="1"
                    max={discountModal.type === 'percent' ? 100 : undefined}
                    className="input mono-num"
                    placeholder={discountModal.type === 'percent' ? 'Contoh: 15' : 'Contoh: 5000'}
                    value={discountModal.value}
                    onChange={(e) => setDiscountModal((prev) => ({ ...prev, value: e.target.value, error: '' }))}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.65rem', marginBottom: '0.85rem' }}>
                  <div>
                    <label htmlFor="item-discount-start" style={{ display: 'block', fontWeight: 600, fontSize: '0.82rem', marginBottom: '0.25rem' }}>
                      Mulai Berlaku
                    </label>
                    <input
                      id="item-discount-start"
                      type="datetime-local"
                      className="input"
                      value={discountModal.start}
                      onChange={(e) => setDiscountModal((prev) => ({ ...prev, start: e.target.value, error: '' }))}
                    />
                  </div>
                  <div>
                    <label htmlFor="item-discount-end" style={{ display: 'block', fontWeight: 600, fontSize: '0.82rem', marginBottom: '0.25rem' }}>
                      Berakhir Pada (Opsional)
                    </label>
                    <input
                      id="item-discount-end"
                      type="datetime-local"
                      className="input"
                      value={discountModal.end}
                      onChange={(e) => setDiscountModal((prev) => ({ ...prev, end: e.target.value, error: '' }))}
                    />
                  </div>
                </div>
              </>
            )}

            {discountModal.error && (
              <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>
                {discountModal.error}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={discountSaving}
                onClick={() => setDiscountModal(null)}
              >
                Batal
              </button>
              <button type="submit" className="btn btn-primary" disabled={discountSaving}>
                {discountSaving ? 'Menyimpan...' : 'Simpan Diskon'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
