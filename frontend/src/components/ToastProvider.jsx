import { createContext, useCallback, useContext, useState } from 'react';
import { playErrorTone, playOrderChime } from '../sound';

const ToastContext = createContext(null);

let nextToastId = 1;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    ({ type = 'info', title, message, sound = false, duration = 4500 }) => {
      const id = nextToastId++;
      setToasts((prev) => [...prev.slice(-4), { id, type, title, message }]);

      if (sound) {
        if (type === 'error') {
          playErrorTone();
        } else {
          playOrderChime();
        }
      }

      if (duration > 0) {
        setTimeout(() => {
          removeToast(id);
        }, duration);
      }
    },
    [removeToast]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="toast-container" aria-live="polite" aria-atomic="true">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.type}`} role="status">
            <div style={{ flex: 1 }}>
              {toast.title && <div className="toast-title">{toast.title}</div>}
              {toast.message && <div className="toast-msg">{toast.message}</div>}
            </div>
            <button
              type="button"
              className="toast-close"
              aria-label="Tutup notifikasi"
              onClick={() => removeToast(toast.id)}
            >
              x
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return { showToast: () => {} };
  }
  return ctx;
}
