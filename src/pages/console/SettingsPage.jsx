import { useRef, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { ImagePlus, Plus, Trash2 } from 'lucide-react';
import { useFeedback } from '../../components/feedback';
import { useMutation, useSession } from '../../api/react';
import { isPlatformStaff } from '../../data/platformRoles';
import { DAYS, DAY_LABELS } from '../../data/tenants';
import { brandTokens, isHexColor } from '../../utils/color';
import { todayISO } from '../../utils/hours';
import { uploadResizedImage } from '../../utils/image';

const TABS = [
  ['profile', 'Profile and brand'],
  ['hours', 'Opening hours'],
  ['delivery', 'Delivery and timing'],
  ['payments', 'Payments and safety'],
  ['account', 'Account security'],
  ['kyc', 'Identity & NIN Verification'],
];

export default function SettingsPage() {
  const { tenant } = useOutletContext();
  const [tab, setTab] = useState('profile');
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Settings sections" style={{ justifySelf: 'start' }}>
        {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === 'profile' && <ProfileTab tenant={tenant} />}
      {tab === 'hours' && <HoursTab tenant={tenant} />}
      {tab === 'delivery' && <DeliveryTab tenant={tenant} />}
      {tab === 'payments' && <PaymentsTab tenant={tenant} />}
      {tab === 'account' && <AccountSecurityTab />}
      {tab === 'kyc' && <KycTab tenant={tenant} />}
    </>
  );
}

function focusInvalidField(field) {
  setTimeout(() => {
    const target = (field ? document.querySelector(`[data-field="${field}"]`) : null)
      || document.querySelector('[aria-invalid="true"]')
      || document.querySelector('[role="alert"].error-text');
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    }
  }, 50);
}

// Shared save behaviour: send a patch, highlight and focus any failing field, toast exact reason.
function useSave(tenant) {
  const { toast } = useFeedback();
  const [update, { pending }] = useMutation('updateTenant', { silent: true });
  const [errors, setErrors] = useState({});
  const save = async (patch) => {
    const result = await update({ tenantId: tenant.id, patch });
    if (result.ok) {
      setErrors({});
      toast.success('Saved.');
    } else {
      setErrors({ [result.field ?? 'form']: result.error });
      if (result.field) {
        toast.error('Please check the highlighted field above.');
        focusInvalidField(result.field);
      } else {
        toast.error(result.error || 'Could not save changes.');
      }
    }
    return result;
  };
  return { save, pending, errors, setErrors };
}

const FieldError = ({ errors, name }) => (errors[name] ? <span className="error-text" role="alert">{errors[name]}</span> : null);

function Actions({ pending, errors }) {
  const hasFieldError = !errors.form && Object.values(errors).some(Boolean);
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {errors.form && <p className="error-text" role="alert">{errors.form}</p>}
      {hasFieldError && <p className="error-text">Please fix the highlighted field above and try again.</p>}
      <button className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={pending}>{pending ? 'Saving…' : 'Save changes'}</button>
    </div>
  );
}

// ── Profile and brand ─────────────────────────────────────────────────────────────────

function ProfileTab({ tenant }) {
  const session = useSession();
  const navigate = useNavigate();
  const { confirm } = useFeedback();
  const canEditSlug = session?.role === 'owner' || isPlatformStaff(session?.role);
  const { save, pending, errors, setErrors } = useSave(tenant);
  const [d, setD] = useState({
    name: tenant.name || '', slug: tenant.slug || '', city: tenant.city || '', tagline: tenant.tagline || '', heroHeadline: tenant.heroHeadline || '',
    address: tenant.address || '', phone: tenant.phone || '', whatsapp: tenant.whatsapp || '', brandColor: tenant.brandColor || '#f97316',
    logo: tenant.logo || '', heroImage: tenant.heroImage || '',
    story: tenant.story || '',
    instagram: tenant.instagram || '',
    tiktok: tenant.tiktok || '',
    googleMapsUrl: tenant.googleMapsUrl || '',
    customDomain: tenant.customDomain || '',
  });
  const logoRef = useRef(null);
  const coverRef = useRef(null);
  const [uploading, setUploading] = useState({ logo: false, heroImage: false });
  const set = (k) => (e) => {
    const val = e.target.value;
    setD((x) => ({ ...x, [k]: val }));
    if (errors[k]) setErrors((prev) => ({ ...prev, [k]: undefined }));
  };

  const pick = (key, maxSide, quality) => async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading((u) => ({ ...u, [key]: true }));
    try {
      const url = await uploadResizedImage(file, maxSide, quality);
      setD((x) => ({ ...x, [key]: url }));
      setErrors((prev) => ({ ...prev, [key]: undefined }));
    } catch (err) {
      setErrors({ [key]: err.message });
    } finally {
      setUploading((u) => ({ ...u, [key]: false }));
    }
  };

  const tokens = brandTokens(d.brandColor);
  const fieldProps = (k) => ({ 'data-field': k, 'aria-invalid': !!errors[k] });

  const onSubmit = async (e) => {
    e.preventDefault();
    const patch = { ...d };
    const cleanSlug = (patch.slug || '').trim().toLowerCase();
    if (!canEditSlug || cleanSlug === tenant.slug) {
      delete patch.slug;
    } else {
      const okToRename = await confirm({
        title: 'Change storefront link?',
        body: `Your storefront link will change from roder.com.ng/${tenant.slug} to roder.com.ng/${cleanSlug}. Any printed QR codes, shared links, or open staff tabs using the old link will stop working until updated.`,
        confirmLabel: 'Change link',
        danger: true,
      });
      if (!okToRename) return;
      patch.slug = cleanSlug;
    }
    const res = await save(patch);
    if (res.ok && res.tenant?.slug && res.tenant.slug !== tenant.slug) {
      navigate(`/staff/${res.tenant.slug}/settings`, { replace: true });
    }
  };

  return (
    <form className="card" style={{ display: 'grid', gap: 16, maxWidth: 720 }} onSubmit={onSubmit} noValidate>
      <div className="form-split">
        <div style={{ display: 'grid', gap: 6, justifyItems: 'center', flex: 'none' }}>
          <button type="button" className="photo-drop" style={{ width: 96, minHeight: 96, height: 96, borderRadius: '50%' }} onClick={() => logoRef.current?.click()} aria-label="Choose a logo">
            {d.logo ? <img src={d.logo} alt="Logo" /> : <span><ImagePlus size={20} /><br />Logo</span>}
          </button>
          <input ref={logoRef} type="file" accept="image/*" hidden onChange={pick('logo', 256, 0.85)} />
          {d.logo && <button type="button" className="link-btn tiny" onClick={() => setD((x) => ({ ...x, logo: '' }))}>Remove</button>}
          <FieldError errors={errors} name="logo" />
        </div>
        <div style={{ display: 'grid', gap: 12, flex: 1, minWidth: 0, width: '100%' }}>
          <label className="field"><span>Restaurant name</span><input className="input" {...fieldProps('name')} value={d.name} onChange={set('name')} /><FieldError errors={errors} name="name" /></label>
          <label className="field"><span>City</span><input className="input" {...fieldProps('city')} value={d.city} onChange={set('city')} /><FieldError errors={errors} name="city" /></label>
        </div>
      </div>

      <label className="field">
        <span>Storefront link (roder.com.ng/{d.slug || tenant.slug})</span>
        <input
          className="input"
          {...fieldProps('slug')}
          value={d.slug}
          disabled={!canEditSlug}
          placeholder="your-restaurant-name"
          onChange={(e) => {
            const val = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
            setD((x) => ({ ...x, slug: val }));
            if (errors.slug) setErrors((prev) => ({ ...prev, slug: undefined }));
          }}
        />
        <span className="tiny muted">
          {canEditSlug
            ? 'Changing your restaurant name above does NOT change your link. Only edit this slug when setting up or handing over a store — changing it will break previously printed QR codes or shared links.'
            : 'Only the restaurant owner can change the storefront link.'}
        </span>
        <FieldError errors={errors} name="slug" />
      </label>

      <label className="field"><span>Short tagline</span><input className="input" {...fieldProps('tagline')} value={d.tagline} maxLength={140} onChange={set('tagline')} /><FieldError errors={errors} name="tagline" /></label>
      <label className="field"><span>Storefront headline</span><input className="input" {...fieldProps('heroHeadline')} value={d.heroHeadline} maxLength={90} onChange={set('heroHeadline')} /><FieldError errors={errors} name="heroHeadline" /></label>
      <label className="field">
        <span>Our story & About us (shown on storefront landing)</span>
        <textarea className="input" {...fieldProps('story')} rows={3} value={d.story} maxLength={1000} placeholder="Tell customers about your story, heritage, or culinary craft." onChange={set('story')} />
        <FieldError errors={errors} name="story" />
      </label>

      <div style={{ display: 'grid', gap: 8 }}>
        <div className="row-wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="tiny"><b>Storefront cover photo</b> — shown behind your storefront header</span>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-outline btn-sm" disabled={uploading.heroImage} onClick={() => coverRef.current?.click()}>
              <ImagePlus size={14} /> {uploading.heroImage ? 'Uploading…' : d.heroImage ? 'Change cover photo' : 'Upload cover photo'}
            </button>
            {d.heroImage && (
              <button type="button" className="link-btn tiny" onClick={() => setD((x) => ({ ...x, heroImage: '' }))}>Remove</button>
            )}
          </div>
        </div>
        <button type="button" className="cover-drop" disabled={uploading.heroImage} onClick={() => coverRef.current?.click()}>
          {d.heroImage ? (
            <>
              <img src={d.heroImage} alt="" />
              <span className="cover-drop-badge">{uploading.heroImage ? 'Uploading…' : 'Change cover photo'}</span>
            </>
          ) : (
            <span><ImagePlus size={20} style={{ verticalAlign: -4, marginRight: 6 }} />{uploading.heroImage ? 'Uploading…' : 'Add storefront cover photo'}</span>
          )}
        </button>
        <input ref={coverRef} type="file" accept="image/*" hidden onChange={pick('heroImage', 1200, 0.7)} />
        <span className="tiny muted">Recommended landscape image (1200×500 or wider). Click Save changes below to publish it to your storefront.</span>
        <FieldError errors={errors} name="heroImage" />
      </div>

      <div className="field">
        <span>Brand colour</span>
        <div className="row-wrap" style={{ flexWrap: 'nowrap' }}>
          <input type="color" aria-label="Pick brand colour" value={isHexColor(d.brandColor) ? d.brandColor : '#f97316'} onChange={set('brandColor')} className="color-input" />
          <input className="input" {...fieldProps('brandColor')} style={{ width: 130 }} aria-label="Brand colour code" value={d.brandColor} onChange={set('brandColor')} />
          <span className="btn btn-sm" style={{ background: tokens.brand, color: tokens.ink, pointerEvents: 'none' }}>Button preview</span>
        </div>
        <span className={isHexColor(d.brandColor) ? 'tiny' : 'error-text'}>
          {isHexColor(d.brandColor) ? `Buttons will use ${tokens.ink === '#ffffff' ? 'white' : 'dark'} text so they stay readable on this colour.` : 'Use a 6-digit code like #f97316.'}
        </span>
        <FieldError errors={errors} name="brandColor" />
      </div>

      <div style={{ display: 'grid', gap: 12, padding: '16px 0', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>Social Media & Storefront Links</span>
        <div className="row-wrap">
          <label className="field" style={{ flex: 1, minWidth: 200 }}>
            <span>Instagram handle or URL</span>
            <input className="input" {...fieldProps('instagram')} placeholder="@yourbrand or https://..." value={d.instagram} onChange={set('instagram')} />
            <FieldError errors={errors} name="instagram" />
          </label>
          <label className="field" style={{ flex: 1, minWidth: 200 }}>
            <span>TikTok handle or URL</span>
            <input className="input" {...fieldProps('tiktok')} placeholder="@yourbrand or https://..." value={d.tiktok} onChange={set('tiktok')} />
            <FieldError errors={errors} name="tiktok" />
          </label>
        </div>
        <label className="field">
          <span>Google Maps Directions URL</span>
          <input className="input" {...fieldProps('googleMapsUrl')} placeholder="https://maps.google.com/?q=..." value={d.googleMapsUrl} onChange={set('googleMapsUrl')} />
          <span className="tiny">Allows customers on your storefront landing page to open GPS directions directly.</span>
          <FieldError errors={errors} name="googleMapsUrl" />
        </label>
      </div>

      <div style={{ display: 'grid', gap: 8, paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>Custom Domain & Subdomain</span>
        <label className="field">
          <span>Custom Domain (e.g. order.mybrand.com)</span>
          <input className="input" {...fieldProps('customDomain')} placeholder="order.mybrand.com" value={d.customDomain} onChange={set('customDomain')} />
          <span className="tiny">Point a CNAME record from your domain DNS to <code>cname.roder.com.ng</code> to use your own web address.</span>
          <FieldError errors={errors} name="customDomain" />
        </label>
      </div>

      <label className="field"><span>Address</span><input className="input" {...fieldProps('address')} value={d.address} onChange={set('address')} /><FieldError errors={errors} name="address" /></label>
      <div className="row-wrap">
        <label className="field" style={{ flex: 1 }}><span>Phone</span><input className="input" {...fieldProps('phone')} type="tel" maxLength={15} placeholder="08012345678" value={d.phone} onChange={set('phone')} /><FieldError errors={errors} name="phone" /></label>
        <label className="field" style={{ flex: 1 }}><span>WhatsApp number</span><input className="input" {...fieldProps('whatsapp')} type="tel" inputMode="numeric" maxLength={15} placeholder="08012345678 or 2348012345678" value={d.whatsapp} onChange={set('whatsapp')} /><FieldError errors={errors} name="whatsapp" /></label>
      </div>
      <Actions pending={pending} errors={errors} />
    </form>
  );
}

// ── Opening hours ─────────────────────────────────────────────────────────────────────

function HoursTab({ tenant }) {
  const { save, pending, errors } = useSave(tenant);
  const DEFAULT_HOURS = Object.fromEntries(DAYS.map((d) => [d, { open: '09:00', close: '22:00', closed: false }]));
  const [hours, setHours] = useState(() => ({ ...DEFAULT_HOURS, ...(tenant.hours || {}) }));
  const [closedOn, setClosedOn] = useState(tenant.closedOn || '');
  const [accepting, setAccepting] = useState(!!tenant.acceptingOrders);
  const today = todayISO();

  const setDay = (d, patch) => setHours((h) => ({ ...h, [d]: { ...(h[d] || { open: '09:00', close: '22:00', closed: false }), ...patch } }));
  const copyMonday = () => setHours((h) => Object.fromEntries(DAYS.map((d) => [d, { ...(h.mon || { open: '09:00', close: '22:00', closed: false }) }])));

  return (
    <form className="card" style={{ display: 'grid', gap: 16, maxWidth: 720 }} onSubmit={(e) => { e.preventDefault(); save({ hours, closedOn, acceptingOrders: accepting }); }} noValidate>
      <label className="row" style={{ cursor: 'pointer' }}>
        <span><b>Taking orders</b><br /><span className="tiny">Turn off to pause the storefront straight away (kitchen overwhelmed, out of gas…).</span></span>
        <input type="checkbox" checked={accepting} onChange={(e) => setAccepting(e.target.checked)} style={{ width: 22, height: 22 }} />
      </label>
      <FieldError errors={errors} name="acceptingOrders" />

      <div>
        <div className="row"><b>Weekly schedule (Nigerian time)</b><button type="button" className="link-btn tiny" onClick={copyMonday}>Copy Monday to all days</button></div>
        <div className="hours-grid" data-field="hours" role="group" aria-label="Weekly opening hours">
          {DAYS.map((d) => {
            const h = hours[d] || { open: '09:00', close: '22:00', closed: false };
            return (
              <div key={d} className="hours-row">
                <label className="row-wrap" style={{ flexWrap: 'nowrap', width: 130 }}>
                  <input type="checkbox" checked={!h.closed} onChange={(e) => setDay(d, { closed: !e.target.checked })} aria-label={`${DAY_LABELS[d]} open`} />
                  <span>{DAY_LABELS[d]}</span>
                </label>
                {h.closed ? <span className="tiny">Closed</span> : (
                  <span className="row-wrap" style={{ flexWrap: 'nowrap' }}>
                    <input className="input" type="time" aria-invalid={!!errors.hours} aria-label={`${DAY_LABELS[d]} opens`} value={h.open} onChange={(e) => setDay(d, { open: e.target.value })} />
                    <span className="tiny">to</span>
                    <input className="input" type="time" aria-invalid={!!errors.hours} aria-label={`${DAY_LABELS[d]} closes`} value={h.close} onChange={(e) => setDay(d, { close: e.target.value })} />
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <p className="tiny" style={{ marginTop: 8 }}>A closing time earlier than the opening time means you stay open past midnight.</p>
        <FieldError errors={errors} name="hours" />
      </div>

      <div className="field">
        <span>Close for one day</span>
        <div className="row-wrap">
          <input className="input" style={{ width: 180 }} type="date" min={today} value={closedOn} onChange={(e) => setClosedOn(e.target.value)} aria-label="Closed on date" />
          <button type="button" className="btn btn-light btn-sm" onClick={() => setClosedOn(today)}>Closed today</button>
          {closedOn && <button type="button" className="btn btn-light btn-sm" onClick={() => setClosedOn('')}>Clear</button>}
        </div>
        <span className="tiny">Handy for holidays or emergencies. Your normal schedule is untouched.</span>
      </div>
      <Actions pending={pending} errors={errors} />
    </form>
  );
}

// ── Delivery and timing ───────────────────────────────────────────────────────────────

function DeliveryTab({ tenant }) {
  const { save, pending, errors, setErrors } = useSave(tenant);
  const [deliveryMode, setDeliveryMode] = useState(tenant.deliveryMode || 'zones');
  const [d, setD] = useState({
    deliveryFee: String(tenant.deliveryFee), minOrder: String(tenant.minOrder), etaDelivery: String(tenant.etaDelivery),
    etaPickup: String(tenant.etaPickup), acceptWindowMin: String(tenant.acceptWindowMin),
  });
  const [zones, setZones] = useState(tenant.zones.map((z) => ({ ...z, fee: String(z.fee) })));
  const set = (k) => (e) => {
    const val = e.target.value;
    setD((x) => ({ ...x, [k]: val }));
    if (errors[k]) setErrors((prev) => ({ ...prev, [k]: undefined }));
  };
  const num = (v) => (v === '' ? NaN : Number(v));
  const fieldProps = (k) => ({ 'data-field': k, 'aria-invalid': !!errors[k] });

  const submit = (e) => {
    e.preventDefault();
    save({
      deliveryMode,
      deliveryFee: num(d.deliveryFee), minOrder: num(d.minOrder), etaDelivery: num(d.etaDelivery), etaPickup: num(d.etaPickup), acceptWindowMin: num(d.acceptWindowMin),
      zones: zones.map((z) => ({ ...z, fee: num(z.fee) })),
    });
  };

  return (
    <form className="card" style={{ display: 'grid', gap: 16, maxWidth: 720 }} onSubmit={submit} noValidate>
      <div>
        <b>Delivery Dispatch & Fee Model</b>
        <p className="tiny" style={{ margin: '4px 0 10px' }}>
          Choose how delivery fees are handled for your customer orders.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
          <label
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              padding: '12px',
              borderRadius: '10px',
              border: `2px solid ${deliveryMode === 'zones' ? 'var(--brand-strong)' : 'var(--line)'}`,
              background: deliveryMode === 'zones' ? '#f0fdf4' : 'var(--bg-card, #fff)',
              cursor: 'pointer',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="radio"
                name="deliveryMode"
                value="zones"
                checked={deliveryMode === 'zones'}
                onChange={() => setDeliveryMode('zones')}
              />
              <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>🏢 Zones / Flat Fee</span>
            </div>
            <span className="tiny muted" style={{ paddingLeft: 24 }}>
              Restaurant charges & collects delivery fee on customer's bill.
            </span>
          </label>

          <label
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              padding: '12px',
              borderRadius: '10px',
              border: `2px solid ${deliveryMode === 'pay_rider' ? 'var(--brand-strong)' : 'var(--line)'}`,
              background: deliveryMode === 'pay_rider' ? '#f0fdf4' : 'var(--bg-card, #fff)',
              cursor: 'pointer',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="radio"
                name="deliveryMode"
                value="pay_rider"
                checked={deliveryMode === 'pay_rider'}
                onChange={() => setDeliveryMode('pay_rider')}
              />
              <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>🚴 Pay Bikeman on Arrival</span>
            </div>
            <span className="tiny muted" style={{ paddingLeft: 24 }}>
              Delivery is ₦0 on food bill. Customer pays dispatch rider directly upon arrival.
            </span>
          </label>

          <label
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              padding: '12px',
              borderRadius: '10px',
              border: `2px solid ${deliveryMode === 'free' ? 'var(--brand-strong)' : 'var(--line)'}`,
              background: deliveryMode === 'free' ? '#f0fdf4' : 'var(--bg-card, #fff)',
              cursor: 'pointer',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="radio"
                name="deliveryMode"
                value="free"
                checked={deliveryMode === 'free'}
                onChange={() => setDeliveryMode('free')}
              />
              <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>🎁 Free Delivery</span>
            </div>
            <span className="tiny muted" style={{ paddingLeft: 24 }}>
              ₦0 delivery fee for customer (restaurant absorbs delivery cost).
            </span>
          </label>
        </div>
      </div>

      {deliveryMode === 'pay_rider' && (
        <div className="banner banner-ok" style={{ margin: 0, fontSize: '0.85rem' }}>
          ✓ In <b>Pay Bikeman on Arrival</b> mode, delivery fee is set to ₦0 on the food bill. Dispatchers can send the delivery link to any rider or street bikeman via WhatsApp in 1 click.
        </div>
      )}

      {deliveryMode === 'free' && (
        <div className="banner banner-ok" style={{ margin: 0, fontSize: '0.85rem' }}>
          ✓ In <b>Free Delivery</b> mode, customers are charged ₦0 delivery fee at checkout.
        </div>
      )}

      {deliveryMode === 'zones' && (
        <>
          <div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <b>Delivery areas &amp; transport prices</b>
                <p className="tiny" style={{ margin: '2px 0 0' }}>Add each neighbourhood or area you deliver to and its exact delivery fee (₦). Customers pick their area at checkout.</p>
              </div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setZones((z) => [...z, { id: '', name: '', fee: '1500' }])}><Plus size={14} /> Add area</button>
            </div>
            <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
              {zones.map((z, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input className="input" {...(i === 0 ? { 'data-field': 'zones' } : {})} aria-invalid={!!errors.zones} style={{ flex: 1, minWidth: 0 }} aria-label="Area name" placeholder="e.g. Ikeja GRA, Allen, Lekki" value={z.name} onChange={(e) => { setZones((all) => all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x))); if (errors.zones) setErrors((prev) => ({ ...prev, zones: undefined })); }} />
                  <input className="input" aria-invalid={!!errors.zones} style={{ width: 96, flex: 'none' }} type="number" min="0" inputMode="numeric" aria-label="Area fee" placeholder="₦ fee" value={z.fee} onChange={(e) => { setZones((all) => all.map((x, j) => (j === i ? { ...x, fee: e.target.value } : x))); if (errors.zones) setErrors((prev) => ({ ...prev, zones: undefined })); }} />
                  <button type="button" className="icon-btn" style={{ flex: 'none' }} aria-label={`Remove ${z.name || 'area'}`} onClick={() => setZones((all) => all.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
                </div>
              ))}
              {zones.length === 0 && (
                <p className="tiny muted" style={{ margin: 0 }}>No delivery areas added yet — customers will be charged the flat delivery fee below.</p>
              )}
            </div>
            <FieldError errors={errors} name="zones" />
          </div>

          <div className="row-wrap">
            <label className="field" style={{ flex: 1 }}><span>Flat delivery fee (₦){zones.length > 0 ? ' · used only if no areas' : ''}</span>
              <input className="input" {...fieldProps('deliveryFee')} type="number" min="0" inputMode="numeric" value={d.deliveryFee} onChange={set('deliveryFee')} disabled={zones.length > 0} /><FieldError errors={errors} name="deliveryFee" /></label>
            <label className="field" style={{ flex: 1 }}><span>Minimum order (₦)</span>
              <input className="input" {...fieldProps('minOrder')} type="number" min="0" inputMode="numeric" value={d.minOrder} onChange={set('minOrder')} /><FieldError errors={errors} name="minOrder" /></label>
          </div>
        </>
      )}

      {deliveryMode !== 'zones' && (
        <label className="field" style={{ maxWidth: 300 }}><span>Minimum order (₦)</span>
          <input className="input" {...fieldProps('minOrder')} type="number" min="0" inputMode="numeric" value={d.minOrder} onChange={set('minOrder')} /><FieldError errors={errors} name="minOrder" /></label>
      )}
      <div className="row-wrap">
        <label className="field" style={{ flex: 1 }}><span>Delivery time (minutes)</span>
          <input className="input" {...fieldProps('etaDelivery')} type="number" min="5" inputMode="numeric" value={d.etaDelivery} onChange={set('etaDelivery')} /><FieldError errors={errors} name="etaDelivery" /></label>
        <label className="field" style={{ flex: 1 }}><span>Pickup time (minutes)</span>
          <input className="input" {...fieldProps('etaPickup')} type="number" min="5" inputMode="numeric" value={d.etaPickup} onChange={set('etaPickup')} /><FieldError errors={errors} name="etaPickup" /></label>
      </div>
      <label className="field"><span>Accept new orders within (minutes)</span>
        <input className="input" {...fieldProps('acceptWindowMin')} type="number" min="2" max="60" inputMode="numeric" value={d.acceptWindowMin} onChange={set('acceptWindowMin')} style={{ maxWidth: 200 }} /><FieldError errors={errors} name="acceptWindowMin" /></label>
      <p className="tiny">If nobody accepts an order in this time it expires automatically, so the customer is not left waiting.</p>
      <Actions pending={pending} errors={errors} />
    </form>
  );
}

// ── Payments and safety ───────────────────────────────────────────────────────────────

function PaymentsTab({ tenant }) {
  const { save, pending, errors, setErrors } = useSave(tenant);
  const [d, setD] = useState({
    bankName: tenant.bank.bankName, accountName: tenant.bank.accountName, accountNumber: tenant.bank.accountNumber,
    vatPct: String(+(tenant.vatRate * 100).toFixed(2)), codCap: String(tenant.codCap), blocked: tenant.blockedPhones.join('\n'),
    requireDeliveryOtp: Boolean(tenant.requireDeliveryOtp),
    waitForTransferBeforeRing: Boolean(tenant.waitForTransferBeforeRing),
    orderEmailAlerts: tenant.orderEmailAlerts !== false,
    paystackTransferEnabled: Boolean(tenant.paystackTransferEnabled),
  });
  const set = (k, errKey) => (e) => {
    const val = e.target.value;
    setD((x) => ({ ...x, [k]: val }));
    const ek = errKey || k;
    if (errors[ek]) setErrors((prev) => ({ ...prev, [ek]: undefined }));
  };
  const fieldProps = (k) => ({ 'data-field': k, 'aria-invalid': !!errors[k] });

  const submit = (e) => {
    e.preventDefault();
    save({
      bank: { bankName: d.bankName, accountName: d.accountName, accountNumber: d.accountNumber },
      vatRate: d.vatPct === '' ? NaN : Number(d.vatPct) / 100,
      codCap: d.codCap === '' ? NaN : Number(d.codCap),
      blockedPhones: d.blocked.split('\n').map((l) => l.trim()).filter(Boolean),
      requireDeliveryOtp: d.requireDeliveryOtp,
      waitForTransferBeforeRing: d.waitForTransferBeforeRing,
      orderEmailAlerts: d.orderEmailAlerts,
      paystackTransferEnabled: d.paystackTransferEnabled,
    });
  };

  return (
    <form className="card" style={{ display: 'grid', gap: 16, maxWidth: 720 }} onSubmit={submit} noValidate>
      <div style={{ display: 'grid', gap: 12 }}>
        <b>Bank transfer details</b>
        <p className="tiny">Customers who choose bank transfer see these after ordering. Leave all three empty to turn bank transfer off.</p>
        <label className="field"><span>Bank</span><input className="input" {...fieldProps('bank')} value={d.bankName} onChange={set('bankName', 'bank')} /></label>
        <label className="field"><span>Account name</span><input className="input" aria-invalid={!!errors.bank} value={d.accountName} onChange={set('accountName', 'bank')} /></label>
        <label className="field"><span>Account number</span><input className="input" aria-invalid={!!errors.bank} inputMode="numeric" maxLength={10} value={d.accountNumber} onChange={set('accountNumber', 'bank')} style={{ maxWidth: 220 }} /></label>
        <FieldError errors={errors} name="bank" />
      </div>
      <div className="field">
        <span>VAT (%) — Nigeria standard is 7.5% (or 0% if small-business exempt)</span>
        <div className="row-wrap" style={{ alignItems: 'center', gap: 8 }}>
          <input
            className="input"
            {...fieldProps('vatRate')}
            type="number"
            step="0.5"
            min="0"
            max="20"
            aria-label="VAT (%)"
            value={d.vatPct}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '' || (raw.length <= 5 && Number(raw) >= 0 && Number(raw) <= 20)) {
                setD((x) => ({ ...x, vatPct: raw }));
                if (errors.vatRate) setErrors((prev) => ({ ...prev, vatRate: undefined }));
              }
            }}
            style={{ maxWidth: 120 }}
          />
          <button type="button" className={`btn btn-sm ${Number(d.vatPct) === 0 ? 'btn-primary' : 'btn-outline'}`} onClick={() => setD((x) => ({ ...x, vatPct: '0' }))}>0% Exempt</button>
          <button type="button" className={`btn btn-sm ${Number(d.vatPct) === 7.5 ? 'btn-primary' : 'btn-outline'}`} onClick={() => setD((x) => ({ ...x, vatPct: '7.5' }))}>7.5% Standard</button>
        </div>
        <FieldError errors={errors} name="vatRate" />
      </div>

      <div style={{ display: 'grid', gap: 12, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
        <b>Protect yourself from fake orders</b>
        <label className="field"><span>Largest cash order allowed (₦, 0 for no limit)</span>
          <input className="input" {...fieldProps('codCap')} type="number" min="0" inputMode="numeric" value={d.codCap} onChange={set('codCap')} style={{ maxWidth: 220 }} /><FieldError errors={errors} name="codCap" /></label>
        <p className="tiny">Bigger orders must be paid by bank transfer. Every customer's first cash order also needs a phone verification code.</p>
        <label className="field"><span>Blocked phone numbers (one per line)</span>
          <textarea className="textarea" {...fieldProps('blockedPhones')} rows={3} value={d.blocked} onChange={set('blocked', 'blockedPhones')} /><FieldError errors={errors} name="blockedPhones" /></label>
        <p className="tiny">Orders from these numbers are refused. The customer is told to call you, not that they are blocked.</p>
      </div>
      <div style={{ display: 'grid', gap: 10, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
        <b>Delivery &amp; automated transfer checks</b>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: '0.9rem' }}>
          <input
            type="checkbox"
            checked={d.requireDeliveryOtp}
            onChange={(e) => setD((x) => ({ ...x, requireDeliveryOtp: e.target.checked }))}
            style={{ marginTop: 3 }}
          />
          <span>
            <b>Require 4-digit customer delivery PIN</b>
            <span className="tiny muted" style={{ display: 'block' }}>Riders must enter the 4-digit PIN shown on the customer’s live tracker before marking an order delivered.</span>
          </span>
        </label>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: '0.9rem' }}>
          <input
            type="checkbox"
            checked={d.waitForTransferBeforeRing}
            onChange={(e) => setD((x) => ({ ...x, waitForTransferBeforeRing: e.target.checked }))}
            style={{ marginTop: 3 }}
          />
          <span>
            <b>Wait for bank transfer notice before ringing kitchen bell</b>
            <span className="tiny muted" style={{ display: 'block' }}>Bank transfer orders stay silent until the customer taps “I have sent the transfer”, so the kitchen never starts packing unpaid orders.</span>
          </span>
        </label>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: '0.9rem' }}>
          <input
            type="checkbox"
            checked={d.orderEmailAlerts}
            onChange={(e) => setD((x) => ({ ...x, orderEmailAlerts: e.target.checked }))}
            style={{ marginTop: 3 }}
          />
          <span>
            <b>Send instant email alerts on new orders</b>
            <span className="tiny muted" style={{ display: 'block' }}>Email active owners and managers immediately when an order arrives — backup alert if staff are away from the kitchen screen.</span>
          </span>
        </label>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: '0.9rem' }}>
          <input
            type="checkbox"
            checked={d.paystackTransferEnabled}
            onChange={(e) => setD((x) => ({ ...x, paystackTransferEnabled: e.target.checked }))}
            style={{ marginTop: 3 }}
          />
          <span>
            <b>Allow Paystack instant bank transfer verification</b>
            <span className="tiny muted" style={{ display: 'block' }}>Let transfer customers generate a one-time Paystack account that confirms automatically once paid (requires Paystack key).</span>
          </span>
        </label>
      </div>
      <Actions pending={pending} errors={errors} />
    </form>
  );
}

// ── Account security ──────────────────────────────────────────────────────────────────

function AccountSecurityTab() {
  const session = useSession();
  const { toast } = useFeedback();
  const [updateCreds, { pending }] = useMutation('updateAccountCredentials', { silent: true });
  const isPlatform = isPlatformStaff(session?.role);
  const [confirmPlatformSelfEdit, setConfirmPlatformSelfEdit] = useState(false);
  const [draftEmail, setDraftEmail] = useState(null);
  const newEmail = draftEmail ?? session?.email ?? '';
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState({});

  const clearErr = (k) => {
    if (errors[k]) setErrors((prev) => ({ ...prev, [k]: undefined }));
  };
  const fieldProps = (k) => ({ 'data-field': k, 'aria-invalid': !!errors[k] });

  const failField = (field, message) => {
    setErrors({ [field]: message });
    toast.error('Please check the highlighted field above.');
    focusInvalidField(field);
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (isPlatform && !confirmPlatformSelfEdit) {
      setErrors({ form: 'Tick the confirmation box above before editing your Platform Admin credentials.' });
      toast.error('Tick the confirmation box above before editing your Platform Admin credentials.');
      return;
    }

    const cleanEmail = newEmail.trim().toLowerCase();
    const emailChanged = cleanEmail && cleanEmail !== (session?.email || '').toLowerCase();
    const passwordChanged = Boolean(newPassword);

    if (!currentPassword) {
      failField('currentPassword', 'Enter your current password to confirm changes.');
      return;
    }
    if (!emailChanged && !passwordChanged) {
      setErrors({ form: 'Enter a new email address or a new password to update.' });
      toast.error('Enter a new email address or a new password to update.');
      return;
    }
    if (passwordChanged && newPassword.length < 8) {
      failField('newPassword', 'New password must be at least 8 characters.');
      return;
    }
    if (passwordChanged && newPassword.length > 128) {
      failField('newPassword', 'New password must be 128 characters or fewer.');
      return;
    }
    if (passwordChanged && newPassword !== confirmPassword) {
      failField('confirmPassword', 'Passwords do not match.');
      return;
    }

    const res = await updateCreds({
      currentPassword,
      ...(emailChanged ? { newEmail: cleanEmail } : {}),
      ...(passwordChanged ? { newPassword } : {}),
    });

    if (res.ok) {
      setErrors({});
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setDraftEmail(res.email ?? null);
      toast.success(
        res.emailChanged && res.passwordChanged
          ? 'Account email and password updated. Other devices have been signed out.'
          : res.passwordChanged
            ? 'Password updated. Other devices have been signed out.'
            : 'Account email updated.',
      );
    } else if (res.field) {
      failField(res.field, res.error);
    } else {
      setErrors({ form: res.error });
      toast.error(res.error || 'Could not update account details.');
    }
  };

  return (
    <form className="card" style={{ display: 'grid', gap: 16, maxWidth: 720 }} onSubmit={onSubmit} noValidate>
      <div>
        <h3 style={{ margin: '0 0 6px' }}>Account email &amp; password</h3>
        <p className="tiny muted" style={{ margin: 0 }}>
          Update the login email or password for your signed-in account (<b>{session?.email || 'signed-in user'}</b>). Changing your password automatically signs out all other browsers and devices.
        </p>
      </div>

      {isPlatform && (
        <div style={{ padding: '12px 14px', borderRadius: 8, background: 'var(--amber-soft, #fffbeb)', border: '1px solid var(--amber, #f59e0b)', display: 'grid', gap: 8 }}>
          <span style={{ fontWeight: 600, fontSize: '0.9rem', color: '#92400e' }}>
            Platform Admin Notice — this edits YOUR admin login, not the restaurant owner’s
          </span>
          <span className="tiny" style={{ color: '#92400e' }}>
            To hand over a pilot store to a restaurant owner, sign in using that restaurant owner’s account (or manage restaurant staff in the Team tab).
          </span>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.85rem', color: '#78350f' }}>
            <input type="checkbox" checked={confirmPlatformSelfEdit} onChange={(e) => setConfirmPlatformSelfEdit(e.target.checked)} />
            <span>I understand — I want to update my own Platform Admin login ({session?.email})</span>
          </label>
        </div>
      )}

      <label className="field">
        <span>Login email address</span>
        <input
          className="input"
          type="email"
          autoComplete="email"
          disabled={isPlatform && !confirmPlatformSelfEdit}
          {...fieldProps('newEmail')}
          value={newEmail}
          onChange={(e) => { setDraftEmail(e.target.value); clearErr('newEmail'); }}
        />
        <FieldError errors={errors} name="newEmail" />
      </label>

      <label className="field">
        <span>Current password (required to confirm)</span>
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          disabled={isPlatform && !confirmPlatformSelfEdit}
          {...fieldProps('currentPassword')}
          value={currentPassword}
          onChange={(e) => { setCurrentPassword(e.target.value); clearErr('currentPassword'); }}
        />
        <FieldError errors={errors} name="currentPassword" />
      </label>

      <div style={{ display: 'grid', gap: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>Change password (optional)</span>
        <div className="row-wrap">
          <label className="field" style={{ flex: 1, minWidth: 220 }}>
            <span>New password (min 8 characters)</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              placeholder="Leave blank to keep current"
              disabled={isPlatform && !confirmPlatformSelfEdit}
              {...fieldProps('newPassword')}
              value={newPassword}
              onChange={(e) => { setNewPassword(e.target.value); clearErr('newPassword'); }}
            />
            <FieldError errors={errors} name="newPassword" />
          </label>
          <label className="field" style={{ flex: 1, minWidth: 220 }}>
            <span>Confirm new password</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              placeholder="Repeat new password"
              disabled={isPlatform && !confirmPlatformSelfEdit}
              {...fieldProps('confirmPassword')}
              value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); clearErr('confirmPassword'); }}
            />
            <FieldError errors={errors} name="confirmPassword" />
          </label>
        </div>
      </div>

      <Actions pending={pending} errors={errors} />
    </form>
  );
}

function KycTab({ tenant }) {
  const { toast } = useFeedback();
  const [submitKyc, { pending }] = useMutation('submitOwnerKyc', { silent: true });
  const [nin, setNin] = useState('');
  const [fullName, setFullName] = useState(tenant?.ownerName || '');
  const [dob, setDob] = useState('1990-01-01');
  const [error, setError] = useState(null);
  const isVerified = tenant?.kyc_status === 'verified' || tenant?.kycStatus === 'verified';

  const onSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{11}$/.test(nin.trim())) {
      setError('NIN must be exactly 11 numeric digits.');
      focusInvalidField('nin');
      return;
    }
    const res = await submitKyc({ tenantId: tenant.id, nin: nin.trim(), fullName, dateOfBirth: dob });
    if (res?.ok) {
      toast.success(res.message || 'Identity verified successfully!');
      setNin('');
    } else {
      setError(res?.error || 'Failed to verify NIN.');
    }
  };

  return (
    <div className="card" style={{ display: 'grid', gap: 16, maxWidth: 720 }}>
      <div>
        <h3 style={{ margin: '0 0 6px' }}>Regulatory Identity Verification (NIMC / NIN)</h3>
        <p className="tiny" style={{ margin: 0 }}>
          To prevent fraud and comply with Nigerian commerce regulations, all restaurant owners must verify their National Identification Number (NIN) before taking live customer orders and payments.
        </p>
      </div>

      <div style={{ padding: '12px 16px', borderRadius: 8, background: isVerified ? 'var(--mint-soft, #ecfdf5)' : 'var(--amber-soft, #fffbeb)', border: `1px solid ${isVerified ? 'var(--mint, #10b981)' : 'var(--amber, #f59e0b)'}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontWeight: 600, color: isVerified ? '#065f46' : '#92400e' }}>
            Status: {isVerified ? 'Verified & Authorized to Accept Orders' : 'Pending Verification'}
          </span>
        </div>
        <p className="tiny" style={{ margin: '4px 0 0', color: isVerified ? '#047857' : '#b45309' }}>
          {isVerified
            ? 'Your NIN has been verified. Your restaurant is cleared to accept customer orders and receive payouts.'
            : 'You cannot turn on "Accepting orders" or process customer checkout until NIN verification is completed.'}
        </p>
      </div>

      {!isVerified && (
        <form onSubmit={onSubmit} style={{ display: 'grid', gap: 14 }}>
          <label className="field">
            <span>Owner Full Name (as shown on NIMC slip)</span>
            <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </label>
          <label className="field">
            <span>11-Digit National Identification Number (NIN)</span>
            <input
              className="input"
              data-field="nin"
              aria-invalid={!!error}
              inputMode="numeric"
              maxLength={11}
              placeholder="e.g. 12345678901"
              value={nin}
              onChange={(e) => { setNin(e.target.value.replace(/\D/g, '')); if (error) setError(null); }}
              required
            />
          </label>
          <label className="field">
            <span>Date of Birth</span>
            <input className="input" type="date" value={dob} onChange={(e) => setDob(e.target.value)} required />
          </label>
          {error && <span className="error-text" role="alert">{error}</span>}
          <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
            <button className="button primary" type="submit" disabled={pending || nin.length !== 11}>
              {pending ? 'Verifying with NIMC...' : 'Verify NIN Identity'}
            </button>
          </div>
          <p className="tiny" style={{ color: 'var(--ink-muted)' }}>
            Your full NIN is hashed with HMAC-SHA256 and never stored in plaintext. Only masked records (e.g. *******8901) are kept for regulatory audit trails.
          </p>
        </form>
      )}
    </div>
  );
}
