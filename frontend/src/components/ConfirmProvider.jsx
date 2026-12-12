import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const resolverRef = useRef(null);

  const closeDialog = useCallback((result) => {
    setDialog(null);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    if (resolve) resolve(result);
  }, []);

  const confirm = useCallback((options) => {
    return new Promise((resolve) => {
      if (resolverRef.current) {
        resolverRef.current(false);
      }
      resolverRef.current = resolve;
      setDialog({
        title: options?.title || 'Konfirmasi Tindakan',
        message: options?.message || 'Apakah Anda yakin ingin melanjutkan?',
        confirmLabel: options?.confirmLabel || 'Ya, Lanjutkan',
        cancelLabel: options?.cancelLabel || 'Batal',
        tone: options?.tone || 'danger', // 'danger' | 'warning' | 'primary'
      });
    });
  }, []);

  useEffect(() => {
    if (!dialog) return undefined;
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        closeDialog(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialog, closeDialog]);

  const badgeColors =
    dialog?.tone === 'primary'
      ? { bg: '#fff7ed', color: '#c2410c', border: '#fdba74', symbol: 'i' }
      : dialog?.tone === 'warning'
      ? { bg: '#fef3c7', color: '#b45309', border: '#fde68a', symbol: '!' }
      : { bg: '#fef2f2', color: '#dc2626', border: '#fecaca', symbol: '!' };

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}

      {dialog && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 120 }}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="custom-confirm-title"
          aria-describedby="custom-confirm-desc"
          onClick={() => closeDialog(false)}
        >
          <div
            className="modal-box card-elevated"
            style={{ maxWidth: '420px', padding: '1.35rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem', marginBottom: '1.1rem' }}>
              <div
                aria-hidden="true"
                style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '999px',
                  background: badgeColors.bg,
                  color: badgeColors.color,
                  border: `1px solid ${badgeColors.border}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 900,
                  fontSize: '1.15rem',
                  flexShrink: 0,
                }}
              >
                {badgeColors.symbol}
              </div>

              <div style={{ minWidth: 0 }}>
                <h2 id="custom-confirm-title" style={{ margin: '0 0 0.3rem 0', fontSize: '1.08rem' }}>
                  {dialog.title}
                </h2>
                <p
                  id="custom-confirm-desc"
                  style={{ margin: 0, fontSize: '0.88rem', color: 'var(--muted)', lineHeight: 1.5 }}
                >
                  {dialog.message}
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => closeDialog(false)}
              >
                {dialog.cancelLabel}
              </button>
              <button
                type="button"
                className={`btn ${dialog.tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
                autoFocus
                onClick={() => closeDialog(true)}
              >
                {dialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error('useConfirm harus dipakai di dalam ConfirmProvider');
  }
  return ctx;
}
