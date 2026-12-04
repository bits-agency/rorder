import { useOutletContext } from 'react-router-dom';
import { useQuery } from '../../api/react';
import { Gate } from '../../components/QueryState';
import { getPlan } from '../../data/plans';
import { SITE } from '../../data/site';
import { useNow } from '../../utils/hooks';
import { formatNaira } from '../../utils/pricing';

const DAY_MS = 24 * 60 * 60 * 1000;

export default function BillingPage() {
  const { tenant } = useOutletContext();
  const billing = useQuery('getBillingInfo', { tenantId: tenant.id });
  const now = useNow(60 * 60 * 1000);

  const planId = billing.data?.plan || tenant.plan || 'free';
  const plan = getPlan(planId);
  const renewsIso = billing.data?.renewsAt || billing.data?.trialEndsAt || tenant.trialEndsAt;
  const ends = renewsIso ? Date.parse(renewsIso) : null;
  const daysLeft = ends ? Math.ceil((ends - now) / DAY_MS) : null;
  const date = ends ? new Date(ends).toLocaleDateString('en-NG', { dateStyle: 'long', timeZone: 'Africa/Lagos' }) : '';
  const invoices = billing.data?.invoices ?? [];

  return (
    <Gate query={billing} label="Loading billing">
      <div style={{ display: 'grid', gap: 18, maxWidth: 680 }}>
        <section className="card" style={{ display: 'grid', gap: 14 }}>
          <h2>Plan and billing</h2>
          <div className="stat" style={{ boxShadow: 'none', background: 'var(--cream)' }}>
            <small>Your plan</small>
            <b>{plan.name}</b>
            <small>
              {plan.id === 'free'
                ? `${tenant.totalOrders ?? 0} of ${plan.orderCap} free pilot orders used`
                : daysLeft !== null
                  ? daysLeft > 0
                    ? `Active · renews in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${date})`
                    : `Expired on ${date}`
                  : 'Active subscription'}
            </small>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            <li>Zero commission on customer orders forever.</li>
            <li>Customer bank transfers and cash stay 100% yours.</li>
            <li>
              {plan.id === 'free'
                ? 'Upgrade to Growth (₦15,000/mo) or Enterprise (₦35,000/mo) when you need unlimited orders and multiple staff logins.'
                : `Current billing tier: ${formatNaira(plan.prices.monthly)}/month (${plan.staffCap === Infinity ? 'unlimited' : `up to ${plan.staffCap}`} staff accounts).`}
            </li>
          </ul>
          <p className="muted tiny">
            Questions about billing or upgrades?{' '}
            {SITE.email ? (
              <a href={`mailto:${SITE.email}`} style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>
                {SITE.email}
              </a>
            ) : (
              'Contact the rorder team.'
            )}
            {SITE.whatsapp && (
              <>
                {' '}
                Or message us on{' '}
                <a
                  href={`https://wa.me/${SITE.whatsapp}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--brand-strong)', fontWeight: 600 }}
                >
                  WhatsApp
                </a>
                .
              </>
            )}
          </p>
        </section>

        {invoices.length > 0 && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <h3>Payment history</h3>
            <div style={{ display: 'grid', gap: 8 }}>
              {invoices.map((inv) => (
                <div
                  key={inv.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 12px',
                    border: '1px solid var(--line)',
                    borderRadius: 10,
                    fontSize: '0.88rem',
                  }}
                >
                  <div>
                    <b>{getPlan(inv.plan).name}</b>
                    <span className="tiny muted" style={{ display: 'block' }}>
                      {inv.reference} · {new Date(inv.createdAt).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' })}
                    </span>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <b>{formatNaira(inv.amount)}</b>
                    <span className="chip chip-ok" style={{ display: 'block', marginTop: 4 }}>{inv.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </Gate>
  );
}
