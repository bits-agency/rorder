import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { db, withTransaction } from './db.js';
import { realtime } from './realtime.js';
import { sendSms } from './sms.js';
import { verifyOwnerNin } from './kyc.js';
import {
  sendWelcomeEmail,
  sendPasswordResetEmail,
  sendTestEmail as sendTestEmailService,
  listEmailLogs as listEmailLogsService,
} from './email.js';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash) return false;
  // Transparent migration for legacy seeded plaintext passwords
  if (!storedHash.startsWith('scrypt:')) {
    return password === storedHash;
  }
  const [, salt, hash] = storedHash.split(':');
  if (!salt || !hash) return false;
  const derived = scryptSync(password, salt, 64);
  const hashBuffer = Buffer.from(hash, 'hex');
  return derived.length === hashBuffer.length && timingSafeEqual(derived, hashBuffer);
}


const ok = (extra = {}) => ({ ok: true, ...extra });
const fail = (code, error, field) => ({ ok: false, code, error, ...(field ? { field } : {}) });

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
  const isPlatform = ['platform_admin', 'super_admin', 'operations_onboarding', 'support_agent'].includes(actor.role);
  if (isPlatform) return null;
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
  const rows = db.prepare("SELECT id, slug, name, city, cuisines, brand_color as brandColor, logo, hero_image as heroImage FROM tenants WHERE status = 'active' ORDER BY name ASC").all();
  return ok({
    tenants: rows.map((r) => ({
      ...r,
      cuisines: JSON.parse(r.cuisines || '[]'),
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

export function updateTenant(actor, { tenantId, patch }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
  if (!t) return fail('NOT_FOUND', 'Tenant not found.');

  const allowed = [
    'name', 'city', 'tagline', 'heroHeadline', 'address', 'phone', 'whatsapp',
    'brandColor', 'logo', 'heroImage', 'acceptingOrders', 'closedOn',
    'acceptWindowMin', 'deliveryFee', 'deliveryMode', 'vatRate', 'minOrder', 'etaDelivery',
    'etaPickup', 'codCap', 'instagram', 'tiktok', 'story', 'googleMapsUrl', 'customDomain'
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
  };

  for (const k of Object.keys(patch)) {
    if (allowed.includes(k)) {
      const col = dbFieldMap[k] || k;
      let val = patch[k];
      if (k === 'acceptingOrders') {
        // Anti-fraud gate: Cannot turn on accepting orders if KYC is not verified
        if (val && t.kyc_status && t.kyc_status !== 'verified') {
          return fail('KYC_REQUIRED', 'Please complete your National Identity (NIN) verification before opening your storefront to accept orders.');
        }
        val = val ? 1 : 0;
      }
      db.prepare(`UPDATE tenants SET ${col} = ? WHERE id = ?`).run(val, tenantId);
    }
  }

  if (patch.hours) {
    for (const [dow, h] of Object.entries(patch.hours)) {
      db.prepare(`
        INSERT INTO tenant_hours (tenant_id, dow, open, close, closed)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, dow) DO UPDATE SET open = excluded.open, close = excluded.close, closed = excluded.closed
      `).run(tenantId, dow, h.open, h.close, h.closed ? 1 : 0);
    }
  }

  if (patch.bank) {
    db.prepare(`
      INSERT INTO tenant_bank (tenant_id, bank_name, account_name, account_number)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET bank_name = excluded.bank_name, account_name = excluded.account_name, account_number = excluded.account_number
    `).run(tenantId, patch.bank.bankName || '', patch.bank.accountName || '', patch.bank.accountNumber || '');
  }

  if (patch.zones && Array.isArray(patch.zones)) {
    db.prepare('DELETE FROM delivery_zones WHERE tenant_id = ?').run(tenantId);
    patch.zones.forEach((z, i) => {
      db.prepare('INSERT INTO delivery_zones (id, tenant_id, name, fee, sort) VALUES (?, ?, ?, ?, ?)').run(
        z.id || `z-${randomBytes(4).toString('hex')}`, tenantId, z.name, z.fee, i
      );
    });
  }

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return getTenantAdmin(actor, { tenantId });
}

// ── Identity Verification & Anti-Fraud (NIN & KYC) ──────────────────────────

export async function submitOwnerKyc(actor, { tenantId, nin, ownerName, dateOfBirth, cacNumber }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
  if (!t) return fail('NOT_FOUND', 'Tenant not found.');

  if (!nin || String(nin).replace(/\D/g, '').length !== 11) {
    return fail('VALIDATION', 'National Identification Number (NIN) must be exactly 11 digits.', 'nin');
  }
  if (!ownerName || ownerName.trim().length < 3) {
    return fail('VALIDATION', 'Please enter your full legal name matching your NIN document.', 'ownerName');
  }

  const kycResult = await verifyOwnerNin({
    nin,
    ownerName: ownerName.trim(),
    dateOfBirth,
    cacNumber,
    tenantId,
  });

  if (!kycResult.ok) {
    return fail(kycResult.code || 'KYC_FAILED', kycResult.error || 'NIN verification failed.');
  }

  const now = Date.now();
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
    ownerName.trim(),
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
  if (!isPlatformRole(actor?.role)) return fail('FORBIDDEN', 'Compliance / Platform staff only.');
  if (!['verified', 'rejected'].includes(status)) return fail('VALIDATION', 'Invalid review status.');

  const now = Date.now();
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
    items: items.map((m) => formatMenuItem(m)),
  });
}

export function getMenuAdmin(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const items = db.prepare(`SELECT * FROM items WHERE tenant_id = ? ORDER BY sort ASC`).all(tenantId);
  return ok({
    items: items.map((m) => formatMenuItem(m)),
  });
}

function formatMenuItem(m) {
  const groups = db.prepare('SELECT * FROM modifier_groups WHERE item_id = ? ORDER BY sort ASC').all(m.id);
  const modifierGroups = groups.map((g) => {
    const options = db.prepare('SELECT * FROM modifier_options WHERE group_id = ? ORDER BY sort ASC').all(g.id);
    return {
      id: g.id,
      name: g.name,
      required: !!g.required,
      options: options.map((o) => ({ name: o.name, price: o.price })),
    };
  });

  return {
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
    modifierGroups,
  };
}

export function saveMenuItem(actor, { tenantId, item }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const id = item.id || `m-${randomBytes(6).toString('hex')}`;
  const exists = db.prepare('SELECT id FROM items WHERE id = ?').get(id);

  if (exists) {
    db.prepare(`
      UPDATE items
      SET category_id = ?, name = ?, description = ?, price = ?, prep_time = ?, prep_type = ?, image = ?, is_featured = ?
      WHERE id = ?
    `).run(item.categoryId, item.name, item.description || '', item.price, item.prepTime || '15 min', item.prepType || 'ready_to_serve', item.image || '', item.isFeatured ? 1 : 0, id);
  } else {
    const maxSort = db.prepare('SELECT MAX(sort) as maxSort FROM items WHERE tenant_id = ?').get(tenantId).maxSort || 0;
    db.prepare(`
      INSERT INTO items (id, tenant_id, category_id, name, description, price, prep_time, prep_type, image, tags, is_available, is_hidden, is_featured, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
    `).run(id, tenantId, item.categoryId, item.name, item.description || '', item.price, item.prepTime || '15 min', item.prepType || 'ready_to_serve', item.image || '', JSON.stringify([]), item.isFeatured ? 1 : 0, maxSort + 1);
  }

  // Replace modifier groups
  db.prepare('DELETE FROM modifier_groups WHERE item_id = ?').run(id);
  if (item.modifierGroups && Array.isArray(item.modifierGroups)) {
    item.modifierGroups.forEach((g, gi) => {
      const gid = g.id || `g-${randomBytes(4).toString('hex')}`;
      db.prepare('INSERT INTO modifier_groups (id, item_id, name, required, sort) VALUES (?, ?, ?, ?, ?)').run(
        gid, id, g.name, g.required ? 1 : 0, gi
      );
      if (g.options && Array.isArray(g.options)) {
        g.options.forEach((o, oi) => {
          db.prepare('INSERT INTO modifier_options (id, group_id, name, price, sort) VALUES (?, ?, ?, ?, ?)').run(
            `${gid}_${oi}`, gid, o.name, o.price || 0, oi
          );
        });
      }
    });
  }

  realtime.publish(`tenant:${tenantId}`, { event: 'menu.changed', tenantId });
  return ok({ item: formatMenuItem(db.prepare('SELECT * FROM items WHERE id = ?').get(id)) });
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

export function placeOrder({ tenantId, draft }) {
  return withTransaction(() => {
    const tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
    if (!tenant) return fail('NOT_FOUND', 'Restaurant not found.');
    if (!tenant.accepting_orders || tenant.status !== 'active') {
      return fail('CLOSED', 'This restaurant is not taking orders right now.');
    }

    // Anti-fraud gate: Restaurant must be KYC verified before accepting live public orders
    if (tenant.kyc_status && tenant.kyc_status !== 'verified') {
      return fail('KYC_REQUIRED', 'This restaurant is undergoing identity verification and cannot accept orders yet.');
    }

    // Atomic order sequence calculation under BEGIN IMMEDIATE
    const countRow = db.prepare('SELECT count(*) as count FROM orders WHERE tenant_id = ?').get(tenantId);
    if ((tenant.plan === 'free' || tenant.plan === 'pilot') && countRow.count >= 25) {
      return fail('PLAN_LIMIT', 'This restaurant has reached its 25 free pilot orders limit. Please contact them directly on WhatsApp.');
    }
    const seq = 1001 + countRow.count;
    const orderId = `${tenant.code}-${seq}`;
    const token = randomUUID();

    // Validate items and compute server prices
    let subtotal = 0;
    const resolvedItems = [];
    for (const line of draft.lines) {
      const item = db.prepare('SELECT * FROM items WHERE id = ? AND tenant_id = ? AND is_available = 1').get(line.itemId, tenantId);
      if (!item) return fail('UNAVAILABLE', 'One or more items in your cart is no longer available.');

      let lineUnitPrice = item.price;
      // Calculate modifiers
      if (line.modifiers && Array.isArray(line.modifiers)) {
        for (const modName of line.modifiers) {
          const modOpt = db.prepare(`
            SELECT mo.price FROM modifier_options mo
            JOIN modifier_groups mg ON mo.group_id = mg.id
            WHERE mg.item_id = ? AND mo.name = ?
          `).get(item.id, modName);
          if (modOpt) lineUnitPrice += modOpt.price;
        }
      }

      subtotal += lineUnitPrice * line.qty;
      resolvedItems.push({
        id: `${orderId}_${resolvedItems.length}`,
        itemId: item.id,
        name: item.name,
        qty: line.qty,
        unitPrice: lineUnitPrice,
        modifiers: line.modifiers || [],
        note: line.note || '',
      });
    }

    if (tenant.min_order > 0 && subtotal < tenant.min_order) {
      return fail('MIN_ORDER', `Minimum order is ₦${tenant.min_order.toLocaleString()}.`);
    }

    // Zone & delivery fee
    let deliveryFee = 0;
    let zoneName = null;
    const tenantDeliveryMode = tenant.delivery_mode || 'zones';
    if (draft.orderType === 'delivery') {
      if (tenantDeliveryMode === 'free' || tenantDeliveryMode === 'pay_rider') {
        deliveryFee = 0;
      } else if (draft.zoneId) {
        const zone = db.prepare('SELECT * FROM delivery_zones WHERE id = ? AND tenant_id = ?').get(draft.zoneId, tenantId);
        if (zone) {
          deliveryFee = zone.fee;
          zoneName = zone.name;
        }
      } else {
        deliveryFee = tenant.delivery_fee;
      }
    }

    const vat = Math.round(subtotal * tenant.vat_rate);
    const total = subtotal + vat + deliveryFee;

    if (draft.paymentMethod === 'cash' && tenant.cod_cap > 0 && total > tenant.cod_cap) {
      return fail('COD_LIMIT', `Cash orders are capped at ₦${tenant.cod_cap.toLocaleString()}.`);
    }

    const now = Date.now();
    const etaMinutes = draft.orderType === 'delivery' ? tenant.eta_delivery : tenant.eta_pickup;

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
      orderId, tenantId, token, draft.orderType, tenantDeliveryMode, draft.customer.name, draft.customer.phone,
      draft.address || '', draft.landmark || '', draft.zoneId || null, zoneName,
      draft.paymentMethod, draft.paymentNote || null, etaMinutes, subtotal, vat,
      deliveryFee, total, draft.note || '', now
    );

    for (const item of resolvedItems) {
      db.prepare(`
        INSERT INTO order_items (id, order_id, item_id, name, qty, unit_price, modifiers, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        item.id, orderId, item.itemId, item.name, item.qty, item.unitPrice,
        JSON.stringify(item.modifiers), item.note
      );
    }

    db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', 'placed', 'Order placed', 'customer', ?)
    `).run(orderId, now);

    const order = formatOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));

    // Push realtime update to kitchen
    realtime.publish(`tenant:${tenantId}`, { event: 'orders.changed', tenantId });
    realtime.publish(`order:${token}`, { event: 'order.changed', orderId, token });

    return ok({ order });
  });
}

export function getOrderByToken(token) {
  const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
  if (!o) return fail('NOT_FOUND', 'Order not found.');

  const order = formatOrder(o);

  // If transfer unpaid, include bank details
  if (o.payment_method === 'transfer' && o.payment_status === 'unpaid') {
    const bank = db.prepare('SELECT bank_name as bankName, account_name as accountName, account_number as accountNumber FROM tenant_bank WHERE tenant_id = ?').get(o.tenant_id);
    if (bank && bank.accountNumber) {
      order.payTo = bank;
    }
  }

  return ok({ order });
}

export function getOrdersByTokens(tokens) {
  if (!Array.isArray(tokens) || tokens.length === 0) return ok({ orders: [] });
  const placeholders = tokens.map(() => '?').join(',');
  const rows = db.prepare(`SELECT * FROM orders WHERE token IN (${placeholders}) ORDER BY created_at DESC LIMIT 20`).all(...tokens);
  return ok({ orders: rows.map(formatOrder) });
}

export function lookupOrder({ tenantId, code, last4 }) {
  const o = db.prepare('SELECT token, customer_phone FROM orders WHERE tenant_id = ? AND id = ?').get(tenantId, code.toUpperCase());
  if (!o || !o.customer_phone.endsWith(last4)) {
    return fail('NOT_FOUND', 'Order not found. Check the code and last 4 phone digits.');
  }
  return ok({ token: o.token });
}

export function cancelByCustomer(token) {
  const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
  if (!o) return fail('NOT_FOUND', 'Order not found.');
  if (o.status !== 'placed') {
    return fail('CONFLICT', 'The restaurant has already begun preparing this order and it can no longer be cancelled online.');
  }

  const now = Date.now();
  db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(o.id);
  db.prepare(`
    INSERT INTO order_events (order_id, kind, status, note, by, at)
    VALUES (?, 'status', 'cancelled', 'Cancelled by customer', 'customer', ?)
  `).run(o.id, now);

  realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
  realtime.publish(`order:${token}`, { event: 'order.changed', orderId: o.id, token });
  return ok();
}

export function markTransferSent({ token, note }) {
  const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
  if (!o) return fail('NOT_FOUND', 'Order not found.');
  if (o.payment_method !== 'transfer' || o.payment_status !== 'unpaid') {
    return fail('CONFLICT', 'Payment is already resolved or not transfer.');
  }

  const now = Date.now();
  const paymentNote = note || o.payment_note;
  db.prepare("UPDATE orders SET payment_status = 'awaiting_confirmation', payment_note = ? WHERE id = ?").run(paymentNote, o.id);
  db.prepare(`
    INSERT INTO order_events (order_id, kind, status, note, by, at)
    VALUES (?, 'event', ?, 'Customer says the transfer was sent', 'customer', ?)
  `).run(o.id, o.status, now);

  realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
  realtime.publish(`order:${token}`, { event: 'order.changed', orderId: o.id, token });
  return ok();
}

export function listOrders(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const rows = db.prepare('SELECT * FROM orders WHERE tenant_id = ? ORDER BY created_at DESC').all(tenantId);
  return ok({ orders: rows.map(formatOrder) });
}

export function transition(actor, { orderId, action, ctx = {} }) {
  return withTransaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!o) return fail('NOT_FOUND', 'Order not found.');

    const denied = authorize(actor, o.tenant_id, ['owner', 'manager', 'kitchen', 'platform_admin']);
    if (denied) return denied;

    const now = Date.now();
    let nextStatus = o.status;
    let eventNote = '';

    if (action === 'accept') {
      if (o.status !== 'placed') return fail('CONFLICT', 'Order is no longer waiting to be accepted.');
      nextStatus = 'preparing';
      eventNote = `Accepted by ${actor.name}`;
    } else if (action === 'decline') {
      if (o.status !== 'placed') return fail('CONFLICT', 'Order is no longer waiting to be accepted.');
      nextStatus = 'cancelled';
      eventNote = `Declined: ${ctx.reason || 'Restaurant busy'}`;
    } else if (action === 'ready') {
      if (o.status !== 'preparing') return fail('CONFLICT', 'Order is not in preparation.');
      nextStatus = 'ready';
      eventNote = `Marked ready by ${actor.name}`;
    } else if (action === 'quick_pack') {
      if (o.status !== 'placed') return fail('CONFLICT', 'Order is no longer waiting to be accepted.');
      nextStatus = 'ready';
      eventNote = `Packed directly (ready-to-serve) by ${actor.name}`;
    } else if (action === 'dispatch') {
      if (o.status !== 'ready') return fail('CONFLICT', 'Order is not ready for delivery.');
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
        riderName = riderName || 'Dispatch Rider';
        riderPhone = riderPhone || '';
      }

      nextStatus = 'out_for_delivery';
      const deliveryToken = randomUUID();
      db.prepare(`
        INSERT INTO deliveries (order_id, token, rider_id, rider_name, rider_phone, status)
        VALUES (?, ?, ?, ?, ?, 'dispatched')
        ON CONFLICT(order_id) DO UPDATE SET token = excluded.token, rider_id = excluded.rider_id, rider_name = excluded.rider_name, rider_phone = excluded.rider_phone, status = 'dispatched', flag = null
      `).run(o.id, deliveryToken, riderId, riderName, riderPhone);
      eventNote = `Dispatched with ${riderName}`;
    } else if (action === 'collected') {
      if (o.status !== 'ready' && o.status !== 'preparing') return fail('CONFLICT', 'Order not ready.');
      nextStatus = 'collected';
      eventNote = `Collected by customer (${actor.name})`;
      if (o.payment_method === 'cash') {
        db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
      }
    } else if (action === 'delivered') {
      nextStatus = 'delivered';
      eventNote = `Delivered to customer (${actor.name})`;
      if (o.payment_method === 'cash') {
        db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
      }
      db.prepare("UPDATE deliveries SET status = 'delivered' WHERE order_id = ?").run(o.id);
    } else if (action === 'cancel') {
      nextStatus = 'cancelled';
      eventNote = `Cancelled by restaurant: ${ctx.reason || 'Cancelled'}`;
    } else {
      return fail('VALIDATION', 'Unknown transition action.');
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

export function expireStaleOrders() {
  const now = Date.now();
  const placed = db.prepare("SELECT o.*, t.accept_window_min FROM orders o JOIN tenants t ON o.tenant_id = t.id WHERE o.status = 'placed'").all();

  for (const o of placed) {
    const expiresAt = o.created_at + o.accept_window_min * 60000;
    if (now >= expiresAt) {
      db.prepare("UPDATE orders SET status = 'expired' WHERE id = ?").run(o.id);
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
  const t = db.prepare('SELECT name, city, brand_color as brandColor, phone, logo FROM tenants WHERE id = ?').get(o.tenant_id);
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
      restaurant: t,
      deliveryMode: o.delivery_mode || 'zones',
      orderTotal: o.total,
      paymentMethod: o.payment_method,
      paymentStatus: o.payment_status,
    },
  });
}

export function riderAction({ token, action }) {
  const d = db.prepare('SELECT * FROM deliveries WHERE token = ?').get(token);
  if (!d) return fail('NOT_FOUND', 'Delivery not valid.');

  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(d.order_id);
  const now = Date.now();

  if (action === 'picked_up') {
    db.prepare("UPDATE deliveries SET status = 'picked_up' WHERE token = ?").run(token);
    db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'event', ?, 'Rider picked up the order', ?, ?)
    `).run(o.id, o.status, d.rider_name, now);
  } else if (action === 'delivered') {
    db.prepare("UPDATE orders SET status = 'delivered' WHERE id = ?").run(o.id);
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
}

function formatOrder(o) {
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id);
  const events = db.prepare('SELECT * FROM order_events WHERE order_id = ? ORDER BY at ASC').all(o.id);
  const delivery = db.prepare('SELECT * FROM deliveries WHERE order_id = ?').get(o.id);

  return {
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
    createdAt: o.created_at,
    items: items.map((i) => ({
      itemId: i.item_id,
      name: i.name,
      qty: i.qty,
      unitPrice: i.unit_price,
      modifiers: JSON.parse(i.modifiers || '[]'),
      note: i.note,
    })),
    history: events.map((e) => ({
      kind: e.kind,
      status: e.status,
      note: e.note,
      by: e.by,
      at: e.at,
    })),
    delivery: delivery
      ? {
          token: delivery.token,
          riderId: delivery.rider_id,
          riderName: delivery.rider_name,
          riderPhone: delivery.rider_phone,
          status: delivery.status,
          flag: delivery.flag,
        }
      : null,
  };
}

// ── Auth & Team ───────────────────────────────────────────────────────────────

export function login({ email, password }) {
  const s = db.prepare('SELECT * FROM staff WHERE email = ? AND active = 1').get(email.toLowerCase().trim());
  if (!s || !verifyPassword(password, s.password)) {
    return fail('INVALID_CREDENTIALS', 'Email or password not recognised.');
  }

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

  const cleanEmail = String(email || '').trim().toLowerCase();
  const exists = db.prepare('SELECT id FROM staff WHERE email = ?').get(cleanEmail);
  if (exists) return fail('CONFLICT', 'An account with this email already exists.', 'email');

  const id = `s-${randomBytes(4).toString('hex')}`;
  const rawPassword = password || `pass-${randomBytes(4).toString('hex')}`;
  const hashedPassword = hashPassword(rawPassword);
  db.prepare(`
    INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `).run(id, tenantId, name.trim(), cleanEmail, hashedPassword, role, Date.now());

  return ok({ member: { id, name: name.trim(), email: cleanEmail, role, active: true }, tempPassword: rawPassword });
}

export function setStaffRole(actor, { staffId, role }) {
  const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (!['owner', 'manager', 'kitchen'].includes(role)) return fail('VALIDATION', 'Invalid role.');
  if (target.id === actor.id) return fail('CONFLICT', 'You cannot change your own role.');
  if (target.role === 'owner' && role !== 'owner') {
    const ownerCount = db.prepare("SELECT count(*) as c FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1").get(target.tenant_id).c;
    if (ownerCount <= 1) return fail('CONFLICT', 'A restaurant needs at least one owner.');
  }
  db.prepare('UPDATE staff SET role = ? WHERE id = ?').run(role, staffId);
  return ok();
}

export function setStaffActive(actor, { staffId, active }) {
  const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (target.id === actor.id) return fail('CONFLICT', 'You cannot deactivate your own account.');
  if (!active && target.role === 'owner') {
    const ownerCount = db.prepare("SELECT count(*) as c FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1").get(target.tenant_id).c;
    if (ownerCount <= 1) return fail('CONFLICT', 'A restaurant needs at least one active owner.');
  }
  db.prepare('UPDATE staff SET active = ? WHERE id = ?').run(active ? 1 : 0, staffId);
  return ok();
}

export function resetStaffPassword(actor, { staffId }) {
  const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  const tempPassword = `pass-${randomBytes(4).toString('hex')}`;
  db.prepare('UPDATE staff SET password = ? WHERE id = ?').run(hashPassword(tempPassword), staffId);
  return ok({ tempPassword });
}

export function updateStaff(actor, { staffId, patch }) {
  const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!s) return fail('NOT_FOUND', 'Staff member not found.');

  const denied = authorize(actor, s.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;

  if ('active' in patch) {
    db.prepare('UPDATE staff SET active = ? WHERE id = ?').run(patch.active ? 1 : 0, staffId);
  }
  if ('role' in patch) {
    db.prepare('UPDATE staff SET role = ? WHERE id = ?').run(patch.role, staffId);
  }

  return ok();
}

export function deleteStaff(actor, { staffId }) {
  const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!s) return fail('NOT_FOUND', 'Staff member not found.');

  const denied = authorize(actor, s.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;

  db.prepare('DELETE FROM staff WHERE id = ?').run(staffId);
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

  const id = rider.id || `r-${randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO riders (id, tenant_id, name, phone, active)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, phone = excluded.phone, active = excluded.active
  `).run(id, tenantId, rider.name.trim(), rider.phone.trim(), rider.active !== false ? 1 : 0);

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
  if (!name || name.trim().length < 2) return fail('VALIDATION', 'Enter the rider’s name.', 'name');
  if (!phone || String(phone).trim().length < 7) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');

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

export function getReport(actor, { tenantId, days = 7 }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const completed = db.prepare(`
    SELECT * FROM orders
    WHERE tenant_id = ? AND created_at >= ? AND status IN ('delivered', 'collected')
  `).all(tenantId, cutoff);

  const byDay = {};
  for (const o of completed) {
    const d = new Date(o.created_at).toISOString().slice(0, 10);
    byDay[d] = (byDay[d] || 0) + o.total;
  }

  const itemsRanked = db.prepare(`
    SELECT oi.name, SUM(oi.qty) as count, SUM(oi.qty * oi.unit_price) as revenue
    FROM order_items oi
    JOIN orders o ON oi.order_id = o.id
    WHERE o.tenant_id = ? AND o.created_at >= ? AND o.status IN ('delivered', 'collected')
    GROUP BY oi.name
    ORDER BY revenue DESC
    LIMIT 10
  `).all(tenantId, cutoff);

  return ok({
    report: {
      totalSales: completed.reduce((s, o) => s + o.total, 0),
      orderCount: completed.length,
      byDay,
      topItems: itemsRanked,
    },
  });
}

// ── Platform Admin ────────────────────────────────────────────────────────────

const PLATFORM_ROLES = ['platform_admin', 'super_admin', 'operations_onboarding', 'support_agent'];
function isPlatformRole(role) {
  return PLATFORM_ROLES.includes(role);
}
function isSuperAdminRole(role) {
  return role === 'super_admin' || role === 'platform_admin';
}
function canBillRole(role) {
  return isSuperAdminRole(role) || role === 'operations_onboarding';
}

export function listTenantStats(actor) {
  if (!isPlatformRole(actor?.role)) return fail('FORBIDDEN', 'Platform staff only.');

  const tenants = db.prepare('SELECT * FROM tenants ORDER BY created_at DESC').all();
  const rows = tenants.map((t) => {
    const totalOrders = db.prepare('SELECT count(*) as count FROM orders WHERE tenant_id = ?').get(t.id).count;
    const liveOrders = db.prepare("SELECT count(*) as count FROM orders WHERE tenant_id = ? AND status NOT IN ('delivered', 'collected', 'cancelled', 'expired')").get(t.id).count;
    const sales30d = db.prepare("SELECT SUM(total) as sum FROM orders WHERE tenant_id = ? AND status IN ('delivered', 'collected') AND created_at >= ?").get(t.id, Date.now() - 30 * 86400000).sum || 0;
    const menuItems = db.prepare('SELECT count(*) as count FROM items WHERE tenant_id = ?').get(t.id).count;
    const staff = db.prepare('SELECT count(*) as count FROM staff WHERE tenant_id = ?').get(t.id).count;
    const lastOrder = db.prepare('SELECT created_at FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1').get(t.id);

    return {
      tenant: {
        id: t.id,
        slug: t.slug,
        code: t.code,
        name: t.name,
        city: t.city,
        status: t.status,
        acceptingOrders: !!t.accepting_orders,
        trialEndsAt: t.trial_ends_at,
        plan: t.plan || 'free',
        subscriptionStatus: t.subscription_status || 'active',
        subscriptionRenewsAt: t.subscription_renews_at,
        phone: t.phone,
        whatsapp: t.whatsapp,
        brandColor: t.brand_color,
      },
      totalOrders,
      liveOrders,
      sales30d,
      menuItems,
      staff,
      lastOrderAt: lastOrder?.created_at || null,
    };
  });

  return ok({ rows });
}

export function listLeads(actor) {
  if (!isPlatformRole(actor?.role)) return fail('FORBIDDEN', 'Platform staff only.');
  const leads = db.prepare('SELECT * FROM leads ORDER BY created_at DESC').all();
  return ok({ leads });
}

export function submitLead({ name, restaurant, phone, city }) {
  const id = `lead-${randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO leads (id, name, restaurant, phone, city, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'new', ?)
  `).run(id, name.trim(), restaurant.trim(), phone.trim(), city.trim(), Date.now());
  return ok();
}

export function setLeadStatus(actor, { leadId, status }) {
  if (!canBillRole(actor?.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  db.prepare('UPDATE leads SET status = ? WHERE id = ?').run(status, leadId);
  return ok();
}

export function setTenantStatus(actor, { tenantId, status }) {
  if (!canBillRole(actor?.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  db.prepare('UPDATE tenants SET status = ? WHERE id = ?').run(status, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export function setTenantPlan(actor, { tenantId, plan, cycle }) {
  if (!canBillRole(actor?.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');
  const durationDays = cycle === 'yearly' ? 365 : cycle === 'half_yearly' ? 180 : 30;
  const renewsAt = new Date(Date.now() + durationDays * 86400000).toISOString();
  db.prepare('UPDATE tenants SET plan = ?, subscription_status = ?, subscription_renews_at = ? WHERE id = ?')
    .run(plan, 'active', renewsAt, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ renewsAt });
}

export function createTenant(actor, { name, city, phone, ownerName, email, password, plan, cycle, paymentMethod, amountPaid, reference, note }) {
  if (!canBillRole(actor?.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');

  const slug = name.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40);
  const exists = db.prepare('SELECT id FROM tenants WHERE slug = ?').get(slug);
  if (exists) return fail('CONFLICT', 'A restaurant with a similar name already exists.', 'name');

  const staffExists = db.prepare('SELECT id FROM staff WHERE email = ?').get(email.toLowerCase().trim());
  if (staffExists) return fail('CONFLICT', 'An account with this email already exists.', 'email');

  const tenantId = `t-${slug}`;
  let code = (name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'RST').padEnd(3, 'X');
  while (db.prepare('SELECT id FROM tenants WHERE code = ?').get(code)) {
    code = `${code.slice(0, 2)}${randomBytes(2).toString('hex').slice(0, 2).toUpperCase()}`;
  }
  const now = Date.now();
  const selectedPlan = plan || 'free';
  const selectedCycle = cycle || 'monthly';
  const durationDays = selectedCycle === 'yearly' ? 365 : selectedCycle === 'half_yearly' ? 180 : 30;
  const renewsAt = new Date(now + durationDays * 86400000).toISOString();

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
  `).run(staffId, tenantId, ownerName.trim(), email.toLowerCase().trim(), hashPassword(password), now);

  // Initialize standard weekly opening hours (09:00 - 22:00)
  const insertHour = db.prepare('INSERT OR IGNORE INTO tenant_hours (tenant_id, dow, open, close, closed) VALUES (?, ?, ?, ?, ?)');
  for (const dow of ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']) {
    insertHour.run(tenantId, dow, '09:00', '22:00', 0);
  }

  // Initialize starter categories
  const insertCat = db.prepare('INSERT OR IGNORE INTO categories (id, tenant_id, name, sort) VALUES (?, ?, ?, ?)');
  insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Main Dishes', 0);
  insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Sides & Extras', 1);
  insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Drinks', 2);

  // Initialize standard delivery zone
  db.prepare('INSERT OR IGNORE INTO delivery_zones (id, tenant_id, name, fee, sort) VALUES (?, ?, ?, ?, ?)')
    .run(`z-${randomBytes(4).toString('hex')}`, tenantId, 'Standard / Citywide Delivery', 1500, 0);

  // If upfront payment was made, record it
  if (amountPaid && Number(amountPaid) > 0) {
    const invId = `inv-${randomBytes(4).toString('hex')}`;
    db.prepare(`
      INSERT INTO tenant_invoices (id, tenant_id, plan, cycle, amount, reference, payment_method, status, recorded_by, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)
    `).run(
      invId, tenantId, selectedPlan, selectedCycle, Number(amountPaid),
      reference || `PAY-${Date.now()}`, paymentMethod || 'bank_transfer',
      actor?.name || 'Onboarding Agent', note || 'Initial subscription payment', now
    );
  }

  // Trigger welcome email asynchronously
  sendWelcomeEmail({
    to: email.toLowerCase().trim(),
    ownerName: ownerName.trim(),
    restaurantName: name.trim(),
    slug,
    tempPassword: password,
  }).catch((err) => console.error('[Welcome Email Error]', err));

  return ok({ tenant: { id: tenantId, slug, name, plan: selectedPlan } });
}

// ── BAMIETECH Team Management (Superadmin Only) ───────────────────────────────

export function listPlatformStaff(actor) {
  if (!isSuperAdminRole(actor?.role)) return fail('FORBIDDEN', 'Superadmin only.');
  const staff = db.prepare('SELECT id, name, email, role, active, created_at FROM staff WHERE tenant_id IS NULL ORDER BY created_at DESC').all();
  return ok({ staff });
}

export function createPlatformStaff(actor, { name, email, password, role }) {
  if (!isSuperAdminRole(actor?.role)) return fail('FORBIDDEN', 'Superadmin only.');
  if (!name || name.trim().length < 2) return fail('VALIDATION', 'Enter full name.', 'name');
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail.includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'email');
  if (!password || password.length < 8) return fail('VALIDATION', 'Password must be at least 8 characters.', 'password');
  if (!PLATFORM_ROLES.includes(role)) return fail('VALIDATION', 'Invalid internal role.', 'role');

  const exists = db.prepare('SELECT id FROM staff WHERE email = ?').get(cleanEmail);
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
  if (!isSuperAdminRole(actor?.role)) return fail('FORBIDDEN', 'Superadmin only.');
  if (actor.id === staffId) return fail('FORBIDDEN', 'You cannot delete your own administrative account.');

  db.prepare('DELETE FROM staff WHERE id = ? AND tenant_id IS NULL').run(staffId);
  return ok();
}

// ── Global Order Lookup (All Platform Staff) ──────────────────────────────────

export function lookupGlobalOrder(actor, { query }) {
  if (!isPlatformRole(actor?.role)) return fail('FORBIDDEN', 'Platform staff only.');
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

  const enriched = orders.map((o) => {
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id);
    return {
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
      items: items.map((it) => ({
        id: it.id,
        name: it.name,
        qty: it.qty,
        unitPrice: it.unit_price,
        modifiers: JSON.parse(it.modifiers || '[]'),
      })),
      tenant: {
        id: o.tenant_id,
        name: o.tenant_name,
        slug: o.tenant_slug,
        phone: o.tenant_phone,
        whatsapp: o.tenant_whatsapp,
      },
    };
  });

  return ok({ orders: enriched });
}

// ── Manual Subscriptions & Billing Ledger ─────────────────────────────────────

export function recordManualSubscription(actor, { tenantId, plan, cycle, amount, reference, paymentMethod, note }) {
  if (!canBillRole(actor?.role)) return fail('FORBIDDEN', 'Operations or Superadmin only.');

  const tenant = db.prepare('SELECT id, name FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) return fail('NOT_FOUND', 'Tenant restaurant not found.');

  const durationDays = cycle === 'yearly' ? 365 : cycle === 'half_yearly' ? 180 : 30;
  const now = Date.now();
  const renewsAt = new Date(now + durationDays * 86400000).toISOString();

  db.prepare(`
    UPDATE tenants
    SET plan = ?, subscription_status = 'active', subscription_renews_at = ?
    WHERE id = ?
  `).run(plan || 'growth', renewsAt, tenantId);

  const invId = `inv-${randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO tenant_invoices (id, tenant_id, plan, cycle, amount, reference, payment_method, status, recorded_by, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)
  `).run(
    invId, tenantId, plan || 'growth', cycle || 'monthly', Number(amount) || 0,
    reference || `MAN-${Date.now()}`, paymentMethod || 'bank_transfer',
    actor?.name || 'Platform Staff', note || '', now
  );

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ id: invId, renewsAt });
}

export function listTenantInvoices(actor, { tenantId }) {
  if (!isPlatformRole(actor?.role) && actor?.tenantId !== tenantId) {
    return fail('FORBIDDEN', 'Access denied.');
  }

  let invoices;
  if (tenantId) {
    invoices = db.prepare(`
      SELECT i.*, t.name as tenant_name, t.slug as tenant_slug
      FROM tenant_invoices i
      JOIN tenants t ON i.tenant_id = t.id
      WHERE i.tenant_id = ?
      ORDER BY i.created_at DESC
    `).all(tenantId);
  } else {
    invoices = db.prepare(`
      SELECT i.*, t.name as tenant_name, t.slug as tenant_slug
      FROM tenant_invoices i
      JOIN tenants t ON i.tenant_id = t.id
      ORDER BY i.created_at DESC
      LIMIT 100
    `).all();
  }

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


export function isPhoneVerified(tenantId, phone) {
  const row = db.prepare('SELECT verified_until FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, phone);
  return !!(row && row.verified_until && row.verified_until > Date.now());
}

export function checkPhone({ tenantId, phone }) {
  const row = db.prepare('SELECT verified_until FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, phone);
  const verified = !!(row && row.verified_until && row.verified_until > Date.now());
  return ok({ verified });
}

export async function requestOtp({ tenantId, phone }) {
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const now = Date.now();
  db.prepare(`
    INSERT INTO phone_verifications (tenant_id, phone, code, sent_at, attempts)
    VALUES (?, ?, ?, ?, 0)
    ON CONFLICT(tenant_id, phone) DO UPDATE SET code = excluded.code, sent_at = excluded.sent_at, attempts = 0
  `).run(tenantId, phone, code, now);

  const tenant = db.prepare('SELECT name FROM tenants WHERE id = ?').get(tenantId);
  const tenantName = tenant ? tenant.name : 'Restaurant';
  await sendSms({
    to: phone,
    message: `Your ${tenantName} verification code is ${code}. Valid for 10 minutes.`,
  });

  return ok({ resendInSec: 30, demoCode: code });
}

export function verifyOtp({ tenantId, phone, code }) {
  const row = db.prepare('SELECT * FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, phone);
  if (!row) return fail('NOT_FOUND', 'No verification requested for this phone.');

  if (row.code !== code) {
    db.prepare('UPDATE phone_verifications SET attempts = attempts + 1 WHERE tenant_id = ? AND phone = ?').run(tenantId, phone);
    return fail('INVALID_CODE', 'Incorrect verification code.');
  }

  const verifiedUntil = Date.now() + 30 * 86400000; // 30 days
  db.prepare('UPDATE phone_verifications SET verified_until = ? WHERE tenant_id = ? AND phone = ?').run(verifiedUntil, tenantId, phone);
  return ok({ verified: true });
}


// ── Phase 2: Rider Daily Shift & Cash Reconciliation ────────────────────────

export function getRiderReconciliation(actor, { tenantId, date }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const riders = db.prepare('SELECT id, name, phone, active FROM riders WHERE tenant_id = ? ORDER BY name ASC').all(tenantId);
  const now = Date.now();
  const targetDate = date ? new Date(date).getTime() : now;
  const startOfDay = new Date(targetDate).setHours(0, 0, 0, 0);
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
      rider: r,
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
  let totalAmount = 0;

  for (const oid of ids) {
    const o = db.prepare(`
      SELECT o.total FROM orders o
      JOIN deliveries d ON o.id = d.order_id
      WHERE o.id = ? AND o.tenant_id = ? AND d.rider_id = ? AND d.cash_remitted = 0
    `).get(oid, tenantId, riderId);

    if (o) {
      totalAmount += o.total;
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
  `).run(recId, tenantId, rider.id, rider.name, totalAmount, JSON.stringify(ids), now, actor.name, note || null);

  realtime.publish(`tenant:${tenantId}`, { event: 'orders.changed', tenantId });
  return ok({ message: `Successfully remitted ₦${totalAmount.toLocaleString()} from ${rider.name}.`, amount: totalAmount });
}

// ── Billing & Subscriptions ───────────────────────────────────────────────────

export const PLANS = [
  { id: 'pilot', name: 'Free Pilot', price: 0, orderLimit: 50, features: ['Up to 50 orders / month', 'Storefront ordering link', 'Kitchen Board alerts', 'Standard rider links'] },
  { id: 'growth', name: 'Growth', price: 15000, orderLimit: 'Unlimited', features: ['Unlimited orders', 'Custom brand colour & logo', 'WhatsApp Rider Links', 'Sales Reports & CSV Export', 'Unlimited staff accounts'] },
  { id: 'pro', name: 'Pro / Multi-Station', price: 30000, orderLimit: 'Unlimited', features: ['Everything in Growth', 'Dedicated Account Manager', 'Multiple Kitchen Station Boards', 'Priority WhatsApp Support'] },
];

export function getBillingInfo(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  const t = db.prepare('SELECT plan, subscription_status, subscription_renews_at, trial_ends_at FROM tenants WHERE id = ?').get(tenantId);
  if (!t) return fail('NOT_FOUND', 'Restaurant not found.');

  const invoices = db.prepare('SELECT id, plan, amount, reference, status, created_at as createdAt FROM tenant_invoices WHERE tenant_id = ? ORDER BY created_at DESC').all(tenantId);

  return ok({
    plan: t.plan || 'pilot',
    subscriptionStatus: t.subscription_status || 'active',
    trialEndsAt: t.trial_ends_at,
    renewsAt: t.subscription_renews_at,
    invoices,
    plans: PLANS,
  });
}

export function subscribePlan(actor, { tenantId, plan, reference }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  const selectedPlan = PLANS.find((p) => p.id === plan);
  if (!selectedPlan) return fail('VALIDATION', 'Invalid plan.');

  const now = Date.now();
  const renewsAt = new Date(now + 30 * 86400000).toISOString();
  db.prepare(`
    UPDATE tenants
    SET plan = ?, subscription_status = 'active', subscription_renews_at = ?
    WHERE id = ?
  `).run(plan, renewsAt, tenantId);

  if (selectedPlan.price > 0) {
    const invId = 'inv-' + randomBytes(4).toString('hex');
    db.prepare(`
      INSERT INTO tenant_invoices (id, tenant_id, plan, amount, reference, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'paid', ?)
    `).run(invId, tenantId, plan, selectedPlan.price, reference || `sub-${randomBytes(6).toString('hex')}`, now);
  }

  return getBillingInfo(actor, { tenantId });
}

// ── Self-Serve Signup ─────────────────────────────────────────────────────────

export function signupTenant(actor, { ownerName, email, password, restaurantName, city, phone, plan, cycle: _cycle }) {
  if (!ownerName || ownerName.trim().length < 2) return fail('VALIDATION', 'Enter your name.', 'ownerName');
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail.includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'email');
  if (!password || password.length < 8) return fail('VALIDATION', 'Password must be at least 8 characters.', 'password');
  const rName = (restaurantName || '').trim();
  if (rName.length < 2) return fail('VALIDATION', 'Enter your restaurant’s name.', 'restaurantName');
  if (!city || city.trim().length < 2) return fail('VALIDATION', 'Enter your city.', 'city');

  const staffExists = db.prepare('SELECT id FROM staff WHERE email = ?').get(cleanEmail);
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
  const now = Date.now();
  const trialEnds = new Date(now + 30 * 86400000).toISOString();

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
  `).run(tenantId, slug, code, rName, city.trim(), city.trim(), phone.trim(), trialEnds, now, plan || 'free');

  const staffId = `s-${randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
    VALUES (?, ?, ?, ?, ?, 'owner', 1, ?)
  `).run(staffId, tenantId, ownerName.trim(), cleanEmail, hashPassword(password), now);

  // Initialize standard weekly opening hours (09:00 - 22:00)
  const insertHour = db.prepare('INSERT OR IGNORE INTO tenant_hours (tenant_id, dow, open, close, closed) VALUES (?, ?, ?, ?, ?)');
  for (const dow of ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']) {
    insertHour.run(tenantId, dow, '09:00', '22:00', 0);
  }

  // Initialize starter categories
  const insertCat = db.prepare('INSERT OR IGNORE INTO categories (id, tenant_id, name, sort) VALUES (?, ?, ?, ?)');
  insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Main Dishes', 0);
  insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Sides & Extras', 1);
  insertCat.run(`cat-${randomBytes(4).toString('hex')}`, tenantId, 'Drinks', 2);

  // Initialize standard delivery zone
  db.prepare('INSERT OR IGNORE INTO delivery_zones (id, tenant_id, name, fee, sort) VALUES (?, ?, ?, ?, ?)')
    .run(`z-${randomBytes(4).toString('hex')}`, tenantId, 'Standard / Citywide Delivery', 1500, 0);

  const sessionToken = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, staff_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sessionToken, staffId, now, now + 30 * 86400000);

  const session = {
    id: staffId,
    name: ownerName.trim(),
    email: cleanEmail,
    role: 'owner',
    tenantId,
    tenantSlug: slug,
    token: sessionToken,
  };

  // Trigger welcome email asynchronously
  sendWelcomeEmail({
    to: cleanEmail,
    ownerName: ownerName.trim(),
    restaurantName: rName,
    slug,
  }).catch((err) => console.error('[Welcome Email Error]', err));

  return ok({
    tenant: { id: tenantId, slug, name: rName },
    session,
  });
}

// ── Password Reset ────────────────────────────────────────────────────────────

export async function requestPasswordReset({ email }) {
  if (!email || !String(email).includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'email');
  const staff = db.prepare('SELECT id, name, email FROM staff WHERE lower(email) = lower(?) AND active = 1').get(email.trim());
  if (!staff) {
    return ok({ sent: true });
  }

  const token = randomBytes(24).toString('hex');
  const expiresAt = Date.now() + 60 * 60 * 1000;
  db.prepare('INSERT INTO password_resets (token, staff_id, expires_at) VALUES (?, ?, ?)')
    .run(token, staff.id, expiresAt);

  const resetLink = `https://rorder.shop/staff/reset-password?token=${token}`;
  sendPasswordResetEmail({
    to: staff.email,
    name: staff.name,
    resetLink,
  }).catch((err) => console.error('[Password Reset Email Error]', err));

  console.log(`[Password Reset] Reset link token for ${staff.email}: ${token}`);
  return ok({ sent: true, demoToken: token });
}

export function resetPassword({ token, newPassword }) {
  if (!token) return fail('VALIDATION', 'Reset token is required.');
  if (!newPassword || newPassword.length < 8) return fail('VALIDATION', 'Password must be at least 8 characters.', 'newPassword');

  const reset = db.prepare('SELECT staff_id, expires_at FROM password_resets WHERE token = ?').get(token);
  if (!reset) return fail('NOT_FOUND', 'This password reset link is invalid or has expired.');
  if (reset.expires_at < Date.now()) {
    db.prepare('DELETE FROM password_resets WHERE token = ?').run(token);
    return fail('EXPIRED', 'This reset link has expired. Request a new one.');
  }

  db.prepare('UPDATE staff SET password = ? WHERE id = ?').run(hashPassword(newPassword), reset.staff_id);
  db.prepare('DELETE FROM password_resets WHERE token = ?').run(token);
  return ok({ message: 'Password reset successfully. You can now sign in.' });
}

// ── Diagnostics & Communication ──────────────────────────────────────────────

export async function sendTestEmail(actor, { recipient }) {
  if (!isSuperAdminRole(actor?.role) && actor?.role !== 'platform_admin') {
    return fail('FORBIDDEN', 'Superadmin only.');
  }
  const clean = String(recipient || '').trim().toLowerCase();
  if (!clean.includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'recipient');
  const res = await sendTestEmailService({ to: clean });
  return ok({ ...res });
}

export function listEmailLogs(actor, { limit = 50 } = {}) {
  if (!isPlatformRole(actor?.role)) {
    return fail('FORBIDDEN', 'Platform staff only.');
  }
  const logs = listEmailLogsService(limit);
  return ok({ logs });
}
