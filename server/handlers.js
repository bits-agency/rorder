import { createHash, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { db, withTransaction } from './db.js';
import { realtime } from './realtime.js';
import { sendSms } from './sms.js';
import { verifyOwnerNin } from './kyc.js';
import { createPaystackBankTransferCharge, verifyPaystackTransaction, initializePaystackPayment } from './paystack.js';
import {
  sendWelcomeEmail,
  sendPasswordResetEmail,
  sendTestEmail as sendTestEmailService,
  listEmailLogs as listEmailLogsService,
} from './email.js';
import { addDays, openStatus, startOfDay as watStartOfDay, todayISO, validateSchedule } from '../src/utils/hours.js';
import { checkAction, isClosed } from '../src/utils/orders.js';
import { PHONE_PATTERN, calcTotals, phoneDigits, samePhone } from '../src/utils/pricing.js';
import { isHexColor } from '../src/utils/color.js';
import { PLANS, getPlan, getPlanPrice } from '../src/data/plans.js';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof password !== 'string') return false;
  if (!storedHash.startsWith('scrypt:')) return false;
  const [, salt, hash] = storedHash.split(':');
  if (!salt || !hash) return false;
  const derived = scryptSync(password, salt, 64);
  const hashBuffer = Buffer.from(hash, 'hex');
  return derived.length === hashBuffer.length && timingSafeEqual(derived, hashBuffer);
}

function hashToken(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex');
}

function normalizePlanId(plan) {
  if (!plan || plan === 'pilot' || plan === 'free') return 'free';
  if (plan === 'pro' || plan === 'enterprise') return 'enterprise';
  if (plan === 'growth') return 'growth';
  return null;
}

function hitRateLimit(scope, key, max, windowMs) {
  const now = Date.now();
  const row = db.prepare('SELECT count, reset_at FROM rate_limits WHERE scope = ? AND key = ?').get(scope, key);
  if (!row || row.reset_at <= now) {
    db.prepare(`
      INSERT INTO rate_limits (scope, key, count, reset_at)
      VALUES (?, ?, 1, ?)
      ON CONFLICT(scope, key) DO UPDATE SET count = 1, reset_at = excluded.reset_at
    `).run(scope, key, now + windowMs);
    return { limited: false, remaining: max - 1 };
  }
  if (row.count >= max) {
    return { limited: true, remaining: 0 };
  }
  db.prepare('UPDATE rate_limits SET count = count + 1 WHERE scope = ? AND key = ?').run(scope, key);
  return { limited: false, remaining: max - (row.count + 1) };
}

function clearRateLimit(scope, key) {
  db.prepare('DELETE FROM rate_limits WHERE scope = ? AND key = ?').run(scope, key);
}

const ok = (extra = {}) => ({ ok: true, ...extra });
const fail = (code, error, field) => ({ ok: false, code, error, ...(field ? { field } : {}) });

const PLATFORM_ROLES = ['platform_admin', 'super_admin', 'operations_onboarding', 'support_agent'];
const STAFF_ASSIGNABLE_ROLES = ['owner', 'manager', 'kitchen'];

export function isPlatformActor(actor) {
  return !!actor && actor.tenantId == null && PLATFORM_ROLES.includes(actor.role);
}

export function getActorFromSession(token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT s.id, s.tenant_id as tenantId, s.name, s.email, s.role, s.active, t.slug as tenantSlug
    FROM sessions sess
    JOIN staff s ON sess.staff_id = s.id
    LEFT JOIN tenants t ON s.tenant_id = t.id
    WHERE sess.token = ? AND sess.expires_at > ? AND s.active = 1
  `).get(token, Date.now());

  return row ? { ...row, active: !!row.active } : null;
}

export function authorize(actor, tenantId, roles = ['owner', 'manager', 'kitchen', 'platform_admin', 'super_admin']) {
  if (!actor) return fail('UNAUTHORIZED', 'Please sign in.');
  if (isPlatformActor(actor)) return null;
  if (!roles.includes(actor.role)) return fail('FORBIDDEN', 'You are not allowed to do that.');
  if (tenantId !== undefined && actor.tenantId !== tenantId) {
    return fail('FORBIDDEN', 'You are not allowed to do that.');
  }
  return null;
}

// ── Tenants ───────────────────────────────────────────────────────────────────

export const DEFAULT_WEEKLY_HOURS = {
  sun: { open: '09:00', close: '22:00', closed: false },
  mon: { open: '09:00', close: '22:00', closed: false },
  tue: { open: '09:00', close: '22:00', closed: false },
  wed: { open: '09:00', close: '22:00', closed: false },
  thu: { open: '09:00', close: '22:00', closed: false },
  fri: { open: '09:00', close: '22:00', closed: false },
  sat: { open: '09:00', close: '22:00', closed: false },
};

export function getTenantHours(tenantId) {
  const rows = db.prepare('SELECT * FROM tenant_hours WHERE tenant_id = ?').all(tenantId);
  const hours = { ...DEFAULT_WEEKLY_HOURS };
  for (const h of rows) {
    hours[h.dow] = { open: h.open, close: h.close, closed: !!h.closed };
  }
  return hours;
}

export function getTenantBySlug(slug) {
  const t = db.prepare('SELECT * FROM tenants WHERE slug = ? OR custom_domain = ?').get(slug, slug);
  if (!t) return fail('NOT_FOUND', 'Restaurant not found.');

  const hours = getTenantHours(t.id);
  const zones = db.prepare('SELECT id, name, fee FROM delivery_zones WHERE tenant_id = ? ORDER BY sort ASC').all(t.id);
  const categories = db.prepare('SELECT id, name FROM categories WHERE tenant_id = ? ORDER BY sort ASC').all(t.id);
  const bank = db.prepare('SELECT * FROM tenant_bank WHERE tenant_id = ?').get(t.id);
  const kyc = db.prepare('SELECT status, nin_masked, owner_name, cac_number, verified_at FROM tenant_kyc WHERE tenant_id = ?').get(t.id);
  const orderCount = db.prepare('SELECT count(*) as count FROM orders WHERE tenant_id = ?').get(t.id)?.count || 0;
  const isCapReached = (t.plan === 'free' || t.plan === 'pilot') && orderCount >= 25;

  return ok({
    tenant: {
      id: t.id,
      slug: t.slug,
      code: t.code,
      name: t.name,
      city: t.city,
      tagline: t.tagline,
      cuisines: JSON.parse(t.cuisines || '[]'),
      brandColor: t.brand_color,
      logo: t.logo,
      heroImage: t.hero_image,
      heroHeadline: t.hero_headline,
      address: t.address,
      phone: t.phone,
      whatsapp: t.whatsapp,
      acceptingOrders: !!t.accepting_orders,
      closedOn: t.closed_on,
      acceptWindowMin: t.accept_window_min,
      deliveryFee: t.delivery_fee,
      vatRate: t.vat_rate,
      minOrder: t.min_order,
      etaDelivery: t.eta_delivery,
      etaPickup: t.eta_pickup,
      codCap: t.cod_cap,
      deliveryMode: t.delivery_mode || 'zones',
      status: t.status,
      kycStatus: kyc?.status || t.kyc_status || 'unverified',
      bankTransferEnabled: !!(bank && bank.account_number),
      cardEnabled: !!(t.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY),
      requireDeliveryOtp: Boolean(t.require_delivery_otp),
      paystackTransferEnabled: !!(t.paystack_transfer_enabled && (t.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY)),
      zones: zones || [],
      categories: categories || [],
      hours,
      instagram: t.instagram || null,
      tiktok: t.tiktok || null,
      story: t.story || null,
      googleMapsUrl: t.google_maps_url || null,
      customDomain: t.custom_domain || null,
      plan: t.plan || 'free',
      totalOrders: orderCount,
      orderCapReached: isCapReached,
    },
  });
}

export function listPublicTenants() {
  const rows = db.prepare(`
    SELECT id, slug, name, city, tagline, cuisines, brand_color as brandColor, logo, hero_image as heroImage,
           delivery_fee as deliveryFee, delivery_mode as deliveryMode, eta_delivery as etaDelivery, eta_pickup as etaPickup
    FROM tenants
    WHERE status = 'active'
    ORDER BY name ASC
  `).all();

  const allZones = db.prepare('SELECT id, tenant_id, name, fee FROM delivery_zones ORDER BY sort ASC').all();
  const zonesByTenant = new Map();
  for (const z of allZones) {
    const list = zonesByTenant.get(z.tenant_id) || [];
    list.push({ id: z.id, name: z.name, fee: z.fee });
    zonesByTenant.set(z.tenant_id, list);
  }

  return ok({
    tenants: rows.map((r) => ({
      ...r,
      deliveryMode: r.deliveryMode || 'zones',
      cuisines: JSON.parse(r.cuisines || '[]'),
      zones: zonesByTenant.get(r.id) || [],
    })),
  });
}

export function getTenantAdmin(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
  if (!t) return fail('NOT_FOUND', 'Tenant not found.');

  const hours = getTenantHours(t.id);

  const zones = db.prepare('SELECT id, name, fee FROM delivery_zones WHERE tenant_id = ? ORDER BY sort ASC').all(t.id);
  const riders = db.prepare('SELECT id, name, phone, active FROM riders WHERE tenant_id = ?').all(t.id).map((r) => ({ ...r, active: !!r.active }));
  const bank = db.prepare('SELECT bank_name as bankName, account_name as accountName, account_number as accountNumber FROM tenant_bank WHERE tenant_id = ?').get(t.id) || { bankName: '', accountName: '', accountNumber: '' };
  const categories = db.prepare('SELECT id, name FROM categories WHERE tenant_id = ? ORDER BY sort ASC').all(t.id);
  const blocked = db.prepare('SELECT phone FROM blocked_phones WHERE tenant_id = ?').all(t.id).map((b) => b.phone);
  const kyc = db.prepare('SELECT status, nin_masked, owner_name, cac_number, verified_at, rejection_reason FROM tenant_kyc WHERE tenant_id = ?').get(t.id);
  const orderCount = db.prepare('SELECT count(*) as count FROM orders WHERE tenant_id = ?').get(t.id)?.count || 0;
  const isCapReached = (t.plan === 'free' || t.plan === 'pilot') && orderCount >= 25;

  return ok({
    tenant: {
      id: t.id,
      slug: t.slug,
      code: t.code,
      name: t.name,
      city: t.city,
      tagline: t.tagline,
      cuisines: JSON.parse(t.cuisines || '[]'),
      brandColor: t.brand_color,
      logo: t.logo,
      heroImage: t.hero_image,
      heroHeadline: t.hero_headline,
      address: t.address,
      phone: t.phone,
      whatsapp: t.whatsapp,
      acceptingOrders: !!t.accepting_orders,
      closedOn: t.closed_on,
      acceptWindowMin: t.accept_window_min,
      deliveryFee: t.delivery_fee,
      vatRate: t.vat_rate,
      minOrder: t.min_order,
      etaDelivery: t.eta_delivery,
      etaPickup: t.eta_pickup,
      codCap: t.cod_cap,
      deliveryMode: t.delivery_mode || 'zones',
      status: t.status,
      kycStatus: kyc?.status || t.kyc_status || 'unverified',
      kyc: kyc ? {
        status: kyc.status,
        ninMasked: kyc.nin_masked,
        ownerName: kyc.owner_name,
        cacNumber: kyc.cac_number,
        verifiedAt: kyc.verified_at,
        rejectionReason: kyc.rejection_reason,
      } : null,
      trialEndsAt: t.trial_ends_at,
      zones,
      hours,
      bank,
      riders,
      categories,
      blockedPhones: blocked,
      requireDeliveryOtp: Boolean(t.require_delivery_otp),
      paystackTransferEnabled: Boolean(t.paystack_transfer_enabled),
      instagram: t.instagram || null,
      tiktok: t.tiktok || null,
      story: t.story || null,
      googleMapsUrl: t.google_maps_url || null,
      customDomain: t.custom_domain || null,
      plan: t.plan || 'free',
      totalOrders: orderCount,
      orderCapReached: isCapReached,
    },
  });
}

const isTenantStr = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const isTenantInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isTenantImg = (v) => v === '' || (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('/uploads/') || (v.startsWith('data:image/') && v.length < 400_000)));

const TENANT_FIELD_VALIDATORS = {
  name: (v) => isTenantStr(v, 2, 60) || 'Name must be 2 to 60 characters.',
  city: (v) => isTenantStr(v, 2, 60) || 'City must be 2 to 60 characters.',
  tagline: (v) => (typeof v === 'string' && v.length <= 140) || 'Tagline must be 140 characters or fewer.',
  heroHeadline: (v) => (typeof v === 'string' && v.length <= 90) || 'Headline must be 90 characters or fewer.',
  address: (v) => isTenantStr(v, 5, 200) || 'Enter the restaurant address.',
  phone: (v) => (typeof v === 'string' && PHONE_PATTERN.test(v.trim())) || 'Enter a valid phone number.',
  whatsapp: (v) => v === '' || /^\d{10,15}$/.test(String(v).trim()) || 'WhatsApp number must be digits with the country code, e.g. 2348012345678.',
  brandColor: (v) => isHexColor(v) || 'Use a 6-digit colour code like #f97316.',
  logo: (v) => isTenantImg(v) || 'Logo must be a valid image.',
  heroImage: (v) => (typeof v === 'string' && isTenantImg(v) && v !== '') || 'Cover photo must be an image.',
  acceptingOrders: (v) => typeof v === 'boolean' || 'Invalid value.',
  closedOn: (v) => v === '' || v === null || /^\d{4}-\d\d-\d\d$/.test(v) || 'Invalid date.',
  hours: (v) => validateSchedule(v) ?? true,
  acceptWindowMin: (v) => isTenantInt(v, 2, 60) || 'Accept window must be a whole number from 2 to 60.',
  deliveryFee: (v) => isTenantInt(v, 0, 100000) || 'Delivery fee must be a whole number from 0 to 100,000.',
  deliveryMode: (v) => ['zones', 'free', 'pay_rider'].includes(v) || 'Invalid delivery mode.',
  minOrder: (v) => isTenantInt(v, 0, 1000000) || 'Minimum order must be a whole number from 0 to 1,000,000.',
  vatRate: (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 0.2) || 'VAT must be between 0 and 20%.',
  etaDelivery: (v) => isTenantInt(v, 5, 240) || 'Delivery time must be 5 to 240 minutes.',
  etaPickup: (v) => isTenantInt(v, 5, 240) || 'Pickup time must be 5 to 240 minutes.',
  codCap: (v) => isTenantInt(v, 0, 10_000_000) || 'Cash limit must be a whole number, or 0 for no limit.',
  instagram: (v) => v === '' || (typeof v === 'string' && v.length <= 60) || 'Instagram handle or URL must be 60 characters or fewer.',
  tiktok: (v) => v === '' || (typeof v === 'string' && v.length <= 60) || 'TikTok handle or URL must be 60 characters or fewer.',
  requireDeliveryOtp: (v) => typeof v === 'boolean' || 'Invalid delivery PIN setting.',
  paystackTransferEnabled: (v) => typeof v === 'boolean' || 'Invalid Paystack transfer setting.',
  story: (v) => v === '' || (typeof v === 'string' && v.length <= 1000) || 'Story must be 1,000 characters or fewer.',
  googleMapsUrl: (v) => v === '' || (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('http://'))) || 'Enter a valid Google Maps link (https://...).',
  customDomain: (v) => v === '' || (typeof v === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.trim())) || 'Enter a valid custom domain, e.g. order.afnahkitchen.com.',
  blockedPhones: (v) => (Array.isArray(v) && v.length <= 200 && v.every((p) => typeof p === 'string' && PHONE_PATTERN.test(p))) || 'Enter valid phone numbers.',
  bank: (v) => {
    const any = v && (v.bankName || v.accountName || v.accountNumber);
    if (!any) return true;
    return (isTenantStr(v.bankName, 2, 60) && isTenantStr(v.accountName, 2, 80) && /^\d{10}$/.test(String(v.accountNumber || '').trim()))
      || 'Enter the bank, account name and a 10-digit account number, or clear all three.';
  },
  zones: (v) => {
    if (!Array.isArray(v) || v.length > 20) return 'You can have up to 20 delivery areas.';
    const names = new Set();
    for (const z of v) {
      if (!isTenantStr(z?.name, 2, 50)) return 'Every delivery area needs a name.';
      if (!isTenantInt(z?.fee, 0, 100000)) return `Fee for “${z.name}” must be a whole number from 0 to 100,000.`;
      const key = z.name.trim().toLowerCase();
      if (names.has(key)) return `“${z.name}” is listed twice.`;
      names.add(key);
    }
    return true;
  },
};

export function updateTenant(actor, { tenantId, patch }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!patch || typeof patch !== 'object') return fail('VALIDATION', 'Invalid settings update.');

  const result = withTransaction(() => {
    const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
    if (!t) return fail('NOT_FOUND', 'Restaurant not found.');

    for (const [k, rawVal] of Object.entries(patch)) {
      const check = TENANT_FIELD_VALIDATORS[k];
      if (!check) continue;
      const verdict = check(rawVal);
      if (verdict !== true) return fail('VALIDATION', verdict, k);
    }

    const scalarFields = [
      'name', 'city', 'tagline', 'heroHeadline', 'address', 'phone', 'whatsapp',
      'brandColor', 'logo', 'heroImage', 'acceptingOrders', 'closedOn',
      'acceptWindowMin', 'deliveryFee', 'deliveryMode', 'vatRate', 'minOrder', 'etaDelivery',
      'etaPickup', 'codCap', 'instagram', 'tiktok', 'story', 'googleMapsUrl', 'customDomain',
      'requireDeliveryOtp', 'paystackTransferEnabled',
    ];

    const dbFieldMap = {
      googleMapsUrl: 'google_maps_url',
      customDomain: 'custom_domain',
      brandColor: 'brand_color',
      heroHeadline: 'hero_headline',
      heroImage: 'hero_image',
      acceptingOrders: 'accepting_orders',
      closedOn: 'closed_on',
      acceptWindowMin: 'accept_window_min',
      deliveryFee: 'delivery_fee',
      deliveryMode: 'delivery_mode',
      vatRate: 'vat_rate',
      minOrder: 'min_order',
      etaDelivery: 'eta_delivery',
      etaPickup: 'eta_pickup',
      codCap: 'cod_cap',
      requireDeliveryOtp: 'require_delivery_otp',
      paystackTransferEnabled: 'paystack_transfer_enabled',
    };

    for (const k of scalarFields) {
      if (!(k in patch)) continue;
      const col = dbFieldMap[k] || k;
      let val = patch[k];
      if (k === 'acceptingOrders') {
        if (val && t.kyc_status !== 'verified') {
          return fail('KYC_REQUIRED', 'Please complete your National Identity (NIN) verification before opening your storefront to accept orders.', 'acceptingOrders');
        }
        val = val ? 1 : 0;
      } else if (k === 'requireDeliveryOtp' || k === 'paystackTransferEnabled') {
        val = val ? 1 : 0;
      } else if (typeof val === 'string') {
        val = val.trim();
      }
      db.prepare(`UPDATE tenants SET ${col} = ? WHERE id = ?`).run(val, tenantId);
    }

    if (patch.hours) {
      const upsertHour = db.prepare(`
        INSERT INTO tenant_hours (tenant_id, dow, open, close, closed)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, dow) DO UPDATE SET open = excluded.open, close = excluded.close, closed = excluded.closed
      `);
      for (const [dow, h] of Object.entries(patch.hours)) {
        upsertHour.run(tenantId, dow, h.open, h.close, h.closed ? 1 : 0);
      }
    }

    if (patch.bank) {
      db.prepare(`
        INSERT INTO tenant_bank (tenant_id, bank_name, account_name, account_number)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(tenant_id) DO UPDATE SET bank_name = excluded.bank_name, account_name = excluded.account_name, account_number = excluded.account_number
      `).run(
        tenantId,
        String(patch.bank.bankName || '').trim(),
        String(patch.bank.accountName || '').trim(),
        String(patch.bank.accountNumber || '').trim()
      );
    }

    if (patch.zones && Array.isArray(patch.zones)) {
      db.prepare('DELETE FROM delivery_zones WHERE tenant_id = ?').run(tenantId);
      const insertZone = db.prepare('INSERT INTO delivery_zones (id, tenant_id, name, fee, sort) VALUES (?, ?, ?, ?, ?)');
      patch.zones.forEach((z, i) => {
        insertZone.run(z.id || `z-${randomBytes(4).toString('hex')}`, tenantId, z.name.trim(), z.fee, i);
      });
    }

    if (patch.blockedPhones && Array.isArray(patch.blockedPhones)) {
      db.prepare('DELETE FROM blocked_phones WHERE tenant_id = ?').run(tenantId);
      const insertBlocked = db.prepare('INSERT OR IGNORE INTO blocked_phones (tenant_id, phone) VALUES (?, ?)');
      for (const p of new Set(patch.blockedPhones.map((x) => x.trim()))) {
        insertBlocked.run(tenantId, p);
      }
    }

    return ok();
  });

  if (!result.ok) return result;
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return getTenantAdmin(actor, { tenantId });
}

// ── Identity Verification & Anti-Fraud (NIN & KYC) ──────────────────────────

export async function submitOwnerKyc(actor, { tenantId, nin, ownerName, fullName, dateOfBirth, cacNumber }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
  if (!t) return fail('NOT_FOUND', 'Tenant not found.');

  const resolvedName = String(ownerName || fullName || '').trim();
  if (!nin || String(nin).replace(/\D/g, '').length !== 11) {
    return fail('VALIDATION', 'National Identification Number (NIN) must be exactly 11 digits.', 'nin');
  }
  if (resolvedName.length < 3) {
    return fail('VALIDATION', 'Please enter your full legal name matching your NIN document.', 'ownerName');
  }

  const kycResult = await verifyOwnerNin({
    nin,
    ownerName: resolvedName,
    dateOfBirth,
    cacNumber,
    tenantId,
  });

  if (!kycResult.ok) {
    return fail(kycResult.code || 'KYC_FAILED', kycResult.error || 'NIN verification failed.');
  }

  const now = Date.now();
  withTransaction(() => {
    db.prepare(`
      INSERT INTO tenant_kyc (
        tenant_id, nin_hash, nin_masked, owner_name, cac_number, date_of_birth,
        status, provider, verified_at, verified_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        nin_hash = excluded.nin_hash,
        nin_masked = excluded.nin_masked,
        owner_name = excluded.owner_name,
        cac_number = excluded.cac_number,
        date_of_birth = excluded.date_of_birth,
        status = excluded.status,
        provider = excluded.provider,
        verified_at = excluded.verified_at,
        verified_by = excluded.verified_by,
        updated_at = excluded.updated_at
    `).run(
      tenantId,
      kycResult.ninHash,
      kycResult.ninMasked,
      resolvedName,
      cacNumber?.trim() || null,
      dateOfBirth?.trim() || null,
      kycResult.status,
      kycResult.provider,
      kycResult.status === 'verified' ? now : null,
      kycResult.status === 'verified' ? 'system_kyc' : null,
      now,
      now
    );

    db.prepare('UPDATE tenants SET kyc_status = ? WHERE id = ?').run(kycResult.status, tenantId);
  });

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });

  return ok({
    kycStatus: kycResult.status,
    ninMasked: kycResult.ninMasked,
    message: kycResult.status === 'verified'
      ? 'National Identity (NIN) verified successfully! You can now accept public customer orders.'
      : 'Your NIN details have been submitted for compliance review.',
  });
}

export function reviewTenantKyc(actor, { tenantId, status, rejectionReason }) {
  if (!isPlatformActor(actor)) return fail('FORBIDDEN', 'Compliance / Platform staff only.');
  if (!['verified', 'rejected'].includes(status)) return fail('VALIDATION', 'Invalid review status.');

  const kyc = db.prepare('SELECT tenant_id FROM tenant_kyc WHERE tenant_id = ?').get(tenantId);
  if (!kyc) return fail('NOT_FOUND', 'No KYC submission found for this restaurant.');

  const now = Date.now();
  withTransaction(() => {
    db.prepare(`
      UPDATE tenant_kyc
      SET status = ?, verified_at = ?, verified_by = ?, rejection_reason = ?, updated_at = ?
      WHERE tenant_id = ?
    `).run(
      status,
      status === 'verified' ? now : null,
      actor.name || 'Compliance Admin',
      status === 'rejected' ? (rejectionReason || 'Document could not be verified') : null,
      now,
      tenantId
    );

    db.prepare('UPDATE tenants SET kyc_status = ? WHERE id = ?').run(status, tenantId);
  });

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ kycStatus: status });
}

// ── Menu ──────────────────────────────────────────────────────────────────────

export function getMenu(tenantId) {
  const items = db.prepare(`
    SELECT * FROM items
    WHERE tenant_id = ? AND is_available = 1 AND is_hidden = 0
    ORDER BY sort ASC
  `).all(tenantId);

  return ok({
    items: formatMenuItemsBatch(items),
  });
}

export function getMenuAdmin(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const items = db.prepare(`SELECT * FROM items WHERE tenant_id = ? ORDER BY sort ASC`).all(tenantId);
  return ok({
    items: formatMenuItemsBatch(items),
  });
}

function formatMenuItemsBatch(items) {
  if (!items || items.length === 0) return [];
  const itemIds = items.map((m) => m.id);
  const itemPlaceholders = itemIds.map(() => '?').join(',');
  const groups = db.prepare(`SELECT * FROM modifier_groups WHERE item_id IN (${itemPlaceholders}) ORDER BY sort ASC`).all(...itemIds);

  const optionsByGroup = new Map();
  if (groups.length > 0) {
    const groupIds = groups.map((g) => g.id);
    const groupPlaceholders = groupIds.map(() => '?').join(',');
    const options = db.prepare(`SELECT * FROM modifier_options WHERE group_id IN (${groupPlaceholders}) ORDER BY sort ASC`).all(...groupIds);
    for (const o of options) {
      const list = optionsByGroup.get(o.group_id) || [];
      list.push({ name: o.name, price: o.price });
      optionsByGroup.set(o.group_id, list);
    }
  }

  const groupsByItem = new Map();
  for (const g of groups) {
    const list = groupsByItem.get(g.item_id) || [];
    list.push({
      id: g.id,
      name: g.name,
      required: !!g.required,
      options: optionsByGroup.get(g.id) || [],
    });
    groupsByItem.set(g.item_id, list);
  }

  return items.map((m) => ({
    id: m.id,
    tenantId: m.tenant_id,
    categoryId: m.category_id,
    name: m.name,
    description: m.description,
    price: m.price,
    prepTime: m.prep_time,
    prepType: m.prep_type || 'ready_to_serve',
    image: m.image,
    tags: JSON.parse(m.tags || '[]'),
    isAvailable: !!m.is_available,
    isHidden: !!m.is_hidden,
    isFeatured: !!m.is_featured,
    modifierGroups: groupsByItem.get(m.id) || [],
  }));
}

function formatMenuItem(m) {
  return formatMenuItemsBatch(m ? [m] : [])[0];
}

export function saveMenuItem(actor, { tenantId, item }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!item || typeof item !== 'object') return fail('VALIDATION', 'Invalid item payload.');
  if (!isTenantStr(item.name, 2, 120)) return fail('VALIDATION', 'Dish name must be 2 to 120 characters.', 'name');
  if (!isTenantInt(item.price, 0, 10_000_000)) return fail('VALIDATION', 'Price must be a whole number in Naira.', 'price');

  const cat = db.prepare('SELECT id FROM categories WHERE id = ? AND tenant_id = ?').get(item.categoryId, tenantId);
  if (!cat) return fail('VALIDATION', 'Choose a valid category for this restaurant.', 'categoryId');

  const prepType = item.prepType === 'made_to_order' ? 'made_to_order' : 'ready_to_serve';

  const saved = withTransaction(() => {
    const id = item.id || `m-${randomBytes(6).toString('hex')}`;
    if (item.id) {
      const existing = db.prepare('SELECT id, tenant_id FROM items WHERE id = ?').get(id);
      if (existing && existing.tenant_id !== tenantId) {
        return fail('NOT_FOUND', 'Menu item not found.');
      }
      if (existing) {
        db.prepare(`
          UPDATE items
          SET category_id = ?, name = ?, description = ?, price = ?, prep_time = ?, prep_type = ?, image = ?, is_featured = ?
          WHERE id = ? AND tenant_id = ?
        `).run(item.categoryId, item.name.trim(), item.description || '', item.price, item.prepTime || '15 min', prepType, item.image || '', item.isFeatured ? 1 : 0, id, tenantId);
      } else {
        const maxSort = db.prepare('SELECT MAX(sort) as maxSort FROM items WHERE tenant_id = ?').get(tenantId).maxSort || 0;
        db.prepare(`
          INSERT INTO items (id, tenant_id, category_id, name, description, price, prep_time, prep_type, image, tags, is_available, is_hidden, is_featured, sort)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
        `).run(id, tenantId, item.categoryId, item.name.trim(), item.description || '', item.price, item.prepTime || '15 min', prepType, item.image || '', JSON.stringify([]), item.isFeatured ? 1 : 0, maxSort + 1);
      }
    } else {
      const maxSort = db.prepare('SELECT MAX(sort) as maxSort FROM items WHERE tenant_id = ?').get(tenantId).maxSort || 0;
      db.prepare(`
        INSERT INTO items (id, tenant_id, category_id, name, description, price, prep_time, prep_type, image, tags, is_available, is_hidden, is_featured, sort)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
      `).run(id, tenantId, item.categoryId, item.name.trim(), item.description || '', item.price, item.prepTime || '15 min', prepType, item.image || '', JSON.stringify([]), item.isFeatured ? 1 : 0, maxSort + 1);
    }

    // Replace modifier groups
    db.prepare('DELETE FROM modifier_groups WHERE item_id = ?').run(id);
    if (item.modifierGroups && Array.isArray(item.modifierGroups)) {
      item.modifierGroups.forEach((g, gi) => {
        const gid = `${id}_${randomBytes(3).toString('hex')}`;
        db.prepare('INSERT INTO modifier_groups (id, item_id, name, required, sort) VALUES (?, ?, ?, ?, ?)').run(
          gid, id, String(g.name || 'Option').trim(), g.required ? 1 : 0, gi
        );
        if (g.options && Array.isArray(g.options)) {
          g.options.forEach((o, oi) => {
            db.prepare('INSERT INTO modifier_options (id, group_id, name, price, sort) VALUES (?, ?, ?, ?, ?)').run(
              `${gid}_${oi}`, gid, String(o.name || '').trim(), Math.max(0, Math.round(Number(o.price) || 0)), oi
            );
          });
        }
      });
    }

    return ok({ item: formatMenuItem(db.prepare('SELECT * FROM items WHERE id = ? AND tenant_id = ?').get(id, tenantId)) });
  });

  if (!saved.ok) return saved;
  realtime.publish(`tenant:${tenantId}`, { event: 'menu.changed', tenantId });
  return saved;
}

export function updateMenuItem(actor, { itemId, patch }) {
  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!item) return fail('NOT_FOUND', 'Item not found.');

  // Kitchen accounts may only toggle isAvailable
  const roles = actor.role === 'kitchen' && Object.keys(patch).length === 1 && 'isAvailable' in patch
    ? ['kitchen', 'manager', 'owner', 'platform_admin']
    : ['manager', 'owner', 'platform_admin'];

  const denied = authorize(actor, item.tenant_id, roles);
  if (denied) return denied;

  if ('isAvailable' in patch) {
    db.prepare('UPDATE items SET is_available = ? WHERE id = ?').run(patch.isAvailable ? 1 : 0, itemId);
  }
  if ('isHidden' in patch) {
    db.prepare('UPDATE items SET is_hidden = ? WHERE id = ?').run(patch.isHidden ? 1 : 0, itemId);
  }

  realtime.publish(`tenant:${item.tenant_id}`, { event: 'menu.changed', tenantId: item.tenant_id });
  return ok();
}

export function deleteMenuItem(actor, { itemId }) {
  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!item) return fail('NOT_FOUND', 'Item not found.');

  const denied = authorize(actor, item.tenant_id, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
  realtime.publish(`tenant:${item.tenant_id}`, { event: 'menu.changed', tenantId: item.tenant_id });
  return ok();
}

export function moveMenuItem(actor, { itemId, direction }) {
  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!item) return fail('NOT_FOUND', 'Item not found.');

  const denied = authorize(actor, item.tenant_id, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const sameCategory = db.prepare('SELECT id, sort FROM items WHERE tenant_id = ? AND category_id = ? ORDER BY sort ASC').all(item.tenant_id, item.category_id);
  const idx = sameCategory.findIndex((i) => i.id === itemId);
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;

  if (targetIdx >= 0 && targetIdx < sameCategory.length) {
    const other = sameCategory[targetIdx];
    db.prepare('UPDATE items SET sort = ? WHERE id = ?').run(other.sort, item.id);
    db.prepare('UPDATE items SET sort = ? WHERE id = ?').run(item.sort, other.id);
    realtime.publish(`tenant:${item.tenant_id}`, { event: 'menu.changed', tenantId: item.tenant_id });
  }

  return ok();
}

export function saveCategory(actor, { tenantId, category }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const id = category.id || `c-${randomBytes(4).toString('hex')}`;
  const maxSort = db.prepare('SELECT MAX(sort) as maxSort FROM categories WHERE tenant_id = ?').get(tenantId).maxSort || 0;

  db.prepare(`
    INSERT INTO categories (id, tenant_id, name, sort)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(tenant_id, id) DO UPDATE SET name = excluded.name
  `).run(id, tenantId, category.name, maxSort + 1);

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export function addCategory(actor, { tenantId, name }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!name || name.trim().length < 2) return fail('VALIDATION', 'Category name must be at least 2 characters.', 'name');

  const exists = db.prepare('SELECT id FROM categories WHERE tenant_id = ? AND lower(name) = lower(?)').get(tenantId, name.trim());
  if (exists) return fail('VALIDATION', 'That category already exists.', 'name');

  const maxSort = db.prepare('SELECT MAX(sort) as maxSort FROM categories WHERE tenant_id = ?').get(tenantId).maxSort || 0;
  const id = `c-${randomBytes(4).toString('hex')}`;

  db.prepare('INSERT INTO categories (id, tenant_id, name, sort) VALUES (?, ?, ?, ?)').run(id, tenantId, name.trim(), maxSort + 1);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ category: { id, name: name.trim() } });
}

export function renameCategory(actor, { tenantId, categoryId, name }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!name || name.trim().length < 2) return fail('VALIDATION', 'Category name must be at least 2 characters.', 'name');

  const dup = db.prepare('SELECT id FROM categories WHERE tenant_id = ? AND lower(name) = lower(?) AND id != ?').get(tenantId, name.trim(), categoryId);
  if (dup) return fail('VALIDATION', 'That category already exists.', 'name');

  db.prepare('UPDATE categories SET name = ? WHERE id = ? AND tenant_id = ?').run(name.trim(), categoryId, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export function deleteCategory(actor, { tenantId, categoryId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const inUse = db.prepare('SELECT id FROM items WHERE tenant_id = ? AND category_id = ? LIMIT 1').get(tenantId, categoryId);
  if (inUse) return fail('CONFLICT', 'Move or delete the items in this category first.');

  db.prepare('DELETE FROM categories WHERE id = ? AND tenant_id = ?').run(categoryId, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export function moveCategory(actor, { tenantId, categoryId, direction }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const cats = db.prepare('SELECT id, sort FROM categories WHERE tenant_id = ? ORDER BY sort ASC, rowid ASC').all(tenantId);
  const idx = cats.findIndex((c) => c.id === categoryId);
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || targetIdx < 0 || targetIdx >= cats.length) return ok();

  const current = cats[idx];
  const other = cats[targetIdx];
  db.prepare('UPDATE categories SET sort = ? WHERE tenant_id = ? AND id = ?').run(other.sort || targetIdx, tenantId, current.id);
  db.prepare('UPDATE categories SET sort = ? WHERE tenant_id = ? AND id = ?').run(current.sort || idx, tenantId, other.id);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

// ── Orders ────────────────────────────────────────────────────────────────────

const MAX_OPEN_ORDERS_PER_PHONE = 5;

export function placeOrder({ tenantId, draft, idempotencyKey = null }) {
  return withTransaction(() => {
    const now = Date.now();
    const tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
    if (!tenant) return fail('NOT_FOUND', 'Restaurant not found.');

    if (idempotencyKey) {
      const existingKey = db.prepare('SELECT order_id FROM idempotency_keys WHERE tenant_id = ? AND key = ?').get(tenantId, idempotencyKey);
      if (existingKey) {
        const existingOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(existingKey.order_id);
        if (existingOrder) return ok({ order: formatOrder(existingOrder) });
      }
    }

    const statusCheck = openStatus({
      name: tenant.name,
      status: tenant.status,
      acceptingOrders: !!tenant.accepting_orders,
      closedOn: tenant.closed_on || '',
      hours: getTenantHours(tenantId),
    }, now);
    if (!statusCheck.open) {
      return fail('CLOSED', statusCheck.message);
    }

    // Anti-fraud gate: Restaurant must be KYC verified before accepting live public orders
    if (tenant.kyc_status !== 'verified') {
      return fail('KYC_REQUIRED', 'This restaurant is undergoing identity verification and cannot accept orders yet.');
    }

    const { customer, orderType, paymentMethod } = draft ?? {};
    if (!isTenantStr(customer?.name, 2, 80)) return fail('VALIDATION', 'Enter your name.', 'name');
    if (!PHONE_PATTERN.test(String(customer?.phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');
    if (!['delivery', 'pickup'].includes(orderType)) return fail('VALIDATION', 'Choose delivery or pickup.');
    if (!['cash', 'transfer', 'card'].includes(paymentMethod)) return fail('VALIDATION', 'Choose a payment method.');

    const bank = db.prepare('SELECT * FROM tenant_bank WHERE tenant_id = ?').get(tenantId);
    if (paymentMethod === 'transfer' && !bank?.account_number) {
      return fail('VALIDATION', 'Bank transfer is not available at this restaurant.');
    }

    const blocked = db.prepare('SELECT phone FROM blocked_phones WHERE tenant_id = ?').all(tenantId);
    if (blocked.some((b) => samePhone(b.phone, customer.phone))) {
      return fail('BLOCKED', 'We cannot take this order online. Please call the restaurant.');
    }

    let address = '';
    let deliveryFee = 0;
    let zoneId = null;
    let zoneName = null;
    const tenantDeliveryMode = tenant.delivery_mode || 'zones';
    const tenantZones = db.prepare('SELECT id, name, fee FROM delivery_zones WHERE tenant_id = ? ORDER BY sort ASC').all(tenantId);

    if (orderType === 'delivery') {
      address = String(draft?.address ?? '').trim();
      if (address.length < 5 || address.length > 200) {
        return fail('VALIDATION', 'Enter a delivery address.', 'address');
      }
      if (tenantDeliveryMode === 'free' || tenantDeliveryMode === 'pay_rider') {
        deliveryFee = 0;
      } else if (tenantZones.length > 0) {
        const zone = tenantZones.find((z) => z.id === draft?.zoneId);
        if (!zone) return fail('VALIDATION', 'Choose your delivery area.', 'zoneId');
        zoneId = zone.id;
        zoneName = zone.name;
        deliveryFee = zone.fee;
      } else {
        deliveryFee = tenant.delivery_fee;
      }
    }

    const lines = Array.isArray(draft?.lines) ? draft.lines : [];
    if (lines.length === 0 || lines.length > 40) {
      return fail('VALIDATION', 'Your cart is empty.');
    }

    const countRow = db.prepare('SELECT count(*) as count FROM orders WHERE tenant_id = ?').get(tenantId);
    const planId = normalizePlanId(tenant.plan);
    const planCap = getPlan(planId).orderCap;
    if (Number.isFinite(planCap) && countRow.count >= planCap) {
      return fail('PLAN_LIMIT', `This restaurant has reached its ${planCap} free pilot orders limit. Please contact them directly on WhatsApp.`);
    }

    // Atomic per-tenant order sequence (monotonically increasing even if orders are purged)
    const seqRow = db.prepare('UPDATE tenants SET order_seq = COALESCE(order_seq, 1000) + 1 WHERE id = ? RETURNING order_seq').get(tenantId);
    const seq = seqRow?.order_seq || (1001 + countRow.count);
    const orderId = `${tenant.code}-${seq}`;
    const token = randomUUID();

    let subtotal = 0;
    const resolvedItems = [];
    for (const line of lines) {
      if (!line || typeof line !== 'object' || !isTenantInt(line.qty, 1, 50)) {
        return fail('VALIDATION', 'Invalid quantity.');
      }
      const item = db.prepare('SELECT * FROM items WHERE id = ? AND tenant_id = ? AND is_available = 1 AND is_hidden = 0').get(line.itemId, tenantId);
      if (!item) return fail('UNAVAILABLE', 'One or more items in your cart is no longer available.');

      const groups = db.prepare('SELECT * FROM modifier_groups WHERE item_id = ? ORDER BY sort ASC').all(item.id);
      const chosen = Array.isArray(line.modifiers) ? line.modifiers.map((m) => String(m)) : [];
      const picked = [];

      for (const g of groups) {
        const opts = db.prepare('SELECT * FROM modifier_options WHERE group_id = ? ORDER BY sort ASC').all(g.id);
        const inGroup = opts.filter((o) => chosen.includes(o.name));
        if (g.required && inGroup.length !== 1) {
          return fail('UNAVAILABLE', `Choose one option for “${g.name}” on ${item.name}.`);
        }
        picked.push(...inGroup);
      }

      if (chosen.some((name) => !picked.some((p) => p.name === name))) {
        return fail('UNAVAILABLE', `An option on ${item.name} is no longer available.`);
      }

      const lineUnitPrice = item.price + picked.reduce((s, o) => s + o.price, 0);
      subtotal += lineUnitPrice * line.qty;
      resolvedItems.push({
        id: `${orderId}_${resolvedItems.length}`,
        itemId: item.id,
        name: item.name,
        qty: line.qty,
        unitPrice: lineUnitPrice,
        modifiers: picked.map((o) => o.name),
        note: String(line.note ?? '').slice(0, 200),
      });
    }

    if (tenant.min_order > 0 && subtotal < tenant.min_order) {
      return fail('MIN_ORDER', `Minimum order is ₦${tenant.min_order.toLocaleString('en-NG')}.`);
    }

    const totals = calcTotals(subtotal, tenant.vat_rate, deliveryFee);

    if (paymentMethod === 'cash') {
      if (tenant.cod_cap > 0 && totals.total > tenant.cod_cap) {
        return fail('COD_LIMIT', `Cash orders are limited to ₦${tenant.cod_cap.toLocaleString('en-NG')}. Please pay by bank transfer or call the restaurant.`);
      }
      if (!isPhoneVerified(tenantId, customer.phone)) {
        return fail('OTP_REQUIRED', 'Verify your phone number to place a cash order.');
      }
    }

    const activeOrders = db.prepare("SELECT customer_phone FROM orders WHERE tenant_id = ? AND status NOT IN ('delivered', 'collected', 'cancelled', 'expired')").all(tenantId);
    const openCount = activeOrders.filter((o) => samePhone(o.customer_phone, customer.phone)).length;
    if (openCount >= MAX_OPEN_ORDERS_PER_PHONE) {
      return fail('RATE_LIMITED', 'You already have several orders in progress. Please wait for them to finish.');
    }

    const etaMinutes = orderType === 'delivery' ? tenant.eta_delivery : tenant.eta_pickup;
    const customerName = customer.name.trim();
    const customerPhone = customer.phone.trim();
    const landmark = String(draft?.landmark ?? '').trim().slice(0, 120);
    const paymentNote = draft?.paymentNote ? String(draft.paymentNote).slice(0, 120) : null;
    const orderNote = String(draft?.note ?? resolvedItems.map((l) => l.note).filter(Boolean).join('; ')).slice(0, 300);

    db.prepare(`
      INSERT INTO orders (
        id, tenant_id, token, status, order_type, delivery_mode, customer_name, customer_phone, address, landmark,
        zone_id, zone_name, payment_method, payment_status, payment_note, eta_minutes, subtotal, vat,
        delivery_fee, total, note, created_at
      ) VALUES (
        ?, ?, ?, 'placed', ?, ?, ?, ?, ?, ?,
        ?, ?, ?, 'unpaid', ?, ?, ?, ?,
        ?, ?, ?, ?
      )
    `).run(
      orderId, tenantId, token, orderType, tenantDeliveryMode, customerName, customerPhone,
      address, landmark, zoneId, zoneName,
      paymentMethod, paymentNote, etaMinutes, totals.subtotal, totals.vat,
      totals.deliveryFee, totals.total, orderNote, now
    );

    const insertOrderItem = db.prepare(`
      INSERT INTO order_items (id, order_id, item_id, name, qty, unit_price, modifiers, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of resolvedItems) {
      insertOrderItem.run(
        item.id, orderId, item.itemId, item.name, item.qty, item.unitPrice,
        JSON.stringify(item.modifiers), item.note
      );
    }

    db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', 'placed', 'Order placed', 'customer', ?)
    `).run(orderId, now);

    if (idempotencyKey) {
      db.prepare('INSERT OR IGNORE INTO idempotency_keys (tenant_id, key, order_id, created_at) VALUES (?, ?, ?, ?)').run(
        tenantId, idempotencyKey, orderId, now
      );
    }

    const order = formatOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
    if (paymentMethod === 'transfer' && bank?.account_number) {
      order.payTo = {
        bankName: bank.bank_name,
        accountName: bank.account_name,
        accountNumber: bank.account_number,
      };
    }

    realtime.publish(`tenant:${tenantId}`, { event: 'orders.changed', tenantId });
    realtime.publish(`order:${token}`, { event: 'order.changed', orderId, token });

    return ok({ order });
  });
}

export function getOrderByToken(token) {
  const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
  if (!o) return fail('NOT_FOUND', 'Order not found.');

  const order = formatOrder(o);

  if (o.payment_method === 'transfer' && o.payment_status !== 'paid' && !isClosed({ status: o.status })) {
    const bank = db.prepare('SELECT bank_name as bankName, account_name as accountName, account_number as accountNumber FROM tenant_bank WHERE tenant_id = ?').get(o.tenant_id);
    if (bank && bank.accountNumber) {
      order.payTo = bank;
    }
  }

  return ok({ order });
}

export function getOrdersByTokens(tokens) {
  if (!Array.isArray(tokens) || tokens.length === 0) return ok({ orders: [] });
  const safeTokens = tokens.slice(0, 20).map((t) => String(t));
  const placeholders = safeTokens.map(() => '?').join(',');
  const rows = db.prepare(`SELECT * FROM orders WHERE token IN (${placeholders}) ORDER BY created_at DESC LIMIT 20`).all(...safeTokens);
  return ok({ orders: formatOrdersBatch(rows) });
}

export function lookupOrder({ tenantId, code, last4, clientIp = 'global' }) {
  const rl = hitRateLimit('lookup', `${tenantId}:${clientIp}`, 10, 10 * 60 * 1000);
  if (rl.limited) return fail('RATE_LIMITED', 'Too many lookups. Please wait a few minutes.');

  const digits = String(last4 ?? '').replace(/\D/g, '');
  if (digits.length !== 4) {
    return fail('NOT_FOUND', 'Order not found. Check the code and last 4 phone digits.');
  }
  const cleanCode = String(code ?? '').trim().toUpperCase();
  const o = db.prepare('SELECT token, customer_phone FROM orders WHERE tenant_id = ? AND upper(id) = ?').get(tenantId, cleanCode);
  if (!o || !phoneDigits(o.customer_phone).endsWith(digits)) {
    return fail('NOT_FOUND', 'Order not found. Check the code and last 4 phone digits.');
  }
  return ok({ token: o.token });
}

export function cancelByCustomer(token) {
  return withTransaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
    if (!o) return fail('NOT_FOUND', 'Order not found.');
    if (o.status !== 'placed') {
      return fail('CONFLICT', 'The restaurant has already begun preparing this order and it can no longer be cancelled online.');
    }

    const now = Date.now();
    const res = db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = 'placed'").run(o.id);
    if (!res.changes) {
      return fail('CONFLICT', 'The restaurant has already begun preparing this order and it can no longer be cancelled online.');
    }
    db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', 'cancelled', 'Cancelled by customer', 'customer', ?)
    `).run(o.id, now);

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    realtime.publish(`order:${token}`, { event: 'order.changed', orderId: o.id, token });
    return ok();
  });
}

export function markTransferSent({ token, note }) {
  return withTransaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
    if (!o) return fail('NOT_FOUND', 'Order not found.');
    if (o.payment_method !== 'transfer' || o.payment_status !== 'unpaid' || isClosed({ status: o.status })) {
      return fail('CONFLICT', 'Payment is already resolved or order is closed.');
    }

    const now = Date.now();
    const paymentNote = note ? String(note).slice(0, 120) : o.payment_note;
    const res = db.prepare("UPDATE orders SET payment_status = 'awaiting_confirmation', payment_note = ? WHERE id = ? AND payment_status = 'unpaid'").run(paymentNote, o.id);
    if (!res.changes) {
      return fail('CONFLICT', 'Payment is already resolved.');
    }
    db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'event', ?, 'Customer says the transfer was sent', 'customer', ?)
    `).run(o.id, o.status, now);

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    realtime.publish(`order:${token}`, { event: 'order.changed', orderId: o.id, token });
    return ok();
  });
}

export function listOrders(actor, { tenantId, limit = 200, before } = {}) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 200));
  const rows = before
    ? db.prepare('SELECT * FROM orders WHERE tenant_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?').all(tenantId, Number(before), safeLimit)
    : db.prepare('SELECT * FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?').all(tenantId, safeLimit);

  return ok({ orders: formatOrdersBatch(rows) });
}

export function transition(actor, { orderId, action, ctx = {} }) {
  return withTransaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!o) return fail('NOT_FOUND', 'Order not found.');

    const denied = authorize(actor, o.tenant_id, ['owner', 'manager', 'kitchen', 'platform_admin']);
    if (denied) return denied;

    const canonicalAction = action === 'collected' ? 'collect' : action === 'delivered' ? 'deliver' : action;
    const effectiveRole = isPlatformActor(actor) ? 'platform_admin' : actor.role;

    const verdict = checkAction(effectiveRole, canonicalAction, { status: o.status, orderType: o.order_type });
    if (!verdict.ok) {
      const code = verdict.error === 'You are not allowed to do that.' ? 'FORBIDDEN' : 'CONFLICT';
      return fail(code, verdict.error);
    }

    const now = Date.now();
    const nextStatus = verdict.rule.to;
    let eventNote = verdict.rule.note || '';

    if (canonicalAction === 'accept') {
      eventNote = `Accepted by ${actor.name}`;
    } else if (canonicalAction === 'decline') {
      const reason = String(ctx.reason || 'Restaurant busy').trim().slice(0, 120);
      eventNote = `Declined: ${reason}`;
    } else if (canonicalAction === 'ready') {
      eventNote = `Marked ready by ${actor.name}`;
    } else if (canonicalAction === 'quick_pack') {
      eventNote = `Packed directly (ready-to-serve) by ${actor.name}`;
    } else if (canonicalAction === 'dispatch') {
      let riderId = ctx.riderId;
      let riderName = ctx.riderName;
      let riderPhone = ctx.riderPhone;

      if (riderId && riderId !== 'external') {
        const rider = db.prepare('SELECT * FROM riders WHERE id = ? AND tenant_id = ? AND active = 1').get(riderId, o.tenant_id);
        if (!rider) return fail('VALIDATION', 'Please pick an active rider.');
        riderName = rider.name;
        riderPhone = rider.phone;
      } else {
        riderId = 'external';
        riderName = String(riderName || 'Dispatch Rider').trim().slice(0, 80);
        riderPhone = String(riderPhone || '').trim().slice(0, 30);
      }

      const deliveryToken = randomUUID();
      const deliveryOtp = String(randomInt(1000, 10000));
      db.prepare('UPDATE orders SET delivery_otp = ? WHERE id = ?').run(deliveryOtp, o.id);
      db.prepare(`
        INSERT INTO deliveries (order_id, token, rider_id, rider_name, rider_phone, status)
        VALUES (?, ?, ?, ?, ?, 'dispatched')
        ON CONFLICT(order_id) DO UPDATE SET token = excluded.token, rider_id = excluded.rider_id, rider_name = excluded.rider_name, rider_phone = excluded.rider_phone, status = 'dispatched', flag = null
      `).run(o.id, deliveryToken, riderId, riderName, riderPhone);
      eventNote = `Dispatched with ${riderName}`;
    } else if (canonicalAction === 'collect') {
      eventNote = `Collected by customer (${actor.name})`;
      if (o.payment_method === 'cash') {
        db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
      }
    } else if (canonicalAction === 'deliver') {
      eventNote = `Delivered to customer (${actor.name})`;
      if (o.payment_method === 'cash') {
        db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
      }
      db.prepare("UPDATE deliveries SET status = 'delivered' WHERE order_id = ?").run(o.id);
    } else if (canonicalAction === 'cancel') {
      const reason = String(ctx.reason || 'Cancelled by restaurant').trim().slice(0, 120);
      eventNote = `Cancelled by restaurant: ${reason}`;
    }

    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(nextStatus, o.id);
    db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', ?, ?, ?, ?)
    `).run(o.id, nextStatus, eventNote, actor.name, now);

    const delivery = db.prepare('SELECT token FROM deliveries WHERE order_id = ?').get(o.id);

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
    if (delivery) {
      realtime.publish(`delivery:${delivery.token}`, { event: 'delivery.changed', orderId: o.id, token: delivery.token });
    }

    return ok();
  });
}

export function resolveTransfer(actor, { orderId, received }) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o) return fail('NOT_FOUND', 'Order not found.');

  const denied = authorize(actor, o.tenant_id, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const now = Date.now();
  if (received) {
    db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
    db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'event', ?, ?, ?, ?)
    `).run(o.id, o.status, `Payment confirmed by ${actor.name}`, actor.name, now);
  } else {
    db.prepare("UPDATE orders SET payment_status = 'unpaid', payment_note = 'Transfer not found in the restaurant account. Please check and try again.' WHERE id = ?").run(o.id);
    db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'event', ?, 'Transfer not found in the restaurant account', ?, ?)
    `).run(o.id, o.status, actor.name, now);
  }

  realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
  realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
  return ok();
}

export async function initializePayment({ orderToken, callbackUrl, channel = 'card' }) {
  const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(orderToken);
  if (!o) return fail('NOT_FOUND', 'Order not found.');
  if (o.payment_status === 'paid') return fail('CONFLICT', 'Order is already paid.');
  if (isClosed({ status: o.status })) return fail('CONFLICT', 'Order is already closed.');

  const t = db.prepare('SELECT id, code, name, paystack_secret_key FROM tenants WHERE id = ?').get(o.tenant_id);
  const secretKey = t?.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    return fail('PAYMENT_UNAVAILABLE', 'Online payment is not enabled for this restaurant.');
  }

  const ref = `ord-${o.id}-${randomBytes(4).toString('hex')}`;
  const cleanPhone = phoneDigits(o.customer_phone) || 'customer';
  const metadata = {
    orderToken: o.token,
    orderId: o.id,
    tenantCode: t.code,
  };

  if (channel === 'bank_transfer') {
    const res = await createPaystackBankTransferCharge({
      email: `${cleanPhone}@orders.rorder.shop`,
      amountKobo: Math.round(Number(o.total) * 100),
      reference: ref,
      metadata,
      secretKey,
    });
    if (!res.ok) {
      return fail('PAYMENT_ERROR', res.error || 'Could not generate Paystack transfer account.');
    }
    return ok({
      mode: 'bank_transfer',
      reference: res.reference,
      accountNumber: res.accountNumber,
      accountName: res.accountName,
      bankName: res.bankName,
      expiresAt: res.expiresAt,
      amount: res.amount,
    });
  }

  const res = await initializePaystackPayment({
    email: `${cleanPhone}@orders.rorder.shop`,
    amountKobo: Math.round(Number(o.total) * 100),
    reference: ref,
    callbackUrl: callbackUrl || undefined,
    metadata,
    secretKey,
  });

  if (!res.ok) {
    return fail('PAYMENT_ERROR', res.error || 'Could not initialize Paystack checkout.');
  }
  return ok({ authorizationUrl: res.authorizationUrl, reference: res.reference });
}

export async function verifyPayment({ orderToken, reference }) {
  const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(orderToken);
  if (!o) return fail('NOT_FOUND', 'Order not found.');
  if (o.payment_status === 'paid') return ok({ paid: true });

  const t = db.prepare('SELECT paystack_secret_key FROM tenants WHERE id = ?').get(o.tenant_id);
  const secretKey = t?.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    return fail('PAYMENT_UNAVAILABLE', 'Paystack verification is not configured.');
  }

  const verification = await verifyPaystackTransaction(reference, secretKey);
  if (!verification.ok) {
    return fail('PAYMENT_FAILED', verification.error || 'Payment verification failed.');
  }

  const expectedKobo = Math.round(Number(o.total) * 100);
  if (verification.currency !== 'NGN' || verification.amountKobo < expectedKobo) {
    return fail('PAYMENT_MISMATCH', 'Verified amount does not match order total.');
  }

  withTransaction(() => {
    const res = db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ? AND payment_status != 'paid'").run(o.id);
    if (res.changes) {
      db.prepare("INSERT INTO order_events (order_id, kind, status, note, by, at) VALUES (?, 'event', ?, 'Card payment verified via Paystack', 'paystack', ?)")
        .run(o.id, o.status, Date.now());
    }
  });

  realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
  realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
  return ok({ paid: true });
}

export function expireStaleOrders() {
  const now = Date.now();
  const placed = db.prepare("SELECT o.*, t.accept_window_min FROM orders o JOIN tenants t ON o.tenant_id = t.id WHERE o.status = 'placed'").all();

  for (const o of placed) {
    const expiresAt = o.created_at + o.accept_window_min * 60000;
    if (now >= expiresAt) {
      const updated = db.prepare("UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'placed'").run(o.id);
      if (!updated.changes) continue;
      db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'status', 'expired', 'Order expired after no response', 'system', ?)
      `).run(o.id, now);

      realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
      realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
    }
  }

  return ok();
}

// ── Rider ─────────────────────────────────────────────────────────────────────

export function getRiderJob(token) {
  const d = db.prepare('SELECT * FROM deliveries WHERE token = ?').get(token);
  if (!d) return fail('NOT_FOUND', 'Delivery link not valid.');

  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(d.order_id);
  const t = db.prepare('SELECT name, city, brand_color as brandColor, phone, logo, require_delivery_otp as requireDeliveryOtp FROM tenants WHERE id = ?').get(o.tenant_id);
  const itemCount = db.prepare('SELECT SUM(qty) as count FROM order_items WHERE order_id = ?').get(o.id).count || 0;

  const collectCash = (o.payment_method === 'cash' && o.payment_status === 'unpaid') ? o.total : 0;

  return ok({
    job: {
      orderId: o.id,
      riderName: d.rider_name,
      status: o.status,
      deliveryStatus: d.status,
      flag: d.flag,
      address: o.address,
      landmark: o.landmark,
      note: o.note,
      customerName: o.customer_name,
      customerPhone: o.customer_phone,
      collectCash,
      itemCount,
      restaurant: { name: t.name, city: t.city, brandColor: t.brandColor, phone: t.phone, logo: t.logo },
      deliveryMode: o.delivery_mode || 'zones',
      orderTotal: o.total,
      paymentMethod: o.payment_method,
      paymentStatus: o.payment_status,
      requireDeliveryOtp: Boolean(t?.requireDeliveryOtp),
    },
  });
}

export function riderAction({ token, action, deliveryOtp }) {
  if (!['picked_up', 'delivered', 'unreachable'].includes(action)) {
    return fail('VALIDATION', 'Invalid rider action.');
  }

  return withTransaction(() => {
    const d = db.prepare('SELECT * FROM deliveries WHERE token = ?').get(token);
    if (!d) return fail('NOT_FOUND', 'Delivery not valid.');

    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(d.order_id);
    if (!o || o.status !== 'out_for_delivery') {
      return fail('CONFLICT', 'This delivery is already closed.');
    }

    const now = Date.now();
    if (action === 'picked_up') {
      db.prepare("UPDATE deliveries SET status = 'picked_up' WHERE token = ?").run(token);
      db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'event', ?, 'Rider picked up the order', ?, ?)
      `).run(o.id, o.status, d.rider_name, now);
    } else if (action === 'delivered') {
      const tenant = db.prepare('SELECT require_delivery_otp FROM tenants WHERE id = ?').get(o.tenant_id);
      if (tenant?.require_delivery_otp && o.delivery_otp) {
        if (String(deliveryOtp ?? '').trim() !== String(o.delivery_otp)) {
          return fail('INVALID_PIN', 'Ask the customer for the 4-digit delivery PIN shown on their order tracker.', 'deliveryOtp');
        }
      }
      db.prepare("UPDATE orders SET status = 'delivered' WHERE id = ? AND status = 'out_for_delivery'").run(o.id);
      db.prepare("UPDATE deliveries SET status = 'delivered' WHERE token = ?").run(token);
      if (o.payment_method === 'cash') {
        db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
      }
      db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'status', 'delivered', 'Delivered to customer', ?, ?)
      `).run(o.id, d.rider_name, now);
    } else if (action === 'unreachable') {
      db.prepare("UPDATE deliveries SET flag = 'unreachable' WHERE token = ?").run(token);
      db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'event', ?, 'Rider could not reach customer', ?, ?)
      `).run(o.id, o.status, d.rider_name, now);
    }

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
    realtime.publish(`delivery:${token}`, { event: 'delivery.changed', orderId: o.id, token });
    return ok();
  });
}

function formatOrdersBatch(orders) {
  if (!orders || orders.length === 0) return [];
  const ids = orders.map((o) => o.id);
  const placeholders = ids.map(() => '?').join(',');

  const allItems = db.prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`).all(...ids);
  const allEvents = db.prepare(`SELECT * FROM order_events WHERE order_id IN (${placeholders}) ORDER BY at ASC, id ASC`).all(...ids);
  const allDeliveries = db.prepare(`SELECT * FROM deliveries WHERE order_id IN (${placeholders})`).all(...ids);

  const itemsByOrder = new Map();
  for (const i of allItems) {
    const list = itemsByOrder.get(i.order_id) || [];
    list.push({
      itemId: i.item_id,
      name: i.name,
      qty: i.qty,
      unitPrice: i.unit_price,
      modifiers: JSON.parse(i.modifiers || '[]'),
      note: i.note,
    });
    itemsByOrder.set(i.order_id, list);
  }

  const eventsByOrder = new Map();
  for (const e of allEvents) {
    const list = eventsByOrder.get(e.order_id) || [];
    list.push({
      kind: e.kind,
      status: e.status,
      note: e.note,
      by: e.by,
      at: e.at,
    });
    eventsByOrder.set(e.order_id, list);
  }

  const deliveryByOrder = new Map();
  for (const d of allDeliveries) {
    deliveryByOrder.set(d.order_id, {
      token: d.token,
      riderId: d.rider_id,
      riderName: d.rider_name,
      riderPhone: d.rider_phone,
      status: d.status,
      flag: d.flag,
    });
  }

  return orders.map((o) => ({
    id: o.id,
    tenantId: o.tenant_id,
    token: o.token,
    status: o.status,
    orderType: o.order_type,
    deliveryMode: o.delivery_mode || 'zones',
    customer: { name: o.customer_name, phone: o.customer_phone },
    address: o.address,
    landmark: o.landmark,
    zone: o.zone_id ? { id: o.zone_id, name: o.zone_name } : null,
    payment: {
      method: o.payment_method,
      status: o.payment_status,
      note: o.payment_note || undefined,
    },
    paymentNote: o.payment_note || undefined,
    etaMinutes: o.eta_minutes,
    subtotal: o.subtotal,
    vat: o.vat,
    deliveryFee: o.delivery_fee,
    total: o.total,
    note: o.note,
    deliveryOtp: o.status === 'out_for_delivery' ? (o.delivery_otp || null) : null,
    createdAt: o.created_at,
    items: itemsByOrder.get(o.id) || [],
    history: eventsByOrder.get(o.id) || [],
    delivery: deliveryByOrder.get(o.id) || null,
  }));
}

function formatOrder(o) {
  return formatOrdersBatch(o ? [o] : [])[0];
}

// ── Auth & Team ───────────────────────────────────────────────────────────────

export function login({ email, password, clientIp = 'global' }) {
  const cleanEmail = String(email || '').toLowerCase().trim();
  if (!cleanEmail) return fail('INVALID_CREDENTIALS', 'Email or password not recognised.');

  const rlKey = `${clientIp}:${cleanEmail}`;
  const rl = hitRateLimit('login', rlKey, 5, 10 * 60 * 1000);
  if (rl.limited) {
    return fail('RATE_LIMITED', 'Too many sign-in attempts. Please wait a few minutes and try again.');
  }

  const s = db.prepare('SELECT * FROM staff WHERE lower(email) = ? AND active = 1').get(cleanEmail);
  if (!s || !verifyPassword(password, s.password)) {
    return fail('INVALID_CREDENTIALS', 'Email or password not recognised.');
  }

  clearRateLimit('login', rlKey);

  const token = randomBytes(24).toString('hex');
  const now = Date.now();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000; // 30 days

  db.prepare('INSERT INTO sessions (token, staff_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token, s.id, now, expiresAt
  );

  const t = s.tenant_id ? db.prepare('SELECT slug FROM tenants WHERE id = ?').get(s.tenant_id) : null;

  return ok({
    session: {
      token,
      staffId: s.id,
      name: s.name,
      email: s.email,
      role: s.role,
      tenantId: s.tenant_id,
      tenantSlug: t?.slug || null,
    },
  });
}

export function logout(actor, token) {
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  return ok();
}

export function getSession(actor) {
  if (!actor) return ok({ session: null });
  return ok({ session: actor });
}

export function listTeam(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  const rows = db.prepare('SELECT id, name, email, role, active, created_at as createdAt FROM staff WHERE tenant_id = ?').all(tenantId);
  const staff = rows.map((r) => ({ ...r, active: !!r.active }));
  return ok({ team: staff, staff });
}

export function inviteStaff(actor, { tenantId, name, email, role, password }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  if (!isTenantStr(name, 2, 80)) return fail('VALIDATION', 'Enter the person’s name.', 'name');
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    return fail('VALIDATION', 'Enter a valid email address.', 'email');
  }
  if (!STAFF_ASSIGNABLE_ROLES.includes(role)) {
    return fail('VALIDATION', 'Choose a valid restaurant role.', 'role');
  }

  const exists = db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(cleanEmail);
  if (exists) return fail('CONFLICT', 'An account with this email already exists.', 'email');

  const id = `s-${randomBytes(4).toString('hex')}`;
  const rawPassword = password || `pass-${randomBytes(6).toString('hex')}`;
  const hashedPassword = hashPassword(rawPassword);
  db.prepare(`
    INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `).run(id, tenantId, name.trim(), cleanEmail, hashedPassword, role, Date.now());

  return ok({ member: { id, name: name.trim(), email: cleanEmail, role, active: true }, tempPassword: rawPassword });
}

export function setStaffRole(actor, { staffId, role }) {
  const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target || target.tenant_id == null) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (!STAFF_ASSIGNABLE_ROLES.includes(role)) return fail('VALIDATION', 'Invalid role.');
  if (target.id === actor.id) return fail('CONFLICT', 'You cannot change your own role.');
  if (target.role === 'owner' && role !== 'owner') {
    const ownerCount = db.prepare("SELECT count(*) as c FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1").get(target.tenant_id).c;
    if (ownerCount <= 1) return fail('CONFLICT', 'A restaurant needs at least one owner.');
  }
  db.prepare('UPDATE staff SET role = ? WHERE id = ? AND tenant_id = ?').run(role, staffId, target.tenant_id);
  return ok();
}

export function setStaffActive(actor, { staffId, active }) {
  const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target || target.tenant_id == null) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (target.id === actor.id) return fail('CONFLICT', 'You cannot deactivate your own account.');
  if (!active && target.role === 'owner') {
    const ownerCount = db.prepare("SELECT count(*) as c FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1").get(target.tenant_id).c;
    if (ownerCount <= 1) return fail('CONFLICT', 'A restaurant needs at least one active owner.');
  }
  withTransaction(() => {
    db.prepare('UPDATE staff SET active = ? WHERE id = ? AND tenant_id = ?').run(active ? 1 : 0, staffId, target.tenant_id);
    if (!active) {
      db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
    }
  });
  return ok();
}

export function resetStaffPassword(actor, { staffId }) {
  const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target || target.tenant_id == null) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  const tempPassword = `pass-${randomBytes(6).toString('hex')}`;
  withTransaction(() => {
    db.prepare('UPDATE staff SET password = ? WHERE id = ? AND tenant_id = ?').run(hashPassword(tempPassword), staffId, target.tenant_id);
    db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
  });
  return ok({ tempPassword });
}

export function updateStaff(actor, { staffId, patch }) {
  const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!s || s.tenant_id == null) return fail('NOT_FOUND', 'Staff member not found.');

  const denied = authorize(actor, s.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (!patch || typeof patch !== 'object') return fail('VALIDATION', 'Invalid update.');

  if ('role' in patch) {
    const res = setStaffRole(actor, { staffId, role: patch.role });
    if (!res.ok) return res;
  }
  if ('active' in patch) {
    const res = setStaffActive(actor, { staffId, active: patch.active });
    if (!res.ok) return res;
  }

  return ok();
}

export function deleteStaff(actor, { staffId }) {
  const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!s || s.tenant_id == null) return fail('NOT_FOUND', 'Staff member not found.');

  const denied = authorize(actor, s.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (s.id === actor.id) return fail('CONFLICT', 'You cannot delete your own account.');
  if (s.role === 'owner' && s.active) {
    const ownerCount = db.prepare("SELECT count(*) as c FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1").get(s.tenant_id).c;
    if (ownerCount <= 1) return fail('CONFLICT', 'A restaurant needs at least one active owner.');
  }

  withTransaction(() => {
    db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
    db.prepare('DELETE FROM staff WHERE id = ? AND tenant_id = ?').run(staffId, s.tenant_id);
  });
  return ok();
}

// ── Riders Management ─────────────────────────────────────────────────────────

export function listRiders(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const rows = db.prepare('SELECT id, name, phone, active FROM riders WHERE tenant_id = ?').all(tenantId);
  return ok({ riders: rows.map((r) => ({ ...r, active: !!r.active })) });
}

export function saveRider(actor, { tenantId, rider }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!rider || !isTenantStr(rider.name, 2, 60)) return fail('VALIDATION', 'Enter the rider’s name.', 'name');
  if (!PHONE_PATTERN.test(String(rider.phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');

  const id = rider.id || `r-${randomBytes(4).toString('hex')}`;
  if (rider.id) {
    const existing = db.prepare('SELECT id, tenant_id FROM riders WHERE id = ?').get(id);
    if (existing && existing.tenant_id !== tenantId) {
      return fail('NOT_FOUND', 'Rider not found.');
    }
    if (existing) {
      db.prepare('UPDATE riders SET name = ?, phone = ?, active = ? WHERE id = ? AND tenant_id = ?')
        .run(rider.name.trim(), rider.phone.trim(), rider.active !== false ? 1 : 0, id, tenantId);
      return ok();
    }
  }

  db.prepare('INSERT INTO riders (id, tenant_id, name, phone, active) VALUES (?, ?, ?, ?, ?)')
    .run(id, tenantId, rider.name.trim(), rider.phone.trim(), rider.active !== false ? 1 : 0);

  return ok();
}

export function deleteRider(actor, { tenantId, riderId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  db.prepare('DELETE FROM riders WHERE id = ? AND tenant_id = ?').run(riderId, tenantId);
  return ok();
}

export function addRider(actor, { tenantId, name, phone }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!isTenantStr(name, 2, 60)) return fail('VALIDATION', 'Enter the rider’s name.', 'name');
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');

  const existing = db.prepare('SELECT phone FROM riders WHERE tenant_id = ?').all(tenantId);
  if (existing.some((r) => samePhone(r.phone, phone))) {
    return fail('CONFLICT', 'A rider with that phone number already exists.', 'phone');
  }

  const riderId = 'r-' + randomBytes(4).toString('hex');
  db.prepare('INSERT INTO riders (id, tenant_id, name, phone, active) VALUES (?, ?, ?, ?, 1)')
    .run(riderId, tenantId, name.trim(), phone.trim());

  const rider = { id: riderId, name: name.trim(), phone: phone.trim(), active: true };
  return ok({ rider });
}

export function setRiderActive(actor, { riderId, active }) {
  const r = db.prepare('SELECT tenant_id FROM riders WHERE id = ?').get(riderId);
  if (!r) return fail('NOT_FOUND', 'Rider not found.');
  const denied = authorize(actor, r.tenant_id, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  db.prepare('UPDATE riders SET active = ? WHERE id = ?').run(active ? 1 : 0, riderId);
  return ok();
}

// ── Reports ───────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
const WAT_MS = 60 * 60 * 1000;

export function getReport(actor, { tenantId, from, to, days = 7 }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const resolvedTo = /^\d{4}-\d\d-\d\d$/.test(to ?? '') ? to : todayISO();
  const safeDays = Math.min(366, Math.max(1, Number(days) || 7));
  const resolvedFrom = /^\d{4}-\d\d-\d\d$/.test(from ?? '') ? from : addDays(resolvedTo, -(safeDays - 1));

  const start = Date.parse(`${resolvedFrom}T00:00:00+01:00`);
  const end = Date.parse(`${resolvedTo}T00:00:00+01:00`) + DAY_MS;
  if (!(end > start)) return fail('VALIDATION', 'The end date must be on or after the start date.');
  if ((end - start) / DAY_MS > 366) return fail('VALIDATION', 'Choose a range of one year or less.');

  const orders = db.prepare(`
    SELECT * FROM orders
    WHERE tenant_id = ? AND created_at >= ? AND created_at < ?
  `).all(tenantId, start, end);

  const done = orders.filter((o) => o.status === 'delivered' || o.status === 'collected');

  const byDayMap = new Map();
  for (let t = start; t < end; t += DAY_MS) {
    byDayMap.set(new Date(t + WAT_MS).toISOString().slice(0, 10), { orders: 0, sales: 0 });
  }
  const byDaySalesObj = {};
  for (const o of orders) {
    const dayStr = new Date(o.created_at + WAT_MS).toISOString().slice(0, 10);
    const bucket = byDayMap.get(dayStr);
    if (!bucket) continue;
    bucket.orders += 1;
    if (o.status === 'delivered' || o.status === 'collected') {
      bucket.sales += o.total;
      byDaySalesObj[dayStr] = (byDaySalesObj[dayStr] || 0) + o.total;
    }
  }

  const itemsRanked = db.prepare(`
    SELECT oi.name, SUM(oi.qty) as qty, SUM(oi.qty * oi.unit_price) as revenue
    FROM order_items oi
    JOIN orders o ON oi.order_id = o.id
    WHERE o.tenant_id = ? AND o.created_at >= ? AND o.created_at < ? AND o.status IN ('delivered', 'collected')
    GROUP BY oi.name
    ORDER BY qty DESC, revenue DESC
    LIMIT 10
  `).all(tenantId, start, end).map((row) => ({
    name: row.name,
    qty: row.qty,
    count: row.qty,
    revenue: row.revenue,
  }));

  const payments = { cash: { count: 0, sales: 0 }, transfer: { count: 0, sales: 0 }, card: { count: 0, sales: 0 } };
  for (const o of done) {
    const m = payments[o.payment_method] ? o.payment_method : 'cash';
    payments[m].count += 1;
    payments[m].sales += o.total;
  }

  const hours = new Array(24).fill(0);
  for (const o of orders) {
    hours[Math.floor(((o.created_at + WAT_MS) % DAY_MS) / 3600000)] += 1;
  }

  let acceptSum = 0;
  let acceptCount = 0;
  if (orders.length > 0) {
    const orderIds = orders.map((o) => o.id);
    const placeholders = orderIds.map(() => '?').join(',');
    const prepEvents = db.prepare(`
      SELECT order_id, MIN(at) as at FROM order_events
      WHERE order_id IN (${placeholders}) AND kind = 'status' AND status = 'preparing'
      GROUP BY order_id
    `).all(...orderIds);
    const createdByOrder = new Map(orders.map((o) => [o.id, o.created_at]));
    for (const ev of prepEvents) {
      const created = createdByOrder.get(ev.order_id);
      if (created != null && ev.at >= created) {
        acceptSum += (ev.at - created) / 1000;
        acceptCount += 1;
      }
    }
  }

  const sales = done.reduce((s, o) => s + o.total, 0);
  const byDay = [...byDayMap.entries()].map(([date, v]) => ({ date, ...v }));
  const busiestHours = hours.map((count, hour) => ({ hour, count }));
  const totals = {
    orders: orders.length,
    completed: done.length,
    cancelled: orders.filter((o) => o.status === 'cancelled').length,
    expired: orders.filter((o) => o.status === 'expired').length,
    sales,
    averageOrder: done.length ? Math.round(sales / done.length) : 0,
    delivery: done.filter((o) => o.order_type === 'delivery').length,
    pickup: done.filter((o) => o.order_type === 'pickup').length,
    averageAcceptSeconds: acceptCount > 0 ? Math.round(acceptSum / acceptCount) : null,
  };

  return ok({
    range: { from: resolvedFrom, to: resolvedTo },
    totals,
    byDay,
    topItems: itemsRanked,
    payments,
    busiestHours,
    // Compatibility field for server tests
    report: {
      totalSales: sales,
      orderCount: done.length,
      byDay: byDaySalesObj,
      topItems: itemsRanked,
    },
  });
}

// ── Platform Admin ────────────────────────────────────────────────────────────

function isSuperAdminRole(role) {
  return role === 'super_admin' || role === 'platform_admin';
}
function canBillRole(role) {
  return isSuperAdminRole(role) || role === 'operations_onboarding';
}

export function listTenantStats(actor) {
  if (!isPlatformActor(actor)) return fail('FORBIDDEN', 'Platform staff only.');

  const cutoff30d = Date.now() - 30 * 86400000;
  const tenants = db.prepare('SELECT * FROM tenants ORDER BY created_at DESC').all();
  const kycRows = db.prepare('SELECT tenant_id, status, nin_masked, owner_name, created_at FROM tenant_kyc').all();
  const kycByTenant = new Map(kycRows.map((k) => [k.tenant_id, k]));

  const orderAgg = db.prepare(`
    SELECT tenant_id,
           COUNT(*) as totalOrders,
           SUM(CASE WHEN status NOT IN ('delivered', 'collected', 'cancelled', 'expired') THEN 1 ELSE 0 END) as liveOrders,
           SUM(CASE WHEN status IN ('delivered', 'collected') AND created_at >= ? THEN total ELSE 0 END) as sales30d,
           MAX(created_at) as lastOrderAt
    FROM orders
    GROUP BY tenant_id
  `).all(cutoff30d);
  const orderStatsByTenant = new Map(orderAgg.map((r) => [r.tenant_id, r]));

  const itemAgg = db.prepare('SELECT tenant_id, COUNT(*) as count FROM items GROUP BY tenant_id').all();
  const itemsByTenant = new Map(itemAgg.map((r) => [r.tenant_id, r.count]));

  const staffAgg = db.prepare('SELECT tenant_id, COUNT(*) as count FROM staff WHERE tenant_id IS NOT NULL GROUP BY tenant_id').all();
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

export function listLeads(actor) {
  if (!isPlatformActor(actor)) return fail('FORBIDDEN', 'Platform staff only.');
  const leads = db.prepare('SELECT * FROM leads ORDER BY created_at DESC').all();
  return ok({ leads });
}

export function submitLead({ name, restaurant, phone, city }) {
  if (!isTenantStr(name, 2, 80)) return fail('VALIDATION', 'Enter your name.', 'name');
  if (!isTenantStr(restaurant, 2, 80)) return fail('VALIDATION', 'Enter your restaurant’s name.', 'restaurant');
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid WhatsApp number.', 'phone');
  if (!isTenantStr(city, 2, 60)) return fail('VALIDATION', 'Enter your city.', 'city');

  const key = phoneDigits(phone).slice(-10) || phone.trim();
  const rl = hitRateLimit('lead', key, 3, 60 * 60 * 1000);
  if (rl.limited) return ok({ duplicate: true });

  const id = `lead-${randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO leads (id, name, restaurant, phone, city, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'new', ?)
  `).run(id, name.trim(), restaurant.trim(), phone.trim(), city.trim(), Date.now());
  return ok();
}

export function setLeadStatus(actor, { leadId, status }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  if (!['new', 'contacted', 'won', 'lost'].includes(status)) return fail('VALIDATION', 'Invalid lead status.');
  db.prepare('UPDATE leads SET status = ? WHERE id = ?').run(status, leadId);
  return ok();
}

export function setTenantStatus(actor, { tenantId, status }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  if (!['active', 'suspended'].includes(status)) return fail('VALIDATION', 'Invalid status.');
  db.prepare('UPDATE tenants SET status = ? WHERE id = ?').run(status, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export function setTenantPlan(actor, { tenantId, plan, cycle }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  const cleanPlan = normalizePlanId(plan);
  if (!cleanPlan) return fail('VALIDATION', 'Invalid plan.');
  const durationDays = cycle === 'yearly' ? 365 : cycle === 'half_yearly' ? 180 : 30;
  const renewsAt = new Date(Date.now() + durationDays * 86400000).toISOString();
  db.prepare('UPDATE tenants SET plan = ?, subscription_status = ?, subscription_renews_at = ? WHERE id = ?')
    .run(cleanPlan, 'active', renewsAt, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ renewsAt });
}

export function createTenant(actor, { name, city, phone, ownerName, email, password, plan, cycle, paymentMethod, amountPaid, reference, note }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  if (!isTenantStr(name, 2, 60)) return fail('VALIDATION', 'Enter the restaurant name.', 'name');
  if (!isTenantStr(city, 2, 60)) return fail('VALIDATION', 'Enter the city.', 'city');
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');
  if (!isTenantStr(ownerName, 2, 80)) return fail('VALIDATION', 'Enter owner full name.', 'ownerName');
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) return fail('VALIDATION', 'Enter a valid email.', 'email');
  if (!password || String(password).length < 8) return fail('VALIDATION', 'Password must be at least 8 characters.', 'password');

  const slug = name.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40) || `restaurant-${randomBytes(3).toString('hex')}`;
  const selectedPlan = normalizePlanId(plan) || 'free';
  const selectedCycle = cycle || 'monthly';
  const durationDays = selectedCycle === 'yearly' ? 365 : selectedCycle === 'half_yearly' ? 180 : 30;
  const now = Date.now();
  const renewsAt = new Date(now + durationDays * 86400000).toISOString();

  const created = withTransaction(() => {
    const exists = db.prepare('SELECT id FROM tenants WHERE slug = ?').get(slug);
    if (exists) return fail('CONFLICT', 'A restaurant with a similar name already exists.', 'name');

    const staffExists = db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(cleanEmail);
    if (staffExists) return fail('CONFLICT', 'An account with this email already exists.', 'email');

    const tenantId = `t-${slug}`;
    let code = (name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'RST').padEnd(3, 'X');
    while (db.prepare('SELECT id FROM tenants WHERE code = ?').get(code)) {
      code = `${code.slice(0, 2)}${randomBytes(2).toString('hex').slice(0, 2).toUpperCase()}`;
    }

    db.prepare(`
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

    if (amountPaid && Number(amountPaid) > 0) {
      const invId = `inv-${randomBytes(4).toString('hex')}`;
      db.prepare(`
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

export function listPlatformStaff(actor) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) return fail('FORBIDDEN', 'Superadmin only.');
  const staff = db.prepare('SELECT id, name, email, role, active, created_at FROM staff WHERE tenant_id IS NULL ORDER BY created_at DESC').all();
  return ok({ staff });
}

export function createPlatformStaff(actor, { name, email, password, role }) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) return fail('FORBIDDEN', 'Superadmin only.');
  if (!name || name.trim().length < 2) return fail('VALIDATION', 'Enter full name.', 'name');
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail.includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'email');
  if (!password || password.length < 8) return fail('VALIDATION', 'Password must be at least 8 characters.', 'password');
  if (!PLATFORM_ROLES.includes(role)) return fail('VALIDATION', 'Invalid internal role.', 'role');

  const exists = db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(cleanEmail);
  if (exists) return fail('CONFLICT', 'An account with this email already exists.', 'email');

  const id = `s-plat-${randomBytes(4).toString('hex')}`;
  const now = Date.now();
  db.prepare(`
    INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
    VALUES (?, NULL, ?, ?, ?, ?, 1, ?)
  `).run(id, name.trim(), cleanEmail, hashPassword(password), role, now);

  return ok({ staff: { id, name: name.trim(), email: cleanEmail, role } });
}

export function deletePlatformStaff(actor, { staffId }) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) return fail('FORBIDDEN', 'Superadmin only.');
  if (actor.id === staffId) return fail('FORBIDDEN', 'You cannot delete your own administrative account.');

  withTransaction(() => {
    db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
    db.prepare('DELETE FROM staff WHERE id = ? AND tenant_id IS NULL').run(staffId);
  });
  return ok();
}

// ── Global Order Lookup (All Platform Staff) ──────────────────────────────────

export function lookupGlobalOrder(actor, { query }) {
  if (!isPlatformActor(actor)) return fail('FORBIDDEN', 'Platform staff only.');
  const q = String(query || '').trim();
  if (!q) return ok({ orders: [] });

  const digits = q.replace(/\D/g, '');
  const digitsPattern = digits.length >= 6 ? `%${digits.slice(-8)}%` : null;

  const orders = db.prepare(`
    SELECT o.*, t.name as tenant_name, t.slug as tenant_slug, t.phone as tenant_phone, t.whatsapp as tenant_whatsapp
    FROM orders o
    JOIN tenants t ON o.tenant_id = t.id
    WHERE o.id LIKE ? OR o.token LIKE ? OR o.customer_phone LIKE ? OR o.customer_name LIKE ?
       OR (? IS NOT NULL AND REPLACE(REPLACE(REPLACE(REPLACE(o.customer_phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?)
    ORDER BY o.created_at DESC
    LIMIT 20
  `).all(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, digitsPattern, digitsPattern || '%');

  const itemsByOrder = new Map();
  if (orders.length > 0) {
    const ids = orders.map((o) => o.id);
    const placeholders = ids.map(() => '?').join(',');
    const allItems = db.prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`).all(...ids);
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

export function recordManualSubscription(actor, { tenantId, plan, cycle, amount, reference, paymentMethod, note }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');

  const tenant = db.prepare('SELECT id, name FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) return fail('NOT_FOUND', 'Tenant restaurant not found.');

  const cleanPlan = normalizePlanId(plan) || 'growth';
  const durationDays = cycle === 'yearly' ? 365 : cycle === 'half_yearly' ? 180 : 30;
  const now = Date.now();
  const renewsAt = new Date(now + durationDays * 86400000).toISOString();
  const invId = `inv-${randomBytes(4).toString('hex')}`;

  withTransaction(() => {
    db.prepare(`
      UPDATE tenants
      SET plan = ?, subscription_status = 'active', subscription_renews_at = ?
      WHERE id = ?
    `).run(cleanPlan, renewsAt, tenantId);

    db.prepare(`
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

export function listTenantInvoices(actor, { tenantId }) {
  if (!isPlatformActor(actor) && actor?.tenantId !== tenantId) {
    return fail('FORBIDDEN', 'Access denied.');
  }

  const invoices = tenantId
    ? db.prepare(`
      SELECT i.*, t.name as tenant_name, t.slug as tenant_slug
      FROM tenant_invoices i
      JOIN tenants t ON i.tenant_id = t.id
      WHERE i.tenant_id = ?
      ORDER BY i.created_at DESC
    `).all(tenantId)
    : db.prepare(`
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

function phoneKey(phone) {
  const digits = phoneDigits(phone);
  return digits.length >= 10 ? digits.slice(-10) : String(phone || '').trim();
}

export function isPhoneVerified(tenantId, phone) {
  const key = phoneKey(phone);
  const row = db.prepare('SELECT verified_until FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, key);
  return !!(row && row.verified_until && row.verified_until > Date.now());
}

export function checkPhone({ tenantId, phone }) {
  return ok({ verified: isPhoneVerified(tenantId, phone) });
}

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;

export async function requestOtp({ tenantId, phone }) {
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) {
    return fail('VALIDATION', 'Enter a valid phone number.', 'phone');
  }
  const key = phoneKey(phone);
  const now = Date.now();
  const existing = db.prepare('SELECT * FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, key);

  if (existing && existing.sent_at && now - existing.sent_at < OTP_RESEND_MS) {
    return fail('RATE_LIMITED', 'Please wait a moment before requesting another code.');
  }

  let dailyCount = 1;
  let dailyResetAt = now + DAY_MS;
  if (existing && existing.daily_reset_at && existing.daily_reset_at > now) {
    if ((existing.daily_count || 0) >= 10) {
      return fail('RATE_LIMITED', 'Daily SMS verification limit reached for this number.');
    }
    dailyCount = (existing.daily_count || 0) + 1;
    dailyResetAt = existing.daily_reset_at;
  }

  const code = String(randomInt(100000, 1000000));
  const codeHash = hashToken(code);

  db.prepare(`
    INSERT INTO phone_verifications (tenant_id, phone, code, sent_at, attempts, daily_count, daily_reset_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(tenant_id, phone) DO UPDATE SET
      code = excluded.code,
      sent_at = excluded.sent_at,
      attempts = 0,
      daily_count = excluded.daily_count,
      daily_reset_at = excluded.daily_reset_at
  `).run(tenantId, key, codeHash, now, dailyCount, dailyResetAt);

  const tenant = db.prepare('SELECT name FROM tenants WHERE id = ?').get(tenantId);
  const tenantName = tenant ? tenant.name : 'Restaurant';
  await sendSms({
    to: phone,
    message: `Your ${tenantName} verification code is ${code}. Valid for 10 minutes.`,
  });

  return ok({
    resendInSec: 30,
    ...(process.env.ALLOW_DEMO_OTP === 'true' ? { demoCode: code } : {}),
  });
}

export function verifyOtp({ tenantId, phone, code }) {
  const key = phoneKey(phone);
  const row = db.prepare('SELECT * FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, key);
  const now = Date.now();

  if (!row || !row.code || now - row.sent_at > OTP_TTL_MS) {
    return fail('EXPIRED', 'That code has expired. Request a new one.', 'code');
  }
  if ((row.attempts || 0) >= OTP_MAX_ATTEMPTS) {
    return fail('RATE_LIMITED', 'Too many wrong attempts. Request a new code.', 'code');
  }

  const submittedHash = hashToken(String(code ?? '').trim());
  if (row.code !== submittedHash) {
    db.prepare('UPDATE phone_verifications SET attempts = attempts + 1 WHERE tenant_id = ? AND phone = ?').run(tenantId, key);
    return fail('INVALID_CODE', 'That code is not correct.', 'code');
  }

  const verifiedUntil = now + 30 * 86400000;
  db.prepare("UPDATE phone_verifications SET verified_until = ?, code = '', attempts = 0 WHERE tenant_id = ? AND phone = ?")
    .run(verifiedUntil, tenantId, key);
  return ok({ verified: true });
}

// ── Phase 2: Rider Daily Shift & Cash Reconciliation ────────────────────────

export function getRiderReconciliation(actor, { tenantId, date }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const riders = db.prepare('SELECT id, name, phone, active FROM riders WHERE tenant_id = ? ORDER BY name ASC').all(tenantId);
  const targetIso = /^\d{4}-\d\d-\d\d$/.test(String(date || '')) ? String(date) : todayISO();
  const startOfDay = Date.parse(`${targetIso}T00:00:00+01:00`) || watStartOfDay();
  const endOfDay = startOfDay + 86400000;

  const rows = db.prepare(`
    SELECT d.*, o.id as orderId, o.total, o.payment_method, o.payment_status, o.created_at, o.customer_name
    FROM deliveries d
    JOIN orders o ON d.order_id = o.id
    WHERE o.tenant_id = ? AND o.created_at >= ? AND o.created_at < ?
    ORDER BY o.created_at DESC
  `).all(tenantId, startOfDay, endOfDay);

  const reconciliations = db.prepare(`
    SELECT * FROM rider_reconciliations
    WHERE tenant_id = ? AND remitted_at >= ? AND remitted_at < ?
    ORDER BY remitted_at DESC
  `).all(tenantId, startOfDay, endOfDay);

  const riderSummaries = riders.map((r) => {
    const riderDeliveries = rows.filter((row) => row.rider_id === r.id);
    const delivered = riderDeliveries.filter((d) => d.status === 'delivered');
    const cashDeliveries = delivered.filter((d) => d.payment_method === 'cash');
    const cashCollected = cashDeliveries.reduce((sum, d) => sum + d.total, 0);
    const cashRemitted = cashDeliveries.filter((d) => d.cash_remitted === 1).reduce((sum, d) => sum + d.total, 0);
    const cashPending = cashCollected - cashRemitted;

    return {
      rider: { ...r, active: !!r.active },
      totalDeliveries: delivered.length,
      cashDeliveriesCount: cashDeliveries.length,
      cashCollected,
      cashRemitted,
      cashPending,
      deliveries: riderDeliveries.map((d) => ({
        orderId: d.orderId,
        customerName: d.customer_name,
        total: d.total,
        paymentMethod: d.payment_method,
        paymentStatus: d.payment_status,
        deliveryStatus: d.status,
        cashRemitted: !!d.cash_remitted,
        createdAt: d.created_at,
      })),
    };
  });

  return ok({
    date: startOfDay,
    riders: riderSummaries,
    history: reconciliations.map((rec) => ({
      ...rec,
      orderIds: JSON.parse(rec.order_ids || '[]'),
    })),
  });
}

export function remitRiderCash(actor, { tenantId, riderId, orderIds, note }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const rider = db.prepare('SELECT * FROM riders WHERE id = ? AND tenant_id = ?').get(riderId, tenantId);
  if (!rider) return fail('NOT_FOUND', 'Rider not found.');

  const ids = Array.isArray(orderIds) ? orderIds : [];
  if (ids.length === 0) return fail('VALIDATION', 'No orders selected for remittance.');

  const now = Date.now();
  const totalAmount = withTransaction(() => {
    let sum = 0;
    for (const oid of ids) {
      const o = db.prepare(`
        SELECT o.total FROM orders o
        JOIN deliveries d ON o.id = d.order_id
        WHERE o.id = ? AND o.tenant_id = ? AND d.rider_id = ? AND d.cash_remitted = 0
      `).get(oid, tenantId, riderId);

      if (o) {
        sum += o.total;
        db.prepare(`
          UPDATE deliveries
          SET cash_remitted = 1, cash_remitted_at = ?, cash_remitted_by = ?
          WHERE order_id = ?
        `).run(now, actor.name, oid);
      }
    }

    const recId = 'remit_' + randomBytes(4).toString('hex');
    db.prepare(`
      INSERT INTO rider_reconciliations (id, tenant_id, rider_id, rider_name, amount, order_ids, remitted_at, remitted_by, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(recId, tenantId, rider.id, rider.name, sum, JSON.stringify(ids), now, actor.name, note || null);
    return sum;
  });

  realtime.publish(`tenant:${tenantId}`, { event: 'orders.changed', tenantId });
  return ok({ message: `Successfully remitted ₦${totalAmount.toLocaleString()} from ${rider.name}.`, amount: totalAmount });
}

// ── Billing & Subscriptions ───────────────────────────────────────────────────

export { PLANS };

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
      .run(sessionToken, staffId, now, now + 30 * 86400000);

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

// ── Password Reset ────────────────────────────────────────────────────────────

export async function requestPasswordReset({ email }) {
  if (!email || !String(email).includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'email');
  const cleanEmail = email.trim().toLowerCase();

  const rl = hitRateLimit('pwd_reset', cleanEmail, 5, 60 * 60 * 1000);
  if (rl.limited) {
    return ok({ sent: true });
  }

  const staff = db.prepare('SELECT id, name, email FROM staff WHERE lower(email) = ? AND active = 1').get(cleanEmail);
  if (!staff) {
    return ok({ sent: true });
  }

  const token = randomBytes(24).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = Date.now() + 60 * 60 * 1000;

  withTransaction(() => {
    db.prepare('DELETE FROM password_resets WHERE staff_id = ?').run(staff.id);
    db.prepare('INSERT INTO password_resets (token, staff_id, expires_at) VALUES (?, ?, ?)')
      .run(tokenHash, staff.id, expiresAt);
  });

  const baseUrl = (process.env.APP_BASE_URL || 'https://rorder.shop').replace(/\/+$/, '');
  const resetLink = `${baseUrl}/staff/reset-password?token=${token}`;
  sendPasswordResetEmail({
    to: staff.email,
    name: staff.name,
    resetLink,
  }).catch((err) => console.error('[Password Reset Email Error]', err));

  return ok({ sent: true });
}

export function resetPassword({ token, newPassword }) {
  if (!token) return fail('VALIDATION', 'Reset token is required.');
  if (!newPassword || String(newPassword).length < 8) {
    return fail('VALIDATION', 'Password must be at least 8 characters.', 'newPassword');
  }

  const tokenHash = hashToken(String(token).trim());
  const now = Date.now();

  return withTransaction(() => {
    const reset = db.prepare('SELECT staff_id, expires_at FROM password_resets WHERE token = ?').get(tokenHash);
    if (!reset) return fail('NOT_FOUND', 'This password reset link is invalid or has expired.');
    if (reset.expires_at < now) {
      db.prepare('DELETE FROM password_resets WHERE token = ?').run(tokenHash);
      return fail('EXPIRED', 'This reset link has expired. Request a new one.');
    }

    db.prepare('UPDATE staff SET password = ? WHERE id = ?').run(hashPassword(newPassword), reset.staff_id);
    db.prepare('DELETE FROM password_resets WHERE token = ?').run(tokenHash);
    db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(reset.staff_id);
    return ok({ message: 'Password reset successfully. You can now sign in.' });
  });
}

// ── Diagnostics & Communication ──────────────────────────────────────────────

export async function sendTestEmail(actor, { recipient }) {
  if (!isPlatformActor(actor) || !isSuperAdminRole(actor.role)) {
    return fail('FORBIDDEN', 'Superadmin only.');
  }
  const clean = String(recipient || '').trim().toLowerCase();
  if (!clean.includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'recipient');
  const res = await sendTestEmailService({ to: clean });
  return ok({ ...res });
}

export function listEmailLogs(actor, { limit = 50 } = {}) {
  if (!isPlatformActor(actor)) {
    return fail('FORBIDDEN', 'Platform staff only.');
  }
  const logs = listEmailLogsService(Math.min(200, Math.max(1, Number(limit) || 50)));
  return ok({ logs });
}

export function cleanupExpiredRecords() {
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare('DELETE FROM password_resets WHERE expires_at <= ?').run(now);
  db.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').run(now);
  db.prepare('DELETE FROM idempotency_keys WHERE created_at <= ?').run(now - DAY_MS);
  db.prepare('DELETE FROM phone_verifications WHERE sent_at <= ? AND (verified_until IS NULL OR verified_until <= ?)').run(now - 7 * DAY_MS, now);
  db.prepare('DELETE FROM email_logs WHERE created_at <= ?').run(now - 90 * DAY_MS);

  // NDPA 180-day closed-order PII anonymization (retains aggregated accounting totals)
  const piiCutoff = now - 180 * DAY_MS;
  db.prepare(`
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
