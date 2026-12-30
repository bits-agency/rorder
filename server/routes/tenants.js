import { randomBytes } from 'node:crypto';
import { db, withTransaction } from '../db.js';
import { realtime } from '../realtime.js';
import { verifyOwnerNin } from '../kyc.js';
import { PHONE_PATTERN } from '../../src/utils/pricing.js';
import { validateSchedule } from '../../src/utils/hours.js';
import { isHexColor } from '../../src/utils/color.js';
import { isReservedSlug, isValidTenantSlug } from '../../src/utils/slugs.js';
import { authorize, canBillRole, fail, isPlatformActor, isTenantImg, isTenantInt, isTenantStr, ok } from './utils.js';

export const DEFAULT_WEEKLY_HOURS = {
  sun: { open: '09:00', close: '22:00', closed: false },
  mon: { open: '09:00', close: '22:00', closed: false },
  tue: { open: '09:00', close: '22:00', closed: false },
  wed: { open: '09:00', close: '22:00', closed: false },
  thu: { open: '09:00', close: '22:00', closed: false },
  fri: { open: '09:00', close: '22:00', closed: false },
  sat: { open: '09:00', close: '22:00', closed: false },
};

export async function getTenantHours(tenantId) {
  const rows = await db.prepare('SELECT * FROM tenant_hours WHERE tenant_id = ?').all(tenantId);
  const hours = { ...DEFAULT_WEEKLY_HOURS };
  for (const h of rows) {
    hours[h.dow] = { open: h.open, close: h.close, closed: !!h.closed };
  }
  return hours;
}

export async function getTenantBySlug(slug) {
  const clean = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
  if (!clean || clean.length > 253) return fail('NOT_FOUND', 'Restaurant not found.');
  // Block reserved platform words from ever resolving as a tenant slug (custom domains contain a dot).
  if (!clean.includes('.') && isReservedSlug(clean)) return fail('NOT_FOUND', 'Restaurant not found.');

  const t = await db.prepare('SELECT * FROM tenants WHERE lower(slug) = ? OR lower(custom_domain) = ?').get(clean, clean);
  if (!t) return fail('NOT_FOUND', 'Restaurant not found.');

  const hours = await getTenantHours(t.id);
  const zones = await db.prepare('SELECT id, name, fee FROM delivery_zones WHERE tenant_id = ? ORDER BY sort ASC').all(t.id);
  const categories = await db.prepare('SELECT id, name FROM categories WHERE tenant_id = ? ORDER BY sort ASC').all(t.id);
  const bank = await db.prepare('SELECT * FROM tenant_bank WHERE tenant_id = ?').get(t.id);
  const kyc = await db.prepare('SELECT status, nin_masked, owner_name, cac_number, verified_at FROM tenant_kyc WHERE tenant_id = ?').get(t.id);
  const orderCount = (await db.prepare("SELECT count(*) as count FROM orders WHERE tenant_id = ? AND status != 'awaiting_payment' AND order_type != 'walk_in'").get(t.id))?.count || 0;
  const isCapReached = (t.plan === 'free' || t.plan === 'pilot') && orderCount >= 25;

  return ok({
    tenant: {
      id: t.id,
      slug: t.slug,
      code: t.code,
      name: t.name || '',
      city: t.city || '',
      tagline: t.tagline || '',
      cuisines: JSON.parse(t.cuisines || '[]'),
      brandColor: t.brand_color || '#f97316',
      logo: t.logo || '',
      heroImage: t.hero_image || '',
      heroHeadline: t.hero_headline || '',
      address: t.address || '',
      phone: t.phone || '',
      whatsapp: t.whatsapp || '',
      acceptingOrders: !!t.accepting_orders,
      closedOn: t.closed_on || '',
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
      waitForTransferBeforeRing: Boolean(t.wait_for_transfer_before_ring),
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

export async function listPublicTenants() {
  const rows = await db.prepare(`
    SELECT id, slug, name, city, tagline, cuisines, brand_color AS "brandColor", logo, hero_image AS "heroImage",
           delivery_fee AS "deliveryFee", delivery_mode AS "deliveryMode", eta_delivery AS "etaDelivery", eta_pickup AS "etaPickup"
    FROM tenants
    WHERE status = 'active'
    ORDER BY name ASC
  `).all();

  const allZones = await db.prepare('SELECT id, tenant_id, name, fee FROM delivery_zones ORDER BY sort ASC').all();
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

export async function getTenantAdmin(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const t = await db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
  if (!t) return fail('NOT_FOUND', 'Tenant not found.');

  const hours = await getTenantHours(t.id);

  const zones = await db.prepare('SELECT id, name, fee FROM delivery_zones WHERE tenant_id = ? ORDER BY sort ASC').all(t.id);
  const riders = (await db.prepare('SELECT id, name, phone, active FROM riders WHERE tenant_id = ?').all(t.id)).map((r) => ({ ...r, active: !!r.active }));
  const bank = (await db.prepare('SELECT bank_name AS "bankName", account_name AS "accountName", account_number AS "accountNumber" FROM tenant_bank WHERE tenant_id = ?').get(t.id)) || { bankName: '', accountName: '', accountNumber: '' };
  const categories = await db.prepare('SELECT id, name FROM categories WHERE tenant_id = ? ORDER BY sort ASC').all(t.id);
  const blocked = (await db.prepare('SELECT phone FROM blocked_phones WHERE tenant_id = ?').all(t.id)).map((b) => b.phone);
  const kyc = await db.prepare('SELECT status, nin_masked, owner_name, cac_number, verified_at, rejection_reason FROM tenant_kyc WHERE tenant_id = ?').get(t.id);
  const orderCount = (await db.prepare("SELECT count(*) as count FROM orders WHERE tenant_id = ? AND status != 'awaiting_payment' AND order_type != 'walk_in'").get(t.id))?.count || 0;
  const isCapReached = (t.plan === 'free' || t.plan === 'pilot') && orderCount >= 25;

  return ok({
    tenant: {
      id: t.id,
      slug: t.slug,
      code: t.code,
      name: t.name || '',
      city: t.city || '',
      tagline: t.tagline || '',
      cuisines: JSON.parse(t.cuisines || '[]'),
      brandColor: t.brand_color || '#f97316',
      logo: t.logo || '',
      heroImage: t.hero_image || '',
      heroHeadline: t.hero_headline || '',
      address: t.address || '',
      phone: t.phone || '',
      whatsapp: t.whatsapp || '',
      acceptingOrders: !!t.accepting_orders,
      closedOn: t.closed_on || '',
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
      waitForTransferBeforeRing: Boolean(t.wait_for_transfer_before_ring),
      orderEmailAlerts: t.order_email_alerts !== 0,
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

const TENANT_FIELD_VALIDATORS = {
  name: (v) => isTenantStr(v, 2, 60) || 'Name must be 2 to 60 characters.',
  city: (v) => isTenantStr(v, 2, 60) || 'City must be 2 to 60 characters.',
  tagline: (v) => v == null || (typeof v === 'string' && v.length <= 140) || 'Tagline must be 140 characters or fewer.',
  heroHeadline: (v) => v == null || (typeof v === 'string' && v.length <= 90) || 'Headline must be 90 characters or fewer.',
  address: (v) => isTenantStr(v, 5, 200) || 'Enter the restaurant address (at least 5 characters).',
  phone: (v) => (typeof v === 'string' && PHONE_PATTERN.test(v.trim())) || 'Enter a valid phone number.',
  whatsapp: (v) => v == null || v === '' || PHONE_PATTERN.test(String(v).trim()) || /^\d{10,15}$/.test(String(v).trim()) || 'Enter a valid WhatsApp number (e.g. 08012345678 or 2348012345678).',
  brandColor: (v) => isHexColor(v) || 'Use a 6-digit colour code like #f97316.',
  logo: (v) => v == null || isTenantImg(v) || 'Logo must be a valid image.',
  heroImage: (v) => v == null || v === '' || (typeof v === 'string' && isTenantImg(v)) || 'Cover photo must be a valid image.',
  acceptingOrders: (v) => typeof v === 'boolean' || 'Invalid value.',
  closedOn: (v) => v == null || v === '' || /^\d{4}-\d\d-\d\d$/.test(v) || 'Invalid date.',
  hours: (v) => validateSchedule(v) ?? true,
  acceptWindowMin: (v) => isTenantInt(v, 2, 60) || 'Accept window must be a whole number from 2 to 60.',
  deliveryFee: (v) => isTenantInt(v, 0, 100000) || 'Delivery fee must be a whole number from 0 to 100,000.',
  deliveryMode: (v) => ['zones', 'free', 'pay_rider'].includes(v) || 'Invalid delivery mode.',
  minOrder: (v) => isTenantInt(v, 0, 1000000) || 'Minimum order must be a whole number from 0 to 1,000,000.',
  vatRate: (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 0.2) || 'VAT must be between 0 and 20%.',
  etaDelivery: (v) => isTenantInt(v, 5, 240) || 'Delivery time must be 5 to 240 minutes.',
  etaPickup: (v) => isTenantInt(v, 5, 240) || 'Pickup time must be 5 to 240 minutes.',
  codCap: (v) => isTenantInt(v, 0, 10_000_000) || 'Cash limit must be a whole number, or 0 for no limit.',
  instagram: (v) => v == null || v === '' || (typeof v === 'string' && v.length <= 60) || 'Instagram handle or URL must be 60 characters or fewer.',
  tiktok: (v) => v == null || v === '' || (typeof v === 'string' && v.length <= 60) || 'TikTok handle or URL must be 60 characters or fewer.',
  requireDeliveryOtp: (v) => typeof v === 'boolean' || 'Invalid delivery PIN setting.',
  waitForTransferBeforeRing: (v) => typeof v === 'boolean' || 'Invalid transfer bell setting.',
  orderEmailAlerts: (v) => typeof v === 'boolean' || 'Invalid email alert setting.',
  paystackTransferEnabled: (v) => typeof v === 'boolean' || 'Invalid Paystack transfer setting.',
  story: (v) => v == null || v === '' || (typeof v === 'string' && v.length <= 1000) || 'Story must be 1,000 characters or fewer.',
  googleMapsUrl: (v) => v == null || v === '' || (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('http://'))) || 'Enter a valid Google Maps link (https://...).',
  customDomain: (v) => v == null || v === '' || (typeof v === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.trim())) || 'Enter a valid custom domain, e.g. order.afnahkitchen.com.',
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

export async function updateTenant(actor, { tenantId, patch }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!patch || typeof patch !== 'object') return fail('VALIDATION', 'Invalid settings update.');

  const result = await withTransaction(async () => {
    const t = await db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
    if (!t) return fail('NOT_FOUND', 'Restaurant not found.');

    const normalizedPatch = { ...patch };

    for (const [k, rawVal] of Object.entries(normalizedPatch)) {
      const check = TENANT_FIELD_VALIDATORS[k];
      if (!check) continue;
      const verdict = check(rawVal);
      if (verdict !== true) return fail('VALIDATION', verdict, k);
    }

    if ('slug' in normalizedPatch && normalizedPatch.slug !== undefined) {
      const nextSlug = String(normalizedPatch.slug || '').trim().toLowerCase();
      if (nextSlug !== t.slug) {
        const canChangeSlug = actor.role === 'owner' || isPlatformActor(actor);
        if (!canChangeSlug) {
          return fail('FORBIDDEN', 'Only the restaurant owner can change the storefront link.', 'slug');
        }
        if (!isValidTenantSlug(nextSlug) || isReservedSlug(nextSlug)) {
          return fail('VALIDATION', 'Use 3 to 40 lowercase letters, numbers, or hyphens (e.g. mama-put-kano).', 'slug');
        }
        const slugTaken = await db.prepare('SELECT id FROM tenants WHERE lower(slug) = ? AND id != ?').get(nextSlug, tenantId);
        if (slugTaken) {
          return fail('CONFLICT', 'That storefront link is already taken by another restaurant.', 'slug');
        }
        await db.prepare('UPDATE tenants SET slug = ? WHERE id = ?').run(nextSlug, tenantId);
        console.info('[Tenant Slug Renamed]', JSON.stringify({
          tenantId,
          actorId: actor.id || actor.staffId,
          oldSlug: t.slug,
          newSlug: nextSlug,
        }));
      }
    }

    const scalarFields = [
      'name', 'city', 'tagline', 'heroHeadline', 'address', 'phone', 'whatsapp',
      'brandColor', 'logo', 'heroImage', 'acceptingOrders', 'closedOn',
      'acceptWindowMin', 'deliveryFee', 'deliveryMode', 'vatRate', 'minOrder', 'etaDelivery',
      'etaPickup', 'codCap', 'instagram', 'tiktok', 'story', 'googleMapsUrl', 'customDomain',
      'requireDeliveryOtp', 'waitForTransferBeforeRing', 'orderEmailAlerts', 'paystackTransferEnabled',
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
      waitForTransferBeforeRing: 'wait_for_transfer_before_ring',
      orderEmailAlerts: 'order_email_alerts',
      paystackTransferEnabled: 'paystack_transfer_enabled',
    };

    for (const k of scalarFields) {
      if (!(k in normalizedPatch)) continue;
      const col = dbFieldMap[k] || k;
      let val = normalizedPatch[k];
      if (k === 'acceptingOrders') {
        if (val && t.kyc_status !== 'verified') {
          return fail('KYC_REQUIRED', 'Please complete your National Identity (NIN) verification before opening your storefront to accept orders.', 'acceptingOrders');
        }
        val = val ? 1 : 0;
      } else if (k === 'requireDeliveryOtp' || k === 'waitForTransferBeforeRing' || k === 'orderEmailAlerts' || k === 'paystackTransferEnabled') {
        val = val ? 1 : 0;
      } else if (typeof val === 'string') {
        val = val.trim();
        if (k === 'customDomain' && val) {
          const domainTaken = await db.prepare('SELECT id FROM tenants WHERE lower(custom_domain) = lower(?) AND id != ?').get(val, tenantId);
          if (domainTaken) {
            return fail('CONFLICT', 'This custom domain is already linked to another restaurant.', 'customDomain');
          }
        }
      }
      await db.prepare(`UPDATE tenants SET ${col} = ? WHERE id = ?`).run(val, tenantId);
    }

    if (patch.hours) {
      const upsertHour = db.prepare(`
        INSERT INTO tenant_hours (tenant_id, dow, open, close, closed)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, dow) DO UPDATE SET open = excluded.open, close = excluded.close, closed = excluded.closed
      `);
      for (const [dow, h] of Object.entries(patch.hours)) {
        await upsertHour.run(tenantId, dow, h.open, h.close, h.closed ? 1 : 0);
      }
    }

    if (patch.bank) {
      await db.prepare(`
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
      await db.prepare('DELETE FROM delivery_zones WHERE tenant_id = ?').run(tenantId);
      const insertZone = db.prepare('INSERT INTO delivery_zones (id, tenant_id, name, fee, sort) VALUES (?, ?, ?, ?, ?)');
      for (let i = 0; i < patch.zones.length; i++) {
        const z = patch.zones[i];
        await insertZone.run(z.id || `z-${randomBytes(4).toString('hex')}`, tenantId, z.name.trim(), z.fee, i);
      }
    }

    if (patch.blockedPhones && Array.isArray(patch.blockedPhones)) {
      await db.prepare('DELETE FROM blocked_phones WHERE tenant_id = ?').run(tenantId);
      const insertBlocked = db.prepare('INSERT INTO blocked_phones (tenant_id, phone) VALUES (?, ?) ON CONFLICT (tenant_id, phone) DO NOTHING');
      for (const p of new Set(patch.blockedPhones.map((x) => x.trim()))) {
        await insertBlocked.run(tenantId, p);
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

  const t = await db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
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
  await withTransaction(async () => {
    await db.prepare(`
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

    if (kycResult.status === 'verified') {
      await db.prepare('UPDATE tenants SET kyc_status = ?, accepting_orders = 1 WHERE id = ?').run(kycResult.status, tenantId);
    } else {
      await db.prepare('UPDATE tenants SET kyc_status = ? WHERE id = ?').run(kycResult.status, tenantId);
    }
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

export async function reviewTenantKyc(actor, { tenantId, status, rejectionReason }) {
  if (!isPlatformActor(actor) || !canBillRole(actor.role)) {
    return fail('FORBIDDEN', 'Compliance / Platform billing staff only.');
  }
  if (!['verified', 'rejected'].includes(status)) return fail('VALIDATION', 'Invalid review status.');

  const kyc = await db.prepare('SELECT tenant_id FROM tenant_kyc WHERE tenant_id = ?').get(tenantId);
  if (!kyc) return fail('NOT_FOUND', 'No KYC submission found for this restaurant.');

  const now = Date.now();
  await withTransaction(async () => {
    await db.prepare(`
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

    if (status === 'verified') {
      await db.prepare('UPDATE tenants SET kyc_status = ?, accepting_orders = 1 WHERE id = ?').run(status, tenantId);
    } else {
      await db.prepare('UPDATE tenants SET kyc_status = ? WHERE id = ?').run(status, tenantId);
    }
  });

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ kycStatus: status });
}

