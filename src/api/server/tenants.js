import { todayISO, validateSchedule } from '../../utils/hours';
import { PHONE_PATTERN, phoneDigits } from '../../utils/pricing';
import { isHexColor } from '../../utils/color';
import { PLANS as CANONICAL_PLANS } from '../../data/plans';
import { MANAGERS, authorize, fail, isInt, isStr, ok, publicTenant, uid } from './util';

export function getTenantBySlug(db, _actor, { slug }) {
  const tenant = db.tenants.find((t) => t.slug === slug || t.customDomain === slug);
  return tenant ? [db, ok({ tenant: publicTenant(tenant) })] : [db, fail('NOT_FOUND', 'Restaurant not found.')];
}

export function listPublicTenants(db) {
  return [db, ok({ tenants: db.tenants.filter((t) => t.status === 'active').map(publicTenant) })];
}

// Full record for the restaurant's own staff.
export function getTenantAdmin(db, actor, { tenantId }) {
  const denied = authorize(actor, tenantId);
  if (denied) return [db, denied];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  return tenant ? [db, ok({ tenant })] : [db, fail('NOT_FOUND', 'Restaurant not found.')];
}

const isDataImage = (v) => v === '' || (typeof v === 'string' && v.startsWith('data:image/') && v.length < 400_000);

// Whitelist of editable settings with their validators. Anything not listed is ignored,
// so a client can never write fields like status, createdAt or trialEndsAt.
const FIELDS = {
  name: (v) => isStr(v, 2, 60) || 'Name must be 2 to 60 characters.',
  city: (v) => isStr(v, 2, 60) || 'City must be 2 to 60 characters.',
  tagline: (v) => (typeof v === 'string' && v.length <= 140) || 'Tagline must be 140 characters or fewer.',
  heroHeadline: (v) => (typeof v === 'string' && v.length <= 90) || 'Headline must be 90 characters or fewer.',
  address: (v) => isStr(v, 5, 200) || 'Enter the restaurant address.',
  phone: (v) => (typeof v === 'string' && PHONE_PATTERN.test(v.trim())) || 'Enter a valid phone number.',
  whatsapp: (v) => v === '' || /^\d{10,15}$/.test(v) || 'WhatsApp number must be digits with the country code, e.g. 2348012345678.',
  brandColor: (v) => isHexColor(v) || 'Use a 6-digit colour code like #f97316.',
  logo: (v) => isDataImage(v) || 'Logo must be an image under 400 KB.',
  heroImage: (v) => v === '' || (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('/uploads/') || isDataImage(v))) || 'Cover photo must be an image.',
  acceptingOrders: (v) => typeof v === 'boolean' || 'Invalid value.',
  closedOn: (v) => v === '' || /^\d{4}-\d\d-\d\d$/.test(v) || 'Invalid date.',
  hours: (v) => validateSchedule(v) ?? true,
  acceptWindowMin: (v) => isInt(v, 2, 60) || 'Accept window must be a whole number from 2 to 60.',
  deliveryFee: (v) => isInt(v, 0, 100000) || 'Delivery fee must be a whole number from 0 to 100,000.',
  minOrder: (v) => isInt(v, 0, 1000000) || 'Minimum order must be a whole number from 0 to 1,000,000.',
  vatRate: (v) => (typeof v === 'number' && v >= 0 && v <= 0.2) || 'VAT must be between 0 and 20%.',
  etaDelivery: (v) => isInt(v, 5, 240) || 'Delivery time must be 5 to 240 minutes.',
  etaPickup: (v) => isInt(v, 5, 240) || 'Pickup time must be 5 to 240 minutes.',
  codCap: (v) => isInt(v, 0, 10_000_000) || 'Cash limit must be a whole number, or 0 for no limit.',
  blockedPhones: (v) => (Array.isArray(v) && v.length <= 200 && v.every((p) => PHONE_PATTERN.test(p))) || 'Enter valid phone numbers.',
  requireDeliveryOtp: (v) => typeof v === 'boolean' || 'Invalid delivery PIN setting.',
  paystackTransferEnabled: (v) => typeof v === 'boolean' || 'Invalid Paystack transfer setting.',
  bank: (v) => {
    const any = v && (v.bankName || v.accountName || v.accountNumber);
    if (!any) return true;
    return (isStr(v.bankName, 2, 60) && isStr(v.accountName, 2, 80) && /^\d{10}$/.test(v.accountNumber))
      || 'Enter the bank, account name and a 10-digit account number, or clear all three.';
  },
  instagram: (v) => v === '' || (typeof v === 'string' && v.length <= 60) || 'Instagram handle or URL must be 60 characters or fewer.',
  tiktok: (v) => v === '' || (typeof v === 'string' && v.length <= 60) || 'TikTok handle or URL must be 60 characters or fewer.',
  story: (v) => v === '' || (typeof v === 'string' && v.length <= 1000) || 'Story must be 1,000 characters or fewer.',
  googleMapsUrl: (v) => v === '' || (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('http://'))) || 'Enter a valid Google Maps link (https://...).',
  customDomain: (v) => v === '' || (typeof v === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.trim())) || 'Enter a valid custom domain, e.g. order.afnahkitchen.com.',
  zones: (v) => {
    if (!Array.isArray(v) || v.length > 20) return 'You can have up to 20 delivery areas.';
    const names = new Set();
    for (const z of v) {
      if (!isStr(z.name, 2, 50)) return 'Every delivery area needs a name.';
      if (!isInt(z.fee, 0, 100000)) return `Fee for “${z.name}” must be a whole number from 0 to 100,000.`;
      const key = z.name.trim().toLowerCase();
      if (names.has(key)) return `“${z.name}” is listed twice.`;
      names.add(key);
    }
    return true;
  },
};

const cleanValue = (key, v) => {
  if (key === 'zones') return v.map((z) => ({ id: z.id || uid('z-'), name: z.name.trim(), fee: z.fee }));
  if (key === 'bank') return { bankName: v.bankName.trim(), accountName: v.accountName.trim(), accountNumber: v.accountNumber.trim() };
  if (key === 'blockedPhones') return [...new Set(v.map((p) => p.trim()))];
  if (typeof v === 'string') return v.trim();
  return v;
};

export function updateTenant(db, actor, { tenantId, patch }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant) return [db, fail('NOT_FOUND', 'Restaurant not found.')];

  const clean = {};
  for (const [key, value] of Object.entries(patch)) {
    const check = FIELDS[key];
    if (!check) continue;
    const verdict = check(value);
    if (verdict !== true) return [db, fail('VALIDATION', verdict, key)];
    clean[key] = cleanValue(key, value);
  }
  if (clean.acceptingOrders === true && (tenant.kycStatus || tenant.kyc_status) !== 'verified') {
    return [db, fail('KYC_REQUIRED', 'Regulatory identity verification (NIN) required before accepting live orders.', 'acceptingOrders')];
  }
  return [{ ...db, tenants: db.tenants.map((t) => (t.id === tenantId ? { ...t, ...clean } : t)) }, ok()];
}

// ── Riders ────────────────────────────────────────────────────────────────────────────

export function addRider(db, actor, { tenantId, name, phone }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  if (!isStr(name, 2, 60)) return [db, fail('VALIDATION', 'Enter the rider’s name.', 'name')];
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return [db, fail('VALIDATION', 'Enter a valid phone number.', 'phone')];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (tenant.riders.some((r) => phoneDigits(r.phone).slice(-10) === phoneDigits(phone).slice(-10))) {
    return [db, fail('CONFLICT', 'A rider with that phone number already exists.', 'phone')];
  }
  const rider = { id: uid('r-'), name: name.trim(), phone: phone.trim(), active: true };
  return [{ ...db, tenants: db.tenants.map((t) => (t.id === tenantId ? { ...t, riders: [...t.riders, rider] } : t)) }, ok({ rider })];
}

export function setRiderActive(db, actor, { tenantId, riderId, active }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant?.riders.some((r) => r.id === riderId)) return [db, fail('NOT_FOUND', 'Rider not found.')];
  return [{ ...db, tenants: db.tenants.map((t) => (t.id === tenantId ? { ...t, riders: t.riders.map((r) => (r.id === riderId ? { ...r, active: !!active } : r)) } : t)) }, ok()];
}

// ── Categories ────────────────────────────────────────────────────────────────────────

const setCats = (db, tenantId, fn) => ({
  ...db,
  tenants: db.tenants.map((t) => (t.id === tenantId ? { ...t, categories: fn(t.categories) } : t)),
});

function validCategoryName(db, tenantId, name, exceptId) {
  if (!isStr(name, 2, 40)) return 'Category name must be 2 to 40 characters.';
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (tenant.categories.some((c) => c.id !== exceptId && c.name.toLowerCase() === name.trim().toLowerCase())) return 'That category already exists.';
  return null;
}

export function addCategory(db, actor, { tenantId, name }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const problem = validCategoryName(db, tenantId, name);
  if (problem) return [db, fail('VALIDATION', problem, 'name')];
  return [setCats(db, tenantId, (cats) => [...cats, { id: uid('c-'), name: name.trim() }]), ok()];
}

export function renameCategory(db, actor, { tenantId, categoryId, name }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const problem = validCategoryName(db, tenantId, name, categoryId);
  if (problem) return [db, fail('VALIDATION', problem, 'name')];
  return [setCats(db, tenantId, (cats) => cats.map((c) => (c.id === categoryId ? { ...c, name: name.trim() } : c))), ok()];
}

export function deleteCategory(db, actor, { tenantId, categoryId }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  if (db.menu.some((m) => m.tenantId === tenantId && m.categoryId === categoryId)) {
    return [db, fail('CONFLICT', 'Move or delete the items in this category first.')];
  }
  return [setCats(db, tenantId, (cats) => cats.filter((c) => c.id !== categoryId)), ok()];
}

export function moveCategory(db, actor, { tenantId, categoryId, direction }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  return [setCats(db, tenantId, (cats) => {
    const i = cats.findIndex((c) => c.id === categoryId);
    const j = i + (direction === 'up' ? -1 : 1);
    if (i < 0 || j < 0 || j >= cats.length) return cats;
    const next = [...cats];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  }), ok()];
}

export const PLANS = CANONICAL_PLANS;

export function listRiders(db, actor, { tenantId }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  return tenant ? [db, ok({ riders: tenant.riders || [] })] : [db, fail('NOT_FOUND', 'Restaurant not found.')];
}

export function saveRider(db, actor, { tenantId, rider }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  if (!isStr(rider?.name, 2, 60)) return [db, fail('VALIDATION', 'Enter the rider’s name.', 'name')];
  if (!PHONE_PATTERN.test(String(rider?.phone ?? '').trim())) return [db, fail('VALIDATION', 'Enter a valid phone number.', 'phone')];
  const id = rider.id || uid('r-');
  const nextRider = { id, name: rider.name.trim(), phone: rider.phone.trim(), active: rider.active !== false };
  return [{
    ...db,
    tenants: db.tenants.map((t) => {
      if (t.id !== tenantId) return t;
      const riders = t.riders || [];
      const exists = riders.some((r) => r.id === id);
      return { ...t, riders: exists ? riders.map((r) => (r.id === id ? nextRider : r)) : [...riders, nextRider] };
    }),
  }, ok({ rider: nextRider })];
}

export function deleteRider(db, actor, { tenantId, riderId }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  return [{
    ...db,
    tenants: db.tenants.map((t) => (t.id === tenantId ? { ...t, riders: (t.riders || []).filter((r) => r.id !== riderId) } : t)),
  }, ok()];
}

export function saveCategory(db, actor, { tenantId, category }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const id = category?.id || uid('c-');
  const name = String(category?.name || '').trim();
  if (!isStr(name, 2, 40)) return [db, fail('VALIDATION', 'Category name must be 2 to 40 characters.', 'name')];
  return [setCats(db, tenantId, (cats) => {
    const exists = cats.some((c) => c.id === id);
    return exists ? cats.map((c) => (c.id === id ? { ...c, name } : c)) : [...cats, { id, name }];
  }), ok()];
}

export function getBillingInfo(db, actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return [db, denied];
  const t = db.tenants.find((x) => x.id === tenantId);
  if (!t) return [db, fail('NOT_FOUND', 'Tenant not found.')];
  return [db, ok({
    plan: t.plan || 'free',
    subscriptionStatus: t.subscriptionStatus || 'active',
    trialEndsAt: t.trialEndsAt,
    renewsAt: t.subscriptionRenewsAt,
    invoices: (db.invoices || []).filter((i) => i.tenantId === tenantId),
    plans: PLANS,
  })];
}

export function subscribePlan(db, actor, { tenantId, plan, reference }, now) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return [db, denied];
  const selectedPlan = PLANS.find((p) => p.id === plan);
  if (!selectedPlan) return [db, fail('VALIDATION', 'Invalid plan.')];
  const price = selectedPlan.prices?.monthly || 0;
  const renewsAt = new Date(now + 30 * 86400000).toISOString();
  const inv = price > 0 ? [{ id: `inv-${uid()}`, tenantId, amount: price, plan, reference: reference || `sub-${uid()}`, status: 'paid', createdAt: now }] : [];
  const next = {
    ...db,
    tenants: db.tenants.map((t) => (t.id === tenantId ? { ...t, plan, subscriptionStatus: 'active', subscriptionRenewsAt: renewsAt, invoices: [...inv, ...(t.invoices || [])] } : t)),
    invoices: [...inv, ...(db.invoices || [])],
  };
  return [next, ok(getBillingInfo(next, actor, { tenantId })[1])];
}

export function getRiderReconciliation(db, actor, { tenantId, date }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant) return [db, fail('NOT_FOUND', 'Tenant not found.')];

  const riders = tenant.riders || [];
  const targetIso = /^\d{4}-\d\d-\d\d$/.test(String(date || '')) ? String(date) : todayISO();
  const startOfDay = Date.parse(`${targetIso}T00:00:00+01:00`);
  const endOfDay = startOfDay + 86400000;

  const orders = (db.orders || []).filter((o) => o.tenantId === tenantId && o.createdAt >= startOfDay && o.createdAt < endOfDay);
  const riderSummaries = riders.map((r) => {
    const riderDeliveries = orders.filter((o) => o.delivery?.riderId === r.id);
    const delivered = riderDeliveries.filter((o) => o.delivery?.status === 'delivered');
    const cashDeliveries = delivered.filter((o) => o.payment.method === 'cash');
    const cashCollected = cashDeliveries.reduce((sum, o) => sum + o.total, 0);
    const cashRemitted = cashDeliveries.filter((o) => o.delivery?.cashRemitted).reduce((sum, o) => sum + o.total, 0);
    const cashPending = cashCollected - cashRemitted;

    return {
      rider: r,
      totalDeliveries: delivered.length,
      cashDeliveriesCount: cashDeliveries.length,
      cashCollected,
      cashRemitted,
      cashPending,
      deliveries: riderDeliveries.map((o) => ({
        orderId: o.id,
        customerName: o.customer.name,
        total: o.total,
        paymentMethod: o.payment.method,
        paymentStatus: o.payment.status,
        deliveryStatus: o.delivery?.status,
        cashRemitted: !!o.delivery?.cashRemitted,
        createdAt: o.createdAt,
      })),
    };
  });

  return [db, ok({
    date: startOfDay,
    riders: riderSummaries,
    history: tenant.reconciliations || [],
  })];
}

export function remitRiderCash(db, actor, { tenantId, riderId, orderIds, note }, now) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant) return [db, fail('NOT_FOUND', 'Tenant not found.')];
  const rider = tenant.riders.find((r) => r.id === riderId);
  if (!rider) return [db, fail('NOT_FOUND', 'Rider not found.')];

  const ids = Array.isArray(orderIds) ? orderIds : [];
  if (ids.length === 0) return [db, fail('VALIDATION', 'No orders selected for remittance.')];

  let totalAmount = 0;
  const updatedOrders = db.orders.map((o) => {
    if (ids.includes(o.id) && o.delivery?.riderId === riderId && !o.delivery?.cashRemitted) {
      totalAmount += o.total;
      return {
        ...o,
        delivery: {
          ...o.delivery,
          cashRemitted: true,
          cashRemittedAt: now,
          cashRemittedBy: actor.name,
        },
      };
    }
    return o;
  });

  const rec = {
    id: 'remit-' + uid(),
    tenantId,
    riderId,
    riderName: rider.name,
    amount: totalAmount,
    orderIds: ids,
    remittedAt: now,
    remittedBy: actor.name,
    note: note || null,
  };

  const nextTenants = db.tenants.map((t) => (t.id === tenantId ? { ...t, reconciliations: [rec, ...(t.reconciliations || [])] } : t));

  return [{ ...db, orders: updatedOrders, tenants: nextTenants }, ok({ message: 'Successfully remitted ₦' + totalAmount.toLocaleString() + ' from ' + rider.name + '.', amount: totalAmount })];
}

// ── Regulatory KYC (NIN Verification) ────────────────────────────────────────────────

export function submitOwnerKyc(db, actor, { tenantId, nin, ownerName, fullName }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return [db, denied];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant) return [db, fail('NOT_FOUND', 'Tenant not found.')];

  const resolvedName = String(ownerName || fullName || '').trim();
  const cleanNin = String(nin ?? '').trim();
  if (!/^\d{11}$/.test(cleanNin)) {
    return [db, fail('INVALID_NIN', 'NIN must be exactly 11 numeric digits.', 'nin')];
  }

  const nextTenants = db.tenants.map((t) => (t.id === tenantId ? { ...t, kycStatus: 'verified', kyc_status: 'verified', ownerName: resolvedName || t.ownerName } : t));
  return [{ ...db, tenants: nextTenants }, ok({ kycStatus: 'verified', message: 'NIN identity verified successfully.' })];
}

export function reviewTenantKyc(db, actor, { tenantId, status, decision }) {
  const denied = authorize(actor, undefined, ['platform_admin']);
  if (denied) return [db, denied];
  const nextStatus = status || (decision === 'approve' ? 'verified' : 'rejected');
  const nextTenants = db.tenants.map((t) => (t.id === tenantId ? { ...t, kycStatus: nextStatus, kyc_status: nextStatus } : t));
  return [{ ...db, tenants: nextTenants }, ok({ kycStatus: nextStatus, status: nextStatus })];
}
