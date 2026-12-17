import { useCallback, useEffect, useRef, useState } from 'react';
import Modal from './Modal';
import { api } from '../api/client';

// Confirms that the customer controls the phone number before a cash order is accepted. This stops
// fake orders to other people's addresses. Calls requestOtp/verifyOtp (docs/API.md).
export default function OtpModal({ tenantId, phone, onVerified, onClose }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [demoCode, setDemoCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [sendError, setSendError] = useState('');
  const started = useRef(false);

  const send = useCallback(async () => {
    setSendError('');
    const result = await api.requestOtp({ tenantId, phone });
    if (result.ok) {
      setDemoCode(result.demoCode ?? '');
      setCooldown(result.resendInSec ?? 30);
    } else {
      setSendError(result.error);
    }
  }, [tenantId, phone]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    send();
  }, [send]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const result = await api.verifyOtp({ tenantId, phone, code });
    setBusy(false);
    if (result.ok) onVerified();
    else setError(result.error);
  };

  return (
    <Modal label="Verify your phone number" onClose={onClose} width={420}>
      <form className="sheet-body" onSubmit={submit}>
        <div>
          <h2>Verify your phone</h2>
          <p className="muted" style={{ marginTop: 6 }}>
            We sent a 6-digit code via <b>SMS</b> to <b>{phone}</b>. Enter it below to confirm your number before the restaurant starts cooking.
          </p>
        </div>
        {demoCode && <p className="banner banner-warn" style={{ margin: 0 }}>Demo mode: your code is <b>{demoCode}</b>. A real code arrives by SMS or WhatsApp.</p>}
        {sendError && <p className="error-text" role="alert">{sendError}</p>}
        <label className="field">
          <span>6-digit code</span>
          <input
            className="input otp-input"
            data-autofocus
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            aria-invalid={!!error}
          />
          {error && <span className="error-text" role="alert">{error}</span>}
        </label>
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn btn-light btn-sm" disabled={cooldown > 0} onClick={send}>
            {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
          </button>
          <span className="row-wrap">
            <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={code.length !== 6 || busy}>{busy ? 'Checking…' : 'Verify and order'}</button>
          </span>
        </div>
      </form>
    </Modal>
  );
}
