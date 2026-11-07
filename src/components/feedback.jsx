import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import Modal from './Modal';

// Toasts (non-blocking messages) and confirm dialogs (blocking yes/no) shared app-wide.
// Both replace window.alert/confirm, which are not accessible or themeable.

const FeedbackContext = createContext(null);

export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const counter = useRef(0);

  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const push = useCallback((kind, message) => {
    const id = ++counter.current;
    setToasts((t) => [...t.slice(-3), { id, kind, message }]);
    setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 4000);
  }, [dismiss]);

  const confirm = useCallback(
    (options) => new Promise((resolve) => setDialog({ ...options, resolve })),
    [],
  );

  const closeDialog = (answer) => {
    dialog?.resolve(answer);
    setDialog(null);
  };

  const api = useMemo(
    () => ({
      toast: { success: (m) => push('success', m), error: (m) => push('error', m), info: (m) => push('info', m) },
      confirm,
    }),
    [push, confirm],
  );

  return (
    <FeedbackContext.Provider value={api}>
      {children}
      <div className="toasts" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            <span>{t.message}</span>
            <button type="button" className="toast-x" aria-label="Dismiss message" onClick={() => dismiss(t.id)}>×</button>
          </div>
        ))}
      </div>
      {dialog && (
        <Modal label={dialog.title} onClose={() => closeDialog(false)} width={440}>
          <div className="sheet-body">
            <h2>{dialog.title}</h2>
            {dialog.body && <p className="muted">{dialog.body}</p>}
            <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-light" onClick={() => closeDialog(false)}>{dialog.cancelLabel ?? 'Cancel'}</button>
              <button type="button" data-autofocus className={`btn ${dialog.danger ? 'btn-danger-solid' : 'btn-primary'}`} onClick={() => closeDialog(true)}>
                {dialog.confirmLabel ?? 'Confirm'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </FeedbackContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useFeedback() {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error('useFeedback must be used inside <FeedbackProvider>');
  return ctx;
}
