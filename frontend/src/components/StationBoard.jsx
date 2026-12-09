import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchTickets, formatTableLabel, formatTime, updateTicketStatus } from '../api';
import { createRoomSocket } from '../socket';
import { useToast } from './ToastProvider';

const STATUS_BADGE = {
  Pending: 'badge-Pending',
  Cooking: 'badge-Cooking',
  'Ready to Serve': 'badge-Ready',
};

const STATUS_CARD_CLASS = {
  Pending: 'ticket-Pending',
  Cooking: 'ticket-Cooking',
  'Ready to Serve': 'ticket-Ready',
};

function formatCountdownMMSS(totalSeconds) {
  const abs = Math.abs(totalSeconds);
  const mins = String(Math.floor(abs / 60)).padStart(2, '0');
  const secs = String(abs % 60).padStart(2, '0');
  return totalSeconds < 0 ? `+${mins}:${secs}` : `${mins}:${secs}`;
}

export default function StationBoard({ station, title, actionCookingLabel }) {
  const { showToast } = useToast();
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const [filter, setFilter] = useState('active'); // 'active' | 'all' | 'Pending' | 'Cooking' | 'Ready to Serve'
  const [connected, setConnected] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const knownTicketIdsRef = useRef(null);

  const hasAiEstimates = useMemo(
    () => tickets.some((t) => Number(t.estimated_minutes) > 0),
    [tickets]
  );

  useEffect(() => {
    if (!hasAiEstimates) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasAiEstimates]);

  const loadTickets = useCallback(async () => {
    try {
      const data = await fetchTickets(station);
      if (knownTicketIdsRef.current === null) {
        knownTicketIdsRef.current = new Set(data.map((t) => t.id));
      } else {
        const newlyArrived = data.filter(
          (t) => !knownTicketIdsRef.current.has(t.id) && t.tab_status !== 'closed'
        );
        data.forEach((t) => knownTicketIdsRef.current.add(t.id));
        if (newlyArrived.length > 0) {
          const first = newlyArrived[0];
          showToast({
            type: 'info',
            title: `Pesanan Baru Masuk (${station === 'kitchen' ? 'Kitchen' : 'Bar'})`,
            message: `${formatTableLabel(first.table_number)} - Tiket #${first.id}`,
            sound: true,
          });
        }
      }
      setTickets(data);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [station, showToast]);

  useEffect(() => {
    knownTicketIdsRef.current = null;
    setLoading(true);
    loadTickets();

    const socket = createRoomSocket(station);
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));

    socket.on('ticket:new', (newTicket) => {
      if (newTicket.station !== station) return;
      if (knownTicketIdsRef.current) {
        knownTicketIdsRef.current.add(newTicket.id);
      }
      setTickets((prev) => {
        if (prev.some((t) => t.id === newTicket.id)) return prev;
        showToast({
          type: 'info',
          title: `Pesanan Baru Masuk (${station === 'kitchen' ? 'Kitchen' : 'Bar'})`,
          message: `${formatTableLabel(newTicket.table_number)} - Tiket #${newTicket.id}`,
          sound: true,
        });
        return [newTicket, ...prev].sort(
          (a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id
        );
      });
    });

    socket.on('ticket:updated', (updatedTicket) => {
      if (updatedTicket.station !== station) return;
      setTickets((prev) =>
        prev.map((t) => (t.id === updatedTicket.id ? updatedTicket : t))
      );
    });

    socket.on('order:updated', () => {
      loadTickets();
    });

    socket.on('order:tab_updated', () => {
      loadTickets();
    });

    // Fallback polling setiap 3 detik jika koneksi real-time tidak aktif (misal di Vercel)
    const interval = setInterval(() => {
      if (!socket.connected) {
        loadTickets();
      }
    }, 3000);

    return () => {
      clearInterval(interval);
      socket.disconnect();
    };
  }, [station, loadTickets]);

  async function handleAdvanceStatus(ticket) {
    const nextStatus = ticket.status === 'Pending' ? 'Cooking' : 'Ready to Serve';
    setUpdatingId(ticket.id);
    setError('');
    setSuccessMsg('');

    try {
      const updated = await updateTicketStatus(ticket.id, nextStatus);
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      const msg = `Tiket #${ticket.id} (${formatTableLabel(ticket.table_number)}) diperbarui ke ${nextStatus}.`;
      setSuccessMsg(msg);
      showToast({ type: 'success', title: 'Status Diperbarui', message: msg });
    } catch (err) {
      setError(err.message);
      showToast({ type: 'error', title: 'Gagal Mengubah Status', message: err.message, sound: true });
      loadTickets();
    } finally {
      setUpdatingId(null);
    }
  }

  const openTickets = useMemo(
    () => tickets.filter((t) => t.tab_status !== 'closed'),
    [tickets]
  );

  const kpiCounts = useMemo(() => {
    const pending = openTickets.filter((t) => t.status === 'Pending').length;
    const cooking = openTickets.filter((t) => t.status === 'Cooking').length;
    const ready = tickets.filter((t) => t.status === 'Ready to Serve' && !t.served_at).length;
    const activeTotal = pending + cooking;
    return { pending, cooking, ready, activeTotal };
  }, [openTickets, tickets]);

  const visibleTickets = useMemo(() => {
    if (filter === 'all') return tickets;
    if (filter === 'active') return openTickets.filter((t) => t.status !== 'Ready to Serve');
    if (filter === 'Ready to Serve') return tickets.filter((t) => t.status === 'Ready to Serve');
    return openTickets.filter((t) => t.status === filter);
  }, [tickets, openTickets, filter]);

  return (
    <div className="container">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.5rem' }}>{title}</h1>
          <div style={{ fontSize: '0.85rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
            Urutan Antrean: <strong>Terbaru di Atas (Waktu Masuk Terkini)</strong> &bull; Status Real-time:{' '}
            <strong style={{ color: connected ? '#059669' : '#b45309' }}>
              {connected ? 'Terhubung' : 'Mode Polling Cadangan'}
            </strong>
          </div>
        </div>

        <button type="button" className="btn btn-secondary" onClick={loadTickets} disabled={loading}>
          {loading ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {/* KPI Ringkasan Antrean (gaya UI-OBOX) */}
      <div className="kds-kpi-grid">
        <div className="kds-kpi-card">
          <span className="kds-kpi-label">Antrean Pending</span>
          <span className="kds-kpi-val">{kpiCounts.pending}</span>
        </div>
        <div className="kds-kpi-card highlight-orange">
          <span className="kds-kpi-label">Sedang Diproses</span>
          <span className="kds-kpi-val orange">{kpiCounts.cooking}</span>
        </div>
        <div className="kds-kpi-card">
          <span className="kds-kpi-label">Siap Diantar</span>
          <span className="kds-kpi-val emerald">{kpiCounts.ready}</span>
        </div>
        <div className="kds-kpi-card">
          <span className="kds-kpi-label">Total Antrean Aktif</span>
          <span className="kds-kpi-val">{kpiCounts.activeTotal}</span>
        </div>
      </div>

      <div className="table-chips" style={{ marginBottom: '1rem' }}>
        {[
          { key: 'active', label: `Antrean Aktif (${openTickets.filter((t) => t.status !== 'Ready to Serve').length})` },
          { key: 'Pending', label: `Pending (${openTickets.filter((t) => t.status === 'Pending').length})` },
          { key: 'Cooking', label: `Cooking (${openTickets.filter((t) => t.status === 'Cooking').length})` },
          { key: 'Ready to Serve', label: `Ready to Serve (${tickets.filter((t) => t.status === 'Ready to Serve').length})` },
          { key: 'all', label: `Semua (${tickets.length})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`chip ${filter === tab.key ? 'selected' : ''}`}
            onClick={() => setFilter(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {successMsg && <div className="alert alert-success">{successMsg}</div>}

      {loading ? (
        <div className="card">Memuat antrean tiket...</div>
      ) : visibleTickets.length === 0 ? (
        <div className="card" style={{ color: 'var(--muted)', textAlign: 'center', padding: '2rem' }}>
          Tidak ada tiket pada filter ini.
        </div>
      ) : (
        <div className="grid-tickets">
          {visibleTickets.map((ticket, index) => {
            const estMinutes = Number(ticket.estimated_minutes);
            const hasEstimate = Number.isFinite(estMinutes) && estMinutes > 0;
            const isReady = ticket.status === 'Ready to Serve';

            let timerClass = '';
            let timerCaption = 'Waktu Masuk';
            let timerDisplay = formatTime(ticket.created_at);

            if (isReady) {
              timerClass = 'ready';
              timerCaption = 'Status';
              timerDisplay = ticket.served_at ? 'DIANTAR' : 'SIAP';
            } else if (hasEstimate) {
              const targetTs = new Date(ticket.created_at).getTime() + estMinutes * 60000;
              const remSec = Math.floor((targetTs - nowMs) / 1000);
              const isLate = remSec < 0;
              const isNear = remSec >= 0 && remSec <= (station === 'bar' ? 60 : 120);
              timerDisplay = formatCountdownMMSS(remSec);
              if (isLate) {
                timerClass = 'late';
                timerCaption = 'Lewat Target';
              } else if (isNear) {
                timerClass = 'warn';
                timerCaption = 'Segera Siap';
              } else {
                timerCaption = 'Est. AI';
              }
            }

            const filledCount = ticket.served_at
              ? 4
              : ticket.status === 'Ready to Serve'
              ? 3
              : ticket.status === 'Cooking'
              ? 2
              : 1;
            const segFillClass =
              ticket.status === 'Ready to Serve'
                ? 'filled-emerald'
                : ticket.status === 'Cooking'
                ? 'filled-orange'
                : 'filled-amber';

            return (
              <div
                key={ticket.id}
                className={`card ticket-card ${STATUS_CARD_CLASS[ticket.status] || ''}`}
                style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.75rem' }}
              >
                <div>
                  <div className="kds-ticket-header">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <span className="mono-num" style={{ fontWeight: 800, fontSize: '1.08rem' }}>
                          #{index + 1} &bull; {formatTableLabel(ticket.table_number)}
                        </span>
                        <span className={`badge ${STATUS_BADGE[ticket.status] || ''}`}>
                          {ticket.served_at ? 'Sudah Diantar' : ticket.status}
                        </span>
                      </div>

                      <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: '0.28rem' }}>
                        Order Harian #{ticket.daily_number || ticket.order_id} (Tiket #{ticket.id}) &bull;{' '}
                        <strong>{ticket.customer_name || '-'}</strong>
                      </div>
                    </div>

                    <div className="kds-timer-col">
                      <span className="kds-timer-caption">{timerCaption}</span>
                      <span className={`kds-timer-box ${timerClass}`}>{timerDisplay}</span>
                      {(isReady || hasEstimate) && (
                        <span className="kds-target-text">
                          Masuk {formatTime(ticket.created_at)}
                          {hasEstimate ? ` \u2022 ${estMinutes}m` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Progress bar 4-segmen */}
                  <div className="kds-seg-bar" aria-label={`Progres status ${ticket.status}`}>
                    {[0, 1, 2, 3].map((segIdx) => (
                      <div key={segIdx} className={`kds-seg ${segIdx < filledCount ? segFillClass : ''}`} />
                    ))}
                  </div>

                  <ul className="kds-items-list">
                    {(ticket.items || []).map((item) => (
                      <li key={item.id} className="kds-item-row">
                        <span className="kds-qty-badge">{item.quantity}x</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{item.name}</div>
                          {item.notes && <div className="kds-item-note">Catatan: {item.notes}</div>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {ticket.status !== 'Ready to Serve' && (
                  <button
                    type="button"
                    className={`btn ${ticket.status === 'Pending' ? 'btn-cooking' : 'btn-ready'}`}
                    disabled={updatingId === ticket.id}
                    onClick={() => handleAdvanceStatus(ticket)}
                  >
                    {updatingId === ticket.id
                      ? 'Memperbarui...'
                      : ticket.status === 'Pending'
                      ? actionCookingLabel
                      : 'Tandai Ready to Serve'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
