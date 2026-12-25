import { useMemo, useState } from 'react';
import { Banknote, CreditCard, Landmark, Minus, Plus, Search, ShoppingBag, X } from 'lucide-react';
import Modal from './Modal';
import { useFeedback } from './feedback';
import { useMutation, useQuery } from '../api/react';
import { calcTotals, formatNaira } from '../utils/pricing';

const PAYMENT_OPTIONS = [
  { id: 'cash', label: 'Cash', icon: Banknote },
  { id: 'transfer', label: 'Transfer', icon: Landmark },
  { id: 'card', label: 'POS Card', icon: CreditCard },
];

// Fast counter/walk-in POS modal: records an in-store buyer's sale, deducts live stock_qty
// from the exact same inventory as online orders, and logs the revenue into Reports.
export default function WalkInPosModal({ tenant, onClose, onRecorded }) {
  const { toast } = useFeedback();
  const menuQuery = useQuery('getMenuAdmin', { tenantId: tenant.id });
  const [recordSale, { pending }] = useMutation('recordWalkInSale', { silent: true });

  const [query, setQuery] = useState('');
  const [cart, setCart] = useState({}); // { [itemId]: qty }
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [customerName, setCustomerName] = useState('');
  const [error, setError] = useState('');
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );

  const items = useMemo(() => (menuQuery.data?.items ?? []).filter((m) => !m.isHidden), [menuQuery.data]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((m) => m.name.toLowerCase().includes(q));
  }, [items, query]);

  const lines = useMemo(() => {
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([itemId, qty]) => {
        const item = items.find((m) => m.id === itemId);
        return item ? { item, qty } : null;
      })
      .filter(Boolean);
  }, [cart, items]);

  const subtotal = lines.reduce((sum, l) => sum + l.item.price * l.qty, 0);
  const totals = calcTotals(subtotal, tenant.vatRate || 0, 0);
  const totalQty = lines.reduce((sum, l) => sum + l.qty, 0);

  const adjust = (item, delta) => {
    setError('');
    setCart((prev) => {
      const current = prev[item.id] || 0;
      const maxAllowed = item.stockQty !== null && item.stockQty !== undefined ? item.stockQty : 99;
      const next = Math.max(0, Math.min(maxAllowed, current + delta));
      if (next === 0) {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      }
      return { ...prev, [item.id]: next };
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    if (lines.length === 0) {
      setError('Tap at least one dish to add to this walk-in sale.');
      return;
    }
    setError('');
    const res = await recordSale({
      tenantId: tenant.id,
      lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty })),
      paymentMethod,
      customerName: customerName.trim() || 'Walk-in Customer',
      idempotencyKey,
    });
    if (res.ok) {
      toast.success(`Walk-in sale ${res.order?.id || ''} recorded (${formatNaira(totals.total)}). Stock updated.`);
      onRecorded?.(res.order);
      onClose();
    } else {
      setError(res.error || 'Could not record walk-in sale.');
    }
  };

  return (
    <Modal label="Record walk-in sale" onClose={onClose} width={680}>
      <button type="button" className="icon-btn close-btn" onClick={onClose} aria-label="Close">
        <X size={18} />
      </button>

      <form onSubmit={submit}>
        <div className="sheet-body" style={{ display: 'grid', gap: 14 }}>
          <div style={{ paddingRight: 32 }}>
            <h2 style={{ margin: 0, fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShoppingBag size={18} /> Walk-in / Counter Sale (POS)
            </h2>
            <p className="tiny muted" style={{ margin: '4px 0 0' }}>
              Deducts from your live food inventory immediately and adds the sale to your daily report.
            </p>
          </div>

          <label className="searchbar" style={{ height: 40 }}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search dishes…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>

          <div style={{ display: 'grid', gap: 8, maxHeight: 280, overflowY: 'auto', paddingRight: 4 }}>
            {menuQuery.loading ? (
              <p className="tiny muted">Loading menu…</p>
            ) : filtered.length === 0 ? (
              <p className="tiny muted">No dishes match your search.</p>
            ) : (
              filtered.map((item) => {
                const qty = cart[item.id] || 0;
                const tracked = item.stockQty !== null && item.stockQty !== undefined;
                const soldOut = !item.isAvailable || (tracked && item.stockQty <= 0);
                const atLimit = tracked && qty >= item.stockQty;
                return (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 10,
                      border: qty > 0 ? '1.5px solid var(--brand)' : '1px solid var(--line)',
                      background: qty > 0 ? 'color-mix(in srgb, var(--brand) 8%, #ffffff)' : '#fff',
                      opacity: soldOut ? 0.55 : 1,
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <b style={{ fontSize: '0.9rem', display: 'block' }}>{item.name}</b>
                      <div className="tiny muted" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                        <span>{formatNaira(item.price)}</span>
                        {tracked ? (
                          <span style={{ color: item.stockQty <= 5 ? '#b91c1c' : '#15803d', fontWeight: 600 }}>
                            {item.stockQty <= 0 ? 'Sold out (0 left)' : `${item.stockQty} left`}
                          </span>
                        ) : (
                          <span>{item.isAvailable ? 'Unlimited' : 'Sold out'}</span>
                        )}
                      </div>
                    </div>

                    <div className="qty" style={{ gap: 8 }}>
                      <button
                        type="button"
                        disabled={qty === 0}
                        onClick={() => adjust(item, -1)}
                        aria-label={`Remove one ${item.name}`}
                      >
                        <Minus size={13} />
                      </button>
                      <span style={{ minWidth: 20, textAlign: 'center', fontWeight: 700 }}>{qty}</span>
                      <button
                        type="button"
                        disabled={soldOut || atLimit}
                        onClick={() => adjust(item, 1)}
                        aria-label={`Add one ${item.name}`}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
            <div className="field">
              <span>Payment received via</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                {PAYMENT_OPTIONS.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={`btn btn-sm ${paymentMethod === id ? 'btn-primary' : 'btn-outline'}`}
                    style={{ justifyContent: 'center', gap: 4, padding: '8px 6px', fontSize: '0.78rem' }}
                    onClick={() => setPaymentMethod(id)}
                  >
                    <Icon size={13} /> {label}
                  </button>
                ))}
              </div>
            </div>

            <label className="field">
              <span>Customer name (optional)</span>
              <input
                className="input"
                placeholder="Walk-in Customer"
                maxLength={80}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </label>
          </div>

          {lines.length > 0 && (
            <div className="card card-cream" style={{ padding: 12, boxShadow: 'none', display: 'grid', gap: 4, fontSize: '0.86rem' }}>
              <div className="row"><span>Items ({totalQty})</span><span>{formatNaira(totals.subtotal)}</span></div>
              {totals.vat > 0 && <div className="row"><span>VAT</span><span>{formatNaira(totals.vat)}</span></div>}
              <div className="row" style={{ fontWeight: 800, fontSize: '0.98rem', marginTop: 2 }}>
                <span>Total collected</span>
                <span>{formatNaira(totals.total)}</span>
              </div>
            </div>
          )}

          {error && <p className="error-text" role="alert">{error}</p>}
        </div>

        <div className="sheet-foot">
          <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={pending || lines.length === 0}>
            {pending ? 'Recording…' : `Complete Walk-in Sale · ${formatNaira(totals.total)}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
