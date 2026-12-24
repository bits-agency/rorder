import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { ChevronDown, ChevronUp, Clock, CreditCard, LayoutGrid, MapPin, MessageCircle, Minus, Package, Plus, Receipt, Search, ShoppingBag, Truck } from 'lucide-react';
import AppShell from '../components/AppShell';
import InstallAppBanner from '../components/InstallAppBanner';
import ItemModal from '../components/ItemModal';
import MyOrders from '../components/MyOrders';
import OtpModal from '../components/OtpModal';
import { Skeleton } from '../components/PageLoader';
import { ErrorState } from '../components/QueryState';
import { useMutation, useQuery } from '../api/react';
import { calcTotals, deliveryFeeFor, formatNaira, PHONE_PATTERN, waNumber } from '../utils/pricing';
import { DAYS, DAY_LABELS } from '../data/tenants';
import { dayKey, formatClock, openStatus, todayHoursLabel } from '../utils/hours';
import { useDocumentMeta, useLocalState, useNow } from '../utils/hooks';
import { sounds } from '../utils/audio';

const TILE_COLORS = ['#5b1014', 'var(--brand-strong)', '#7c2d12', '#3f2a1d'];
const EMPTY_FORM = { orderType: 'delivery', name: '', phone: '', address: '', landmark: '', zoneId: '', paymentMethod: 'cash', senderName: '' };

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function Storefront() {
  const { tenant, basePath } = useOutletContext();
  const base = basePath ?? `/${tenant.slug}`;
  const navigate = useNavigate();
  const railRef = useRef(null);
  useDocumentMeta(`${tenant.name} · Order online`, tenant.brandColor, tenant.logo, {
    manifestUrl: `/api/manifest/${encodeURIComponent(tenant.slug)}.webmanifest`,
    appTitle: tenant.name,
  });

  const menu = useQuery('getMenu', { tenantId: tenant.id });
  const items = useMemo(() => menu.data?.items ?? [], [menu.data]);

  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(12);
  const [activeItem, setActiveItem] = useState(null);
  const [showOrders, setShowOrders] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [needsOtp, setNeedsOtp] = useState(false);
  const [rawCart, setCart] = useLocalState(`rorder.cart.${tenant.id}`, []);
  const [rawTokens, setTokens] = useLocalState(`rorder.tokens.${tenant.id}`, []);
  const [saved, setForm] = useLocalState(`rorder.contact.${tenant.id}`, EMPTY_FORM);
  const cart = Array.isArray(rawCart) ? rawCart : [];
  const tokens = Array.isArray(rawTokens) ? rawTokens : [];
  const [errors, setErrors] = useState({});
  const [placeOrder, { pending }] = useMutation('placeOrder', { silent: true });

  const form = { ...EMPTY_FORM, ...saved };
  const setField = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  // Re-check opening hours every minute so a page left open notices when the restaurant closes.
  const now = useNow(60000);
  const status = openStatus(tenant, now);

  // Delivery area: a single area is preselected; a stale saved choice is ignored.
  const zones = tenant.zones || [];
  const categories = tenant.categories || [];
  const zoneId = zones.find((z) => z.id === form.zoneId)?.id ?? (zones.length === 1 ? zones[0].id : '');
  const subtotal = cart.reduce((s, l) => s + l.unitPrice * l.qty, 0);
  const totals = calcTotals(subtotal, tenant.vatRate, deliveryFeeFor(tenant, form.orderType, zoneId));
  const cartCount = cart.reduce((s, l) => s + l.qty, 0);

  const cashAllowed = !(tenant.codCap > 0 && totals.total > tenant.codCap);
  const transferAllowed = !!tenant.bankTransferEnabled;
  const cardAllowed = !!tenant.cardEnabled;
  let paymentMethod = form.paymentMethod;
  if (paymentMethod === 'card' && !cardAllowed) paymentMethod = cashAllowed ? 'cash' : transferAllowed ? 'transfer' : '';
  if (paymentMethod === 'transfer' && !transferAllowed) paymentMethod = cashAllowed ? 'cash' : cardAllowed ? 'card' : '';
  if (paymentMethod === 'cash' && !cashAllowed) paymentMethod = transferAllowed ? 'transfer' : cardAllowed ? 'card' : '';
  if (!paymentMethod) paymentMethod = cashAllowed ? 'cash' : transferAllowed ? 'transfer' : cardAllowed ? 'card' : '';

  const unavailable = cart.filter((l) => menu.data && !items.some((m) => m.id === l.itemId && m.isAvailable));
  const belowMin = cart.length > 0 && subtotal < tenant.minOrder;
  const canOrder = status.open && cart.length > 0 && !belowMin && unavailable.length === 0 && !!paymentMethod;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((m) => (category === 'all' || m.categoryId === category) && (!q || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q)));
  }, [items, category, query]);
  const featured = useMemo(() => items.filter((m) => m.isFeatured && m.isAvailable).slice(0, 3), [items]);

  const addToCart = ({ item, qty, note, modifiers, unitPrice }) => {
    sounds.playPop();
    setCart((prev) => {
      const sig = `${item.id}|${modifiers.map((m) => m.name).join(',')}|${note}`;
      const existing = prev.find((l) => l.sig === sig);
      if (existing) return prev.map((l) => (l.sig === sig ? { ...l, qty: Math.min(50, l.qty + qty) } : l));
      return [...prev, { sig, itemId: item.id, name: item.name, unitPrice, qty, modifiers, note }];
    });
    setActiveItem(null);
  };

  const maxQtyForLine = (l) => {
    const menuItem = items.find((m) => m.id === l.itemId);
    const caps = [50];
    if (menuItem?.stockQty !== null && menuItem?.stockQty !== undefined) {
      caps.push(Math.max(1, menuItem.stockQty));
    }
    if (menuItem && Array.isArray(l.modifiers)) {
      const chosenNames = new Set(l.modifiers.map((m) => m.name));
      for (const g of menuItem.modifierGroups || []) {
        for (const opt of g.options || []) {
          if (chosenNames.has(opt.name) && opt.stockQty !== null && opt.stockQty !== undefined) {
            caps.push(Math.max(1, opt.stockQty));
          }
        }
      }
    }
    return Math.min(...caps);
  };

  const changeQty = (sig, delta) =>
    setCart((prev) =>
      prev
        .map((l) => (l.sig === sig ? { ...l, qty: Math.min(maxQtyForLine(l), l.qty + delta) } : l))
        .filter((l) => l.qty > 0),
    );

  const getWhatsAppOrderUrl = () => {
    if (!tenant.whatsapp) return '#';
    const linesText = cart
      .map((l) => `• ${l.qty}x ${l.name}${l.modifiers?.length ? ` (${l.modifiers.map((m) => m.name).join(', ')})` : ''} - ${formatNaira(l.unitPrice * l.qty)}`)
      .join('\n');
    const typeText = form.orderType === 'delivery'
      ? `🚚 Delivery to: ${form.address || 'Address pending'}${form.landmark ? ` (Near: ${form.landmark})` : ''}`
      : '🥡 Pickup at store';
    const payText = `Payment Method: ${paymentMethod.toUpperCase()}`;
    const text = `Hello *${tenant.name}*! 👋\nI would like to order from your storefront:\n\n${linesText}\n\n*Total: ${formatNaira(totals.total)}*\n${typeText}\n${payText}\nCustomer: ${form.name || 'Pending'}\nPhone: ${form.phone || 'Pending'}`;
    return `https://wa.me/${waNumber(tenant.whatsapp)}?text=${encodeURIComponent(text)}`;
  };

  const submit = async () => {
    const next = {};
    if (form.name.trim().length < 2) next.name = 'Enter your name.';
    if (!PHONE_PATTERN.test(form.phone.trim())) next.phone = 'Enter a valid 11-digit phone number (e.g. 08031234567) or +2348031234567.';
    if (form.orderType === 'delivery') {
      if (form.address.trim().length < 5) next.address = 'Enter your delivery address.';
      if (zones.length > 0 && !zoneId && tenant.deliveryMode !== 'pay_rider' && tenant.deliveryMode !== 'free') next.zoneId = 'Choose your delivery area.';
    }
    setErrors(next);
    if (Object.keys(next).length) return;

    const result = await placeOrder({
      tenantId: tenant.id,
      draft: {
        lines: cart.map((l) => ({ itemId: l.itemId, qty: l.qty, modifiers: l.modifiers.map((m) => m.name), note: l.note })),
        orderType: form.orderType,
        customer: { name: form.name.trim(), phone: form.phone.trim() },
        address: form.address.trim(),
        landmark: form.landmark.trim(),
        zoneId,
        paymentMethod,
        paymentNote: paymentMethod === 'transfer' && form.senderName?.trim() ? form.senderName.trim() : undefined,
      },
    });

    if (result.ok) {
      sounds.playOrderPlaced();
      if (!prefersReducedMotion()) import('canvas-confetti').then((m) => m.default({ particleCount: 70, spread: 60, origin: { y: 0.7 } }));
      setCart([]);
      setTokens((prev) => [result.order.token, ...prev.filter((t) => t !== result.order.token)].slice(0, 20));
      navigate(`${base}/order/${result.order.token}`);
    } else if (result.code === 'OTP_REQUIRED') {
      setNeedsOtp(true);
    } else if (result.field) {
      setErrors({ [result.field]: result.error });
    } else {
      setErrors({ cart: result.code === 'NETWORK' ? `${result.error} Your order is saved on this phone.` : result.error });
    }
  };

  const rail = (
    <div ref={railRef} style={{ display: 'grid', gap: 18 }}>
      <section className="card" style={{ display: 'grid', gap: 14 }} aria-labelledby="details-h">
        <h2 id="details-h" style={{ fontSize: '1.15rem' }}>Your details</h2>
        <div className="segmented" role="group" aria-label="Order type">
          <button type="button" className={form.orderType === 'delivery' ? 'on' : ''} aria-pressed={form.orderType === 'delivery'} onClick={() => setForm((f) => ({ ...f, orderType: 'delivery' }))}><Truck size={14} /> Delivery</button>
          <button type="button" className={form.orderType === 'pickup' ? 'on' : ''} aria-pressed={form.orderType === 'pickup'} onClick={() => setForm((f) => ({ ...f, orderType: 'pickup' }))}><Package size={14} /> Pickup</button>
        </div>
        <label className="field"><span>Name</span>
          <input className="input" value={form.name} onChange={setField('name')} autoComplete="name" aria-invalid={!!errors.name} />
          {errors.name && <span className="error-text">{errors.name}</span>}</label>
        <label className="field"><span>Phone</span>
          <input className="input" type="tel" maxLength={15} value={form.phone} onChange={setField('phone')} autoComplete="tel" placeholder="08031234567" aria-invalid={!!errors.phone} />
          {errors.phone && <span className="error-text">{errors.phone}</span>}</label>
        {form.orderType === 'delivery' ? (
          <>
            {tenant.deliveryMode === 'pay_rider' && (
              <div className="banner banner-warn" style={{ margin: '0 0 10px', fontSize: '0.82rem' }}>
                🚴 <b>Pay Bikeman on Arrival:</b> Delivery fare is separate and not charged on this food bill. You will pay your dispatch rider directly when they arrive.
              </div>
            )}
            {zones.length > 0 && tenant.deliveryMode !== 'pay_rider' && tenant.deliveryMode !== 'free' && (
              <label className="field"><span>Delivery area</span>
                <select className="select" value={zoneId} onChange={setField('zoneId')} aria-invalid={!!errors.zoneId}>
                  <option value="">Choose your area</option>
                  {zones.map((z) => <option key={z.id} value={z.id}>{z.name} · {formatNaira(z.fee)}</option>)}
                </select>
                {errors.zoneId && <span className="error-text">{errors.zoneId}</span>}</label>
            )}
            <label className="field"><span>Street address</span>
              <input className="input" value={form.address} onChange={setField('address')} autoComplete="street-address" aria-invalid={!!errors.address} />
              {errors.address && <span className="error-text">{errors.address}</span>}</label>
            <label className="field"><span>Landmark (optional)</span>
              <input className="input" value={form.landmark} onChange={setField('landmark')} /></label>
          </>
        ) : (
          <p className="tiny"><MapPin size={12} style={{ verticalAlign: -2 }} /> Collect from {tenant.address}</p>
        )}
        <div className="segmented" role="group" aria-label="Payment method">
          <button type="button" disabled={!cashAllowed} className={paymentMethod === 'cash' ? 'on' : ''} aria-pressed={paymentMethod === 'cash'} onClick={() => setForm((f) => ({ ...f, paymentMethod: 'cash' }))}>
            Cash
          </button>
          {transferAllowed && (
            <button type="button" className={paymentMethod === 'transfer' ? 'on' : ''} aria-pressed={paymentMethod === 'transfer'} onClick={() => setForm((f) => ({ ...f, paymentMethod: 'transfer' }))}>
              Bank transfer
            </button>
          )}
          {cardAllowed && (
            <button type="button" className={paymentMethod === 'card' ? 'on' : ''} aria-pressed={paymentMethod === 'card'} onClick={() => setForm((f) => ({ ...f, paymentMethod: 'card' }))}>
              <CreditCard size={14} style={{ verticalAlign: -2 }} /> Card / Online
            </button>
          )}
        </div>
        {!cashAllowed && <p className="tiny">Cash orders are limited to {formatNaira(tenant.codCap)}.{transferAllowed ? ' Please pay by bank transfer.' : cardAllowed ? ' Please pay by card.' : ' Please reduce order size or call the restaurant.'}</p>}
        {paymentMethod === 'card' && <p className="tiny">Pay with card, Apple Pay, or USSD securely via Paystack after placing order.</p>}
        {paymentMethod === 'transfer' && (
          <label className="field"><span>Sender bank account name (for quick confirmation)</span>
            <input className="input" value={form.senderName ?? ''} onChange={setField('senderName')} placeholder="e.g. Fatima Bello (GTBank)" />
          </label>
        )}
        {paymentMethod === 'transfer' && <p className="tiny">You will see the account details after placing your order.</p>}
      </section>

      <section className="card" style={{ display: 'grid', gap: 12 }} aria-labelledby="order-h">
        <div className="section-head" style={{ marginBottom: 0 }}>
          <h2 id="order-h" style={{ fontSize: '1.15rem' }}>Your order</h2>
          <span className="chip chip-brand">{cartCount} item{cartCount === 1 ? '' : 's'}</span>
        </div>
        {cart.length > 0 && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 8,
              fontSize: '0.82rem',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              background: cart.some((l) => items.find((m) => m.id === l.itemId)?.prepType === 'made_to_order') ? '#fff7ed' : '#f0fdf4',
              color: cart.some((l) => items.find((m) => m.id === l.itemId)?.prepType === 'made_to_order') ? '#c2410c' : '#166534',
              border: `1px solid ${cart.some((l) => items.find((m) => m.id === l.itemId)?.prepType === 'made_to_order') ? '#fed7aa' : '#bbf7d0'}`,
            }}
          >
            <Clock size={15} />
            <span>
              {cart.some((l) => items.find((m) => m.id === l.itemId)?.prepType === 'made_to_order')
                ? 'Freshly cooked/grilled dishes · Estimated: 35–50 mins'
                : 'All dishes ready to serve · Express packing: 15–25 mins'}
            </span>
          </div>
        )}
        {cart.length === 0 ? (
          <p className="muted" style={{ fontSize: '0.88rem' }}>Your cart is empty. Pick something from the menu.</p>
        ) : (
          cart.map((l) => {
            const gone = unavailable.includes(l);
            return (
              <div key={l.sig} className="cart-line" style={gone ? { opacity: 0.6 } : undefined}>
                <img className="thumb" src={items.find((m) => m.id === l.itemId)?.image} alt="" />
                <div>
                  <b>{l.name}</b>
                  <small>{gone ? 'No longer available' : l.modifiers.map((m) => m.name).join(', ') || formatNaira(l.unitPrice)}</small>
                  <div className="qty" style={{ marginTop: 4 }}>
                    <button onClick={() => changeQty(l.sig, -1)} aria-label={`Remove one ${l.name}`}><Minus size={12} /></button>
                    <span>{l.qty}</span>
                    <button
                      onClick={() => changeQty(l.sig, 1)}
                      aria-label={`Add one ${l.name}`}
                      disabled={gone || l.qty >= maxQtyForLine(l)}
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                </div>
                <span className="price" style={{ fontSize: '0.9rem' }}>{formatNaira(l.unitPrice * l.qty)}</span>
              </div>
            );
          })
        )}
        <div className="totals">
          <div><span>Subtotal</span><span>{formatNaira(totals.subtotal)}</span></div>
          <div><span>VAT ({(tenant.vatRate * 100).toFixed(1)}%)</span><span>{formatNaira(totals.vat)}</span></div>
          <div><span>Delivery</span><span>{form.orderType === 'delivery' ? (tenant.deliveryMode === 'pay_rider' ? 'Pay rider on arrival' : zones.length > 0 && !zoneId ? 'Choose area' : totals.deliveryFee ? formatNaira(totals.deliveryFee) : 'Free') : 'Free'}</span></div>
          <div className="grand"><span>Total</span><span>{formatNaira(totals.total)}</span></div>
        </div>
        {!status.open && <p className="banner banner-warn" style={{ margin: 0 }}>{status.message} You can still browse the menu.</p>}
        {belowMin && <p className="tiny">Minimum order is {formatNaira(tenant.minOrder)}.</p>}
        {unavailable.length > 0 && <p className="error-text" role="alert">Remove the unavailable item{unavailable.length > 1 ? 's' : ''} to continue.</p>}
        {errors.cart && <p className="error-text" role="alert">{errors.cart}</p>}
        <button className="btn btn-primary btn-block" disabled={!canOrder || pending} onClick={submit}>
          {pending ? 'Placing order…' : `Place order · ${formatNaira(totals.total)}`}
        </button>
        {tenant.whatsapp && cart.length > 0 && (
          <a
            href={getWhatsAppOrderUrl()}
            target="_blank"
            rel="noreferrer"
            className="btn btn-outline btn-block"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 8 }}
          >
            <MessageCircle size={15} /> Send order via WhatsApp
          </a>
        )}
        <p className="tiny" style={{ textAlign: 'center' }}>By ordering you agree to our <Link to="/privacy" target="_blank" style={{ textDecoration: 'underline' }}>Privacy notice</Link>.</p>
      </section>
    </div>
  );

  const scrollToCart = () => railRef.current?.scrollIntoView({ behavior: 'smooth' });

  return (
    <AppShell
      tenant={tenant}
      title="Menu"
      search={{ value: query, onChange: setQuery, placeholder: 'Search the menu…' }}
      nav={[
        { to: base || '/', icon: LayoutGrid, label: 'Menu', end: true },
        { to: `${base}/track`, icon: Search, label: 'Find order' },
        { icon: Receipt, label: 'My orders', onClick: () => setShowOrders(true) },
        { icon: ShoppingBag, label: 'Cart', badge: cartCount > 0, onClick: scrollToCart },
      ]}
      rail={rail}
    >
      <section className="hero">
        {tenant.heroImage && <img src={tenant.heroImage} alt="" />}
        <div className="hero-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 8, flexWrap: 'wrap' }}>
            {tenant.logo && (
              <img
                src={tenant.logo}
                alt={tenant.name}
                style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover', border: '3px solid white', boxShadow: '0 2px 8px rgba(0,0,0,0.15)' }}
              />
            )}
            <div>
              <h2 style={{ margin: 0 }}>{tenant.heroHeadline || `Order from ${tenant.name}`}</h2>
              {tenant.tagline && <p style={{ margin: '4px 0 0', opacity: 0.9 }}>{tenant.tagline}</p>}
            </div>
          </div>
          <div className="meta">
            <span className="chip"><Clock size={12} /> {tenant.etaDelivery} min delivery</span>
            <span className="chip">{todayHoursLabel(tenant, now)}</span>
            {tenant.minOrder > 0 && <span className="chip">Min {formatNaira(tenant.minOrder)}</span>}
          </div>
          {!status.open && <span className="chip chip-warn">{status.message}</span>}
          {tenant.story && (
            <p style={{ marginTop: 8, fontSize: '0.9rem', lineHeight: 1.5, opacity: 0.95, maxWidth: 620 }}>
              {tenant.story}
            </p>
          )}
          <div className="row-wrap" style={{ gap: 8, marginTop: 10 }}>
            {tenant.instagram && (
              <a href={tenant.instagram.startsWith('http') ? tenant.instagram : `https://instagram.com/${tenant.instagram.replace('@', '')}`} target="_blank" rel="noreferrer" className="chip" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                Instagram
              </a>
            )}
            {tenant.tiktok && (
              <a href={tenant.tiktok.startsWith('http') ? tenant.tiktok : `https://tiktok.com/@${tenant.tiktok.replace('@', '')}`} target="_blank" rel="noreferrer" className="chip" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                TikTok
              </a>
            )}
            {tenant.whatsapp && (
              <a href={`https://wa.me/${waNumber(tenant.whatsapp)}`} target="_blank" rel="noreferrer" className="chip" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <MessageCircle size={12} /> WhatsApp
              </a>
            )}
            {(tenant.googleMapsUrl || tenant.address) && (
              <a href={tenant.googleMapsUrl || `https://maps.google.com/?q=${encodeURIComponent(tenant.address + ', ' + tenant.city)}`} target="_blank" rel="noreferrer" className="chip" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <MapPin size={12} /> Directions
              </a>
            )}
          </div>
        </div>
      </section>

      <InstallAppBanner tenant={tenant} />

      {menu.loading ? (
        <div className="dish-grid" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={250} radius={18} />)}</div>
      ) : menu.error && !menu.data ? (
        <ErrorState error={menu.error} onRetry={menu.refetch} title="We could not load the menu" />
      ) : items.length === 0 ? (
        <div className="card empty"><h2>The menu is being set up</h2><p>{tenant.name} has not added any dishes yet. Please check back soon.</p></div>
      ) : (
        <>
          <section className="card" aria-labelledby="cat-h">
            <div className="section-head">
              <h2 id="cat-h">Category</h2>
              {category !== 'all' && <button className="btn btn-outline btn-sm" onClick={() => setCategory('all')}>Show all</button>}
            </div>
            <div className="cat-row">
              {categories.map((c, i) => {
                const inCat = items.filter((m) => m.categoryId === c.id);
                if (inCat.length === 0) return null;
                return (
                  <button key={c.id} className={`cat-tile${category === c.id ? ' active' : ''}`} style={{ background: TILE_COLORS[i % TILE_COLORS.length] }}
                    aria-pressed={category === c.id} onClick={() => setCategory(category === c.id ? 'all' : c.id)}>
                    {c.name}
                    <small>{inCat.length} item{inCat.length === 1 ? '' : 's'}</small>
                    <img src={inCat[0].image} alt="" loading="lazy" />
                  </button>
                );
              })}
            </div>
          </section>

          {featured.length > 0 && category === 'all' && !query && (
            <section aria-labelledby="pop-h">
              <div className="section-head"><h2 id="pop-h">Popular right now</h2></div>
              <DishGrid items={featured} onPick={setActiveItem} />
            </section>
          )}

          <section aria-labelledby="menu-h">
            <div className="section-head">
              <h2 id="menu-h">{category === 'all' ? 'Full menu' : (categories.find((c) => c.id === category)?.name || 'Category')}</h2>
              <span className="tiny">{visible.length} items</span>
            </div>
            {visible.length === 0 ? (
              <div className="card empty"><b>Nothing matches your search.</b></div>
            ) : (
              <>
                <DishGrid items={visible.slice(0, visibleLimit)} onPick={setActiveItem} />
                {visible.length > visibleLimit && (
                  <div style={{ display: 'flex', justifyContent: 'center', marginTop: 14 }}>
                    <button type="button" className="btn btn-outline" onClick={() => setVisibleLimit((n) => n + 12)}>
                      Show more dishes ({visible.length - visibleLimit} remaining)
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}

      <section className="card about" aria-labelledby="about-h">
        <button
          type="button"
          onClick={() => setAboutOpen((o) => !o)}
          aria-expanded={aboutOpen}
          aria-controls="about-details"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            width: '100%',
            background: 'none',
            border: 'none',
            padding: 0,
            cursor: 'pointer',
            textAlign: 'left',
            color: 'inherit',
          }}
        >
          <div>
            <h2 id="about-h" style={{ fontSize: '1.15rem', margin: 0 }}>About {tenant.name}</h2>
            <p className="muted tiny" style={{ margin: '3px 0 0' }}>
              {[tenant.city, todayHoursLabel(tenant, now)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <span
            className="muted tiny"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, fontWeight: 600 }}
          >
            {aboutOpen ? <>Hide <ChevronUp size={16} /></> : <>Hours &amp; info <ChevronDown size={16} /></>}
          </span>
        </button>

        {aboutOpen && (
          <div id="about-details" style={{ marginTop: 14 }}>
            {tenant.story && <p style={{ fontSize: '0.92rem', lineHeight: 1.6, marginBottom: 12 }}>{tenant.story}</p>}
            <div className="about-grid">
              <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
                {tenant.address && <p><MapPin size={14} style={{ verticalAlign: -2 }} /> {tenant.address}</p>}
                {(tenant.googleMapsUrl || tenant.address) && (
                  <p>
                    <a href={tenant.googleMapsUrl || `https://maps.google.com/?q=${encodeURIComponent(tenant.address + ', ' + tenant.city)}`} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
                      Open in Google Maps / Directions
                    </a>
                  </p>
                )}
                {tenant.phone && <p><a href={`tel:${tenant.phone.replace(/\s/g, '')}`}>Call {tenant.phone}</a></p>}
                {tenant.whatsapp && <p><a href={`https://wa.me/${waNumber(tenant.whatsapp)}`} target="_blank" rel="noreferrer">Message on WhatsApp</a></p>}
                {tenant.instagram && (
                  <p>
                    <a href={tenant.instagram.startsWith('http') ? tenant.instagram : `https://instagram.com/${tenant.instagram.replace('@', '')}`} target="_blank" rel="noreferrer">
                      Follow on Instagram
                    </a>
                  </p>
                )}
                {tenant.tiktok && (
                  <p>
                    <a href={tenant.tiktok.startsWith('http') ? tenant.tiktok : `https://tiktok.com/@${tenant.tiktok.replace('@', '')}`} target="_blank" rel="noreferrer">
                      Follow on TikTok
                    </a>
                  </p>
                )}
              </div>
              <dl className="hours-list">
                {DAYS.map((d) => {
                  const w = tenant.hours?.[d] || { open: '09:00', close: '22:00', closed: false };
                  return (
                    <div key={d} className={dayKey(now) === d ? 'today' : ''}>
                      <dt>{DAY_LABELS[d]}</dt>
                      <dd>{w.closed ? 'Closed' : `${formatClock(w.open)} – ${formatClock(w.close)}`}</dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          </div>
        )}
        <p className="tiny" style={{ marginTop: 12 }}><Link to="/privacy">Privacy notice</Link> · <Link to="/terms">Terms</Link> · Powered by roder</p>
      </section>

      {cartCount > 0 && (
        <button className="cart-bar" onClick={scrollToCart}>
          <span><ShoppingBag size={18} /> View order · {cartCount} item{cartCount === 1 ? '' : 's'}</span>
          <b>{formatNaira(totals.total)}</b>
        </button>
      )}

      {activeItem && <ItemModal item={activeItem} onClose={() => setActiveItem(null)} onAdd={addToCart} />}
      {showOrders && <MyOrders tenant={tenant} tokens={tokens} onClose={() => setShowOrders(false)} onNavigate={(token) => navigate(`${base}/order/${token}`)} />}
      {needsOtp && (
        <OtpModal tenantId={tenant.id} phone={form.phone.trim()} onClose={() => setNeedsOtp(false)}
          onVerified={() => { setNeedsOtp(false); submit(); }} />
      )}
    </AppShell>
  );
}

function DishGrid({ items, onPick }) {
  return (
    <div className="dish-grid">
      {items.map((m) => (
        <button key={m.id} className={`dish${m.isAvailable ? '' : ' sold-out'}`} disabled={!m.isAvailable} onClick={() => onPick(m)}>
          <div className="dish-photo">
            <img src={m.image} alt="" loading="lazy" />
            <span
              className="chip"
              style={
                m.isAvailable && m.prepType === 'made_to_order'
                  ? { background: '#fff7ed', color: '#c2410c', borderColor: '#fed7aa', fontWeight: 600 }
                  : m.isAvailable
                  ? { background: '#f0fdf4', color: '#166534', borderColor: '#bbf7d0', fontWeight: 600 }
                  : {}
              }
            >
              {m.isAvailable
                ? m.prepType === 'made_to_order'
                  ? `🔥 Fresh grill (${m.prepTime || '25m'})`
                  : `⚡ Ready now (${m.prepTime || '5m'})`
                : 'Sold out'}
            </span>
          </div>
          <div className="dish-body">
            <h3>{m.name}</h3>
            <p>{m.description}</p>
            <div className="dish-foot">
              <span className="price">{formatNaira(m.price)}</span>
              {m.isAvailable && <span className="add-btn" aria-hidden="true"><Plus size={18} /></span>}
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}
