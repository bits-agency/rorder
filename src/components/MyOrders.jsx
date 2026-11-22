import { useState } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import Modal from './Modal';
import { useQuery } from '../api/react';
import { api } from '../api/client';
import { formatNaira } from '../utils/pricing';
import { STATUS_LABELS, isClosed, timeAgo } from '../utils/orders';

// Orders this phone has placed (kept as tokens in localStorage) plus a lookup by code and phone
// digits for orders placed elsewhere. No account needed.
export default function MyOrders({ tenant, tokens, onClose, onNavigate }) {
  const query = useQuery('getOrdersByTokens', { tokens }, { enabled: tokens.length > 0 });
  const [code, setCode] = useState('');
  const [last4, setLast4] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const orders = (query.data?.orders ?? []).filter((o) => o.tenantId === tenant.id).sort((a, b) => b.createdAt - a.createdAt);

  const find = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const result = await api.lookupOrder({ tenantId: tenant.id, code, last4 });
    setBusy(false);
    if (result.ok) onNavigate(result.token);
    else setError(result.error);
  };

  return (
    <Modal label="My orders" onClose={onClose} width={520}>
      <button className="icon-btn close-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
      <div className="sheet-body">
        <h2>My orders</h2>
        {tokens.length > 0 && query.loading && <p className="muted">Loading…</p>}
        {orders.length === 0 && !query.loading && <p className="muted">Orders you place on this phone will appear here.</p>}
        <div style={{ display: 'grid', gap: 10 }}>
          {orders.map((o) => (
            <Link
              key={o.token}
              to={`/restaurant/${tenant.slug}/order/${o.token}`}
              onClick={(e) => {
                if (onNavigate) {
                  e.preventDefault();
                  onNavigate(o.token);
                } else {
                  onClose();
                }
              }}
              className="my-order"
            >
              <span><b>{o.id}</b><span className="tiny"> · {timeAgo(o.createdAt)} · {formatNaira(o.total)}</span></span>
              <span className={`chip ${isClosed(o) ? (['cancelled', 'expired'].includes(o.status) ? 'chip-bad' : 'chip-ok') : 'chip-brand'}`}>{STATUS_LABELS[o.status]}</span>
            </Link>
          ))}
        </div>

        <form onSubmit={find} style={{ display: 'grid', gap: 12, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
          <b>Find an order from another phone</b>
          <div className="row-wrap" style={{ flexWrap: 'nowrap' }}>
            <label className="field" style={{ flex: 1 }}><span>Order code</span>
              <input className="input" placeholder={`${tenant.code}-1041`} value={code} onChange={(e) => setCode(e.target.value)} required /></label>
            <label className="field" style={{ width: 120 }}><span>Last 4 of phone</span>
              <input className="input" inputMode="numeric" maxLength={4} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, ''))} required /></label>
          </div>
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn btn-outline" disabled={busy}>{busy ? 'Searching…' : 'Find order'}</button>
        </form>
      </div>
    </Modal>
  );
}
