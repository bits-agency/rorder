import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { ArrowLeft, ChefHat, Lock } from 'lucide-react';
import { useMutation, useSession } from '../api/react';
import { DEMO_MODE } from '../config';
import { isPlatformStaff } from '../data/platformRoles';
import { themeStyle } from '../utils/color';
import { useDocumentMeta, useNoIndex } from '../utils/hooks';

export default function RestaurantStaffLogin() {
  const { tenant, basePath } = useOutletContext();
  const base = basePath ?? `/${tenant.slug}`;
  const session = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [login, { pending }] = useMutation('login', { silent: true });

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [demoStaff, setDemoStaff] = useState([]);

  useEffect(() => {
    if (import.meta.env.VITE_DEMO_MODE === 'true') {
      import('../data/tenants').then((m) => setDemoStaff(m.DEMO_STAFF || [])).catch(() => {});
    }
  }, []);

  useDocumentMeta(`${tenant.name} Staff Portal · roder`, tenant.brandColor, tenant.logo);
  useNoIndex();

  // Only auto-redirect restaurant staff who belong to this exact restaurant.
  // Platform admins (Superadmin) still see the login form so they can test or switch accounts,
  // with an optional shortcut banner to jump straight into this restaurant's console.
  if (session && session.tenantId === tenant.id) {
    const target = location.state?.from || `/staff/${tenant.slug}/orders`;
    return <Navigate to={target} replace />;
  }

  const isPlatformSignedIn = Boolean(session && isPlatformStaff(session.role));

  const submit = async (e) => {
    e.preventDefault();
    setError('');

    const result = await login({ email: email.trim(), password });
    if (result.ok) {
      const s = result.session;
      if (!isPlatformStaff(s.role) && s.tenantId !== tenant.id) {
        setError(`This account does not belong to ${tenant.name}. Please sign in to your assigned restaurant portal.`);
        return;
      }
      const destination = location.state?.from || `/staff/${tenant.slug}/orders`;
      navigate(destination, { replace: true });
    } else {
      setError(result.error || 'Incorrect email or password.');
    }
  };

  const restaurantStaff = demoStaff.filter((s) => s.tenantId === tenant.id);

  return (
    <div
      className="center-page"
      style={{
        ...themeStyle(tenant.brandColor),
        minHeight: '100vh',
        padding: '16px',
        background: '#f8fafc',
      }}
    >
      <form
        className="auth-card"
        onSubmit={submit}
        style={{
          maxWidth: 440,
          borderRadius: 20,
          boxShadow: '0 10px 25px -5px rgba(0,0,0,0.06), 0 8px 10px -6px rgba(0,0,0,0.04)',
        }}
      >
        <Link
          to={base || '/'}
          className="muted tiny"
          style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}
        >
          <ArrowLeft size={14} /> Back to {tenant.name} menu
        </Link>

        <div style={{ textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <img
              src="/rorder-logo.png"
              alt="roder"
              style={{ height: 44, width: 'auto', borderRadius: 10, objectFit: 'contain' }}
            />
            {tenant.logo && (
              <>
                <span className="muted" aria-hidden="true" style={{ fontWeight: 700 }}>×</span>
                <img
                  src={tenant.logo}
                  alt={tenant.name}
                  style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover', border: '1px solid var(--line)' }}
                />
              </>
            )}
          </div>
          <span className="chip chip-brand" style={{ fontSize: '0.75rem', padding: '2px 10px' }}>
            Staff Portal
          </span>
          <h1 style={{ fontSize: '1.35rem', margin: '6px 0 0 0' }}>{tenant.name}</h1>
          <p className="muted" style={{ fontSize: '0.86rem', marginTop: 6 }}>
            Sign in to access your kitchen screen, live orders, and rider dispatch.
          </p>
        </div>

        {isPlatformSignedIn && (
          <div
            className="alert alert-info"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: '0.84rem',
              padding: '10px 12px',
              borderRadius: 12,
              background: '#fff7ed',
              border: '1px solid #fed7aa',
              color: '#9a3412',
            }}
          >
            <span>
              You are currently signed in as <b>{session.name}</b> (Platform). Sign in as {tenant.name} staff below, or jump straight to their console:
            </span>
            <Link
              to={location.state?.from || `/staff/${tenant.slug}/orders`}
              className="btn btn-sm btn-soft"
              style={{ alignSelf: 'flex-start' }}
            >
              Open {tenant.name} Console →
            </Link>
          </div>
        )}

        <label className="field">
          <span>Staff Email</span>
          <input
            className="input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={`staff@${tenant.slug}.ng`}
            required
          />
        </label>

        <label className="field">
          <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Password</span>
            <Link to="/staff/forgot-password" style={{ color: 'var(--brand-strong)', fontSize: '0.76rem' }}>
              Forgot password?
            </Link>
          </span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
          />
        </label>

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        <button
          className="btn btn-primary btn-block"
          style={{ padding: '12px', fontSize: '0.95rem', fontWeight: 700 }}
          disabled={pending}
        >
          {pending ? 'Signing in…' : `Sign in to ${tenant.name}`}
        </button>

        {DEMO_MODE && restaurantStaff.length > 0 && (
          <div className="card card-cream" style={{ padding: 12, boxShadow: 'none', borderRadius: 12 }}>
            <p className="tiny" style={{ marginBottom: 6 }}>
              <b>Demo staff accounts</b> (click to test roles):
            </p>
            <div style={{ display: 'grid', gap: 6 }}>
              {restaurantStaff.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="btn btn-light btn-sm"
                  style={{ justifyContent: 'space-between', padding: '6px 10px', fontSize: '0.8rem' }}
                  onClick={() => {
                    setEmail(u.email);
                    setPassword(u.password);
                    setError('');
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {u.role === 'kitchen' ? <ChefHat size={14} /> : <Lock size={14} />}
                    <b>{u.name}</b>
                  </span>
                  <span className="tiny chip" style={{ textTransform: 'capitalize' }}>
                    {u.role}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
