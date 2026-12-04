// Shared helpers for the mock server. Each endpoint is a pure function:
//   (db, actor, args, now) => [nextDb, result]
// where result is { ok: true, ... } or { ok: false, code, error, field? }.
// The real backend implements the same contract (see docs/API.md).

export const ok = (extra = {}) => ({ ok: true, ...extra });
export const fail = (code, error, field) => ({ ok: false, code, error, ...(field ? { field } : {}) });

export const uid = (prefix = '') => `${prefix}${crypto.randomUUID().slice(0, 8)}`;

export const MANAGERS = ['owner', 'manager', 'platform_admin'];
export const STAFF_ROLES = [...MANAGERS, 'kitchen'];

export const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
export const isStr = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;

// The signed-in staff member, re-read from the staff table on every call so that a
// deactivated account or a changed role takes effect immediately.
export function actorOf(db) {
  if (!db.session) return null;
  const staff = db.staff.find((s) => s.id === db.session.staffId && s.active);
  if (!staff) return null;
  const tenant = db.tenants.find((t) => t.id === staff.tenantId);
  return { id: staff.id, name: staff.name, email: staff.email, role: staff.role, tenantId: staff.tenantId, tenantSlug: tenant?.slug ?? null };
}

export const inScope = (actor, tenantId) =>
  !!actor && (['platform_admin', 'super_admin', 'operations_onboarding', 'support_agent'].includes(actor.role) || actor.tenantId === tenantId);

// Returns a failure result, or null when the actor may proceed.
export function authorize(actor, tenantId, roles = STAFF_ROLES) {
  if (!actor) return fail('UNAUTHORIZED', 'Please sign in.');
  if (['platform_admin', 'super_admin', 'operations_onboarding', 'support_agent'].includes(actor.role) && roles.includes('platform_admin')) {
    return null;
  }
  if (!roles.includes(actor.role)) return fail('FORBIDDEN', 'You are not allowed to do that.');
  if (tenantId !== undefined && !inScope(actor, tenantId)) return fail('FORBIDDEN', 'You are not allowed to do that.');
  return null;
}

export const event = (status, note, by, at, kind = 'status') => ({ kind, status, at, note, by });

export const publicStaff = (staff) => {
  const { password: _password, ...rest } = staff;
  return rest;
};

// What an anonymous visitor may see of a restaurant. Bank details, riders, blocked numbers
// and billing dates never leave the staff API.
export function publicTenant(t) {
  return {
    id: t.id, slug: t.slug, code: t.code, name: t.name, city: t.city, tagline: t.tagline,
    cuisines: t.cuisines, brandColor: t.brandColor, logo: t.logo, heroImage: t.heroImage,
    heroHeadline: t.heroHeadline, address: t.address, phone: t.phone, whatsapp: t.whatsapp,
    hours: t.hours, acceptingOrders: t.acceptingOrders, closedOn: t.closedOn, status: t.status,
    deliveryFee: t.deliveryFee, zones: t.zones, vatRate: t.vatRate, minOrder: t.minOrder,
    etaDelivery: t.etaDelivery, etaPickup: t.etaPickup, codCap: t.codCap, categories: t.categories,
    bankTransferEnabled: !!(t.bank.bankName && t.bank.accountName && t.bank.accountNumber),
    requireDeliveryOtp: Boolean(t.requireDeliveryOtp),
    paystackTransferEnabled: Boolean(t.paystackTransferEnabled),
    instagram: t.instagram || null, tiktok: t.tiktok || null, story: t.story || null,
    googleMapsUrl: t.googleMapsUrl || null, customDomain: t.customDomain || null,
    plan: t.plan || 'free',
  };
}

// Mutate one order immutably.
export const withOrder = (db, orderId, fn) => ({
  ...db,
  orders: db.orders.map((o) => (o.id === orderId ? fn(o) : o)),
});

export const slugify = (text) =>
  text.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40);

// Fixed-window attempt limiter kept in the db so it survives reloads in the mock.
export function hitLimit(db, bucket, key, { max, windowMs }, now) {
  const entry = db.limits[bucket]?.[key];
  const fresh = !entry || now - entry.first > windowMs;
  const count = fresh ? 1 : entry.count + 1;
  const nextDb = { ...db, limits: { ...db.limits, [bucket]: { ...db.limits[bucket], [key]: { count, first: fresh ? now : entry.first } } } };
  return { limited: count > max, db: nextDb, retryAfterMs: fresh ? 0 : windowMs - (now - entry.first) };
}
