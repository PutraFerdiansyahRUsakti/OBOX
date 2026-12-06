import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { isSoundEnabled, playOrderChime, setSoundEnabled, unlockAudio } from '../sound';

const NAV_ITEMS = [
  { to: '/order', label: 'Order (Waiter/Kasir)', roles: ['kasir', 'manager'] },
  { to: '/kitchen', label: 'Kitchen (Makanan)', roles: ['kitchen', 'manager'] },
  { to: '/bar', label: 'Bar (Minuman)', roles: ['kasir', 'manager'] },
  { to: '/dashboard', label: 'Dashboard Manager', roles: ['manager'] },
];

export default function Navbar({ user, onLogout }) {
  const [showGuide, setShowGuide] = useState(false);
  const [soundOn, setSoundOn] = useState(isSoundEnabled);
  const visibleLinks = user
    ? NAV_ITEMS.filter((item) => item.roles.includes(user.role))
    : [];

  function handleToggleSound() {
    const next = !soundOn;
    setSoundEnabled(next);
    setSoundOn(next);
    if (next) {
      unlockAudio();
      playOrderChime();
    }
  }

  useEffect(() => {
    if (!showGuide) return;
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        setShowGuide(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showGuide]);

  return (
    <>
      <header className="navbar">
        <div className="brand">
          <img
            src="/logo-orangebox.png"
            alt="Logo OrangeBox Food Corner"
            width="40"
            height="31"
            className="brand-logo"
          />
          <span>OBoxResto&amp;Cafe</span>
        </div>

        {user && (
          <nav className="nav-links" aria-label="Navigasi utama">
            {visibleLinks.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          {user && (
            <button
              type="button"
              className={`btn btn-compact ${soundOn ? 'btn-secondary' : 'btn-secondary'}`}
              onClick={handleToggleSound}
              title="Aktifkan atau matikan suara notifikasi"
            >
              {soundOn ? 'Suara: Aktif' : 'Suara: Mati'}
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => setShowGuide(true)}>
            Panduan Singkat
          </button>
          {user && (
            <>
              <span style={{ fontSize: '0.84rem', color: 'var(--muted)', fontWeight: 600 }}>
                {user.display_name} ({user.role})
              </span>
              <button type="button" className="btn btn-secondary" onClick={onLogout}>
                Keluar
              </button>
            </>
          )}
        </div>
      </header>

      {showGuide && (
        <div
          className="modal-backdrop"
          onClick={() => setShowGuide(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="guide-modal-title"
        >
          <div className="modal-box card-elevated" onClick={(e) => e.stopPropagation()}>
            <h2 id="guide-modal-title" style={{ marginTop: 0 }}>
              Panduan Penggunaan OBoxResto&amp;Cafe
            </h2>
            <ol style={{ paddingLeft: '1.2rem', lineHeight: 1.6 }}>
              <li>
                <strong>Waiter / Kasir (/order &amp; /bar):</strong> Pilih nomor meja, isi nama pelanggan (opsional), pilih menu beserta catatan khusus bila ada, lalu klik <strong>Kirim Pesanan</strong>. Minuman dan Roti Bakar ditangani di layar <strong>/bar</strong>.
              </li>
              <li>
                <strong>Dapur (/kitchen):</strong> Pesanan makanan masuk otomatis secara real-time berurutan dari yang paling awal (FIFO). Klik <strong>Mulai Masak</strong> (Cooking), lalu klik <strong>Tandai Ready to Serve</strong>.
              </li>
              <li>
                <strong>Notifikasi Kasir/Waiter:</strong> Saat makanan dari Kitchen berubah menjadi <em>Ready to Serve</em>, pemberitahuan langsung muncul di panel atas halaman <strong>/order</strong>.
              </li>
              <li>
                <strong>Manager (/dashboard):</strong> Memantau seluruh pesanan aktif, penghasilan kotor, serta menu terlaris bulan ini secara real-time.
              </li>
            </ol>
            <div style={{ textAlign: 'right', marginTop: '1rem' }}>
              <button type="button" className="btn btn-primary" onClick={() => setShowGuide(false)}>
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
