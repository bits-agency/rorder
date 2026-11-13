import { Link } from 'react-router-dom';
import { CircleCheck, Circle } from 'lucide-react';
import { useMutation, useQuery } from '../../api/react';

// Setup checklist for new restaurants. Customers cannot order until the required steps are done
// and the owner switches orders on, so nobody is ever charged for a restaurant that is not ready.
export default function GoLive({ tenant }) {
  const menu = useQuery('getMenuAdmin', { tenantId: tenant.id });
  const [update, { pending }] = useMutation('updateTenant');
  const base = `/staff/${tenant.slug}`;

  if (!menu.data) return null;
  const sellable = menu.data.items.filter((m) => m.isAvailable && !m.isHidden).length;

  const steps = [
    { done: sellable > 0, required: true, label: 'Add at least one dish to your menu', to: `${base}/menu` },
    { done: (tenant.address || '').trim().length >= 5, required: true, label: 'Add your restaurant address', to: `${base}/settings` },
    { done: !!tenant.bank?.accountNumber, required: true, label: 'Add bank details so customers can pay directly by transfer (0% fee)', to: `${base}/settings` },
    { done: tenant.kycStatus === 'verified', required: true, label: tenant.kycStatus === 'verified' ? 'National Identity (NIN) verified' : 'Verify National Identity (NIN) to prevent fraud & activate ordering', to: `${base}/settings` },
    { done: (tenant.zones || []).length > 0, required: false, label: 'Set delivery areas and fees (or use one flat fee)', to: `${base}/settings` },
    { done: (tenant.riders || []).length > 0, required: false, label: 'Add a rider if you deliver', to: `${base}/riders` },
    { done: !!tenant.logo, required: false, label: 'Upload your restaurant logo', to: `${base}/settings` },
  ];
  const ready = steps.filter((s) => s.required).every((s) => s.done);
  const complete = steps.every((s) => s.done);
  if (tenant.acceptingOrders && complete) return null;

  return (
    <section className="card" aria-labelledby="golive-h" style={{ display: 'grid', gap: 12 }}>
      <div className="section-head" style={{ marginBottom: 0 }}>
        <h2 id="golive-h" style={{ fontSize: '1.15rem' }}>{tenant.acceptingOrders ? 'Finish setting up' : 'Get ready for your first order'}</h2>
        <span className="chip chip-brand">{steps.filter((s) => s.done).length}/{steps.length} done</span>
      </div>
      <ul className="checklist">
        {steps.map((s) => (
          <li key={s.label} className={s.done ? 'done' : ''}>
            {s.done ? <CircleCheck size={18} aria-label="Done" /> : <Circle size={18} aria-label="To do" />}
            {s.done ? <span>{s.label}</span> : <Link to={s.to}>{s.label}</Link>}
            {!s.required && !s.done && <span className="tiny">optional</span>}
          </li>
        ))}
      </ul>
      {!tenant.acceptingOrders && (
        <div className="row-wrap">
          <button className="btn btn-primary" disabled={!ready || pending} onClick={() => update({ tenantId: tenant.id, patch: { acceptingOrders: true } })}>
            {pending ? 'Turning on…' : 'Start taking orders'}
          </button>
          {!ready && <span className="tiny">Finish the required steps first.</span>}
        </div>
      )}
    </section>
  );
}
