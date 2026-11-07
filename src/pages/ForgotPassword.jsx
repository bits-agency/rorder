import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound } from 'lucide-react';
import { useMutation } from '../api/react';
import { useDocumentMeta, useNoIndex } from '../utils/hooks';

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [requestReset, { pending }] = useMutation('requestPasswordReset', { silent: true });
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useDocumentMeta('Reset your password · rorder');
  useNoIndex();

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const result = await requestReset({ email });
    if (result.ok) {
      setSent(true);
      setMessage(result.message || 'If that email is registered, a 6-digit reset code was sent.');
      if (result.demoCode) {
        setMessage(`${result.message || 'Reset code sent.'} (Demo code: ${result.demoCode})`);
      }
    } else {
      setError(result.error);
    }
  };

  return (
    <div className="center-page">
      <form className="auth-card" onSubmit={submit}>
        <Link to="/staff/login" className="muted tiny" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <ArrowLeft size={14} /> Back to sign in
        </Link>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <img src="/rorder-logo.png" alt="rorder" style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover' }} />
            <span className="avatar"><KeyRound size={18} /></span>
          </div>
          <h1>Reset your password</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            {sent
              ? 'Check your inbox or SMS for your 6-digit code.'
              : 'Enter your restaurant email to receive a password reset code.'}
          </p>
        </div>

        {sent ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="banner banner-ok" role="status">
              {message}
            </div>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => navigate('/staff/reset-password', { state: { email } })}
            >
              Enter reset code & choose new password
            </button>
            <button
              type="button"
              className="btn btn-light btn-sm"
              onClick={() => setSent(false)}
            >
              Try another email
            </button>
          </div>
        ) : (
          <>
            <label className="field">
              <span>Staff account email</span>
              <input
                className="input"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. manager@mamaput.ng"
                required
              />
            </label>
            {error && <p className="error-text" role="alert">{error}</p>}
            <button className="btn btn-primary btn-block" disabled={pending}>
              {pending ? 'Sending reset code…' : 'Send reset code'}
            </button>
          </>
        )}
      </form>
    </div>
  );
}

