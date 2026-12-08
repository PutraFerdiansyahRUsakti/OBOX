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

export default function DashboardPage() {
  const [orders, setOrders] = useState([]);
  const [statsData, setStatsData] = useState(null);
  const [menuList, setMenuList] = useState([]);
  const [menuSearch, setMenuSearch] = useState('');
  const [photoUploadingId, setPhotoUploadingId] = useState(null);
  const [photoMessage, setPhotoMessage] = useState('');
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
        <div className="card">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Pesanan Hari Ini &amp; Open Tab</div>
          <div style={{ fontSize: '1.75rem', fontWeight: 800 }}>{queueStats.totalOrders}</div>
        </div>
        <div className="card">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Antrean Kitchen Aktif</div>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#9a3412' }}>{queueStats.kitchenActive}</div>
        </div>
        <div className="card">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Antrean Bar Aktif</div>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#075985' }}>{queueStats.barActive}</div>
        </div>
        <div className="card">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Tiket Ready to Serve</div>
          <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#065f46' }}>{queueStats.readyCount}</div>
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
                        {ticket.status}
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
        <div className="card">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Rekap Kotor Hari Ini (Closed Tab)</div>
          <div className="mono-num" style={{ fontSize: '1.5rem', fontWeight: 800, color: '#047857' }}>
            {formatRupiah(statsData?.gross_revenue_today || 0)}
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
            {statsData?.orders_today || 0} tab selesai hari ini
          </div>
        </div>
        <div className="card">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Rekap Kotor Bulan Ini (Closed Tab)</div>
          <div className="mono-num" style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--primary-ink)' }}>
            {formatRupiah(statsData?.gross_revenue_month || 0)}
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
            {statsData?.orders_month || 0} tab selesai bulan ini
          </div>
        </div>
        <div className="card">
          <div style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Tagihan Berjalan (Open Tab)</div>
          <div className="mono-num" style={{ fontSize: '1.5rem', fontWeight: 800, color: '#1e40af' }}>
            {formatRupiah(statsData?.open_tabs_revenue || 0)}
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
            {statsData?.open_tabs_count || 0} tab masih terbuka
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <h3 style={{ marginTop: 0, fontSize: '1.05rem' }}>Rincian Metode Pembayaran (Closed Tab)</h3>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.92rem' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--border)', textAlign: 'left' }}>
                <th style={{ padding: '0.5rem 0.4rem' }}>Metode</th>
                <th style={{ padding: '0.5rem 0.4rem', textAlign: 'right' }}>Hari Ini</th>
                <th style={{ padding: '0.5rem 0.4rem', textAlign: 'right' }}>Bulan Ini</th>
              </tr>
            </thead>
            <tbody>
              {PAYMENT_METHODS.map((m) => (
                <tr key={m.key} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '0.5rem 0.4rem', fontWeight: 600 }}>{m.label}</td>
                  <td className="mono-num" style={{ padding: '0.5rem 0.4rem', textAlign: 'right', fontWeight: 600 }}>
                    {formatRupiah(statsData?.payment_summary_today?.[m.key] || 0)}
                  </td>
                  <td className="mono-num" style={{ padding: '0.5rem 0.4rem', textAlign: 'right', fontWeight: 600 }}>
                    {formatRupiah(statsData?.payment_summary_month?.[m.key] || 0)}
                  </td>
                </tr>
              ))}
              {(statsData?.payment_summary_today?.unspecified > 0 || statsData?.payment_summary_month?.unspecified > 0) && (
                <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--muted)' }}>
                  <td style={{ padding: '0.5rem 0.4rem' }}>Belum Tercatat (Data Lama)</td>
                  <td className="mono-num" style={{ padding: '0.5rem 0.4rem', textAlign: 'right' }}>
                    {formatRupiah(statsData?.payment_summary_today?.unspecified || 0)}
                  </td>
                  <td className="mono-num" style={{ padding: '0.5rem 0.4rem', textAlign: 'right' }}>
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
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.92rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border)', textAlign: 'left' }}>
                  <th style={{ padding: '0.55rem 0.4rem' }}>#</th>
                  <th style={{ padding: '0.55rem 0.4rem' }}>Menu</th>
                  <th style={{ padding: '0.55rem 0.4rem' }}>Kategori</th>
                  <th style={{ padding: '0.55rem 0.4rem' }}>Stasiun</th>
                  <th style={{ padding: '0.55rem 0.4rem', textAlign: 'right' }}>Terjual</th>
                  <th style={{ padding: '0.55rem 0.4rem', textAlign: 'right' }}>Total Kotor</th>
                </tr>
              </thead>
              <tbody>
                {statsData.top_menu_month.map((item, idx) => (
                  <tr key={item.menu_item_id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '0.55rem 0.4rem', fontWeight: 700 }}>{idx + 1}</td>
                    <td style={{ padding: '0.55rem 0.4rem', fontWeight: 600 }}>{item.name}</td>
                    <td style={{ padding: '0.55rem 0.4rem', color: 'var(--muted)' }}>{item.category}</td>
                    <td style={{ padding: '0.55rem 0.4rem' }}>
                      <span className={`badge ${item.station === 'kitchen' ? 'badge-kitchen' : 'badge-bar'}`}>
                        {item.station === 'kitchen' ? 'Kitchen' : 'Bar'}
                      </span>
                    </td>
                    <td style={{ padding: '0.55rem 0.4rem', textAlign: 'right', fontWeight: 700 }}>{item.total_qty}</td>
                    <td style={{ padding: '0.55rem 0.4rem', textAlign: 'right', fontWeight: 600 }}>
                      {formatRupiah(item.total_revenue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bagian Kelola Foto Menu (Khusus Manager) */}
      <section style={{ marginTop: '1.75rem' }}>
        <div className="page-header">
          <div>
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Kelola Foto Menu (Khusus Manager)</h2>
            <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
              Unggah foto menu agar tampil di layar Order kasir/waiter. Gambar otomatis dikompres agar cepat dimuat.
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
                <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '0.5rem' }}>
                  {item.category} &bull; {formatRupiah(item.price)}
                </div>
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
                {item.image_url && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={photoUploadingId === item.id}
                    onClick={() => handlePhotoRemove(item)}
                  >
                    Hapus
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
    </div>
  );
}
