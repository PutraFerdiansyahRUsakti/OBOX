import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  PAYMENT_METHODS,
  createDiscountCampaign,
  createMenuItem,
  deleteDiscountCampaign,
  deleteMenuItem,
  fetchDiscountCampaigns,
  fetchMenu,
  fetchOrders,
  fetchOrderStats,
  fetchSettings,
  formatPaymentSummary,
  formatRupiah,
  formatTableLabel,
  formatTime,
  updateDayCutoff,
  updateDiscountCampaign,
  updateMenuPhoto,
} from '../api';
import { createRoomSocket } from '../socket';
import { useConfirm } from '../components/ConfirmProvider';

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
  const { confirm } = useConfirm();
  const [orders, setOrders] = useState([]);
  const [statsData, setStatsData] = useState(null);
  const [menuList, setMenuList] = useState([]);
  const [menuSearch, setMenuSearch] = useState('');
  const [photoUploadingId, setPhotoUploadingId] = useState(null);
  const [photoMessage, setPhotoMessage] = useState('');
  const [campaigns, setCampaigns] = useState([]);
  const [campaignMessage, setCampaignMessage] = useState('');
  const [campaignModal, setCampaignModal] = useState(null); // { id, name, discountType, discountValue, startAt, endAt, isActive, itemIds, itemSearch, error }
  const [campaignSaving, setCampaignSaving] = useState(false);
  const [addMenuModal, setAddMenuModal] = useState(null); // { name, category, price, station, imageUrl, error }
  const [addMenuSaving, setAddMenuSaving] = useState(false);
  const [deletingMenuId, setDeletingMenuId] = useState(null);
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

  const refreshMenuAndCampaigns = useCallback(async () => {
    try {
      const [menuRes, campRes] = await Promise.all([fetchMenu(), fetchDiscountCampaigns()]);
      setMenuList(menuRes);
      setCampaigns(campRes);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  // Menu (berisi foto base64) & daftar kampanye diskon cukup dimuat awal / saat berubah.
  useEffect(() => {
    refreshMenuAndCampaigns();
  }, [refreshMenuAndCampaigns]);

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

  const existingCategories = useMemo(() => {
    const cats = [...new Set(menuList.map((m) => m.category).filter((c) => c && c !== 'Menu Paket'))];
    return cats.sort((a, b) => a.localeCompare(b));
  }, [menuList]);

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

  function openCreateCampaignModal() {
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    setCampaignModal({
      id: null,
      name: '',
      discountType: 'percent',
      discountValue: '',
      startAt: toLocalDatetimeInput(now.toISOString()),
      endAt: toLocalDatetimeInput(nextWeek.toISOString()),
      isActive: true,
      itemIds: [],
      itemSearch: '',
      error: '',
    });
  }

  function openEditCampaignModal(camp) {
    setCampaignModal({
      id: camp.id,
      name: camp.name || '',
      discountType: camp.discount_type || 'percent',
      discountValue: String(camp.discount_value || ''),
      startAt: toLocalDatetimeInput(camp.start_at),
      endAt: toLocalDatetimeInput(camp.end_at),
      isActive: Boolean(camp.is_active),
      itemIds: Array.isArray(camp.item_ids) ? [...camp.item_ids] : [],
      itemSearch: '',
      error: '',
    });
  }

  function toggleCampaignItem(menuId) {
    setCampaignModal((prev) => {
      if (!prev) return null;
      const exists = prev.itemIds.includes(menuId);
      return {
        ...prev,
        itemIds: exists ? prev.itemIds.filter((id) => id !== menuId) : [...prev.itemIds, menuId],
        error: '',
      };
    });
  }

  async function handleSaveCampaign(e) {
    e.preventDefault();
    if (!campaignModal) return;
    const { id, name, discountType, discountValue, startAt, endAt, isActive, itemIds } = campaignModal;

    if (!name.trim()) {
      setCampaignModal((prev) => ({ ...prev, error: 'Nama/label periode diskon wajib diisi (misal: Diskon Ramadhan).' }));
      return;
    }
    const parsedVal = parseInt(String(discountValue || '').replace(/\D/g, ''), 10) || 0;
    if (parsedVal <= 0) {
      setCampaignModal((prev) => ({ ...prev, error: 'Nilai diskon harus lebih dari 0.' }));
      return;
    }
    if (discountType === 'percent' && parsedVal > 100) {
      setCampaignModal((prev) => ({ ...prev, error: 'Diskon persen maksimal 100%.' }));
      return;
    }
    if (!startAt || !endAt) {
      setCampaignModal((prev) => ({ ...prev, error: 'Tanggal mulai dan tanggal selesai wajib diisi.' }));
      return;
    }
    if (new Date(endAt) <= new Date(startAt)) {
      setCampaignModal((prev) => ({ ...prev, error: 'Tanggal selesai harus lebih besar dari tanggal mulai.' }));
      return;
    }

    setCampaignSaving(true);
    setCampaignMessage('');
    try {
      const payload = {
        name: name.trim(),
        discount_type: discountType,
        discount_value: parsedVal,
        start_at: new Date(startAt).toISOString(),
        end_at: new Date(endAt).toISOString(),
        is_active: isActive,
        item_ids: itemIds,
      };
      if (id) {
        await updateDiscountCampaign(id, payload);
        setCampaignMessage(`Periode diskon "${payload.name}" berhasil diperbarui.`);
      } else {
        await createDiscountCampaign(payload);
        setCampaignMessage(`Periode diskon "${payload.name}" berhasil dibuat.`);
      }
      setCampaignModal(null);
      await refreshMenuAndCampaigns();
    } catch (err) {
      setCampaignModal((prev) => ({ ...prev, error: err.message }));
    } finally {
      setCampaignSaving(false);
    }
  }

  async function handleDeleteCampaign(camp) {
    const ok = await confirm({
      title: 'Hapus Periode Diskon?',
      message: `Periode "${camp.name}" akan dihapus dan seluruh item di dalamnya kembali ke harga normal.`,
      confirmLabel: 'Ya, Hapus Promo',
      tone: 'danger',
    });
    if (!ok) return;
    setCampaignMessage('');
    setError('');
    try {
      await deleteDiscountCampaign(camp.id);
      setCampaignMessage(`Periode diskon "${camp.name}" dihapus.`);
      await refreshMenuAndCampaigns();
    } catch (err) {
      setError(err.message);
    }
  }

  function openAddMenuModal() {
    setAddMenuModal({
      name: '',
      category: existingCategories[0] || 'Makanan',
      price: '',
      station: 'kitchen',
      imageUrl: '',
      error: '',
    });
  }

  async function handleAddMenuFile(file) {
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setAddMenuModal((prev) => (prev ? { ...prev, imageUrl: dataUrl, error: '' } : null));
    } catch (err) {
      setAddMenuModal((prev) => (prev ? { ...prev, error: err.message } : null));
    }
  }

  async function handleCreateMenu(e) {
    e.preventDefault();
    if (!addMenuModal) return;
    const name = addMenuModal.name.trim();
    const category = addMenuModal.category.trim();
    const price = parseInt(String(addMenuModal.price || '').replace(/\D/g, ''), 10);

    if (!name) {
      setAddMenuModal((prev) => ({ ...prev, error: 'Nama menu wajib diisi.' }));
      return;
    }
    if (!category) {
      setAddMenuModal((prev) => ({ ...prev, error: 'Kategori menu wajib diisi.' }));
      return;
    }
    if (!Number.isInteger(price) || price < 0) {
      setAddMenuModal((prev) => ({ ...prev, error: 'Harga menu wajib diisi (angka >= 0).' }));
      return;
    }

    setAddMenuSaving(true);
    setPhotoMessage('');
    try {
      const created = await createMenuItem({
        name,
        category,
        price,
        station: addMenuModal.station,
        image_url: addMenuModal.imageUrl || null,
      });
      setMenuList((prev) =>
        [...prev, created].sort(
          (a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)
        )
      );
      setPhotoMessage(`Menu baru "${created.name}" (${formatRupiah(created.price)}) berhasil ditambahkan.`);
      setAddMenuModal(null);
    } catch (err) {
      setAddMenuModal((prev) => ({ ...prev, error: err.message }));
    } finally {
      setAddMenuSaving(false);
    }
  }

  async function handleDeleteMenu(menuItem) {
    const ok = await confirm({
      title: 'Hapus Menu?',
      message: `Menu "${menuItem.name}" akan dihapus dari daftar aktif Kasir & Manager. Riwayat transaksi lama tetap tersimpan.`,
      confirmLabel: 'Ya, Hapus Menu',
      tone: 'danger',
    });
    if (!ok) return;
    setDeletingMenuId(menuItem.id);
    setPhotoMessage('');
    setError('');
    try {
      await deleteMenuItem(menuItem.id);
      setMenuList((prev) => prev.filter((m) => m.id !== menuItem.id));
      setPhotoMessage(`Menu "${menuItem.name}" berhasil dihapus.`);
      await refreshMenuAndCampaigns();
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingMenuId(null);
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

      {/* Bagian Kelola Promo & Periode Diskon (Khusus Manager) */}
      <section style={{ marginTop: '1.75rem' }}>
        <div className="page-header">
          <div>
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Kelola Promo &amp; Periode Diskon</h2>
            <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
              Buat periode diskon berlabel (misal: Diskon Ramadhan), lalu masukkan atau keluarkan item menu yang berlaku. Harga di kasir dan rekap otomatis mengikuti potongan saat periode aktif.
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={openCreateCampaignModal}>
            + Buat Periode Diskon
          </button>
        </div>

        {campaignMessage && <div className="alert alert-success">{campaignMessage}</div>}

        {campaigns.length === 0 ? (
          <div className="card" style={{ color: 'var(--muted)', textAlign: 'center', padding: '1.25rem' }}>
            Belum ada periode diskon yang dibuat. Klik &ldquo;+ Buat Periode Diskon&rdquo; untuk memulai.
          </div>
        ) : (
          <div className="grid-tickets">
            {campaigns.map((camp) => {
              const statusLabel =
                camp.status === 'active'
                  ? 'Aktif'
                  : camp.status === 'scheduled'
                  ? 'Terjadwal'
                  : camp.status === 'expired'
                  ? 'Berakhir'
                  : 'Nonaktif';
              const statusClass =
                camp.status === 'active'
                  ? 'badge-Ready'
                  : camp.status === 'scheduled'
                  ? 'badge-Cooking'
                  : 'badge-Pending';

              return (
                <div key={camp.id} className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.65rem' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem' }}>
                      <strong style={{ fontSize: '1.05rem' }}>{camp.name}</strong>
                      <span className={`badge ${statusClass}`}>{statusLabel}</span>
                    </div>
                    <div style={{ fontSize: '0.88rem', fontWeight: 700, color: '#dc2626', marginBottom: '0.25rem' }}>
                      Potongan:{' '}
                      {camp.discount_type === 'percent'
                        ? `${camp.discount_value}%`
                        : formatRupiah(camp.discount_value)}
                    </div>
                    <div className="mono-num" style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '0.55rem' }}>
                      {formatShortDate(camp.start_at)} &ndash; {formatShortDate(camp.end_at)}
                    </div>

                    <div style={{ fontSize: '0.8rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                      Menu termasuk ({camp.items?.length || 0} item):
                    </div>
                    {!camp.items?.length ? (
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Belum ada item menu yang dipilih.</div>
                    ) : (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                        {camp.items.slice(0, 10).map((it) => (
                          <span
                            key={it.id}
                            style={{
                              fontSize: '0.74rem',
                              background: 'var(--surface-subtle)',
                              border: '1px solid var(--border)',
                              borderRadius: '999px',
                              padding: '0.15rem 0.5rem',
                            }}
                          >
                            {it.name}
                          </span>
                        ))}
                        {camp.items.length > 10 && (
                          <span style={{ fontSize: '0.74rem', color: 'var(--muted)', padding: '0.15rem 0.35rem' }}>
                            +{camp.items.length - 10} lainnya
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '0.45rem', borderTop: '1px solid var(--border)', paddingTop: '0.55rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      style={{ flex: 1 }}
                      onClick={() => openEditCampaignModal(camp)}
                    >
                      Edit / Atur Item
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-compact"
                      onClick={() => handleDeleteCampaign(camp)}
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Bagian Kelola Menu & Foto Menu (Khusus Manager) */}
      <section style={{ marginTop: '1.75rem' }}>
        <div className="page-header">
          <div>
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Kelola Menu &amp; Foto Menu (Khusus Manager)</h2>
            <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
              Tambah menu baru atau unggah foto menu agar langsung tampil di layar Order kasir/waiter.
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ minWidth: '220px' }}>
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
            <button type="button" className="btn btn-primary" onClick={openAddMenuModal}>
              + Tambah Menu
            </button>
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
                {item.discount_active && item.promo_name && (
                  <div
                    style={{
                      fontSize: '0.74rem',
                      background: '#fef2f2',
                      color: '#b91c1c',
                      border: '1px solid #fecaca',
                      borderRadius: '6px',
                      padding: '0.2rem 0.45rem',
                      marginBottom: '0.5rem',
                    }}
                  >
                    <strong>{item.promo_name}</strong>:{' '}
                    {item.discount_type === 'percent' ? `-${item.discount_value}%` : `-${formatRupiah(item.discount_value)}`}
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
                {item.image_url && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={photoUploadingId === item.id || deletingMenuId === item.id}
                    onClick={() => handlePhotoRemove(item)}
                  >
                    Hapus Foto
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-danger btn-compact"
                  disabled={photoUploadingId === item.id || deletingMenuId === item.id}
                  onClick={() => handleDeleteMenu(item)}
                >
                  {deletingMenuId === item.id ? '...' : 'Hapus Menu'}
                </button>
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

      {/* Modal Buat / Edit Periode Diskon & Pilih Banyak Item (Manager) */}
      {campaignModal && (() => {
        const promoEligibleMenu = menuList.filter((m) => m.category !== 'Menu Paket');
        const q = campaignModal.itemSearch.trim().toLowerCase();
        const pickerItems = q
          ? promoEligibleMenu.filter((m) => m.name.toLowerCase().includes(q) || m.category.toLowerCase().includes(q))
          : promoEligibleMenu;
        const selectedMenuObjects = promoEligibleMenu.filter((m) => campaignModal.itemIds.includes(m.id));

        return (
          <div
            className="modal-backdrop"
            onClick={() => !campaignSaving && setCampaignModal(null)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="campaign-modal-title"
          >
            <form
              className="modal-box card-elevated"
              style={{ maxWidth: '640px' }}
              onSubmit={handleSaveCampaign}
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="campaign-modal-title" style={{ margin: '0 0 0.25rem 0', fontSize: '1.15rem' }}>
                {campaignModal.id ? 'Edit Periode Diskon' : 'Buat Periode Diskon Baru'}
              </h2>
              <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: '0.85rem' }}>
                Tentukan label promo, periode tanggal, besaran potongan, lalu centang item menu yang dimasukkan.
              </div>

              <div style={{ marginBottom: '0.7rem' }}>
                <label htmlFor="camp-name" style={{ display: 'block', fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                  Nama / Label Diskon *
                </label>
                <input
                  id="camp-name"
                  type="text"
                  className="input"
                  placeholder="Contoh: Diskon Ramadhan, Promo Akhir Pekan"
                  value={campaignModal.name}
                  onChange={(e) => setCampaignModal((prev) => ({ ...prev, name: e.target.value, error: '' }))}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.65rem', marginBottom: '0.7rem' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.3rem' }}>Jenis Diskon *</div>
                  <div className="table-chips" style={{ marginBottom: 0 }}>
                    {[
                      { key: 'percent', label: 'Persen (%)' },
                      { key: 'nominal', label: 'Nominal (Rp)' },
                    ].map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className={`chip ${campaignModal.discountType === opt.key ? 'selected' : ''}`}
                        onClick={() => setCampaignModal((prev) => ({ ...prev, discountType: opt.key, error: '' }))}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="camp-value" style={{ display: 'block', fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                    {campaignModal.discountType === 'percent' ? 'Nilai Persen (%) *' : 'Nominal Potongan (Rp) *'}
                  </label>
                  <input
                    id="camp-value"
                    type="number"
                    min="1"
                    max={campaignModal.discountType === 'percent' ? 100 : undefined}
                    className="input mono-num"
                    placeholder={campaignModal.discountType === 'percent' ? 'Contoh: 15' : 'Contoh: 5000'}
                    value={campaignModal.discountValue}
                    onChange={(e) => setCampaignModal((prev) => ({ ...prev, discountValue: e.target.value, error: '' }))}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.65rem', marginBottom: '0.7rem' }}>
                <div>
                  <label htmlFor="camp-start" style={{ display: 'block', fontWeight: 600, fontSize: '0.82rem', marginBottom: '0.25rem' }}>
                    Mulai Periode *
                  </label>
                  <input
                    id="camp-start"
                    type="datetime-local"
                    className="input"
                    value={campaignModal.startAt}
                    onChange={(e) => setCampaignModal((prev) => ({ ...prev, startAt: e.target.value, error: '' }))}
                  />
                </div>
                <div>
                  <label htmlFor="camp-end" style={{ display: 'block', fontWeight: 600, fontSize: '0.82rem', marginBottom: '0.25rem' }}>
                    Selesai Periode *
                  </label>
                  <input
                    id="camp-end"
                    type="datetime-local"
                    className="input"
                    value={campaignModal.endAt}
                    onChange={(e) => setCampaignModal((prev) => ({ ...prev, endAt: e.target.value, error: '' }))}
                  />
                </div>
              </div>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.85rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={campaignModal.isActive}
                  onChange={(e) => setCampaignModal((prev) => ({ ...prev, isActive: e.target.checked }))}
                />
                Aktifkan periode diskon ini
              </label>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.75rem', marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem', gap: '0.5rem' }}>
                  <strong style={{ fontSize: '0.88rem' }}>
                    Item Menu dalam Diskon ({selectedMenuObjects.length} dipilih)
                  </strong>
                  {selectedMenuObjects.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      style={{ fontSize: '0.74rem', padding: '0.2rem 0.5rem', minHeight: 'unset' }}
                      onClick={() => setCampaignModal((prev) => ({ ...prev, itemIds: [] }))}
                    >
                      Kosongkan Pilihan
                    </button>
                  )}
                </div>

                {selectedMenuObjects.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginBottom: '0.55rem', maxHeight: '88px', overflowY: 'auto' }}>
                    {selectedMenuObjects.map((m) => (
                      <span
                        key={m.id}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          fontSize: '0.76rem',
                          background: '#fff7ed',
                          border: '1px solid #fdba74',
                          color: 'var(--primary-ink)',
                          borderRadius: '999px',
                          padding: '0.15rem 0.5rem',
                          fontWeight: 600,
                        }}
                      >
                        {m.name}
                        <button
                          type="button"
                          aria-label={`Keluarkan ${m.name}`}
                          onClick={() => toggleCampaignItem(m.id)}
                          style={{ border: 'none', background: 'transparent', color: '#dc2626', fontWeight: 800, cursor: 'pointer', padding: 0, lineHeight: 1 }}
                        >
                          &times;
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginBottom: '0.45rem' }}>
                  Catatan: Menu Paket (OBOX 1/2/3, Sambal 1/2, BBC, BBB) dikecualikan dari promo diskon.
                </div>

                <input
                  type="text"
                  className="input"
                  placeholder="Cari menu untuk dimasukkan / dikeluarkan (contoh: Ayam Bakar, Tahu Crispy)..."
                  value={campaignModal.itemSearch}
                  onChange={(e) => setCampaignModal((prev) => ({ ...prev, itemSearch: e.target.value }))}
                  style={{ marginBottom: '0.5rem' }}
                />

                <div
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    maxHeight: '200px',
                    overflowY: 'auto',
                    padding: '0.35rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.2rem',
                  }}
                >
                  {pickerItems.map((m) => {
                    const checked = campaignModal.itemIds.includes(m.id);
                    return (
                      <label
                        key={m.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.5rem',
                          padding: '0.35rem 0.5rem',
                          borderRadius: '6px',
                          background: checked ? '#fff7ed' : 'transparent',
                          cursor: 'pointer',
                          fontSize: '0.84rem',
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCampaignItem(m.id)}
                          />
                          <span>
                            <strong>{m.name}</strong>{' '}
                            <span style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>({m.category})</span>
                          </span>
                        </span>
                        <span className="mono-num" style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                          {formatRupiah(m.price)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {campaignModal.error && (
                <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>
                  {campaignModal.error}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={campaignSaving}
                  onClick={() => setCampaignModal(null)}
                >
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" disabled={campaignSaving}>
                  {campaignSaving ? 'Menyimpan...' : 'Simpan Periode Diskon'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Modal Tambah Menu Baru (Manager) */}
      {addMenuModal && (
        <div
          className="modal-backdrop"
          onClick={() => !addMenuSaving && setAddMenuModal(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-menu-modal-title"
        >
          <form
            className="modal-box card-elevated"
            onSubmit={handleCreateMenu}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="add-menu-modal-title" style={{ margin: '0 0 0.25rem 0', fontSize: '1.15rem' }}>
              Tambah Menu Baru
            </h2>
            <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: '0.85rem' }}>
              Menu baru akan langsung muncul di katalog Kasir dan diarahkan ke stasiun Kitchen/Bar sesuai pilihan.
            </div>

            <div style={{ marginBottom: '0.7rem' }}>
              <label htmlFor="new-menu-name" style={{ display: 'block', fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                Nama Menu *
              </label>
              <input
                id="new-menu-name"
                type="text"
                className="input"
                placeholder="Contoh: Nasi Goreng Spesial"
                value={addMenuModal.name}
                onChange={(e) => setAddMenuModal((prev) => ({ ...prev, name: e.target.value, error: '' }))}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.65rem', marginBottom: '0.7rem' }}>
              <div>
                <label htmlFor="new-menu-category" style={{ display: 'block', fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                  Kategori *
                </label>
                <input
                  id="new-menu-category"
                  type="text"
                  list="existing-menu-categories"
                  className="input"
                  placeholder="Pilih atau ketik kategori baru"
                  value={addMenuModal.category}
                  onChange={(e) => setAddMenuModal((prev) => ({ ...prev, category: e.target.value, error: '' }))}
                />
                <datalist id="existing-menu-categories">
                  {existingCategories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>

              <div>
                <label htmlFor="new-menu-price" style={{ display: 'block', fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                  Harga (Rp) *
                </label>
                <input
                  id="new-menu-price"
                  type="number"
                  min="0"
                  className="input mono-num"
                  placeholder="Contoh: 25000"
                  value={addMenuModal.price}
                  onChange={(e) => setAddMenuModal((prev) => ({ ...prev, price: e.target.value, error: '' }))}
                />
              </div>
            </div>

            <div style={{ marginBottom: '0.8rem' }}>
              <div style={{ fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                Stasiun Persiapan *
              </div>
              <div className="table-chips" style={{ marginBottom: 0 }}>
                {[
                  { key: 'kitchen', label: 'Kitchen (Makanan)' },
                  { key: 'bar', label: 'Bar (Minuman / Roti Bakar)' },
                ].map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    className={`chip ${addMenuModal.station === st.key ? 'selected' : ''}`}
                    onClick={() => setAddMenuModal((prev) => ({ ...prev, station: st.key, error: '' }))}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginBottom: '0.85rem' }}>
              <div style={{ fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                Foto Menu (Opsional)
              </div>
              {addMenuModal.imageUrl && (
                <div style={{ marginBottom: '0.5rem' }}>
                  <img
                    src={addMenuModal.imageUrl}
                    alt="Preview menu baru"
                    style={{ width: '100%', maxHeight: '150px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--border)' }}
                  />
                </div>
              )}
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                <label className="btn btn-secondary btn-compact" style={{ cursor: 'pointer' }}>
                  {addMenuModal.imageUrl ? 'Ganti Foto' : 'Pilih Foto'}
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      handleAddMenuFile(file);
                    }}
                  />
                </label>
                {addMenuModal.imageUrl && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    onClick={() => setAddMenuModal((prev) => ({ ...prev, imageUrl: '' }))}
                  >
                    Hapus Foto
                  </button>
                )}
              </div>
            </div>

            {addMenuModal.error && (
              <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>
                {addMenuModal.error}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={addMenuSaving}
                onClick={() => setAddMenuModal(null)}
              >
                Batal
              </button>
              <button type="submit" className="btn btn-primary" disabled={addMenuSaving}>
                {addMenuSaving ? 'Menyimpan...' : 'Simpan Menu'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
