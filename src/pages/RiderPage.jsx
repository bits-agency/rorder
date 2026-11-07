import { useParams } from 'react-router-dom';
import { Check, MapPin, Navigation, Phone, UserX } from 'lucide-react';
import { useMutation, useQuery } from '../api/react';
import { Gate } from '../components/QueryState';
import { formatNaira } from '../utils/pricing';
import { themeStyle } from '../utils/color';
import { useDocumentMeta, useNoIndex } from '../utils/hooks';

// Opened from a WhatsApp link. The token in the URL is the only credential: it covers one
// delivery and stops working when the order closes. The rider sees only what they need.
export default function RiderPage() {
  const { token } = useParams();
  useDocumentMeta('Delivery');
  useNoIndex();
  const query = useQuery('getRiderJob', { token });
  const [act, { pending }] = useMutation('riderAction');

  if (query.error?.code === 'NOT_FOUND') {
    return (
      <div className="center-page">
        <div className="auth-card" style={{ textAlign: 'center' }}>
          <h1>Link not valid</h1>
          <p className="muted">Ask the restaurant to send the delivery link again.</p>
        </div>
      </div>
    );
  }

  return (
    <Gate query={query} label="Loading delivery">
      {query.data && <Job job={query.data.job} act={act} pending={pending} token={token} />}
    </Gate>
  );
}

function Job({ job, act, pending, token }) {
  const open = job.status === 'out_for_delivery';
  const picked = job.deliveryStatus === 'picked_up';
  const owesCash = job.collectCash > 0;

  return (
    <div className="center-page" style={{ ...themeStyle(job.restaurant.brandColor), alignItems: 'start' }}>
      <div className="auth-card" style={{ width: 'min(480px, 100%)' }}>
        <div>
          <span className="chip chip-brand">{job.restaurant.name}</span>
          <h1 style={{ marginTop: 10 }}>Delivery {job.orderId}</h1>
          <p className="muted" style={{ marginTop: 4 }}>Hello {job.riderName} · {job.itemCount} item{job.itemCount === 1 ? '' : 's'}</p>
        </div>

        {!open && (
          <div className={`banner ${job.status === 'delivered' ? 'banner-ok' : 'banner-bad'}`} role="status">
            {job.status === 'delivered' ? 'This delivery is complete. Thank you!' : `This order is ${job.status.replace(/_/g, ' ')}. No action needed.`}
          </div>
        )}

        <div className="card card-cream" style={{ boxShadow: 'none', display: 'grid', gap: 8 }}>
          <b><MapPin size={15} style={{ verticalAlign: -2 }} /> Deliver to</b>
          <span>{job.address}</span>
          {job.landmark && <span className="tiny">Landmark: {job.landmark}</span>}
          {job.note && <span className="tiny">Note: {job.note}</span>}
          <a
            className="btn btn-outline btn-sm"
            target="_blank"
            rel="noopener noreferrer"
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([job.address, job.landmark, job.restaurant.city].filter(Boolean).join(', '))}`}
            style={{ justifySelf: 'start', marginTop: 4 }}
          >
            <Navigation size={14} /> Open in Google Maps
          </a>
        </div>

        <div className="card card-cream" style={{ boxShadow: 'none', display: 'grid', gap: 8 }}>
          <b>{job.customerName}</b>
          <a className="btn btn-outline" href={`tel:${job.customerPhone.replace(/\s/g, '')}`}><Phone size={16} /> Call customer</a>
        </div>

        {owesCash ? (
          <div className="banner banner-warn" style={{ margin: 0, fontSize: '1.05rem' }}>Collect cash: <b>{formatNaira(job.collectCash)}</b></div>
        ) : (
          <div className="banner banner-ok" style={{ margin: 0 }}>Already paid. Do not collect money.</div>
        )}

        {job.flag === 'unreachable' && open && <p className="tiny">You told the restaurant the customer could not be reached.</p>}

        {open && (
          <div style={{ display: 'grid', gap: 10 }}>
            <button className="btn btn-light btn-block" disabled={picked || pending} onClick={() => act({ token, action: 'picked_up' })}>
              <Check size={16} /> {picked ? 'Picked up' : 'I picked up the order'}
            </button>
            <button className="btn btn-primary btn-block" style={{ padding: 16 }} disabled={pending} onClick={() => act({ token, action: 'delivered' })}>
              <Check size={18} /> Delivered{owesCash ? ' and cash collected' : ''}
            </button>
            <button className="btn btn-danger btn-block" disabled={pending} onClick={() => act({ token, action: 'unreachable' })}>
              <UserX size={16} /> Can’t reach customer
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
