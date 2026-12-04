import { TENANT_DEFAULTS, week } from '../../data/tenants';
import { PHONE_PATTERN, phoneDigits } from '../../utils/pricing';
import { isClosed } from '../../utils/orders';
import { actorOf, authorize, fail, hitLimit, isStr, ok, slugify, uid } from './util';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESERVED_SLUGS = new Set(['admin', 'api', 'app', 'www', 'staff', 'platform', 'rider', 'r', 'o', 'signup', 'restaurants', 'login', 'static', 'assets']);
const TRIAL_MS = 30 * 24 * 60 * 60 * 1000;
const PLATFORM = ['platform_admin', 'super_admin', 'operations_onboarding', 'support_agent'];
const SUPER_ONLY = ['platform_admin', 'super_admin'];
const BILLING_ROLES = ['platform_admin', 'super_admin', 'operations_onboarding'];

// ── Leads from the marketing site ─────────────────────────────────────────────────────

export function submitLead(db, _actor, { name, restaurant, phone, city }, now) {
  if (!isStr(name, 2, 80)) return [db, fail('VALIDATION', 'Enter your name.', 'name')];
  if (!isStr(restaurant, 2, 80)) return [db, fail('VALIDATION', 'Enter your restaurant’s name.', 'restaurant')];
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return [db, fail('VALIDATION', 'Enter a valid WhatsApp number.', 'phone')];
  if (!isStr(city, 2, 60)) return [db, fail('VALIDATION', 'Enter your city.', 'city')];
  const limit = hitLimit(db, 'lead', phoneDigits(phone).slice(-10), { max: 3, windowMs: 60 * 60 * 1000 }, now);
  if (limit.limited) return [limit.db, ok({ duplicate: true })]; // do not reveal throttling to spammers
  const lead = { id: uid('l-'), name: name.trim(), restaurant: restaurant.trim(), phone: phone.trim(), city: city.trim(), at: now, status: 'new' };
  return [{ ...limit.db, leads: [lead, ...limit.db.leads] }, ok({ lead })];
}

export function listLeads(db, actor) {
  const denied = authorize(actor, undefined, PLATFORM);
  if (denied) return [db, denied];
  return [db, ok({ leads: db.leads })];
}

export function setLeadStatus(db, actor, { leadId, status }) {
  const denied = authorize(actor, undefined, PLATFORM);
  if (denied) return [db, denied];
  if (!['new', 'contacted', 'won', 'lost'].includes(status)) return [db, fail('VALIDATION', 'Invalid status.')];
  return [{ ...db, leads: db.leads.map((l) => (l.id === leadId ? { ...l, status } : l)) }, ok()];
}

// ── Restaurants (platform view) ───────────────────────────────────────────────────────

export function listTenantStats(db, actor, _args, now) {
  const denied = authorize(actor, undefined, PLATFORM);
  if (denied) return [db, denied];
  const rows = db.tenants.map((tenant) => {
    const orders = db.orders.filter((o) => o.tenantId === tenant.id);
    const done = orders.filter((o) => ['delivered', 'collected'].includes(o.status));
    const last30 = done.filter((o) => now - o.createdAt < 30 * 24 * 60 * 60 * 1000);
    return {
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        city: tenant.city,
        status: tenant.status,
        acceptingOrders: tenant.acceptingOrders,
        createdAt: tenant.createdAt,
        trialEndsAt: tenant.trialEndsAt,
        plan: tenant.plan || 'pilot',
        subscriptionStatus: tenant.subscriptionStatus || 'active',
      },
      totalOrders: orders.length,
      liveOrders: orders.filter((o) => !isClosed(o)).length,
      sales30d: last30.reduce((s, o) => s + o.total, 0),
      lastOrderAt: orders.reduce((m, o) => Math.max(m, o.createdAt), 0) || null,
      staff: db.staff.filter((s) => s.tenantId === tenant.id && s.active).length,
      menuItems: db.menu.filter((m) => m.tenantId === tenant.id).length,
    };
  });
  return [db, ok({ rows })];
}

export function setTenantStatus(db, actor, { tenantId, status }) {
  const denied = authorize(actor, undefined, PLATFORM);
  if (denied) return [db, denied];
  if (!['active', 'suspended'].includes(status)) return [db, fail('VALIDATION', 'Invalid status.')];
  if (!db.tenants.some((t) => t.id === tenantId)) return [db, fail('NOT_FOUND', 'Restaurant not found.')];
  return [{ ...db, tenants: db.tenants.map((t) => (t.id === tenantId ? { ...t, status } : t)) }, ok()];
}

export function setTenantPlan(db, actor, { tenantId, plan }, now) {
  const denied = authorize(actor, undefined, PLATFORM);
  if (denied) return [db, denied];
  const renewsAt = new Date(now + 30 * 86400000).toISOString();
  return [{
    ...db,
    tenants: db.tenants.map((t) => (t.id === tenantId ? { ...t, plan, subscriptionStatus: 'active', subscriptionRenewsAt: renewsAt } : t)),
  }, ok()];
}

// ── Self-serve signup (also used by platform admins to create a restaurant) ───────────

function uniqueSlug(db, base) {
  let slug = base || 'restaurant';
  let n = 2;
  while (RESERVED_SLUGS.has(slug) || db.tenants.some((t) => t.slug === slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  return slug;
}

function uniqueCode(db, name) {
  const letters = name.toUpperCase().replace(/[^A-Z]/g, '');
  const base = (letters + 'XXX').slice(0, 3);
  let code = base;
  let n = 2;
  while (db.tenants.some((t) => t.code === code)) {
    code = `${base.slice(0, 2)}${n}`;
    n += 1;
  }
  return code;
}

export function signupTenant(db, actor, { ownerName, email, password, restaurantName, city, phone, plan, cycle }, now) {
  const byPlatform = actor?.role === 'platform_admin';
  if (!isStr(ownerName, 2, 80)) return [db, fail('VALIDATION', 'Enter your name.', 'ownerName')];
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  if (!EMAIL.test(cleanEmail)) return [db, fail('VALIDATION', 'Enter a valid email address.', 'email')];
  if (db.staff.some((s) => s.email === cleanEmail)) return [db, fail('CONFLICT', 'An account with that email already exists. Sign in instead.', 'email')];
  if (typeof password !== 'string' || password.length < 8) return [db, fail('VALIDATION', 'Password must be at least 8 characters.', 'password')];
  if (!isStr(restaurantName, 2, 60)) return [db, fail('VALIDATION', 'Enter your restaurant’s name.', 'restaurantName')];
  if (!isStr(city, 2, 60)) return [db, fail('VALIDATION', 'Enter your city.', 'city')];
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return [db, fail('VALIDATION', 'Enter a valid phone number.', 'phone')];

  const name = restaurantName.trim();
  const slug = uniqueSlug(db, slugify(name));
  const tenant = {
    ...TENANT_DEFAULTS,
    id: `t-${uid()}`,
    slug,
    code: uniqueCode(db, name),
    name,
    city: city.trim(),
    tagline: '',
    cuisines: [],
    brandColor: '#f97316',
    plan: plan || 'free',
    billingCycle: cycle || 'monthly',
    heroImage: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1400&q=80',
    heroHeadline: `Order from ${name}`,
    address: '',
    phone: phone.trim(),
    whatsapp: '',
    hours: week('10:00', '22:00'),
    // New restaurants stay closed to customers until the owner finishes setup and turns orders on.
    acceptingOrders: false,
    acceptWindowMin: 10,
    bank: { bankName: '', accountName: '', accountNumber: '' },
    deliveryFee: 1500,
    vatRate: 0.075,
    minOrder: 0,
    etaDelivery: 40,
    etaPickup: 20,
    riders: [],
    categories: [],
    createdAt: new Date(now).toISOString(),
    trialEndsAt: new Date(now + TRIAL_MS).toISOString(),
  };
  const owner = { id: uid('u-'), name: ownerName.trim(), email: cleanEmail, password, role: 'owner', tenantId: tenant.id, active: true };
  const next = {
    ...db,
    tenants: [...db.tenants, tenant],
    staff: [...db.staff, owner],
    ...(byPlatform ? {} : { session: { staffId: owner.id, at: now } }),
  };
  return [next, ok({ tenant: { id: tenant.id, slug, name }, session: byPlatform ? null : actorOf(next) })];
}

export function createTenant(db, actor, { name, city, phone, ownerName, email, password, plan, cycle, paymentMethod, amountPaid, reference, note }, now) {
  const denied = authorize(actor, undefined, BILLING_ROLES);
  if (denied) return [db, denied];
  const [nextDb, res] = signupTenant(db, { ...actor, role: 'platform_admin' }, { ownerName, email, password, restaurantName: name, city, phone, plan, cycle }, now);
  if (!res.ok) return [db, res];
  if (Number(amountPaid) > 0) {
    const inv = {
      id: uid('inv-'),
      tenantId: res.tenant.id,
      plan: plan || 'free',
      cycle: cycle || 'monthly',
      amount: Number(amountPaid),
      reference: reference || `PAY-${now}`,
      paymentMethod: paymentMethod || 'bank_transfer',
      status: 'paid',
      recordedBy: actor.name || actor.email,
      note: note || 'Initial subscription payment',
      createdAt: now,
    };
    return [{ ...nextDb, invoices: [inv, ...(nextDb.invoices || [])] }, ok({ tenant: { ...res.tenant, plan: plan || 'free' } })];
  }
  return [nextDb, ok({ tenant: { ...res.tenant, plan: plan || 'free' } })];
}

// ── BAMIETECH Internal Team Management ────────────────────────────────────────────────

export function listPlatformStaff(db, actor) {
  const denied = authorize(actor, undefined, SUPER_ONLY);
  if (denied) return [db, denied];
  const staff = (db.staff || []).filter((s) => !s.tenantId).map((s) => ({
    id: s.id,
    name: s.name,
    email: s.email,
    role: s.role,
    active: !!s.active,
  }));
  return [db, ok({ staff })];
}

export function createPlatformStaff(db, actor, { name, email, password, role }, now) {
  const denied = authorize(actor, undefined, SUPER_ONLY);
  if (denied) return [db, denied];
  if (!isStr(name, 2, 80)) return [db, fail('VALIDATION', 'Enter full name.', 'name')];
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  if (!EMAIL.test(cleanEmail)) return [db, fail('VALIDATION', 'Enter a valid email address.', 'email')];
  if (typeof password !== 'string' || password.length < 8) return [db, fail('VALIDATION', 'Password must be at least 8 characters.', 'password')];
  if (!PLATFORM.includes(role)) return [db, fail('VALIDATION', 'Invalid internal role.', 'role')];

  if ((db.staff || []).some((s) => s.email.toLowerCase() === cleanEmail)) {
    return [db, fail('CONFLICT', 'An account with this email already exists.', 'email')];
  }

  const newStaff = {
    id: uid('u-plat-'),
    name: name.trim(),
    email: cleanEmail,
    password,
    role,
    tenantId: null,
    active: true,
    createdAt: now,
  };

  return [{ ...db, staff: [...(db.staff || []), newStaff] }, ok({ staff: newStaff })];
}

export function deletePlatformStaff(db, actor, { staffId }) {
  const denied = authorize(actor, undefined, SUPER_ONLY);
  if (denied) return [db, denied];
  if (actor.id === staffId) return [db, fail('FORBIDDEN', 'You cannot delete your own administrative account.')];

  return [{ ...db, staff: (db.staff || []).filter((s) => s.id !== staffId) }, ok()];
}

// ── Support & Global Order Lookup ────────────────────────────────────────────────────

export function lookupGlobalOrder(db, actor, { query }) {
  const denied = authorize(actor, undefined, PLATFORM);
  if (denied) return [db, denied];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [db, ok({ orders: [] })];

  const matchedOrders = (db.orders || []).filter((o) => {
    return (
      o.id.toLowerCase().includes(q) ||
      o.token.toLowerCase().includes(q) ||
      (o.customer?.phone && o.customer.phone.includes(q)) ||
      (o.customer?.name && o.customer.name.toLowerCase().includes(q))
    );
  }).slice(0, 20);

  const enriched = matchedOrders.map((o) => {
    const tenant = (db.tenants || []).find((t) => t.id === o.tenantId);
    return {
      ...o,
      tenant: tenant ? { id: tenant.id, name: tenant.name, slug: tenant.slug, phone: tenant.phone, whatsapp: tenant.whatsapp } : null,
    };
  });

  return [db, ok({ orders: enriched })];
}

// ── Subscriptions & Billing Ledger ────────────────────────────────────────────────────

export function recordManualSubscription(db, actor, { tenantId, plan, cycle, amount, reference, paymentMethod, note }, now) {
  const denied = authorize(actor, undefined, BILLING_ROLES);
  if (denied) return [db, denied];

  const tenant = (db.tenants || []).find((t) => t.id === tenantId);
  if (!tenant) return [db, fail('NOT_FOUND', 'Restaurant tenant not found.')];

  const durationDays = cycle === 'yearly' ? 365 : cycle === 'half_yearly' ? 180 : 30;
  const renewsAt = new Date(now + durationDays * 86400000).toISOString();

  const invoice = {
    id: uid('inv-'),
    tenantId,
    plan: plan || 'growth',
    cycle: cycle || 'monthly',
    amount: Number(amount) || 0,
    reference: String(reference || '').trim() || `MAN-${Date.now()}`,
    paymentMethod: paymentMethod || 'bank_transfer',
    status: 'paid',
    recordedBy: actor.name || actor.email,
    note: note || '',
    createdAt: now,
  };

  const updatedTenants = (db.tenants || []).map((t) => {
    if (t.id === tenantId) {
      return {
        ...t,
        plan: plan || t.plan,
        subscriptionStatus: 'active',
        subscriptionRenewsAt: renewsAt,
      };
    }
    return t;
  });

  return [
    {
      ...db,
      tenants: updatedTenants,
      invoices: [invoice, ...(db.invoices || [])],
    },
    ok({ invoice, renewsAt }),
  ];
}

export function listTenantInvoices(db, actor, { tenantId }) {
  const denied = authorize(actor, tenantId, PLATFORM);
  if (denied) return [db, denied];

  const invoices = (db.invoices || []).filter((inv) => !tenantId || inv.tenantId === tenantId);
  return [db, ok({ invoices })];
}

// ── Email Diagnostics & Outbox ────────────────────────────────────────────────

export function sendTestEmail(db, actor, { recipient }, now) {
  const denied = authorize(actor, undefined, SUPER_ONLY);
  if (denied) return [db, denied];

  const clean = String(recipient || '').trim().toLowerCase();
  if (!EMAIL.test(clean)) return [db, fail('VALIDATION', 'Enter a valid email address.', 'recipient')];

  const log = {
    id: uid('em-'),
    recipient: clean,
    subject: `rorder SMTP Test — Delivery Verified (${new Date(now).toLocaleTimeString()})`,
    template: 'test',
    status: 'logged',
    error: 'Mock dev delivery verified',
    createdAt: now,
  };

  return [
    { ...db, emailLogs: [log, ...(db.emailLogs || [])] },
    ok({ status: 'sent', messageId: `mock-${log.id}`, logId: log.id, note: 'Mock email logged successfully' }),
  ];
}

export function listEmailLogs(db, actor) {
  const denied = authorize(actor, undefined, PLATFORM);
  if (denied) return [db, denied];

  return [db, ok({ logs: db.emailLogs || [] })];
}

