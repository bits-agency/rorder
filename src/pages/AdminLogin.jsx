import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useMutation, useSession } from '../api/react';
import { useDocumentMeta, useNoIndex } from '../utils/hooks';
import { isPlatformStaff } from '../data/platformRoles';

export default function AdminLogin() {
  const session = useSession();
  const navigate = useNavigate();
  const [login, { pending }] = useMutation('login', { silent: true });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  useDocumentMeta('Platform Administration · rorder');
  useNoIndex();

  if (session && isPlatformStaff(session.role)) {
    return <Navigate to="/platform" replace />;
  }

  const submit = async (e) => {
    e.preventDefault();
    setError('');

    const result = await login({ email: email.trim(), password });
    if (result.ok) {
      if (!isPlatformStaff(result.session.role)) {
        setError('Access denied. This portal is exclusively for BAMIETECH platform personnel.');
        return;
      }
      navigate('/platform', { replace: true });
    } else {
      setError(result.error || 'Invalid administrator credentials.');
    }
  };

  return (
    <div className="center-page" style={{ background: '#0f172a', minHeight: '100vh', padding: '16px' }}>
      <form
        className="auth-card"
        onSubmit={submit}
        style={{
          maxWidth: 420,
          background: '#1e293b',
          color: '#f8fafc',
          border: '1px solid #334155',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.4), 0 8px 10px -6px rgba(0, 0, 0, 0.4)',
        }}
      >
        <Link
          to="/"
          className="muted tiny"
          style={{ display: 'inline-flex', gap: 6, alignItems: 'center', color: '#94a3b8', textDecoration: 'none' }}
        >
          <ArrowLeft size={14} /> Back to main site
        </Link>

        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
            <img
              src="/rorder-logo.png"
              alt="rorder"
              style={{ width: 48, height: 48, borderRadius: 12, objectFit: 'cover' }}
            />
            <span
              className="avatar"
              style={{ background: '#3b82f6', color: '#fff', width: 44, height: 44 }}
            >
              <ShieldCheck size={22} />
            </span>
          </div>

          <span
            style={{
              display: 'inline-block',
              background: '#0284c7',
              color: '#fff',
              fontSize: '0.72rem',
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 4,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
            }}
          >
            BAMIETECH IT SOLUTIONS
          </span>

          <h1 style={{ fontSize: '1.45rem', marginTop: 8, color: '#f8fafc' }}>
            Platform Admin
          </h1>
          <p style={{ marginTop: 4, color: '#94a3b8', fontSize: '0.85rem' }}>
            Superadministrator sign in to manage tenants, subscriptions, and system metrics.
          </p>
        </div>

        <label className="field" style={{ color: '#cbd5e1' }}>
          <span>Administrator Email</span>
          <input
            className="input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ibamidele029@gmail.com"
            style={{
              background: '#0f172a',
              color: '#f8fafc',
              borderColor: '#334155',
            }}
            required
          />
        </label>

        <label className="field" style={{ color: '#cbd5e1' }}>
          <span>Master Password</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            style={{
              background: '#0f172a',
              color: '#f8fafc',
              borderColor: '#334155',
            }}
            required
          />
        </label>

        {error && (
          <div
            className="banner banner-bad"
            role="alert"
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              fontSize: '0.85rem',
              background: '#450a0a',
              borderColor: '#7f1d1d',
              color: '#fca5a5',
            }}
          >
            <ShieldAlert size={16} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <button
          className="btn btn-primary btn-block"
          style={{
            background: '#2563eb',
            borderColor: '#2563eb',
            padding: '12px',
            fontSize: '0.95rem',
            fontWeight: 700,
          }}
          disabled={pending}
        >
          {pending ? 'Authenticating…' : 'Access Platform Dashboard'}
        </button>

        <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
          <button
            type="button"
            className="btn btn-light btn-sm"
            style={{
              background: '#0f172a',
              color: '#38bdf8',
              borderColor: '#334155',
              fontSize: '0.78rem',
              justifyContent: 'space-between',
            }}
            onClick={() => {
              setEmail('ibamidele029@gmail.com');
              setPassword('Akidah22#');
              setError('');
            }}
          >
            <span>BAMIETECH MD (Bamidele Ibrahim)</span>
            <span style={{ color: '#94a3b8' }}>Fill Credentials</span>
          </button>
        </div>

        <p className="tiny" style={{ textAlign: 'center', color: '#64748b', margin: '4px 0 0 0' }}>
          Restricted access. All access attempts are cryptographically logged.
        </p>
      </form>
    </div>
  );
}
