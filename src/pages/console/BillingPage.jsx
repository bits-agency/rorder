import { useOutletContext } from 'react-router-dom';
import { SITE } from '../../data/site';
import { useNow } from '../../utils/hooks';

const DAY_MS = 24 * 60 * 60 * 1000;

// Plan status only. Charging (invoices, Paystack subscription) is built with the backend; until
// then the owner can see how long the free pilot lasts and how to reach us.
export default function BillingPage() {
  const { tenant } = useOutletContext();
  const now = useNow(60 * 60 * 1000);
  const ends = Date.parse(tenant.trialEndsAt);
  const daysLeft = Math.ceil((ends - now) / DAY_MS);
  const date = new Date(ends).toLocaleDateString('en-NG', { dateStyle: 'long', timeZone: 'Africa/Lagos' });

  return (
    <section className="card" style={{ display: 'grid', gap: 14, maxWidth: 640 }}>
      <h2>Plan and billing</h2>
      <div className="stat" style={{ boxShadow: 'none', background: 'var(--cream)' }}>
        <small>Your plan</small>
        <b>Free pilot</b>
        <small>{daysLeft > 0 ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} left, until ${date}` : `Ended on ${date}`}</small>
      </div>
      <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
        <li>One flat monthly fee after the pilot. No commission on orders.</li>
        <li>You keep all your customers and your money. Customer payments never pass through rorder.</li>
        <li>{SITE.monthlyPrice ? `Standard price: ${SITE.monthlyPrice} per month.` : 'We will confirm the monthly price with you before the pilot ends.'}</li>
      </ul>
      <p className="muted tiny">
        Questions about billing? {SITE.email ? <a href={`mailto:${SITE.email}`} style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>{SITE.email}</a> : 'Contact the rorder team.'}
        {SITE.whatsapp && <> Or message us on <a href={`https://wa.me/${SITE.whatsapp}`} target="_blank" rel="noreferrer" style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>WhatsApp</a>.</>}
      </p>
    </section>
  );
}
