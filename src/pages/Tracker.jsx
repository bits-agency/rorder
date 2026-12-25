import { useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { Bike, Check, ChefHat, CircleCheck, Copy, CreditCard, ImagePlus, LayoutGrid, MessageCircle, PackageCheck, Phone, Printer, Receipt, RotateCcw, XCircle } from 'lucide-react';
import AppShell from '../components/AppShell';
import { useFeedback } from '../components/feedback';
import { Skeleton } from '../components/PageLoader';
import { ErrorState } from '../components/QueryState';
import { subscribeRealtimeChannel } from '../api/db';
import { useMutation, useQuery } from '../api/react';
import { formatNaira, waNumber } from '../utils/pricing';
import { formatTime, PAYMENT_METHOD_LABELS, STATUS_LABELS, statusFlow } from '../utils/orders';
import { useDocumentMeta, useNoIndex } from '../utils/hooks';
import { uploadOrderReceipt } from '../utils/image';

const STEP_META = {
  placed: { icon: Receipt, desc: 'Waiting for the restaurant to accept.' },
  preparing: { icon: ChefHat, desc: 'The kitchen is cooking.' },
  ready: { icon: PackageCheck, desc: 'Packed and ready.' },
  out_for_delivery: { icon: Bike, desc: 'A rider is on the way to you.' },
  delivered: { icon: CircleCheck, desc: 'Enjoy your meal!' },
  collected: { icon: CircleCheck, desc: 'Enjoy your meal!' },
};

export default function Tracker() {
  const { tenant, basePath } = useOutletContext();
  const base = basePath ?? `/${tenant.slug}`;
  const { token } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { confirm, toast } = useFeedback();
  useDocumentMeta(`Order tracking · ${tenant.name}`, tenant.brandColor, tenant.logo);
  useNoIndex();

  useEffect(() => subscribeRealtimeChannel({ orderToken: token }), [token]);

  // Live: the query refetches whenever the realtime channel reports a change.
  const query = useQuery('getOrderByToken', { token });
  const menu = useQuery('getMenu', { tenantId: tenant.id });
  const [cancel, { pending: cancelling }] = useMutation('cancelByCustomer');
  const [confirmDelivery, { pending: confirmingDelivery }] = useMutation('confirmDeliveryByCustomer', { silent: true });
  const [sendTransfer, { pending: sending }] = useMutation('markTransferSent');
  const [initPayment, { pending: initPaying }] = useMutation('initializePayment', { silent: true });
  const [verifyPayment, { pending: verifyingPay }] = useMutation('verifyPayment', { silent: true });
  const [error, setError] = useState('');
  const [virtualAcct, setVirtualAcct] = useState(null);
  const [senderName, setSenderName] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);
  const [copiedAcct, setCopiedAcct] = useState(false);
  const payingCard = initPaying || verifyingPay;

  const callbackRef = searchParams.get('reference') || searchParams.get('trxref');
  useEffect(() => {
    if (!callbackRef) return;
    verifyPayment({ orderToken: token, reference: callbackRef }).then((res) => {
      if (res?.ok) {
        toast.success('Payment verified! Your order is confirmed.');
        query.refetch();
      } else if (res?.error) {
        toast.error(res.error);
      }
      setSearchParams({}, { replace: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callbackRef, token]);

  const nav = [
    { to: base || '/', icon: LayoutGrid, label: 'Menu', end: true },
    { icon: Receipt, label: 'My order', active: true, onClick: () => {} },
  ];

  // The unguessable token is the only key; an order from another restaurant is "not found" here.
  const order = query.data?.order?.tenantId === tenant.id ? query.data.order : null;

  if (query.loading) {
    return (
      <AppShell tenant={tenant} title="Order tracking" nav={nav}>
        <div className="card" style={{ display: 'grid', gap: 14 }} aria-busy="true"><Skeleton height={22} width="40%" /><Skeleton height={16} width="70%" /><Skeleton height={140} radius={18} /></div>
      </AppShell>
    );
  }
  if (!order) {
    const notFound = query.error?.code === 'NOT_FOUND' || query.data;
    return (
      <AppShell tenant={tenant} title="Order tracking" nav={nav}>
        {notFound ? (
          <div className="card empty">
            <h2>We could not find that order</h2>
            <p>The link may be incomplete. Check the message you received, or call {tenant.name} on {tenant.phone}.</p>
            <Link className="btn btn-primary" to={base || '/'}>Back to the menu</Link>
          </div>
        ) : <ErrorState error={query.error} onRetry={query.refetch} />}
      </AppShell>
    );
  }

  const flow = statusFlow(order.orderType);
  const currentIndex = flow.indexOf(order.status);
  const ended = ['cancelled', 'expired'].includes(order.status);
  const complete = ['delivered', 'collected'].includes(order.status);
  const arrival = formatTime(order.createdAt + order.etaMinutes * 60000);
  const waText = encodeURIComponent(`Hello ${tenant.name}, I'm checking on order ${order.id}.`);
  const lastNote = order.history.at(-1)?.note;
  const needsTransfer = order.payment.method === 'transfer' && order.payment.status === 'unpaid' && !ended && !complete;

  const askConfirmReceived = async () => {
    const yes = await confirm({
      title: 'Confirm you received your order?',
      body: 'Only confirm once the rider has handed your food to you.',
      confirmLabel: 'Yes, I received it',
      cancelLabel: 'Not yet',
    });
    if (!yes) return;
    const result = await confirmDelivery({ token });
    if (result.ok) {
      toast.success('Thanks for confirming! Enjoy your meal.');
      query.refetch();
    } else {
      setError(result.error || 'Could not confirm delivery.');
    }
  };

  const askCancel = async () => {
    const yes = await confirm({ title: 'Cancel this order?', body: 'The restaurant has not started it yet, so there is no charge.', confirmLabel: 'Cancel order', cancelLabel: 'Keep order', danger: true });
    if (!yes) return;
    const result = await cancel({ token });
    if (result.ok) toast.success('Order cancelled.');
    else setError(result.error);
  };

  const handleProofPick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingProof(true);
    setError('');
    try {
      const url = await uploadOrderReceipt(file, token);
      setProofUrl(url);
      toast.success('Payment screenshot attached.');
    } catch (err) {
      toast.error(err.message || 'Could not upload payment screenshot.');
    } finally {
      setUploadingProof(false);
    }
  };

  const copyAccountNumber = async (num) => {
    try {
      await navigator.clipboard?.writeText(num);
      setCopiedAcct(true);
      toast.success('Account number copied.');
      setTimeout(() => setCopiedAcct(false), 2000);
    } catch {
      toast.info(`Account number: ${num}`);
    }
  };

  const sendTransferNote = async () => {
    const result = await sendTransfer({
      token,
      senderName: senderName.trim() || undefined,
      proofUrl: proofUrl || undefined,
    });
    if (result.ok) {
      toast.success('Transfer notice sent! The restaurant has been alerted.');
      query.refetch();
    }
  };

  const payCard = async () => {
    const result = await initPayment({ orderToken: token, callbackUrl: window.location.href });
    if (result.ok && result.authorizationUrl) {
      window.location.assign(result.authorizationUrl);
    } else if (result.ok && result.reference) {
      const verified = await verifyPayment({ orderToken: token, reference: result.reference });
      if (verified.ok) {
        toast.success('Payment received! Your order is being prepared.');
        query.refetch();
      } else {
        toast.error(verified.error || 'Payment verification failed.');
      }
    } else {
      toast.error(result.error || 'Online card payment is currently unavailable.');
    }
  };

  const generateVirtualTransfer = async () => {
    const result = await initPayment({ orderToken: token, channel: 'bank_transfer' });
    if (result.ok && result.accountNumber) {
      setVirtualAcct(result);
    } else {
      toast.error(result.error || 'Instant transfer account is currently unavailable. Please use the bank details above.');
    }
  };

  const checkVirtualTransfer = async () => {
    if (!virtualAcct?.reference) return;
    const verified = await verifyPayment({ orderToken: token, reference: virtualAcct.reference });
    if (verified.ok) {
      toast.success('Transfer confirmed automatically! Your order is being prepared.');
      setVirtualAcct(null);
      query.refetch();
    } else {
      toast.error(verified.error || 'Transfer not received yet. Try again in a few seconds.');
    }
  };

  // Rebuilds the cart from this order using today's menu, then goes to checkout.
  const orderAgain = () => {
    const items = menu.data?.items ?? [];
    const lines = [];
    for (const l of order.items) {
      const item = items.find((m) => m.id === l.itemId) ?? items.find((m) => m.name === l.name);
      if (!item || !item.isAvailable) continue;
      const modifiers = item.modifierGroups.flatMap((g) => g.options.filter((o) => l.modifiers.includes(o.name)));
      const unitPrice = item.price + modifiers.reduce((s, o) => s + o.price, 0);
      lines.push({ sig: `${item.id}|${modifiers.map((m) => m.name).join(',')}|${l.note ?? ''}`, itemId: item.id, name: item.name, unitPrice, qty: l.qty, modifiers, note: l.note ?? '' });
    }
    if (lines.length === 0) {
      toast.error('None of these dishes are available right now.');
      return;
    }
    localStorage.setItem(`rorder.cart.${tenant.id}`, JSON.stringify(lines));
    if (lines.length < order.items.length) toast.info('Some dishes are no longer available and were left out.');
    navigate(base || '/');
  };

  const rail = (
    <>
      {order.payTo && (
        <section className="card" style={{ display: 'grid', gap: 10 }}>
          <h2 style={{ fontSize: '1.15rem' }}>Pay by bank transfer</h2>
          {needsTransfer ? (
            <>
              <p className="muted" style={{ fontSize: '0.88rem' }}>Send exactly <b>{formatNaira(order.total)}</b> to:</p>
              {virtualAcct ? (
                <>
                  <div className="order-lines" style={{ borderColor: 'var(--brand)', background: 'var(--brand-soft)' }}>
                    <div className="tiny" style={{ color: 'var(--brand-deep)', fontWeight: 700 }}>Paystack One-Time Auto-Verify Account</div>
                    <div><b>{virtualAcct.bankName}</b></div>
                    <div>{virtualAcct.accountName}</div>
                    <div style={{ fontSize: '1.25rem', fontWeight: 800, letterSpacing: '0.06em' }}>{virtualAcct.accountNumber}</div>
                  </div>
                  <button className="btn btn-primary" disabled={verifyingPay} onClick={checkVirtualTransfer}>
                    {verifyingPay ? 'Checking payment…' : 'I have transferred — Verify now'}
                  </button>
                </>
              ) : (
                <>
                  <div className="order-lines">
                    <div><b>{order.payTo.bankName}</b></div>
                    <div>{order.payTo.accountName}</div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '1.2rem', fontWeight: 800, letterSpacing: '0.06em' }}>{order.payTo.accountNumber}</span>
                      <button type="button" className="btn btn-light btn-xs" onClick={() => copyAccountNumber(order.payTo.accountNumber)}>
                        <Copy size={13} /> {copiedAcct ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                    <div className="tiny">Use {order.id} as the narration.</div>
                  </div>
                  {order.payment.note && <p className="banner banner-warn" style={{ margin: 0 }}>{order.payment.note}</p>}

                  <label className="field">
                    <span>Sender name (optional — helps confirm faster)</span>
                    <input
                      className="input"
                      placeholder="Name on the bank account you sent from"
                      maxLength={80}
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                    />
                  </label>

                  <div style={{ display: 'grid', gap: 6 }}>
                    <label className="btn btn-outline btn-sm" style={{ justifyContent: 'center', cursor: 'pointer' }}>
                      <ImagePlus size={14} /> {uploadingProof ? 'Uploading screenshot…' : proofUrl ? 'Change payment screenshot' : 'Attach payment receipt screenshot (optional)'}
                      <input type="file" accept="image/*" hidden disabled={uploadingProof} onChange={handleProofPick} />
                    </label>
                    {proofUrl && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <img src={proofUrl} alt="Payment receipt" style={{ width: 56, height: 56, borderRadius: 8, objectFit: 'cover', border: '1px solid var(--line)' }} />
                        <span className="tiny" style={{ color: '#15803d', fontWeight: 600 }}>Receipt attached</span>
                      </div>
                    )}
                  </div>

                  <button className="btn btn-primary" disabled={sending || uploadingProof} onClick={sendTransferNote}>
                    {sending ? 'Sending…' : 'I have sent the transfer'}
                  </button>
                  {tenant.paystackTransferEnabled && (
                    <button type="button" className="btn btn-outline btn-sm" disabled={initPaying} onClick={generateVirtualTransfer}>
                      {initPaying ? 'Generating instant account…' : 'Or generate Paystack instant auto-verify account'}
                    </button>
                  )}
                </>
              )}
            </>
          ) : (
            <p className="muted" style={{ fontSize: '0.88rem' }}>Thanks. The restaurant will confirm your transfer shortly.</p>
          )}
        </section>
      )}

      {order.payment.method === 'card' && order.payment.status === 'unpaid' && !ended && (
        <section className="card" style={{ display: 'grid', gap: 10 }}>
          <h2 style={{ fontSize: '1.15rem' }}>Pay online with Card / USSD</h2>
          <p className="muted" style={{ fontSize: '0.88rem' }}>Pay <b>{formatNaira(order.total)}</b> securely via Paystack.</p>
          <button className="btn btn-primary" disabled={payingCard} onClick={payCard}>
            <CreditCard size={15} style={{ verticalAlign: -2, marginRight: 6 }} />
            {payingCard ? 'Connecting to Paystack…' : `Pay ${formatNaira(order.total)} now`}
          </button>
        </section>
      )}

      <section className="card print-area" style={{ display: 'grid', gap: 12 }}>
        <div className="section-head" style={{ marginBottom: 0 }}>
          <h2 style={{ fontSize: '1.15rem' }}>Order {order.id}</h2>
          <span className={`chip ${order.payment.status === 'paid' ? 'chip-ok' : 'chip-warn'}`}>
            {order.payment.status === 'paid' ? 'Paid' : PAYMENT_METHOD_LABELS[order.payment.method]}
          </span>
        </div>
        <p className="print-only">{tenant.name} · {tenant.address} · {tenant.phone}</p>
        <p className="print-only" style={{ fontWeight: 700 }}>
          {order.payment.status === 'paid'
            ? `RECEIPT · PAID (${PAYMENT_METHOD_LABELS[order.payment.method]})`
            : `ORDER SUMMARY · UNPAID (${PAYMENT_METHOD_LABELS[order.payment.method]})`}
        </p>
        <div className="order-lines">
          {order.items.map((l, i) => (
            <div key={i} className="row">
              <span>{l.qty}× {l.name}{l.modifiers.length > 0 && <small className="tiny"> · {l.modifiers.join(', ')}</small>}</span>
              <b>{formatNaira(l.unitPrice * l.qty)}</b>
            </div>
          ))}
        </div>
        <div className="totals">
          <div><span>Subtotal</span><span>{formatNaira(order.subtotal)}</span></div>
          <div><span>VAT</span><span>{formatNaira(order.vat)}</span></div>
          <div><span>Delivery{order.zone ? ` (${order.zone.name})` : ''}</span><span>{order.deliveryMode === 'pay_rider' ? 'Pay rider on arrival' : order.deliveryFee ? formatNaira(order.deliveryFee) : 'Free'}</span></div>
          <div className="grand"><span>Total</span><span>{formatNaira(order.total)}</span></div>
        </div>
        {order.deliveryMode === 'pay_rider' && (
          <div className="banner banner-warn" style={{ margin: 0, fontSize: '0.82rem' }}>
            🚴 <b>Pay Bikeman on Arrival:</b> Delivery fare is not included in this bill. Pay the dispatch rider directly when they arrive.
          </div>
        )}
        <p className="print-only tiny">{new Date(order.createdAt).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })} · {order.customer.name}</p>
      </section>

      <section className="card" style={{ display: 'grid', gap: 10, fontSize: '0.88rem' }}>
        <b>{order.orderType === 'delivery' ? 'Delivering to' : 'Pickup from'}</b>
        <span className="muted">{order.orderType === 'delivery' ? order.address : tenant.address}</span>
        {order.landmark && <span className="tiny">Landmark: {order.landmark}</span>}
        {order.note && <span className="tiny">Note: {order.note}</span>}
        <div className="row-wrap" style={{ marginTop: 6 }}>
          <a className="btn btn-outline btn-sm" href={`tel:${tenant.phone.replace(/\s/g, '')}`}><Phone size={14} /> Call restaurant</a>
          {tenant.whatsapp && <a className="btn btn-outline btn-sm" href={`https://wa.me/${tenant.whatsapp}?text=${waText}`} target="_blank" rel="noreferrer"><MessageCircle size={14} /> WhatsApp</a>}
          {order.status !== 'awaiting_payment' && (
            <button className="btn btn-light btn-sm" onClick={() => window.print()}>
              <Printer size={14} /> {order.payment.status === 'paid' ? 'Print receipt' : 'Print order summary'}
            </button>
          )}
        </div>
      </section>
    </>
  );

  return (
    <AppShell tenant={tenant} title="Order tracking" backTo={base || '/'} nav={nav} rail={rail}>
      <section className="card" style={{ display: 'grid', gap: 6 }} aria-live="polite">
        {ended ? (
          <>
            <span className="chip chip-bad" style={{ justifySelf: 'start' }}>{STATUS_LABELS[order.status]}</span>
            <h2>{order.status === 'expired' ? 'The restaurant did not respond in time' : 'This order was cancelled'}</h2>
            <p className="muted">{lastNote}. Please call {tenant.name} on {tenant.phone} if you have questions.</p>
            {(order.payment.status === 'paid' || order.payment.status === 'awaiting_confirmation') && (
              <div className="banner banner-warn" style={{ marginTop: 8, display: 'grid', gap: 8 }}>
                <span>
                  <b>Already paid ({formatNaira(order.total)})?</b> Payments go directly to {tenant.name}. Contact them below with order <b>{order.id}</b> for your direct refund.
                </span>
                <div className="row-wrap" style={{ gap: 8 }}>
                  {tenant.whatsapp && (
                    <a
                      className="btn btn-primary btn-sm"
                      href={`https://wa.me/${waNumber(tenant.whatsapp)}?text=${encodeURIComponent(`Hello ${tenant.name}, my order ${order.id} (${formatNaira(order.total)}) was cancelled after payment. Please assist with my refund.`)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <MessageCircle size={14} /> Request refund on WhatsApp
                    </a>
                  )}
                  <a className="btn btn-light btn-sm" href={`tel:${tenant.phone.replace(/\s/g, '')}`}>
                    <Phone size={14} /> Call {tenant.phone}
                  </a>
                </div>
              </div>
            )}
          </>
        ) : complete ? (
          <>
            <span className="chip chip-ok" style={{ justifySelf: 'start' }}>Complete</span>
            <h2>{order.status === 'collected' ? 'Order collected' : 'Order delivered'}</h2>
            <p className="muted">Thanks for ordering from {tenant.name}.</p>
          </>
        ) : (
          <>
            <span className="chip chip-brand" style={{ justifySelf: 'start' }}><span className="live-dot" aria-hidden="true" /> {order.status === 'awaiting_payment' ? 'Payment required' : 'Live'}</span>
            <h2>{order.status === 'awaiting_payment' ? 'Step 1: Complete payment to send your order to the kitchen' : order.status === 'placed' ? 'Waiting for the restaurant' : STATUS_LABELS[order.status]}</h2>
            <p className="muted">
              {order.status === 'awaiting_payment'
                ? 'Your kitchen will be alerted the moment you confirm your transfer or complete payment.'
                : <>{order.orderType === 'delivery' ? 'Estimated arrival' : 'Ready for pickup'} around <b>{arrival}</b></>}
            </p>
            {order.delivery && order.status === 'out_for_delivery' && (
              <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                <div className="row-wrap">
                  <span className="chip"><Bike size={13} /> {order.delivery.riderName}</span>
                  <a className="btn btn-outline btn-sm" href={`tel:${order.delivery.riderPhone.replace(/\s/g, '')}`}><Phone size={14} /> Call rider</a>
                </div>
                {order.deliveryOtp && (
                  <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--brand-soft)', border: '1px solid color-mix(in srgb, var(--brand) 30%, white)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span className="tiny" style={{ color: 'var(--brand-deep)', fontWeight: 600 }}>Share this 4-digit delivery PIN with your rider at your door:</span>
                    <b style={{ fontSize: '1.15rem', letterSpacing: '0.16em', color: 'var(--brand-deep)' }}>{order.deliveryOtp}</b>
                  </div>
                )}
              </div>
            )}
          </>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="row-wrap" style={{ marginTop: 8 }}>
          {(order.status === 'awaiting_payment' || order.status === 'placed') && (
            <button className="btn btn-danger btn-sm" disabled={cancelling} onClick={askCancel}><XCircle size={14} /> {cancelling ? 'Cancelling…' : 'Cancel order'}</button>
          )}
          {order.status === 'out_for_delivery' && (
            <button className="btn btn-primary btn-sm" disabled={confirmingDelivery} onClick={askConfirmReceived}>
              <CircleCheck size={14} /> {confirmingDelivery ? 'Confirming…' : 'I received my order'}
            </button>
          )}
          {(ended || complete) && (
            <button className="btn btn-primary btn-sm" onClick={orderAgain}><RotateCcw size={14} /> Order again</button>
          )}
        </div>
      </section>

      {!ended && order.status !== 'awaiting_payment' && (
        <section className="card">
          <div className="section-head"><h2>Progress</h2></div>
          <ol className="steps" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {flow.map((key, i) => {
              const { icon: Icon, desc } = STEP_META[key];
              const state = i < currentIndex ? 'done' : i === currentIndex ? 'done current' : 'todo';
              const entry = order.history.find((h) => h.kind !== 'event' && h.status === key);
              return (
                <li key={key} className={`step ${state}`} aria-current={i === currentIndex ? 'step' : undefined}>
                  <span className="step-dot">{i < currentIndex ? <Check size={16} /> : <Icon size={16} />}</span>
                  <div>
                    <b>{key === 'placed' ? 'Order placed' : STATUS_LABELS[key]}</b>
                    <span className="tiny">{entry ? `${formatTime(entry.at)} · ${entry.note}` : desc}</span>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </AppShell>
  );
}
