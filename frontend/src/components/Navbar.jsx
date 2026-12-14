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
  { to: '/order', label: 'Order / Kasir', roles: ['kasir', 'manager'] },
  { to: '/kitchen', label: 'Kitchen', roles: ['kitchen', 'manager'] },
  { to: '/bar', label: 'Bar', roles: ['kasir', 'manager'] },
  { to: '/dashboard', label: 'Dashboard', roles: ['manager'] },
];

export default function Navbar({ user, onLogout }) {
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

  return (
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
            {user && (
              <>
                <span className="user-pill">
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
  );
}
