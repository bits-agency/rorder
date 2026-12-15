import { randomBytes } from 'node:crypto';
import { db, withTransaction } from '../db.js';
import { PHONE_PATTERN, samePhone } from '../../src/utils/pricing.js';
import { getPlan, isStaffLimitReached } from '../../src/data/plans.js';
import { authorize, fail, hashPassword, isTenantStr, normalizePlanId, ok, STAFF_ASSIGNABLE_ROLES } from './utils.js';

export async function listTeam(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'platform_admin']);
  if (denied) return denied;

  const rows = await db.prepare('SELECT id, name, email, role, active, created_at AS "createdAt" FROM staff WHERE tenant_id = ?').all(tenantId);
  const staff = rows.map((r) => ({ ...r, active: !!r.active }));
  return ok({ team: staff, staff });
}

export async function inviteStaff(actor, { tenantId, name, email, role, password }) {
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

  const tenant = await db.prepare('SELECT plan FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) return fail('NOT_FOUND', 'Restaurant not found.');
  const activeCount = (await db.prepare('SELECT count(*) as c FROM staff WHERE tenant_id = ? AND active = 1').get(tenantId)).c;
  const planId = normalizePlanId(tenant.plan);
  if (isStaffLimitReached(planId, activeCount)) {
    const plan = getPlan(planId);
    return fail(
      'PLAN_LIMIT',
      `Your ${plan.name} plan includes up to ${plan.staffCap} active team member${plan.staffCap === 1 ? '' : 's'}. Upgrade your plan to invite more staff.`,
      'plan'
    );
  }

  const exists = await db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(cleanEmail);
  if (exists) return fail('CONFLICT', 'An account with this email already exists.', 'email');

  const id = `s-${randomBytes(4).toString('hex')}`;
  const rawPassword = password || `pass-${randomBytes(6).toString('hex')}`;
  const hashedPassword = hashPassword(rawPassword);
  await db.prepare(`
    INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `).run(id, tenantId, name.trim(), cleanEmail, hashedPassword, role, Date.now());

  return ok({ member: { id, name: name.trim(), email: cleanEmail, role, active: true }, tempPassword: rawPassword });
}

export async function setStaffRole(actor, { staffId, role }) {
  const target = await db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target || target.tenant_id == null) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (!STAFF_ASSIGNABLE_ROLES.includes(role)) return fail('VALIDATION', 'Invalid role.');
  if (target.id === actor.id) return fail('CONFLICT', 'You cannot change your own role.');
  if (target.role === 'owner' && role !== 'owner') {
    const ownerCount = (await db.prepare("SELECT count(*) as c FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1").get(target.tenant_id)).c;
    if (ownerCount <= 1) return fail('CONFLICT', 'A restaurant needs at least one owner.');
  }
  await db.prepare('UPDATE staff SET role = ? WHERE id = ? AND tenant_id = ?').run(role, staffId, target.tenant_id);
  return ok();
}

export async function setStaffActive(actor, { staffId, active }) {
  const target = await db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target || target.tenant_id == null) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (target.id === actor.id) return fail('CONFLICT', 'You cannot deactivate your own account.');
  if (!active && target.role === 'owner') {
    const ownerCount = (await db.prepare("SELECT count(*) as c FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1").get(target.tenant_id)).c;
    if (ownerCount <= 1) return fail('CONFLICT', 'A restaurant needs at least one active owner.');
  }
  if (active && !target.active) {
    const tenant = await db.prepare('SELECT plan FROM tenants WHERE id = ?').get(target.tenant_id);
    const activeCount = (await db.prepare('SELECT count(*) as c FROM staff WHERE tenant_id = ? AND active = 1').get(target.tenant_id)).c;
    const planId = normalizePlanId(tenant?.plan);
    if (isStaffLimitReached(planId, activeCount)) {
      const plan = getPlan(planId);
      return fail(
        'PLAN_LIMIT',
        `Your ${plan.name} plan allows up to ${plan.staffCap} active team member${plan.staffCap === 1 ? '' : 's'}. Upgrade your plan to reactivate this account.`,
        'plan'
      );
    }
  }
  await withTransaction(async () => {
    await db.prepare('UPDATE staff SET active = ? WHERE id = ? AND tenant_id = ?').run(active ? 1 : 0, staffId, target.tenant_id);
    if (!active) {
      await db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
    }
  });
  return ok();
}

export async function resetStaffPassword(actor, { staffId }) {
  const target = await db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!target || target.tenant_id == null) return fail('NOT_FOUND', 'Team member not found.');
  const denied = authorize(actor, target.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  const tempPassword = `pass-${randomBytes(6).toString('hex')}`;
  await withTransaction(async () => {
    await db.prepare('UPDATE staff SET password = ? WHERE id = ? AND tenant_id = ?').run(hashPassword(tempPassword), staffId, target.tenant_id);
    await db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
  });
  return ok({ tempPassword });
}

export async function updateStaff(actor, { staffId, patch }) {
  const s = await db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!s || s.tenant_id == null) return fail('NOT_FOUND', 'Staff member not found.');

  const denied = authorize(actor, s.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (!patch || typeof patch !== 'object') return fail('VALIDATION', 'Invalid update.');

  if ('role' in patch) {
    const res = await setStaffRole(actor, { staffId, role: patch.role });
    if (!res.ok) return res;
  }
  if ('active' in patch) {
    const res = await setStaffActive(actor, { staffId, active: patch.active });
    if (!res.ok) return res;
  }

  return ok();
}

export async function deleteStaff(actor, { staffId }) {
  const s = await db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!s || s.tenant_id == null) return fail('NOT_FOUND', 'Staff member not found.');

  const denied = authorize(actor, s.tenant_id, ['owner', 'platform_admin']);
  if (denied) return denied;
  if (s.id === actor.id) return fail('CONFLICT', 'You cannot delete your own account.');
  if (s.role === 'owner' && s.active) {
    const ownerCount = (await db.prepare("SELECT count(*) as c FROM staff WHERE tenant_id = ? AND role = 'owner' AND active = 1").get(s.tenant_id)).c;
    if (ownerCount <= 1) return fail('CONFLICT', 'A restaurant needs at least one active owner.');
  }

  await withTransaction(async () => {
    await db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
    await db.prepare('DELETE FROM staff WHERE id = ? AND tenant_id = ?').run(staffId, s.tenant_id);
  });
  return ok();
}

// ── Riders Management ─────────────────────────────────────────────────────────

export async function listRiders(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const rows = await db.prepare('SELECT id, name, phone, active FROM riders WHERE tenant_id = ?').all(tenantId);
  return ok({ riders: rows.map((r) => ({ ...r, active: !!r.active })) });
}

export async function saveRider(actor, { tenantId, rider }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!rider || !isTenantStr(rider.name, 2, 60)) return fail('VALIDATION', 'Enter the rider’s name.', 'name');
  if (!PHONE_PATTERN.test(String(rider.phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');

  const id = rider.id || `r-${randomBytes(4).toString('hex')}`;
  if (rider.id) {
    const existing = await db.prepare('SELECT id, tenant_id FROM riders WHERE id = ?').get(id);
    if (existing && existing.tenant_id !== tenantId) {
      return fail('NOT_FOUND', 'Rider not found.');
    }
    if (existing) {
      await db.prepare('UPDATE riders SET name = ?, phone = ?, active = ? WHERE id = ? AND tenant_id = ?')
        .run(rider.name.trim(), rider.phone.trim(), rider.active !== false ? 1 : 0, id, tenantId);
      return ok();
    }
  }

  await db.prepare('INSERT INTO riders (id, tenant_id, name, phone, active) VALUES (?, ?, ?, ?, ?)')
    .run(id, tenantId, rider.name.trim(), rider.phone.trim(), rider.active !== false ? 1 : 0);

  return ok();
}

export async function deleteRider(actor, { tenantId, riderId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  await db.prepare('DELETE FROM riders WHERE id = ? AND tenant_id = ?').run(riderId, tenantId);
  return ok();
}

export async function addRider(actor, { tenantId, name, phone }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!isTenantStr(name, 2, 60)) return fail('VALIDATION', 'Enter the rider’s name.', 'name');
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');

  const existing = await db.prepare('SELECT phone FROM riders WHERE tenant_id = ?').all(tenantId);
  if (existing.some((r) => samePhone(r.phone, phone))) {
    return fail('CONFLICT', 'A rider with that phone number already exists.', 'phone');
  }

  const riderId = 'r-' + randomBytes(4).toString('hex');
  await db.prepare('INSERT INTO riders (id, tenant_id, name, phone, active) VALUES (?, ?, ?, ?, 1)')
    .run(riderId, tenantId, name.trim(), phone.trim());

  const rider = { id: riderId, name: name.trim(), phone: phone.trim(), active: true };
  return ok({ rider });
}

export async function setRiderActive(actor, { riderId, active }) {
  const r = await db.prepare('SELECT tenant_id FROM riders WHERE id = ?').get(riderId);
  if (!r) return fail('NOT_FOUND', 'Rider not found.');
  const denied = authorize(actor, r.tenant_id, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  await db.prepare('UPDATE riders SET active = ? WHERE id = ?').run(active ? 1 : 0, riderId);
  return ok();
}

