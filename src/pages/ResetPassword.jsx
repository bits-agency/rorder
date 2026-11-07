import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, KeyRound } from 'lucide-react';
import { useMutation } from '../api/react';
import { useDocumentMeta, useNoIndex } from '../utils/hooks';

export default function ResetPassword() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [resetPass, { pending }] = useMutation('resetPassword', { silent: true });

  const initialToken = searchParams.get('token') || location.state?.token || '';
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useDocumentMeta('Set new password · rorder');
  useNoIndex();

  const submit = async (e) => {
    e.preventDefault();
    setError('');

    if (!token.trim()) {
      setError('Please provide your reset token or code.');
      return;
    }
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    const result = await resetPass({ token: token.trim(), newPassword });
    if (result.ok) {
      setDone(true);
    } else {
      setError(result.error || 'Failed to reset password. The link or code may have expired.');
    }
  };

  return (
    <div className="center-page">
      <div className="auth-card">
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <img
            src="/rorder-logo.png"
            alt="rorder logo"
            style={{ height: 48, width: 'auto', margin: '0 auto 12px auto', display: 'block', objectFit: 'contain' }}
          />
        </div>

        <Link to="/staff/login" className="muted tiny" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginBottom: 16 }}>
          <ArrowLeft size={14} /> Back to sign in
        </Link>

        {done ? (
          <div style={{ display: 'grid', gap: 16, textAlign: 'center' }}>
            <div style={{ color: 'var(--green-600, #16a34a)', display: 'flex', justifyContent: 'center' }}>
              <CheckCircle2 size={48} />
            </div>
            <h2>Password Updated!</h2>
            <p className="muted" style={{ fontSize: '0.9rem' }}>
              Your password has been changed successfully. You can now log into your restaurant console with your new credentials.
            </p>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => navigate('/staff/login')}
            >
              Sign In to Console
            </button>
          </div>
        ) : (
          <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
            <div>
              <span className="avatar" style={{ marginBottom: 12 }}><KeyRound size={20} /></span>
              <h1 style={{ fontSize: '1.4rem' }}>Set New Password</h1>
              <p className="muted" style={{ marginTop: 4, fontSize: '0.85rem' }}>
                Enter the security reset token and choose a strong password.
              </p>
            </div>

            <label className="field">
              <span>Reset Token or Code</span>
              <input
                className="input"
                type="text"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste reset token here"
                required
              />
            </label>

            <label className="field">
              <span>New Password (min 8 chars)</span>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </label>

            <label className="field">
              <span>Confirm New Password</span>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </label>

            {error && <p className="error-text" role="alert">{error}</p>}

            <button className="btn btn-primary btn-block" disabled={pending}>
              {pending ? 'Updating password…' : 'Update Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

