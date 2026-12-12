import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { clearAuthSession, getDefaultRouteForRole, getStoredUser } from './api';
import Navbar from './components/Navbar';
import StationBoard from './components/StationBoard';
import { ToastProvider } from './components/ToastProvider';
import { ConfirmProvider } from './components/ConfirmProvider';
import OrderPage from './pages/OrderPage';
import DashboardPage from './pages/DashboardPage';
import LoginPage from './pages/LoginPage';
import { unlockAudio } from './sound';

function RequireRole({ user, allowedRoles, children }) {
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getDefaultRouteForRole(user.role)} replace />;
  }
  return children;
}

export default function App() {
  const [user, setUser] = useState(getStoredUser);

  useEffect(() => {
    const onFirstInteract = () => {
      unlockAudio();
      window.removeEventListener('pointerdown', onFirstInteract);
    };
    window.addEventListener('pointerdown', onFirstInteract, { once: true });
    return () => window.removeEventListener('pointerdown', onFirstInteract);
  }, []);

  function handleLogout() {
    clearAuthSession();
    setUser(null);
  }

  return (
    <ToastProvider>
      <ConfirmProvider>
        <BrowserRouter>
        <Navbar user={user} onLogout={handleLogout} />
      <main>
        <Routes>
          <Route
            path="/login"
            element={
              user ? (
                <Navigate to={getDefaultRouteForRole(user.role)} replace />
              ) : (
                <LoginPage onLoginSuccess={setUser} />
              )
            }
          />
          <Route
            path="/"
            element={
              <Navigate
                to={user ? getDefaultRouteForRole(user.role) : '/login'}
                replace
              />
            }
          />
          <Route
            path="/order"
            element={
              <RequireRole user={user} allowedRoles={['kasir', 'manager']}>
                <OrderPage />
              </RequireRole>
            }
          />
          <Route
            path="/kitchen"
            element={
              <RequireRole user={user} allowedRoles={['kitchen', 'manager']}>
                <StationBoard
                  key="kitchen"
                  station="kitchen"
                  title="Layar Dapur: Kitchen (Makanan)"
                  actionCookingLabel="Mulai Masak"
                />
              </RequireRole>
            }
          />
          <Route
            path="/bar"
            element={
              <RequireRole user={user} allowedRoles={['kasir', 'manager']}>
                <StationBoard
                  key="bar"
                  station="bar"
                  title="Layar Kasir / Bartender: Bar (Minuman & Roti Bakar)"
                  actionCookingLabel="Mulai Buat"
                />
              </RequireRole>
            }
          />
          <Route
            path="/dashboard"
            element={
              <RequireRole user={user} allowedRoles={['manager']}>
                <DashboardPage />
              </RequireRole>
            }
          />
        </Routes>
      </main>
    </BrowserRouter>
      </ConfirmProvider>
    </ToastProvider>
  );
}
