import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDefaultRouteForRole, login, setAuthSession } from '../api';

const ROLE_PRESETS = [
  { username: 'kasir', label: 'Waiter / Kasir' },
  { username: 'kitchen', label: 'Kitchen Crew' },
  { username: 'manager', label: 'Manager' },
];

export default function LoginPage({ onLoginSuccess }) {
  const navigate = useNavigate();
  const [username, setUsername] = useState('kasir');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Username dan PIN/password wajib diisi.');
      return;
    }

    setLoading(true);
    try {
      const res = await login(username.trim(), password);
      setAuthSession(res.token, res.user);
      onLoginSuccess(res.user);
      navigate(getDefaultRouteForRole(res.user.role), { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: '440px', marginTop: '2.5rem' }}>
      <form className="card card-elevated" onSubmit={handleSubmit}>
        <div style={{ textAlign: 'center', marginBottom: '1.1rem' }}>
          <img
            src="/logo-orangebox-circle.png"
            alt="Logo OrangeBox Food Corner"
            width="96"
            height="96"
            style={{ objectFit: 'contain', borderRadius: '50%', display: 'block', margin: '0 auto 0.55rem auto' }}
          />
          <h1 style={{ margin: 0, fontWeight: 800, fontSize: '1.45rem', color: 'var(--primary-ink)' }}>
            OBoxResto&amp;Cafe
          </h1>
          <p style={{ fontSize: '0.9rem', color: 'var(--muted)', margin: '0.25rem 0 0 0' }}>
            Masuk sesuai peran Anda untuk mengakses sistem
          </p>
        </div>

        {error && <div className="alert alert-error" role="alert">{error}</div>}

        <div style={{ fontWeight: 600, fontSize: '0.86rem', marginBottom: '0.35rem' }}>
          Pilih Peran Cepat
        </div>
        <div className="table-chips" style={{ marginBottom: '0.9rem' }}>
          {ROLE_PRESETS.map((preset) => (
            <button
              key={preset.username}
              type="button"
              className={`chip ${username === preset.username ? 'selected' : ''}`}
              onClick={() => setUsername(preset.username)}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <label
          htmlFor="login-username"
          style={{ display: 'block', fontWeight: 600, fontSize: '0.86rem', marginBottom: '0.35rem' }}
        >
          Username
        </label>
        <input
          id="login-username"
          type="text"
          className="input"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="kasir / kitchen / manager"
          style={{ marginBottom: '0.85rem' }}
        />

        <label
          htmlFor="login-password"
          style={{ display: 'block', fontWeight: 600, fontSize: '0.86rem', marginBottom: '0.35rem' }}
        >
          PIN / Password
        </label>
        <input
          id="login-password"
          type="password"
          className="input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Masukkan PIN atau password"
          style={{ marginBottom: '1.1rem' }}
        />

        <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loading}>
          {loading ? 'Memverifikasi...' : 'Masuk ke Sistem'}
        </button>
      </form>
    </div>
  );
}
