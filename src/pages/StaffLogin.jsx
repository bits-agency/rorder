import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useMutation, useSession } from '../api/react';
import { DEMO_MODE } from '../config';
import { isPlatformStaff } from '../data/platformRoles';
import { isStandalonePwa, useDocumentMeta, useNoIndex } from '../utils/hooks';

const home = (session) => {
  if (isPlatformStaff(session.role) || session.role === 'platform_admin') return '/platform';
  return `/staff/${session.tenantSlug}/orders`;
};

export default function StaffLogin() {
  const session = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [login, { pending }] = useMutation('login', { silent: true });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [demoStaff, setDemoStaff] = useState([]);
  useDocumentMeta('Sign in · roder');
  useNoIndex();

  useEffect(() => {
    if (import.meta.env.VITE_DEMO_MODE === 'true') {
      import('../data/tenants').then((m) => setDemoStaff(m.DEMO_STAFF || [])).catch(() => {});
    }
  }, []);

  const target = (s) => (location.state?.from && !isPlatformStaff(s.role) && s.role !== 'platform_admin' ? location.state.from : home(s));
  if (session) return <Navigate to={target(session)} replace />;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const result = await login({ email: email.trim(), password });
    if (result.ok) navigate(target(result.session), { replace: true });
    else setError(result.error);
  };

  return (
    <div className="center-page">
      <form className="auth-card" onSubmit={submit}>
        {!isStandalonePwa() && (
          <Link to="/" className="muted tiny" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <ArrowLeft size={14} /> Back to home
          </Link>
        )}
        <div>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
            <img src="/rorder-logo.png" alt="roder" style={{ height: 48, width: 'auto', borderRadius: 10, objectFit: 'contain' }} />
          </div>
          <h1>Sign in to your restaurant</h1>
          <p className="muted" style={{ marginTop: 6 }}>Sign in to manage your orders, kitchen display, and menu.</p>
        </div>
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Password</span>
            <Link to="/staff/forgot-password" style={{ color: 'var(--brand-strong)', fontSize: '0.76rem' }}>Forgot password?</Link>
          </span>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
        <p className="tiny" style={{ textAlign: 'center' }}>New restaurant? <Link to="/signup" style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>Start your free pilot</Link></p>

        {DEMO_MODE && (
          <div className="card card-cream" style={{ padding: 14, boxShadow: 'none' }}>
            <p className="tiny" style={{ marginBottom: 8 }}><b>Demo accounts</b> (mock login, no real security)</p>
            <div style={{ display: 'grid', gap: 6 }}>
              {demoStaff.map((u) => (
                <button key={u.id} type="button" className="btn btn-light btn-sm" style={{ justifyContent: 'space-between' }}
                  onClick={() => { setEmail(u.email); setPassword(u.password); setError(''); }}>
                  <span>{u.name}</span>
                  <span className="tiny">{isPlatformStaff(u.role) || u.role === 'platform_admin' || !u.tenantId ? 'Platform' : `${u.tenantId.replace('t-', '')} · ${u.role}`}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="tiny" style={{ textAlign: 'center', marginTop: 10 }}>
          <Link to="/admin" className="muted" style={{ textDecoration: 'underline' }}>Platform Administrator Portal</Link>
        </p>
      </form>
    </div>
  );
}
