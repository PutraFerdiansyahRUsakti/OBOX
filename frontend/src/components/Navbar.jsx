import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  isAudioUnlocked,
  isSoundEnabled,
  onAudioUnlockChange,
  playOrderChime,
  setSoundEnabled,
  unlockAudio,
} from '../sound';

const NAV_ITEMS = [
  { to: '/order', label: 'Order (Waiter/Kasir)', roles: ['kasir', 'manager'] },
  { to: '/kitchen', label: 'Kitchen (Makanan)', roles: ['kitchen', 'manager'] },
  { to: '/bar', label: 'Bar (Minuman)', roles: ['kasir', 'manager'] },
  { to: '/dashboard', label: 'Dashboard Manager', roles: ['manager'] },
];

export default function Navbar({ user, onLogout }) {
  const [showGuide, setShowGuide] = useState(false);
  const [soundOn, setSoundOn] = useState(isSoundEnabled);
  const [unlocked, setUnlocked] = useState(isAudioUnlocked);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const visibleLinks = user
    ? NAV_ITEMS.filter((item) => item.roles.includes(user.role))
    : [];

  useEffect(() => {
    return onAudioUnlockChange(setUnlocked);
  }, []);

  function handleToggleSound() {
    if (soundOn && !unlocked) {
      unlockAudio();
      playOrderChime();
      return;
    }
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
        <div className="navbar-top">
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

          <button
            type="button"
            className="btn btn-secondary btn-compact mobile-nav-toggle"
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? 'Tutup navigasi' : 'Buka navigasi'}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            {mobileMenuOpen ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            )}
          </button>
        </div>

        <div className={`navbar-collapse ${mobileMenuOpen ? 'open' : ''}`}>
          {user && (
            <nav className="nav-links" aria-label="Navigasi utama">
              {visibleLinks.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          )}

          <div className="navbar-actions">
            {user && (
              <button
                type="button"
                className={`btn btn-compact ${soundOn && !unlocked ? 'btn-primary' : 'btn-secondary'}`}
                onClick={handleToggleSound}
                title="Aktifkan atau matikan suara notifikasi"
              >
                {!soundOn ? 'Suara: Mati' : unlocked ? 'Suara: Aktif' : 'Aktifkan Suara'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() => {
                setShowGuide(true);
                setMobileMenuOpen(false);
              }}
            >
              Panduan
            </button>
            {user && (
              <>
                <span style={{ fontSize: '0.82rem', color: 'var(--muted)', fontWeight: 600 }}>
                  {user.display_name}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onLogout();
                  }}
                >
                  Keluar
                </button>
              </>
            )}
          </div>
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
                <strong>Open / Closed Tab &amp; Batal:</strong> Gunakan tab <strong>Open &amp; Closed Tab</strong> untuk menambah item ke meja yang masih terbuka, menutup tab saat sudah bayar, atau membatalkan pesanan bila pelanggan batal.
              </li>
              <li>
                <strong>Dapur (/kitchen):</strong> Pesanan makanan masuk otomatis berurutan (FIFO). Klik <strong>Mulai Masak</strong> (Cooking), lalu klik <strong>Tandai Ready to Serve</strong>.
              </li>
              <li>
                <strong>Manager (/dashboard):</strong> Memantau seluruh pesanan aktif, rekap penghasilan kotor (Closed Tab), menu terlaris, serta upload foto menu.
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
