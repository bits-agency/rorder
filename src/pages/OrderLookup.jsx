import { useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { ArrowLeft, Search } from 'lucide-react';
import AppShell from '../components/AppShell';
import { useMutation } from '../api/react';
import { useDocumentMeta } from '../utils/hooks';

export default function OrderLookup() {
  const { tenant, basePath } = useOutletContext();
  const base = basePath ?? `/restaurant/${tenant.slug}`;
  const navigate = useNavigate();
  const [lookupOrder, { pending }] = useMutation('lookupOrder', { silent: true });

  const [code, setCode] = useState('');
  const [last4, setLast4] = useState('');
  const [error, setError] = useState('');

  useDocumentMeta(`Find your order · ${tenant.name}`, tenant.brandColor, tenant.logo);

  const submit = async (e) => {
    e.preventDefault();
    setError('');

    const trimmedCode = code.trim().toUpperCase();
    const trimmedLast4 = last4.trim();

    if (!trimmedCode) {
      setError('Enter your order code.');
      return;
    }
    if (trimmedLast4.length < 4) {
      setError('Enter the last 4 digits of your phone number.');
      return;
    }

    const result = await lookupOrder({
      tenantId: tenant.id,
      code: trimmedCode,
      last4: trimmedLast4,
    });

    if (result.ok && result.token) {
      navigate(`${base}/order/${result.token}`);
    } else {
      setError(result.error || 'Order not found. Check the code and last 4 digits.');
    }
  };

  return (
    <AppShell tenant={tenant} title="Find your order" backTo={base || '/'}>
      <div style={{ maxWidth: 480, margin: '20px auto', width: '100%' }}>
        <form className="card" onSubmit={submit} style={{ display: 'grid', gap: 16 }}>
          <Link to={base || '/'} className="muted tiny" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <ArrowLeft size={14} /> Back to menu
          </Link>
          <div>
            <h2>Track an active order</h2>
            <p className="muted" style={{ marginTop: 6, fontSize: '0.88rem' }}>
              Lost your tracking link? Enter your order code and phone number to find it.
            </p>
          </div>

          <label className="field">
            <span>Order code (e.g. {tenant.code}-1041)</span>
            <input
              className="input"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder={`${tenant.code}-...`}
              required
            />
          </label>

          <label className="field">
            <span>Last 4 digits of phone number</span>
            <input
              className="input"
              type="tel"
              maxLength={4}
              value={last4}
              onChange={(e) => setLast4(e.target.value.replace(/\D/g, ''))}
              placeholder="e.g. 1100"
              required
            />
          </label>

          {error && <p className="error-text" role="alert">{error}</p>}

          <button className="btn btn-primary btn-block" disabled={pending}>
            <Search size={16} /> {pending ? 'Searching…' : 'Find my order'}
          </button>
        </form>
      </div>
    </AppShell>
  );
}

