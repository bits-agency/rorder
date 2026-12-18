import { randomBytes } from 'node:crypto';
import { db, withTransaction } from '../db.js';
import { realtime } from '../realtime.js';
import { sendWelcomeEmail, sendTestEmail as sendTestEmailService, listEmailLogs as listEmailLogsService, sendSubscriptionExpiryEmail } from '../email.js';
import { PHONE_PATTERN, phoneDigits } from '../../src/utils/pricing.js';
import { isReservedSlug, slugifyName } from '../../src/utils/slugs.js';
import { canBillRole, DAY_MS, fail, hashPassword, hitRateLimit, isPlatformActor, isSuperAdminRole, isTenantStr, normalizePlanId, ok, PLATFORM_ROLES } from './utils.js';

export async function listTenantStats(actor) {
  if (!isPlatformActor(actor)) return fail('FORBIDDEN', 'Platform staff only.');

  const cutoff30d = Date.now() - 30 * 86400000;
  const tenants = await db.prepare('SELECT * FROM tenants ORDER BY created_at DESC').all();
  const kycRows = await db.prepare('SELECT tenant_id, status, nin_masked, owner_name, created_at FROM tenant_kyc').all();
  const kycByTenant = new Map(kycRows.map((k) => [k.tenant_id, k]));

  const orderAgg = await db.prepare(`
    SELECT tenant_id,
           COUNT(*) AS "totalOrders",
           SUM(CASE WHEN status NOT IN ('delivered', 'collected', 'cancelled', 'expired') THEN 1 ELSE 0 END) AS "liveOrders",
           SUM(CASE WHEN status IN ('delivered', 'collected') AND created_at >= ? THEN total ELSE 0 END) AS "sales30d",
           MAX(created_at) AS "lastOrderAt"
    FROM orders
    GROUP BY tenant_id
  `).all(cutoff30d);
  const orderStatsByTenant = new Map(orderAgg.map((r) => [r.tenant_id, r]));

  const itemAgg = await db.prepare('SELECT tenant_id, COUNT(*) as count FROM items GROUP BY tenant_id').all();
  const itemsByTenant = new Map(itemAgg.map((r) => [r.tenant_id, r.count]));

  const staffAgg = await db.prepare('SELECT tenant_id, COUNT(*) as count FROM staff WHERE tenant_id IS NOT NULL GROUP BY tenant_id').all();
  const staffByTenant = new Map(staffAgg.map((r) => [r.tenant_id, r.count]));

  const rows = tenants.map((t) => {
    const oStat = orderStatsByTenant.get(t.id);
    const kyc = kycByTenant.get(t.id);
    return {
      tenant: {
        id: t.id,
        slug: t.slug,
        code: t.code,
        name: t.name,
        city: t.city,
        status: t.status,
        acceptingOrders: !!t.accepting_orders,
        kycStatus: kyc?.status || t.kyc_status || 'unverified',
        kyc: kyc ? { status: kyc.status, ninMasked: kyc.nin_masked, ownerName: kyc.owner_name, createdAt: kyc.created_at } : null,
        trialEndsAt: t.trial_ends_at,
        plan: normalizePlanId(t.plan) || 'free',
        subscriptionStatus: t.subscription_status || 'active',
        subscriptionRenewsAt: t.subscription_renews_at,
        phone: t.phone,
        whatsapp: t.whatsapp,
        brandColor: t.brand_color,
      },
      totalOrders: oStat?.totalOrders || 0,
      liveOrders: oStat?.liveOrders || 0,
      sales30d: oStat?.sales30d || 0,
      menuItems: itemsByTenant.get(t.id) || 0,
      staff: staffByTenant.get(t.id) || 0,
      lastOrderAt: oStat?.lastOrderAt || null,
    };
  });

  return ok({ rows });
}

export async function listLeads(actor) {
  if (!isPlatformActor(actor)) return fail('FORBIDDEN', 'Platform staff only.');
  const leads = await db.prepare('SELECT * FROM leads ORDER BY created_at DESC').all();
  return ok({ leads });
}

export async function submitLead({ name, restaurant, phone, city, clientIp = 'global' }) {
  const ipRl = await hitRateLimit('lead_ip', clientIp, 5, 60 * 60 * 1000);
  if (ipRl.limited) return fail('RATE_LIMITED', 'Too many requests. Please try again later.');
  if (!isTenantStr(name, 2, 80)) return fail('VALIDATION', 'Enter your name.', 'name');
  if (!isTenantStr(restaurant, 2, 80)) return fail('VALIDATION', 'Enter your restaurant’s name.', 'restaurant');
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid WhatsApp number.', 'phone');
  if (!isTenantStr(city, 2, 60)) return fail('VALIDATION', 'Enter your city.', 'city');

  const key = phoneDigits(phone).slice(-10) || phone.trim();
  const rl = await hitRateLimit('lead', key, 3, 60 * 60 * 1000);
  if (rl.limited) return ok({ duplicate: true });

  const id = `lead-${randomBytes(4).toString('hex')}`;
  await db.prepare(`
    INSERT INTO leads (id, name, restaurant, phone, city, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'new', ?)
  `).run(id, name.trim(), restaurant.trim(), phone.trim(), city.trim(), Date.now());
  return ok();
}

export async function setLeadStatus(actor, { leadId, status }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  if (!['new', 'contacted', 'won', 'lost'].includes(status)) return fail('VALIDATION', 'Invalid lead status.');
  await db.prepare('UPDATE leads SET status = ? WHERE id = ?').run(status, leadId);
  return ok();
}

export async function setTenantStatus(actor, { tenantId, status }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  if (!['active', 'suspended'].includes(status)) return fail('VALIDATION', 'Invalid status.');
  await db.prepare('UPDATE tenants SET status = ? WHERE id = ?').run(status, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export async function deleteTenant(actor, { tenantId }) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) {
    return fail('FORBIDDEN', 'Superadmin only.');
  }
  if (!tenantId || typeof tenantId !== 'string') {
    return fail('VALIDATION', 'Tenant ID is required.');
  }

  const deleted = await withTransaction(async () => {
    const t = await db.prepare('SELECT id, name, slug FROM tenants WHERE id = ?').get(tenantId);
    if (!t) return null;

    await db.prepare('DELETE FROM phone_verifications WHERE tenant_id = ?').run(tenantId);
    await db.prepare('DELETE FROM idempotency_keys WHERE tenant_id = ?').run(tenantId);
    await db.prepare('DELETE FROM tenants WHERE id = ?').run(tenantId);
    return t;
  });

  if (!deleted) return fail('NOT_FOUND', 'Restaurant not found.');

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.deleted', tenantId });
  return ok({ deletedId: deleted.id, name: deleted.name, slug: deleted.slug });
}

export async function setTenantPlan(actor, { tenantId, plan, cycle }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  const cleanPlan = normalizePlanId(plan);
  if (!cleanPlan) return fail('VALIDATION', 'Invalid plan.');
  const durationDays = cycle === 'yearly' ? 365 : cycle === 'half_yearly' ? 180 : 30;
  const renewsAt = new Date(Date.now() + durationDays * 86400000).toISOString();
  await db.prepare('UPDATE tenants SET plan = ?, subscription_status = ?, subscription_renews_at = ? WHERE id = ?')
    .run(cleanPlan, 'active', renewsAt, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ renewsAt });
}

export async function createTenant(actor, { name, city, phone, ownerName, email, password, plan, cycle, paymentMethod, amountPaid, reference, note }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  if (!isTenantStr(name, 2, 60)) return fail('VALIDATION', 'Enter the restaurant name.', 'name');
  if (!isTenantStr(city, 2, 60)) return fail('VALIDATION', 'Enter the city.', 'city');
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');
  if (!isTenantStr(ownerName, 2, 80)) return fail('VALIDATION', 'Enter owner full name.', 'ownerName');
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) return fail('VALIDATION', 'Enter a valid email.', 'email');
  if (!password || String(password).length < 8) return fail('VALIDATION', 'Password must be at least 8 characters.', 'password');

  let slug = slugifyName(name);
  if (!slug || slug.length < 2) slug = `restaurant-${randomBytes(3).toString('hex')}`;
  if (isReservedSlug(slug)) slug = `${slug.slice(0, 32)}-kitchen`;
  const selectedPlan = normalizePlanId(plan) || 'free';
  const selectedCycle = cycle || 'monthly';
  const durationDays = selectedCycle === 'yearly' ? 365 : selectedCycle === 'half_yearly' ? 180 : 30;
  const now = Date.now();
  const renewsAt = new Date(now + durationDays * 86400000).toISOString();

  const created = await withTransaction(async () => {
    const exists = await db.prepare('SELECT id FROM tenants WHERE lower(slug) = ?').get(slug);
    if (exists) return fail('CONFLICT', 'A restaurant with a similar name already exists.', 'name');

    const staffExists = await db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(cleanEmail);
    if (staffExists) return fail('CONFLICT', 'An account with this email already exists.', 'email');

    const tenantId = `t-${slug}`;
    let code = (name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'RST').padEnd(3, 'X');
    while (await db.prepare('SELECT id FROM tenants WHERE code = ?').get(code)) {
      code = `${code.slice(0, 2)}${randomBytes(2).toString('hex').slice(0, 2).toUpperCase()}`;
    }

    await db.prepare(`
      INSERT INTO tenants (
        id, slug, code, name, city, brand_color, address, phone, accepting_orders,
        accept_window_min, delivery_fee, vat_rate, min_order, eta_delivery, eta_pickup,
        cod_cap, status, plan, subscription_status, subscription_renews_at, created_at
      ) VALUES (
        ?, ?, ?, ?, ?, '#f97316', ?, ?, 0,
        10, 1000, 0.075, 2000, 35, 15,
        100000, 'active', ?, 'active', ?, ?
      )
    `).run(tenantId, slug, code, name.trim(), city.trim(), city.trim(), phone.trim(), selectedPlan, renewsAt, now);

    const staffId = `s-${randomBytes(4).toString('hex')}`;
    await db.prepare(`
      INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
      VALUES (?, ?, ?, ?, ?, 'owner', 1, ?)
    `).run(staffId, tenantId, ownerName.trim(), cleanEmail, hashPassword(password), now);

    const insertHour = db.prepare('INSERT INTO tenant_hours (tenant_id, dow, open, close, closed) VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, dow) DO NOTHING');
    for (const dow of ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']) {
      await insertHour.run(tenantId, dow, '09:00', '22:00', 0);
    }

    const insertCat = db.prepare('INSERT INTO categories (id, tenant_id, name, sort) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, id) DO NOTHING');
    await insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Main Dishes', 0);
    await insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Sides & Extras', 1);
    await insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Drinks', 2);

    await db.prepare('INSERT INTO delivery_zones (id, tenant_id, name, fee, sort) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING')
      .run(`z-${randomBytes(4).toString('hex')}`, tenantId, 'Standard / Citywide Delivery', 1500, 0);

    if (amountPaid && Number(amountPaid) > 0) {
      const invId = `inv-${randomBytes(4).toString('hex')}`;
      await db.prepare(`
        INSERT INTO tenant_invoices (id, tenant_id, plan, cycle, amount, reference, payment_method, status, recorded_by, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)
      `).run(
        invId, tenantId, selectedPlan, selectedCycle, Number(amountPaid),
        reference || `PAY-${now}`, paymentMethod || 'bank_transfer',
        actor?.name || 'Onboarding Agent', note || 'Initial subscription payment', now
      );
    }

    return ok({ tenant: { id: tenantId, slug, name: name.trim(), plan: selectedPlan } });
  });

  if (!created.ok) return created;

  sendWelcomeEmail({
    to: cleanEmail,
    ownerName: ownerName.trim(),
    restaurantName: name.trim(),
    slug,
    tempPassword: password,
  }).catch((err) => console.error('[Welcome Email Error]', err));

  return created;
}

// ── BAMIETECH Team Management (Superadmin Only) ───────────────────────────────

export async function listPlatformStaff(actor) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) return fail('FORBIDDEN', 'Superadmin only.');
  const staff = await db.prepare('SELECT id, name, email, role, active, created_at FROM staff WHERE tenant_id IS NULL ORDER BY created_at DESC').all();
  return ok({ staff });
}

export async function createPlatformStaff(actor, { name, email, password, role }) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) return fail('FORBIDDEN', 'Superadmin only.');
  if (!name || name.trim().length < 2) return fail('VALIDATION', 'Enter full name.', 'name');
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail.includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'email');
  if (!password || password.length < 8) return fail('VALIDATION', 'Password must be at least 8 characters.', 'password');
  if (!PLATFORM_ROLES.includes(role)) return fail('VALIDATION', 'Invalid internal role.', 'role');

  const exists = await db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(cleanEmail);
  if (exists) return fail('CONFLICT', 'An account with this email already exists.', 'email');

  const id = `s-plat-${randomBytes(4).toString('hex')}`;
  const now = Date.now();
  await db.prepare(`
    INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
    VALUES (?, NULL, ?, ?, ?, ?, 1, ?)
  `).run(id, name.trim(), cleanEmail, hashPassword(password), role, now);

  return ok({ staff: { id, name: name.trim(), email: cleanEmail, role } });
}

export async function deletePlatformStaff(actor, { staffId }) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) return fail('FORBIDDEN', 'Superadmin only.');
  if (actor.id === staffId) return fail('FORBIDDEN', 'You cannot delete your own administrative account.');

  await withTransaction(async () => {
    await db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
    await db.prepare('DELETE FROM staff WHERE id = ? AND tenant_id IS NULL').run(staffId);
  });
  return ok();
}

// ── Global Order Lookup (All Platform Staff) ──────────────────────────────────

export async function lookupGlobalOrder(actor, { query }) {
  if (!isPlatformActor(actor)) return fail('FORBIDDEN', 'Platform staff only.');
  const q = String(query || '').trim();
  if (!q) return ok({ orders: [] });

  const digits = q.replace(/\D/g, '');
  const digitsPattern = digits.length >= 6 ? `%${digits.slice(-8)}%` : null;

  const orders = await db.prepare(`
    SELECT o.*, t.name as tenant_name, t.slug as tenant_slug, t.phone as tenant_phone, t.whatsapp as tenant_whatsapp
    FROM orders o
    JOIN tenants t ON o.tenant_id = t.id
    WHERE o.id ILIKE ? OR o.token ILIKE ? OR o.customer_phone ILIKE ? OR o.customer_name ILIKE ?
       OR (?::text IS NOT NULL AND REPLACE(REPLACE(REPLACE(REPLACE(o.customer_phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?)
    ORDER BY o.created_at DESC
    LIMIT 20
  `).all(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, digitsPattern, digitsPattern || '%');

  const itemsByOrder = new Map();
  if (orders.length > 0) {
    const ids = orders.map((o) => o.id);
    const placeholders = ids.map(() => '?').join(',');
    const allItems = await db.prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`).all(...ids);
    for (const it of allItems) {
      const list = itemsByOrder.get(it.order_id) || [];
      list.push({
        id: it.id,
        name: it.name,
        qty: it.qty,
        unitPrice: it.unit_price,
        modifiers: JSON.parse(it.modifiers || '[]'),
      });
      itemsByOrder.set(it.order_id, list);
    }
  }

  const enriched = orders.map((o) => ({
    id: o.id,
    token: o.token,
    status: o.status,
    orderType: o.order_type,
    customer: { name: o.customer_name, phone: o.customer_phone },
    address: o.address,
    landmark: o.landmark,
    zoneName: o.zone_name,
    paymentMethod: o.payment_method,
    paymentStatus: o.payment_status,
    total: o.total,
    createdAt: o.created_at,
    etaMinutes: o.eta_minutes,
    items: itemsByOrder.get(o.id) || [],
    tenant: {
      id: o.tenant_id,
      name: o.tenant_name,
      slug: o.tenant_slug,
      phone: o.tenant_phone,
      whatsapp: o.tenant_whatsapp,
    },
  }));

  return ok({ orders: enriched });
}

// ── Manual Subscriptions & Billing Ledger ─────────────────────────────────────

export async function recordManualSubscription(actor, { tenantId, plan, cycle, amount, reference, paymentMethod, note }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');

  const tenant = await db.prepare('SELECT id, name FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) return fail('NOT_FOUND', 'Tenant restaurant not found.');

  const cleanPlan = normalizePlanId(plan) || 'growth';
  const durationDays = cycle === 'yearly' ? 365 : cycle === 'half_yearly' ? 180 : 30;
  const now = Date.now();
  const renewsAt = new Date(now + durationDays * 86400000).toISOString();
  const invId = `inv-${randomBytes(4).toString('hex')}`;

  await withTransaction(async () => {
    await db.prepare(`
      UPDATE tenants
      SET plan = ?, subscription_status = 'active', subscription_renews_at = ?
      WHERE id = ?
    `).run(cleanPlan, renewsAt, tenantId);

    await db.prepare(`
      INSERT INTO tenant_invoices (id, tenant_id, plan, cycle, amount, reference, payment_method, status, recorded_by, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)
    `).run(
      invId, tenantId, cleanPlan, cycle || 'monthly', Number(amount) || 0,
      reference || `MAN-${Date.now()}`, paymentMethod || 'bank_transfer',
      actor?.name || 'Platform Staff', note || '', now
    );
  });

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ id: invId, renewsAt });
}

export async function listTenantInvoices(actor, { tenantId }) {
  if (!isPlatformActor(actor) && actor?.tenantId !== tenantId) {
    return fail('FORBIDDEN', 'Access denied.');
  }

  const invoices = tenantId
    ? await db.prepare(`
      SELECT i.*, t.name as tenant_name, t.slug as tenant_slug
      FROM tenant_invoices i
      JOIN tenants t ON i.tenant_id = t.id
      WHERE i.tenant_id = ?
      ORDER BY i.created_at DESC
    `).all(tenantId)
    : await db.prepare(`
      SELECT i.*, t.name as tenant_name, t.slug as tenant_slug
      FROM tenant_invoices i
      JOIN tenants t ON i.tenant_id = t.id
      ORDER BY i.created_at DESC
      LIMIT 100
    `).all();

  return ok({
    invoices: invoices.map((inv) => ({
      id: inv.id,
      tenantId: inv.tenant_id,
      tenantName: inv.tenant_name,
      tenantSlug: inv.tenant_slug,
      plan: inv.plan,
      cycle: inv.cycle,
      amount: inv.amount,
      reference: inv.reference,
      paymentMethod: inv.payment_method,
      status: inv.status,
      recordedBy: inv.recorded_by,
      note: inv.note,
      createdAt: inv.created_at,
    })),
  });
}

export async function sendTestEmail(actor, { recipient }) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) {
    return fail('FORBIDDEN', 'Superadmin only.');
  }
  const clean = String(recipient || '').trim().toLowerCase();
  if (!clean.includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'recipient');
  const res = await sendTestEmailService({ to: clean });
  return ok({ ...res });
}

export async function listEmailLogs(actor, { limit = 50 } = {}) {
  if (!isPlatformActor(actor)) {
    return fail('FORBIDDEN', 'Platform staff only.');
  }
  const logs = await listEmailLogsService(Math.min(200, Math.max(1, Number(limit) || 50)));
  return ok({ logs });
}

let lastCleanupSweep = 0;
export async function cleanupExpiredRecords(force = false) {
  const now = Date.now();
  if (!force && now - lastCleanupSweep < 6 * 3600_000) return ok({ skipped: true });
  lastCleanupSweep = now;
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  await db.prepare('DELETE FROM password_resets WHERE expires_at <= ?').run(now);
  await db.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').run(now);
  await db.prepare('DELETE FROM idempotency_keys WHERE created_at <= ?').run(now - DAY_MS);
  await db.prepare('DELETE FROM phone_verifications WHERE sent_at <= ? AND (verified_until IS NULL OR verified_until <= ?)').run(now - 7 * DAY_MS, now);
  await db.prepare('DELETE FROM email_logs WHERE created_at <= ?').run(now - 90 * DAY_MS);

  // NDPA 180-day closed-order PII anonymization (retains aggregated accounting totals)
  const piiCutoff = now - 180 * DAY_MS;
  await db.prepare(`
    UPDATE orders
    SET customer_name = 'Anonymized Customer',
        customer_phone = '0000000000',
        address = CASE WHEN address IS NOT NULL AND address != '' THEN 'Anonymized' ELSE address END,
        landmark = NULL
    WHERE created_at <= ?
      AND status IN ('delivered', 'collected', 'declined', 'cancelled', 'expired')
      AND customer_name != 'Anonymized Customer'
  `).run(piiCutoff);
}

let lastExpirySweep = 0;
export async function processSubscriptionExpiries(force = false) {
  const now = Date.now();
  if (!force && now - lastExpirySweep < 6 * 60 * 60 * 1000) return { checked: 0, reminded: 0, expired: 0 };
  lastExpirySweep = now;

  const paidTenants = await db.prepare(`
    SELECT id, slug, name, plan, subscription_status, subscription_renews_at, expiry_reminded_at
    FROM tenants
    WHERE status = 'active' AND plan NOT IN ('free', 'pilot') AND subscription_renews_at IS NOT NULL
  `).all();

  let reminded = 0;
  let expired = 0;
  for (const t of paidTenants) {
    const renewMs = Date.parse(t.subscription_renews_at);
    if (!Number.isFinite(renewMs)) continue;
    const daysLeft = Math.ceil((renewMs - now) / DAY_MS);

    // Mark expired after 3-day grace window past renewal date
    if (daysLeft <= -3 && t.subscription_status !== 'expired') {
      await db.prepare("UPDATE tenants SET subscription_status = 'expired' WHERE id = ?").run(t.id);
      expired += 1;
    }

    // Send reminder email once per 7 days when within 3 days of expiry
    const recentlyReminded = t.expiry_reminded_at && (now - Number(t.expiry_reminded_at) < 7 * DAY_MS);
    if (daysLeft <= 3 && !recentlyReminded) {
      const owner = await db.prepare("SELECT name, email FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1 ORDER BY created_at ASC LIMIT 1").get(t.id);
      if (owner?.email) {
        const planLabel = t.plan === 'enterprise' ? 'Enterprise' : 'Growth';
        await db.prepare('UPDATE tenants SET expiry_reminded_at = ? WHERE id = ?').run(now, t.id);
        sendSubscriptionExpiryEmail({
          to: owner.email,
          ownerName: owner.name,
          restaurantName: t.name,
          slug: t.slug,
          planName: planLabel,
          renewsAt: t.subscription_renews_at,
          daysLeft,
        }).catch((err) => console.error('[Subscription Expiry Email Error]', err));
        reminded += 1;
      }
    }
  }

  return { checked: paidTenants.length, reminded, expired };
}

