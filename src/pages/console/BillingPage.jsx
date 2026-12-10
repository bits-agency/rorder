import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Check, CheckCircle2, CreditCard, MessageCircle, Sparkles, X } from 'lucide-react';
import { useMutation, useQuery } from '../../api/react';
import Modal from '../../components/Modal';
import { useFeedback } from '../../components/feedback';
import { Gate } from '../../components/QueryState';
import { BILLING_CYCLES, PLANS, calculateSavings, getPlan, getPlanPrice } from '../../data/plans';
import { SITE } from '../../data/site';
import { useNow } from '../../utils/hooks';
import { formatNaira } from '../../utils/pricing';

const DAY_MS = 24 * 60 * 60 * 1000;

export default function BillingPage() {
  const { tenant } = useOutletContext();
  const { toast } = useFeedback();
  const billing = useQuery('getBillingInfo', { tenantId: tenant.id });
  const teamQuery = useQuery('listTeam', { tenantId: tenant.id });
  const [subscribe, { pending: subscribing }] = useMutation('subscribePlan', { silent: true });
  const [cycle, setCycle] = useState('monthly');
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [payRef, setPayRef] = useState('');
  const [subError, setSubError] = useState('');
  const now = useNow(60 * 60 * 1000);

  const planId = billing.data?.plan || tenant.plan || 'free';
  const plan = getPlan(planId);
  const renewsIso = billing.data?.renewsAt || billing.data?.trialEndsAt || tenant.trialEndsAt;
  const ends = renewsIso ? Date.parse(renewsIso) : null;
  const daysLeft = ends ? Math.ceil((ends - now) / DAY_MS) : null;
  const date = ends ? new Date(ends).toLocaleDateString('en-NG', { dateStyle: 'medium', timeZone: 'Africa/Lagos' }) : '';
  const invoices = billing.data?.invoices ?? [];
  const activeSeats = (teamQuery.data?.team ?? []).filter((m) => m.active).length || 1;
  const ordersUsed = tenant.totalOrders ?? 0;
  const orderPct = Number.isFinite(plan.orderCap) ? Math.min(100, Math.round((ordersUsed / plan.orderCap) * 100)) : 0;

  const waUpgradeUrl = (targetPlan) => {
    const amount = getPlanPrice(targetPlan.id, cycle);
    const cycleLabel = BILLING_CYCLES.find((c) => c.id === cycle)?.label || cycle;
    const text = `Hello BAMIETECH, I want to subscribe ${tenant.name} (${tenant.slug}) to the ${targetPlan.name} plan (${cycleLabel} — ${formatNaira(amount)}). Please send bank transfer or payment details.`;
    return `https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent(text)}`;
  };

  const applyReference = async (e) => {
    e.preventDefault();
    if (!selectedPlan) return;
    setSubError('');
    const res = await subscribe({ tenantId: tenant.id, plan: selectedPlan.id, cycle, reference: payRef.trim() });
    if (res.ok) {
      toast.success(`Subscribed to ${selectedPlan.name}!`);
      setSelectedPlan(null);
      setPayRef('');
      billing.refetch();
    } else {
      setSubError(res.error || 'Could not verify payment reference.');
    }
  };

  return (
    <Gate query={billing} label="Loading billing">
      <div style={{ display: 'grid', gap: 14, maxWidth: 820 }}>
        {/* Active Subscription Summary */}
        <section className="card" style={{ display: 'grid', gap: 12 }}>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 style={{ fontSize: '1.08rem' }}>Active subscription</h2>
              <span className="tiny">0% commission on customer orders — cash &amp; transfers stay 100% yours.</span>
            </div>
            <span className="chip chip-ok"><CheckCircle2 size={13} /> Active</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            <div className="stat" style={{ boxShadow: 'none', background: 'var(--cream)', padding: '12px 14px' }}>
              <small>Current plan</small>
              <b style={{ fontSize: '1.25rem' }}>{plan.name}</b>
              <small>
                {plan.id === 'free'
                  ? '₦0 · Free Pilot'
                  : daysLeft !== null
                    ? daysLeft > 0 ? `Renews in ${daysLeft}d (${date})` : `Expired ${date}`
                    : `${formatNaira(plan.prices.monthly)}/mo`}
              </small>
            </div>
            <div className="stat" style={{ boxShadow: 'none', background: 'var(--cream)', padding: '12px 14px' }}>
              <small>Orders used</small>
              <b style={{ fontSize: '1.25rem' }}>
                {ordersUsed} / {Number.isFinite(plan.orderCap) ? plan.orderCap : '∞'}
              </b>
              {Number.isFinite(plan.orderCap) ? (
                <div style={{ marginTop: 6, height: 6, borderRadius: 999, background: '#e7e5e4', overflow: 'hidden' }}>
                  <div style={{ width: `${orderPct}%`, height: '100%', background: orderPct >= 90 ? 'var(--bad)' : 'var(--brand)' }} />
                </div>
              ) : (
                <small>Unlimited orders</small>
              )}
            </div>
            <div className="stat" style={{ boxShadow: 'none', background: 'var(--cream)', padding: '12px 14px' }}>
              <small>Staff seats</small>
              <b style={{ fontSize: '1.25rem' }}>
                {activeSeats} / {Number.isFinite(plan.staffCap) ? plan.staffCap : '∞'}
              </b>
              <small>{Number.isFinite(plan.staffCap) ? `Up to ${plan.staffCap} active login${plan.staffCap === 1 ? '' : 's'}` : 'Unlimited staff logins'}</small>
            </div>
          </div>
        </section>

        {/* Choose or Upgrade Plan */}
        <section className="card" style={{ display: 'grid', gap: 12 }}>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 style={{ fontSize: '1.08rem' }}>Plans &amp; upgrades</h2>
              <span className="tiny">Switch billing cycle to save up to 25%.</span>
            </div>
            <div className="tabs" role="tablist" aria-label="Billing cycle">
              {BILLING_CYCLES.map((c) => (
                <button key={c.id} type="button" role="tab" aria-selected={cycle === c.id} className={cycle === c.id ? 'on' : ''} onClick={() => setCycle(c.id)}>
                  {c.label}{c.discount > 0 ? ` (-${Math.round(c.discount * 100)}%)` : ''}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            {PLANS.map((p) => {
              const isCurrent = p.id === plan.id;
              const price = getPlanPrice(p.id, cycle);
              const savings = calculateSavings(p.id, cycle);
              return (
                <div
                  key={p.id}
                  style={{
                    border: `2px solid ${isCurrent ? 'var(--brand)' : 'var(--line)'}`,
                    borderRadius: 16,
                    padding: '14px',
                    background: isCurrent ? 'var(--cream)' : '#fff',
                    display: 'grid',
                    gap: 10,
                    alignContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'grid', gap: 6 }}>
                    <div className="row">
                      <b style={{ fontSize: '1rem' }}>{p.name}</b>
                      {isCurrent ? (
                        <span className="chip chip-brand">Current plan</span>
                      ) : p.popular ? (
                        <span className="chip chip-ok"><Sparkles size={11} /> Popular</span>
                      ) : null}
                    </div>
                    <div>
                      <b style={{ fontSize: '1.35rem', color: 'var(--brand-strong)' }}>
                        {price === 0 ? '₦0' : formatNaira(price)}
                      </b>
                      <span className="tiny muted">
                        {price === 0 ? ' · 25 pilot orders' : cycle === 'monthly' ? ' / month' : cycle === 'half_yearly' ? ' / 6 months' : ' / year'}
                      </span>
                      {savings > 0 && <div className="tiny" style={{ color: 'var(--ok)', fontWeight: 700 }}>Save {formatNaira(savings)}</div>}
                    </div>
                    <ul style={{ listStyle: 'none', padding: 0, margin: '4px 0 0', display: 'grid', gap: 5, fontSize: '0.82rem', color: 'var(--ink-2)' }}>
                      {p.features.filter((f) => f.included).slice(0, 5).map((f) => (
                        <li key={f.text} style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                          <Check size={14} style={{ color: 'var(--ok)', flex: 'none', marginTop: 2 }} />
                          <span>{f.text}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {isCurrent ? (
                    <button type="button" className="btn btn-light btn-sm btn-block" disabled>
                      Active plan
                    </button>
                  ) : p.id === 'free' ? (
                    <span className="tiny muted" style={{ textAlign: 'center' }}>Starter pilot tier</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm btn-block"
                      onClick={() => { setSelectedPlan(p); setSubError(''); setPayRef(''); }}
                    >
                      <CreditCard size={14} /> Subscribe to {p.name}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {invoices.length > 0 && (
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <h3 style={{ fontSize: '1rem' }}>Payment history</h3>
            <div style={{ display: 'grid', gap: 8 }}>
              {invoices.map((inv) => (
                <div
                  key={inv.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    border: '1px solid var(--line)',
                    borderRadius: 12,
                    fontSize: '0.85rem',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <b>{getPlan(inv.plan).name}</b>
                    <span className="tiny muted" style={{ display: 'block', overflowWrap: 'anywhere' }}>
                      {inv.reference} · {new Date(inv.createdAt).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' })}
                    </span>
                  </div>
                  <div style={{ textAlign: 'right', flex: 'none' }}>
                    <b>{formatNaira(inv.amount)}</b>
                    <span className="chip chip-ok" style={{ display: 'block', marginTop: 4 }}>{inv.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <p className="muted tiny" style={{ margin: '0 4px' }}>
          Need help upgrading?{' '}
          {SITE.email && (
            <a href={`mailto:${SITE.email}`} style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>{SITE.email}</a>
          )}
          {SITE.whatsapp && (
            <>
              {' · '}
              <a href={`https://wa.me/${SITE.whatsapp}`} target="_blank" rel="noreferrer" style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>
                WhatsApp Support
              </a>
            </>
          )}
        </p>
      </div>

      {selectedPlan && (
        <Modal label={`Subscribe to ${selectedPlan.name}`} onClose={() => setSelectedPlan(null)} width={460}>
          <button type="button" className="icon-btn close-btn" onClick={() => setSelectedPlan(null)} aria-label="Close"><X size={18} /></button>
          <div className="sheet-body" style={{ gap: 14 }}>
            <div>
              <h2 style={{ fontSize: '1.15rem' }}>Subscribe to {selectedPlan.name}</h2>
              <p className="tiny muted" style={{ marginTop: 4 }}>
                {BILLING_CYCLES.find((c) => c.id === cycle)?.label} billing · <b>{formatNaira(getPlanPrice(selectedPlan.id, cycle))}</b>
              </p>
            </div>
            {SITE.whatsapp && (
              <a
                href={waUpgradeUrl(selectedPlan)}
                target="_blank"
                rel="noreferrer"
                className="btn btn-primary btn-block"
              >
                <MessageCircle size={16} /> Subscribe via Bank Transfer / WhatsApp
              </a>
            )}
            <form onSubmit={applyReference} style={{ display: 'grid', gap: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
              <label className="field">
                <span>Already paid via Paystack? Enter payment reference</span>
                <input
                  className="input"
                  placeholder="e.g. T123456789"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                />
              </label>
              {subError && <p className="error-text" role="alert">{subError}</p>}
              <button className="btn btn-outline btn-sm" disabled={subscribing || !payRef.trim()}>
                {subscribing ? 'Verifying…' : 'Verify & activate plan'}
              </button>
            </form>
          </div>
        </Modal>
      )}
    </Gate>
  );
}
