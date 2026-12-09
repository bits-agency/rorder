import { randomBytes } from 'node:crypto';
import { db, withTransaction } from '../db.js';
import { verifyPaystackTransaction } from '../paystack.js';
import { sendWelcomeEmail } from '../email.js';
import { PHONE_PATTERN } from '../../src/utils/pricing.js';
import { authorize, fail, getPlanPrice, hashPassword, hashToken, isPlatformActor, normalizePlanId, ok, PLANS } from './utils.js';

export function getBillingInfo(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  const t = db.prepare('SELECT plan, subscription_status, subscription_renews_at, trial_ends_at FROM tenants WHERE id = ?').get(tenantId);
  if (!t) return fail('NOT_FOUND', 'Restaurant not found.');

  const invoices = db.prepare('SELECT id, plan, cycle, amount, reference, status, created_at as createdAt FROM tenant_invoices WHERE tenant_id = ? ORDER BY created_at DESC').all(tenantId);

  return ok({
    plan: normalizePlanId(t.plan) || 'free',
    subscriptionStatus: t.subscription_status || 'active',
    trialEndsAt: t.trial_ends_at,
    renewsAt: t.subscription_renews_at,
    invoices,
    plans: PLANS,
  });
}

export async function subscribePlan(actor, { tenantId, plan, cycle = 'monthly', reference }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  const cleanPlan = normalizePlanId(plan);
  if (!cleanPlan) return fail('VALIDATION', 'Invalid plan.');
  const expectedAmount = getPlanPrice(cleanPlan, cycle);

  if (expectedAmount > 0 && !isPlatformActor(actor)) {
    const ref = String(reference || '').trim();
    if (!ref) {
      return fail('PAYMENT_REQUIRED', 'A verified Paystack transaction reference is required to activate a paid plan.');
    }
    const usedRef = db.prepare('SELECT id FROM tenant_invoices WHERE reference = ?').get(ref);
    if (usedRef) {
      return fail('CONFLICT', 'This payment reference has already been applied.');
    }

    const paystackKey = process.env.PAYSTACK_SECRET_KEY;
    if (!paystackKey) {
      return fail('PAYMENT_UNAVAILABLE', 'Online subscription checkout is not configured. Contact BAMIETECH support to upgrade.');
    }

    const verification = await verifyPaystackTransaction(ref, paystackKey);
    if (!verification.ok) {
      return fail('PAYMENT_FAILED', verification.error || 'Could not verify Paystack payment reference.');
    }
    if (verification.currency !== 'NGN' || verification.amountKobo < expectedAmount * 100) {
      return fail('PAYMENT_MISMATCH', 'Verified payment amount is less than the plan fee.');
    }
  }

  const now = Date.now();
  const durationDays = cycle === 'yearly' ? 365 : cycle === 'half_yearly' ? 180 : 30;
  const renewsAt = new Date(now + durationDays * 86400000).toISOString();

  withTransaction(() => {
    db.prepare(`
      UPDATE tenants
      SET plan = ?, subscription_status = 'active', subscription_renews_at = ?
      WHERE id = ?
    `).run(cleanPlan, renewsAt, tenantId);

    if (expectedAmount > 0) {
      const invId = 'inv-' + randomBytes(4).toString('hex');
      db.prepare(`
        INSERT INTO tenant_invoices (id, tenant_id, plan, cycle, amount, reference, payment_method, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'paystack', 'paid', ?)
      `).run(invId, tenantId, cleanPlan, cycle, expectedAmount, String(reference).trim(), now);
    }
  });

  return getBillingInfo(actor, { tenantId });
}

// ── Self-Serve Signup ─────────────────────────────────────────────────────────

export function signupTenant(actor, { ownerName, email, password, restaurantName, city, phone, plan }) {
  if (!ownerName || ownerName.trim().length < 2) return fail('VALIDATION', 'Enter your name.', 'ownerName');
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) return fail('VALIDATION', 'Enter a valid email address.', 'email');
  if (!password || password.length < 8) return fail('VALIDATION', 'Password must be at least 8 characters.', 'password');
  const rName = (restaurantName || '').trim();
  if (rName.length < 2) return fail('VALIDATION', 'Enter your restaurant’s name.', 'restaurantName');
  if (!city || city.trim().length < 2) return fail('VALIDATION', 'Enter your city.', 'city');
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');

  // Public self-serve signup always starts on the Free Pilot tier; paid tiers require verified payment.
  const requestedPlan = normalizePlanId(plan);
  const provisionedPlan = 'free';
  const intendedPlan = requestedPlan && requestedPlan !== 'free' ? requestedPlan : null;

  const now = Date.now();
  const trialEnds = new Date(now + 30 * 86400000).toISOString();

  const provisioned = withTransaction(() => {
    const staffExists = db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(cleanEmail);
    if (staffExists) return fail('CONFLICT', 'An account with this email already exists. Sign in instead.', 'email');

    let slug = rName.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40);
    if (!slug) slug = 'restaurant-' + randomBytes(3).toString('hex');

    const slugExists = db.prepare('SELECT id FROM tenants WHERE slug = ?').get(slug);
    if (slugExists) slug = `${slug}-${randomBytes(2).toString('hex')}`;

    const tenantId = `t-${randomBytes(4).toString('hex')}`;
    let code = (rName.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'RST').padEnd(3, 'X');
    while (db.prepare('SELECT id FROM tenants WHERE code = ?').get(code)) {
      code = `${code.slice(0, 2)}${randomBytes(2).toString('hex').slice(0, 2).toUpperCase()}`;
    }

    db.prepare(`
      INSERT INTO tenants (
        id, slug, code, name, city, brand_color, address, phone, accepting_orders,
        accept_window_min, delivery_fee, vat_rate, min_order, eta_delivery, eta_pickup,
        cod_cap, status, trial_ends_at, created_at, plan, subscription_status
      ) VALUES (
        ?, ?, ?, ?, ?, '#f97316', ?, ?, 0,
        10, 1500, 0.075, 0, 40, 20,
        100000, 'active', ?, ?, ?, 'active'
      )
    `).run(tenantId, slug, code, rName, city.trim(), city.trim(), String(phone).trim(), trialEnds, now, provisionedPlan);

    const staffId = `s-${randomBytes(4).toString('hex')}`;
    db.prepare(`
      INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
      VALUES (?, ?, ?, ?, ?, 'owner', 1, ?)
    `).run(staffId, tenantId, ownerName.trim(), cleanEmail, hashPassword(password), now);

    const insertHour = db.prepare('INSERT OR IGNORE INTO tenant_hours (tenant_id, dow, open, close, closed) VALUES (?, ?, ?, ?, ?)');
    for (const dow of ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']) {
      insertHour.run(tenantId, dow, '09:00', '22:00', 0);
    }

    const insertCat = db.prepare('INSERT OR IGNORE INTO categories (id, tenant_id, name, sort) VALUES (?, ?, ?, ?)');
    insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Main Dishes', 0);
    insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Sides & Extras', 1);
    insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Drinks', 2);

    db.prepare('INSERT OR IGNORE INTO delivery_zones (id, tenant_id, name, fee, sort) VALUES (?, ?, ?, ?, ?)')
      .run(`z-${randomBytes(4).toString('hex')}`, tenantId, 'Standard / Citywide Delivery', 1500, 0);

    const sessionToken = randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions (token, staff_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(sessionToken), staffId, now, now + 30 * 86400000);

    return ok({
      tenant: { id: tenantId, slug, name: rName, plan: provisionedPlan, ...(intendedPlan ? { intendedPlan } : {}) },
      session: {
        id: staffId,
        name: ownerName.trim(),
        email: cleanEmail,
        role: 'owner',
        tenantId,
        tenantSlug: slug,
        token: sessionToken,
      },
    });
  });

  if (!provisioned.ok) return provisioned;

  sendWelcomeEmail({
    to: cleanEmail,
    ownerName: ownerName.trim(),
    restaurantName: rName,
    slug: provisioned.tenant.slug,
  }).catch((err) => console.error('[Welcome Email Error]', err));

  return provisioned;
}

