import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Check, MapPin, Navigation, Phone, UserX } from 'lucide-react';
import { subscribeRealtimeChannel } from '../api/db';
import { useMutation, useQuery } from '../api/react';
import { Gate } from '../components/QueryState';
import { formatNaira } from '../utils/pricing';
import { themeStyle } from '../utils/color';
import { useDocumentMeta, useNoIndex } from '../utils/hooks';

// Opened from a WhatsApp link. The token in the URL is the only credential: it covers one
// delivery and stops working when the order closes. The rider sees only what they need.
export default function RiderPage() {
  const { token } = useParams();
  useDocumentMeta('Rider Delivery Portal');
  useNoIndex();
  useEffect(() => subscribeRealtimeChannel({ deliveryToken: token }), [token]);
  const query = useQuery('getRiderJob', { token });
  const [act, { pending }] = useMutation('riderAction');

  if (query.error?.code === 'NOT_FOUND') {
    return (
      <div className="center-page" style={{ padding: 12 }}>
        <div className="auth-card" style={{ textAlign: 'center', padding: '24px 18px', maxWidth: 420 }}>
          <img src="/rorder-logo.png" alt="rorder" style={{ width: 44, height: 44, margin: '0 auto 12px auto' }} />
          <h2 style={{ fontSize: '1.25rem' }}>Delivery Link Expired</h2>
          <p className="muted" style={{ fontSize: '0.88rem', marginTop: 6 }}>
            This delivery assignment is no longer active or has already been completed. Ask the kitchen or manager to send a new link if needed.
          </p>
        </div>
      </div>
    );
  }

  return (
    <Gate query={query} label="Loading delivery details">
      {query.data && <Job job={query.data.job} act={act} pending={pending} token={token} />}
    </Gate>
  );
}

function Job({ job, act, pending, token }) {
  useDocumentMeta(`Delivery #${job.orderId} · ${job.restaurant.name}`, job.restaurant.brandColor, job.restaurant.logo);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const open = job.status === 'out_for_delivery';
  const picked = job.deliveryStatus === 'picked_up';
  const owesCash = job.collectCash > 0;

  const markDelivered = async () => {
    setPinError('');
    if (job.requireDeliveryOtp && !/^\d{4}$/.test(pin.trim())) {
      setPinError('Enter the customer’s 4-digit delivery PIN.');
      return;
    }
    const res = await act({ token, action: 'delivered', ...(job.requireDeliveryOtp ? { deliveryOtp: pin.trim() } : {}) });
    if (res && !res.ok && res.error) setPinError(res.error);
  };

  return (
    <div
      className="center-page"
      style={{
        ...themeStyle(job.restaurant.brandColor),
        alignItems: 'start',
        padding: '10px',
        minHeight: '100vh',
        background: '#f8fafc',
      }}
    >
      <div
        className="auth-card"
        style={{
          width: 'min(440px, 100%)',
          margin: '0 auto',
          padding: '16px 14px',
          borderRadius: '16px',
          boxShadow: '0 4px 16px rgba(0,0,0,0.06)',
          display: 'grid',
          gap: 12,
        }}
      >
        {/* Header with Branding and Status */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--line)', paddingBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <img src={job.restaurant.logo || "/rorder-logo.png"} alt={job.restaurant.name} style={{ width: 28, height: 28, borderRadius: 6, objectFit: 'cover' }} />
            <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--ink)' }}>{job.restaurant.name}</span>
          </div>
          <span className="chip chip-brand" style={{ fontSize: '0.75rem', padding: '2px 8px' }}>
            #{job.orderId}
          </span>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <h1 style={{ fontSize: '1.2rem', margin: 0 }}>Rider Task</h1>
            <span className="tiny muted">{job.itemCount} item{job.itemCount === 1 ? '' : 's'}</span>
          </div>
          <p className="muted" style={{ marginTop: 2, fontSize: '0.82rem' }}>
            Rider: <b>{job.riderName}</b>
          </p>
        </div>

        {!open && (
          <div className={`banner ${job.status === 'delivered' ? 'banner-ok' : 'banner-bad'}`} role="status" style={{ fontSize: '0.85rem', padding: '10px 12px' }}>
            {job.status === 'delivered' ? '✓ Delivery completed successfully. Great job!' : `Order is ${job.status.replace(/_/g, ' ')}.`}
          </div>
        )}

        {/* Cash & Delivery Fare Notice */}
        {job.deliveryMode === 'pay_rider' ? (
          <div
            className="banner banner-warn"
            style={{
              margin: 0,
              padding: '10px 12px',
              fontSize: '0.88rem',
              display: 'grid',
              gap: 4,
              borderLeft: '4px solid #f59e0b',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b>🚴 Pay Bikeman on Arrival</b>
              {owesCash && <span>Food: <b>{formatNaira(job.collectCash)}</b></span>}
            </div>
            <span style={{ fontSize: '0.82rem' }}>
              Collect your delivery fare directly from customer. {owesCash ? `Also collect ${formatNaira(job.collectCash)} cash for food.` : 'Food bill is already paid online.'}
            </span>
          </div>
        ) : owesCash ? (
          <div
            className="banner banner-warn"
            style={{
              margin: 0,
              padding: '10px 12px',
              fontSize: '0.95rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span>💵 Collect Cash:</span>
            <b>{formatNaira(job.collectCash)}</b>
          </div>
        ) : (
          <div className="banner banner-ok" style={{ margin: 0, padding: '8px 12px', fontSize: '0.82rem' }}>
            ✓ Paid Online. Do NOT collect money from customer.
          </div>
        )}

        {/* Customer & Call */}
        <div className="card card-cream" style={{ boxShadow: 'none', padding: '12px', display: 'grid', gap: 6, background: '#f1f5f9', borderRadius: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <span className="tiny muted" style={{ display: 'block', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>Customer</span>
              <b style={{ fontSize: '1rem', color: 'var(--ink)' }}>{job.customerName}</b>
            </div>
            <a
              className="btn btn-primary btn-sm"
              href={`tel:${job.customerPhone.replace(/\s/g, '')}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', fontSize: '0.82rem' }}
            >
              <Phone size={14} /> Call
            </a>
          </div>
          <span className="tiny muted">{job.customerPhone}</span>
        </div>

        {/* Destination & Navigation */}
        <div className="card card-cream" style={{ boxShadow: 'none', padding: '12px', display: 'grid', gap: 6, background: '#f1f5f9', borderRadius: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="tiny muted" style={{ display: 'block', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>
              <MapPin size={13} style={{ verticalAlign: -1, marginRight: 2 }} /> Drop-off Address
            </span>
            <a
              className="btn btn-outline btn-sm"
              target="_blank"
              rel="noopener noreferrer"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([job.address, job.landmark, job.restaurant.city].filter(Boolean).join(', '))}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 10px', fontSize: '0.78rem' }}
            >
              <Navigation size={13} /> Maps
            </a>
          </div>
          <span style={{ fontSize: '0.9rem', fontWeight: 500, color: 'var(--ink)' }}>{job.address}</span>
          {job.landmark && <span className="tiny muted">Landmark: {job.landmark}</span>}
          {job.note && <span className="tiny muted" style={{ color: 'var(--brand-strong)' }}>Note: {job.note}</span>}
        </div>

        {job.flag === 'unreachable' && open && (
          <p className="tiny" style={{ color: '#b91c1c', margin: 0, fontWeight: 600 }}>
            ⚠️ You flagged customer as unreachable.
          </p>
        )}

        {/* Action Buttons */}
        {open && (
          <div style={{ display: 'grid', gap: 8, marginTop: 4 }}>
            {!picked ? (
              <button
                className="btn btn-light btn-block"
                style={{ padding: '12px', fontSize: '0.9rem', fontWeight: 600 }}
                disabled={pending}
                onClick={() => act({ token, action: 'picked_up' })}
              >
                <Check size={16} /> I have picked up the order
              </button>
            ) : (
              <div style={{ textAlign: 'center', padding: '4px', fontSize: '0.8rem', color: '#16a34a', fontWeight: 600 }}>
                ✓ Order Picked Up
              </div>
            )}

            {job.requireDeliveryOtp && (
              <div style={{ display: 'grid', gap: 6, padding: '10px 12px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10 }}>
                <label htmlFor="delivery-pin-input" style={{ fontSize: '0.82rem', fontWeight: 700, color: '#9a3412' }}>
                  Customer 4-digit delivery PIN
                </label>
                <input
                  id="delivery-pin-input"
                  className="input"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="Enter 4-digit PIN"
                  value={pin}
                  onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setPinError(''); }}
                  style={{ letterSpacing: '0.2em', fontWeight: 700, fontSize: '1.05rem', textAlign: 'center', background: '#fff' }}
                />
                {pinError && <p className="error-text" role="alert" style={{ margin: 0 }}>{pinError}</p>}
              </div>
            )}

            <button
              className="btn btn-primary btn-block"
              style={{
                padding: '14px',
                fontSize: '0.95rem',
                fontWeight: 700,
                background: 'var(--brand, #059669)',
              }}
              disabled={pending}
              onClick={markDelivered}
            >
              <Check size={18} /> Mark Delivered {owesCash ? '& Cash Received' : ''}
            </button>

            <button
              className="btn btn-outline btn-block"
              style={{
                padding: '10px',
                fontSize: '0.82rem',
                color: '#dc2626',
                borderColor: '#fca5a5',
              }}
              disabled={pending}
              onClick={() => act({ token, action: 'unreachable' })}
            >
              <UserX size={14} /> Can’t reach customer
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
