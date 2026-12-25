import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Bell, BellOff, BellRing, Bike, Copy, Download, ExternalLink, MapPin, Maximize2, MessageCircle, Pause, Phone, Play, Search, Share2, ShoppingBag, Sun, Volume2, WifiOff } from 'lucide-react';
import GoLive from './GoLive';
import Modal from '../../components/Modal';
import OrderDetail from '../../components/OrderDetail';
import WalkInPosModal from '../../components/WalkInPosModal';
import { useFeedback } from '../../components/feedback';
import { Skeleton } from '../../components/PageLoader';
import { ErrorState } from '../../components/QueryState';
import { useMutation, useSession } from '../../api/react';
import { sounds } from '../../utils/audio';
import { disableBackgroundPush, enableBackgroundPush, getActivePushSubscription, isPushSupported } from '../../utils/push';
import { formatNaira, waNumber } from '../../utils/pricing';
import { openStatus, startOfDay } from '../../utils/hours';
import { useNow, useOnline } from '../../utils/hooks';
import {
  ACTION_LABELS, DECLINE_REASONS, PAYMENT_LABELS, PAYMENT_METHOD_LABELS, STATUS_LABELS,
  checkAction, formatTime, isClosed, primaryAction, timeAgo,
} from '../../utils/orders';

const COLUMNS = [
  ['placed', 'New'],
  ['preparing', 'Preparing'],
  ['ready', 'Ready'],
  ['out_for_delivery', 'Out for delivery'],
];

export default function KitchenBoard() {
  const { tenant, orders, ordersLoading, ordersError, refetchOrders, soundOn, setSoundOn } = useOutletContext();
  const session = useSession();
  const { toast } = useFeedback();
  const online = useOnline();
  const now = useNow(1000);
  const [query, setQuery] = useState('');
  const [volume, setVolume] = useState(() => Math.round(sounds.getVolume() * 100));
  const [keepAwake, setKeepAwake] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [posOpen, setPosOpen] = useState(false);
  const [sendTestPush, { pending: testingPush }] = useMutation('sendTestPush', { silent: true });
  const [copiedStore, setCopiedStore] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(() => {
    try { return localStorage.getItem('rorder.installDismissed') === '1'; } catch { return false; }
  });
  const isStandalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator?.standalone === true);
  const isIos = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const wakeLockRef = useRef(null);
  const [reasonFor, setReasonFor] = useState(null); // { order, action }

  useEffect(() => {
    let alive = true;
    getActivePushSubscription().then((sub) => {
      if (alive) setPushActive(Boolean(sub));
    });
    return () => { alive = false; };
  }, [tenant.id]);

  const toggleBackgroundPush = async () => {
    setPushBusy(true);
    try {
      if (pushActive) {
        await disableBackgroundPush();
        setPushActive(false);
        toast.info('Background phone alerts turned off on this device.');
      } else {
        const res = await enableBackgroundPush(tenant.id);
        if (res.ok) {
          setPushActive(true);
          toast.success('Phone alerts enabled! New orders will buzz even if you are on WhatsApp.');
        } else {
          toast.error(res.error);
        }
      }
    } finally {
      setPushBusy(false);
    }
  };

  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  useEffect(() => {
    let active = true;
    if (keepAwake && typeof navigator !== 'undefined' && navigator.wakeLock?.request) {
      navigator.wakeLock.request('screen').then((sentinel) => {
        if (active) wakeLockRef.current = sentinel;
        else sentinel.release?.();
      }).catch(() => {});
    }
    return () => {
      active = false;
      wakeLockRef.current?.release?.().catch?.(() => {});
      wakeLockRef.current = null;
    };
  }, [keepAwake]);
  const [detail, setDetail] = useState(null);
  const [transition] = useMutation('transition');
  const [resolveTransfer] = useMutation('resolveTransfer');
  const [updateTenant, { pending: pausing }] = useMutation('updateTenant');

  const isManager = session.role !== 'kitchen';
  const status = openStatus(tenant);

  const matches = (o) => {
    const q = query.trim().toLowerCase();
    return !q || o.id.toLowerCase().includes(q) || o.customer.name.toLowerCase().includes(q) || o.customer.phone.includes(q);
  };
  const live = orders.filter((o) => !isClosed(o) && matches(o));
  const midnight = startOfDay(now);
  const closedToday = orders.filter((o) => isClosed(o) && o.createdAt >= midnight && matches(o));
  const doneToday = orders.filter((o) => ['delivered', 'collected'].includes(o.status) && o.createdAt >= midnight);

  const detailOrder = detail && orders.find((o) => o.id === detail);

  return (
    <>
      {!online && (
        <div className="banner banner-bad" role="alert">
          <WifiOff size={18} /> You are offline. What you see may be out of date, and actions will not save until the connection returns.
        </div>
      )}

      {isManager && <GoLive tenant={tenant} />}

      {isManager && (
        <section className="card" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <span className="tiny muted" style={{ display: 'block' }}>Your live ordering link</span>
            <a
              href={`/${tenant.slug}`}
              target="_blank"
              rel="noreferrer"
              style={{ fontWeight: 700, color: 'var(--brand-strong)', fontSize: '0.92rem', wordBreak: 'break-all', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              {`${typeof window !== 'undefined' ? window.location.origin : 'https://roder.com.ng'}/${tenant.slug}`} <ExternalLink size={13} />
            </a>
          </div>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn btn-light btn-sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`${window.location.origin}/${tenant.slug}`);
                  setCopiedStore(true);
                  setTimeout(() => setCopiedStore(false), 2000);
                } catch {}
              }}
            >
              <Copy size={14} /> {copiedStore ? 'Link copied!' : 'Copy link'}
            </button>
            <a
              className="btn btn-primary btn-sm"
              target="_blank"
              rel="noreferrer"
              href={`https://wa.me/?text=${encodeURIComponent(`Hungry? Order directly from *${tenant.name}* online — view our full menu & prices here:\n${typeof window !== 'undefined' ? window.location.origin : 'https://roder.com.ng'}/${tenant.slug}`)}`}
            >
              <Share2 size={14} /> Share on WhatsApp
            </a>
          </div>
        </section>
      )}

      {!isStandalone && !installDismissed && (installPrompt || isIos) && (
        <div className="banner banner-ok" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <span style={{ fontSize: '0.86rem' }}>
            <b>Install Roder on this phone</b> for faster access from your home screen.
            {showIosGuide && ' Open in Safari → tap the Share button (↑) at the bottom → tap “Add to Home Screen”.'}
          </span>
          <div className="row-wrap" style={{ gap: 8 }}>
            {installPrompt ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  installPrompt.prompt();
                  await installPrompt.userChoice;
                  setInstallPrompt(null);
                }}
              >
                <Download size={14} /> Install App
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowIosGuide((v) => !v)}>
                <Download size={14} /> {showIosGuide ? 'Hide steps' : 'How to install on iPhone'}
              </button>
            )}
            <button
              type="button"
              className="link-btn tiny"
              onClick={() => {
                setInstallDismissed(true);
                try { localStorage.setItem('rorder.installDismissed', '1'); } catch {}
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="board-bar">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setPosOpen(true)}>
          <ShoppingBag size={15} /> Walk-in Sale
        </button>
        <Link to={`/staff/${tenant.slug}/kds`} className="btn btn-outline" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Maximize2 size={15} /> KDS Screen
        </Link>
        <button className={`btn ${soundOn ? 'btn-light' : 'btn-primary'}`} onClick={() => setSoundOn(!soundOn)} aria-pressed={soundOn}>
          {soundOn ? <Bell size={16} /> : <BellOff size={16} />} {soundOn ? 'Sound alerts on' : 'Turn on sound alerts'}
        </button>
        {soundOn && (
          <div className="row-wrap" style={{ gap: 6, background: '#fff', padding: '5px 10px', borderRadius: 999, border: '1px solid var(--line)' }}>
            <Volume2 size={14} aria-hidden="true" />
            <input
              type="range"
              min="10"
              max="100"
              step="5"
              aria-label="Alert volume"
              value={volume}
              onChange={(e) => {
                const pct = Number(e.target.value);
                setVolume(pct);
                sounds.setVolume(pct / 100);
              }}
              onMouseUp={() => sounds.playKitchenAlert()}
              onTouchEnd={() => sounds.playKitchenAlert()}
              style={{ width: 72, accentColor: 'var(--brand)' }}
            />
            <button type="button" className="link-btn tiny" onClick={() => sounds.playKitchenAlert()} aria-label="Test alert sound">Test</button>
          </div>
        )}
        {isPushSupported() ? (
          <div className="row-wrap" style={{ gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm ${pushActive ? 'btn-light' : 'btn-outline'}`}
              disabled={pushBusy}
              onClick={toggleBackgroundPush}
              aria-pressed={pushActive}
              title="Buzz this phone for new orders even when you are on WhatsApp or the screen is locked"
            >
              <BellRing size={14} /> {pushBusy ? 'Updating…' : pushActive ? 'Phone alerts ON' : 'Enable phone alerts'}
            </button>
            {pushActive && (
              <button
                type="button"
                className="link-btn tiny"
                disabled={testingPush}
                onClick={async () => {
                  const res = await sendTestPush({ tenantId: tenant.id });
                  if (res.ok && res.sent > 0) toast.success(`Test alert sent to ${res.sent} device${res.sent === 1 ? '' : 's'} — check your notification bar.`);
                  else if (res.ok) toast.error('Alert could not reach this device. Tap Phone alerts ON to re-enable.');
                  else toast.error(res.error || 'Could not send test alert.');
                }}
              >
                {testingPush ? 'Sending…' : 'Test push'}
              </button>
            )}
          </div>
        ) : isIos && !isStandalone ? (
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => setShowIosGuide(true)}
            title="On iPhone, add Roder to your Home Screen first to enable background order alerts"
          >
            <BellRing size={14} /> iPhone alerts guide
          </button>
        ) : null}
        {typeof navigator !== 'undefined' && 'wakeLock' in navigator && (
          <button type="button" className={`btn btn-sm ${keepAwake ? 'btn-primary' : 'btn-outline'}`} onClick={() => setKeepAwake((v) => !v)} aria-pressed={keepAwake}>
            <Sun size={14} /> {keepAwake ? 'Screen awake' : 'Keep awake'}
          </button>
        )}
        <span className={`chip ${status.open ? 'chip-ok' : 'chip-bad'}`} role="status" title={status.message || ''}>
          {status.open ? 'Taking orders' : status.reason === 'paused' ? 'Paused' : status.reason === 'suspended' ? 'Suspended' : 'Closed'}
        </span>
        {!status.open && status.message && (
          <span className="tiny muted">{status.message}</span>
        )}
        {isManager && tenant.status === 'active' && (
          <button className="btn btn-outline btn-sm" disabled={pausing} onClick={() => updateTenant({ tenantId: tenant.id, patch: { acceptingOrders: !tenant.acceptingOrders } })}>
            {tenant.acceptingOrders ? <><Pause size={14} /> Pause orders</> : <><Play size={14} /> Resume orders</>}
          </button>
        )}
        <label className="searchbar" style={{ marginLeft: 'auto', height: 40, maxWidth: 320 }}>
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Search orders" placeholder="Search order, name, phone…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      {isPushSupported() && !pushActive && (
        <div
          className="banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            background: 'color-mix(in srgb, var(--brand) 9%, #ffffff)',
            border: '1px solid color-mix(in srgb, var(--brand) 28%, #ffffff)',
            color: 'var(--ink)',
          }}
        >
          <span style={{ fontSize: '0.86rem' }}>
            <b>Never miss an order while on WhatsApp:</b> Turn on background phone alerts so your phone buzzes even when you leave this app.
          </span>
          <button type="button" className="btn btn-primary btn-sm" disabled={pushBusy} onClick={toggleBackgroundPush}>
            <BellRing size={14} /> {pushBusy ? 'Enabling…' : 'Enable phone alerts'}
          </button>
        </div>
      )}

      {!soundOn && orders.some((o) => o.status === 'placed') && (
        <div className="banner banner-warn">New orders are waiting and sound alerts are off.</div>
      )}

      <div className="stats">
        <div className="stat"><small>Live orders</small><b>{orders.filter((o) => !isClosed(o)).length}</b></div>
        <div className="stat"><small>Needs accepting</small><b style={{ color: orders.some((o) => o.status === 'placed') ? 'var(--bad)' : undefined }}>{orders.filter((o) => o.status === 'placed').length}</b></div>
        <div className="stat"><small>Completed today</small><b>{doneToday.length}</b></div>
        <div className="stat"><small>Sales today</small><b>{formatNaira(doneToday.reduce((s, o) => s + o.total, 0))}</b></div>
      </div>

      {ordersLoading ? (
        <div className="board" aria-busy="true">{COLUMNS.map(([k]) => <Skeleton key={k} height={220} radius={26} />)}</div>
      ) : ordersError && orders.length === 0 ? (
        <ErrorState error={ordersError} onRetry={refetchOrders} title="We could not load orders" />
      ) : (
        <div className="board">
          {COLUMNS.map(([key, label]) => {
            const col = live.filter((o) => o.status === key).sort((a, b) => a.createdAt - b.createdAt);
            return (
              <section key={key} className="board-col" aria-label={label}>
                <h2>{label} <span className="chip">{col.length}</span></h2>
                {col.length === 0 && <p className="tiny" style={{ padding: '8px 4px' }}>Nothing here.</p>}
                {col.map((o) => (
                  <OrderCard key={o.id} order={o} tenant={tenant} role={session.role} now={now}
                    onAction={(action, ctx) => transition({ orderId: o.id, action, ctx })}
                    onReason={(action) => setReasonFor({ order: o, action })}
                    onResolveTransfer={(received) => resolveTransfer({ orderId: o.id, received })}
                    onOpen={() => setDetail(o.id)} />
                ))}
              </section>
            );
          })}
        </div>
      )}

      <details className="card">
        <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Closed today ({closedToday.length})</summary>
        {closedToday.length === 0 ? <p className="tiny" style={{ marginTop: 10 }}>No closed orders yet today.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ marginTop: 10 }}>
              <tbody>
                {closedToday.map((o) => (
                  <tr key={o.id}>
                    <td><button className="link-btn" onClick={() => setDetail(o.id)}>{o.id}</button></td>
                    <td>{o.customer.name}</td>
                    <td><span className={`chip ${['cancelled', 'expired'].includes(o.status) ? 'chip-bad' : 'chip-ok'}`}>{STATUS_LABELS[o.status]}</span></td>
                    <td>{formatNaira(o.total)}</td>
                    <td className="tiny">{o.history.at(-1).note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>

      {reasonFor && (
        <ReasonDialog order={reasonFor.order} action={reasonFor.action} onClose={() => setReasonFor(null)}
          onConfirm={async (reason) => {
            const result = await transition({ orderId: reasonFor.order.id, action: reasonFor.action, ctx: { reason } });
            if (result.ok) setReasonFor(null);
          }} />
      )}
      {detailOrder && <OrderDetail order={detailOrder} tenant={tenant} onClose={() => setDetail(null)} />}
      {posOpen && (
        <WalkInPosModal
          tenant={tenant}
          onClose={() => setPosOpen(false)}
          onRecorded={() => refetchOrders()}
        />
      )}
    </>
  );
}

function OrderCard({ order, tenant, role, now, onAction, onReason, onResolveTransfer, onOpen }) {
  const activeRiders = tenant.riders.filter((r) => r.active);
  const [riderId, setRiderId] = useState(activeRiders[0]?.id ?? 'external');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const primary = primaryAction(order);
  const canDo = (action) => checkAction(role, action, order).ok;
  const isManager = role !== 'kitchen';
  const remaining = order.createdAt + tenant.acceptWindowMin * 60000 - now;
  const mm = String(Math.max(0, Math.floor(remaining / 60000))).padStart(2, '0');
  const ss = String(Math.max(0, Math.floor((remaining % 60000) / 1000))).padStart(2, '0');
  const owesCash = order.payment.method === 'cash' && order.payment.status === 'unpaid';

  const riderLink = order.delivery ? `${window.location.origin}/rider/${order.delivery.token}` : '';
  const isPayRider = order.deliveryMode === 'pay_rider';
  const riderMessage = isPayRider
    ? `New delivery from ${tenant.name} (${order.id}). *Collect delivery fare directly from customer*. Open: ${riderLink}`
    : `New delivery from ${tenant.name} (${order.id}). Open: ${riderLink}`;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(riderLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable: staff can still use WhatsApp
    }
  };

  // Disable the button while the request is in flight so a double tap cannot fire twice.
  const run = async (fn) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };

  return (
    <article className={`order-card s-${order.status}`}>
      <div className="row">
        <div>
          <button className="link-btn" onClick={onOpen} aria-label={`Open order ${order.id}`}><b>{order.id}</b></button>
          <div className="tiny">{timeAgo(order.createdAt)} · {order.orderType === 'delivery' ? 'Delivery' : 'Pickup'}</div>
        </div>
        <span className={`chip ${order.payment.status === 'paid' ? 'chip-ok' : 'chip-warn'}`}>
          {PAYMENT_METHOD_LABELS[order.payment.method]} · {PAYMENT_LABELS[order.payment.status]}
        </span>
      </div>

      {order.status === 'placed' && (
        <div className={`countdown${remaining < 120000 ? ' urgent' : ''}`} role="timer">
          {remaining > 0 ? <>Accept within <b>{mm}:{ss}</b></> : 'Expiring…'}
        </div>
      )}

      <div style={{ fontSize: '0.86rem', display: 'grid', gap: 3 }}>
        <b>{order.customer.name}</b>
        <a className="muted" href={`tel:${order.customer.phone.replace(/\s/g, '')}`}><Phone size={12} style={{ verticalAlign: -1 }} /> {order.customer.phone}</a>
        {order.orderType === 'delivery' && <span className="muted"><MapPin size={12} style={{ verticalAlign: -1 }} /> {order.address}{order.zone ? ` · ${order.zone.name}` : ''}{order.landmark ? ` (${order.landmark})` : ''}</span>}
      </div>

      <div className="order-lines">
        {order.items.map((l, i) => (
          <div key={i}>
            <b>{l.qty}×</b> {l.name}
            {l.modifiers.length > 0 && <div className="tiny">{l.modifiers.join(' · ')}</div>}
            {l.note && <div className="tiny">Note: {l.note}</div>}
          </div>
        ))}
      </div>

      <div className="row"><span className="muted tiny">Total</span><b>{formatNaira(order.total)}</b></div>

      {order.payment.status === 'awaiting_confirmation' && (
        <div className="banner banner-warn" style={{ margin: 0 }}>
          Customer says they transferred {formatNaira(order.total)}. Check your bank app.
          {order.payment.note && <div className="tiny" style={{ fontWeight: 700, color: 'var(--ink)' }}>{order.payment.note}</div>}
          {order.payment.proofUrl && (
            <a href={order.payment.proofUrl} target="_blank" rel="noreferrer" className="btn btn-light btn-xs" style={{ justifySelf: 'start', marginTop: 4 }}>
              <ExternalLink size={12} /> View payment receipt
            </a>
          )}
          {isManager && (
            <span className="row-wrap" style={{ width: '100%' }}>
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => run(() => onResolveTransfer(true))}>Payment received</button>
              <button className="btn btn-light btn-sm" disabled={busy} onClick={() => run(() => onResolveTransfer(false))}>Not received</button>
            </span>
          )}
        </div>
      )}

      {order.status === 'ready' && order.orderType === 'delivery' && canDo('dispatch') && (
        <label className="field">
          <span>Rider</span>
          <select className="select" value={riderId} onChange={(e) => setRiderId(e.target.value)}>
            {activeRiders.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            <option value="external">🏍️ Any Bikeman (WhatsApp Link)</option>
          </select>
          {activeRiders.length === 0 && (
            <span className="tiny muted">No saved riders. Dispatch to any bikeman via WhatsApp or <Link to={`/staff/${tenant.slug}/riders`} style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>add riders</Link>.</span>
          )}
        </label>
      )}

      {order.delivery && order.status === 'out_for_delivery' && (
        <div className="order-lines">
          <div><Bike size={13} style={{ verticalAlign: -2 }} /> <b>{order.delivery.riderName}</b>{order.delivery.status === 'picked_up' && <span className="chip chip-ok" style={{ marginLeft: 6 }}>Picked up</span>}</div>
          {order.delivery.flag === 'unreachable' && <span className="chip chip-bad">Rider could not reach customer</span>}
          <div className="row-wrap" style={{ marginTop: 6 }}>
            {order.delivery.riderPhone ? (
              <>
                <a className="btn btn-outline btn-sm" target="_blank" rel="noreferrer" href={`https://wa.me/${waNumber(order.delivery.riderPhone)}?text=${encodeURIComponent(riderMessage)}`}>
                  <MessageCircle size={14} /> Send to rider
                </a>
                <a
                  className="btn btn-light btn-sm"
                  href={`sms:${order.delivery.riderPhone.replace(/\s/g, '')}?body=${encodeURIComponent(`Delivery ${order.id} from ${tenant.name}: ${order.customer.name} (${order.customer.phone}) at ${order.address}${order.landmark ? ` (${order.landmark})` : ''}. ${owesCash ? `Collect ${formatNaira(order.total)} cash.` : 'Already paid.'}`)}`}
                >
                  <Phone size={14} /> Send SMS
                </a>
              </>
            ) : (
              <a className="btn btn-outline btn-sm" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(riderMessage)}`}>
                <MessageCircle size={14} /> WhatsApp link
              </a>
            )}
            <button className="btn btn-light btn-sm" onClick={copyLink}><Copy size={14} /> {copied ? 'Copied' : 'Copy link'}</button>
          </div>
        </div>
      )}

      {primary && canDo(primary) && (
        <div className="row-wrap">
          <button className="btn btn-primary" style={{ flex: 1 }} disabled={busy || (primary === 'dispatch' && !riderId)}
            onClick={() => run(() => onAction(primary, primary === 'dispatch' ? { riderId } : {}))}>
            {busy ? 'Saving…' : ACTION_LABELS[primary]}
            {!busy && owesCash && ['collect', 'deliver'].includes(primary) && ` · collect ${formatNaira(order.total)}`}
          </button>
          {order.status === 'placed' && (
            <button
              className="btn btn-outline"
              style={{ borderColor: 'var(--brand-strong)', color: 'var(--brand-strong)', fontWeight: 600 }}
              disabled={busy}
              title="Dishes already cooked in warmers; pack immediately without cooking wait"
              onClick={() => run(() => onAction('quick_pack'))}
            >
              ⚡ Pack Now
            </button>
          )}
          {order.status === 'placed' && canDo('decline') && <button className="btn btn-danger" disabled={busy} onClick={() => onReason('decline')}>Decline</button>}
          {order.status !== 'placed' && canDo('cancel') && <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => onReason('cancel')}>Cancel</button>}
        </div>
      )}
      {primary && !canDo(primary) && <p className="tiny">{ACTION_LABELS[primary]} is done by a manager.</p>}
      {order.status !== 'placed' && order.history.at(-1) && <p className="tiny">Last: {order.history.at(-1).note} · {formatTime(order.history.at(-1).at)}</p>}
    </article>
  );
}

function ReasonDialog({ order, action, onClose, onConfirm }) {
  const [reason, setReason] = useState(DECLINE_REASONS[0]);
  const [busy, setBusy] = useState(false);
  const verb = action === 'decline' ? 'Decline' : 'Cancel';
  const confirm = async () => {
    setBusy(true);
    await onConfirm(reason);
    setBusy(false);
  };
  return (
    <Modal label={`${verb} order ${order.id}`} onClose={onClose} width={440}>
      <div className="sheet-body">
        <h2>{verb} order {order.id}?</h2>
        <p className="muted">The customer will see the reason.</p>
        {(order.payment?.status === 'paid' || order.payment?.status === 'awaiting_confirmation') && (
          <div className="banner banner-warn" style={{ margin: 0, fontSize: '0.84rem' }}>
            <b>Refund reminder:</b> This order is marked <b>{PAYMENT_LABELS[order.payment.status]}</b> ({formatNaira(order.total)}). Since payment went directly to your account, please refund the customer ({order.customer.phone}) directly.
          </div>
        )}
        <div className="opt-group" role="radiogroup" aria-label="Reason">
          {DECLINE_REASONS.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={reason === r} className={`opt${reason === r ? ' on' : ''}`} onClick={() => setReason(r)}>{r}</button>
          ))}
        </div>
        <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-light" onClick={onClose}>Keep order</button>
          <button className="btn btn-danger-solid" disabled={busy} onClick={confirm}>{busy ? 'Saving…' : `${verb} order`}</button>
        </div>
      </div>
    </Modal>
  );
}
