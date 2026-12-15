import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { db } from '../db.js';
import { getPlan, getPlanPrice, PLANS } from '../../src/data/plans.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WAT_MS = 60 * 60 * 1000;
export const isTenantStr = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
export const isTenantInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
export const isTenantImg = (v) => v === '' || (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('/uploads/') || (v.startsWith('data:image/') && v.length < 400_000)));
export function isSuperAdminRole(role) { return role === 'platform_admin' || role === 'super_admin'; }
export function canBillRole(role) { return isSuperAdminRole(role) || role === 'operations_onboarding'; }
export { PLANS, getPlan, getPlanPrice };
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

export function hashToken(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex');
}

export function normalizePlanId(plan) {
  if (!plan || plan === 'pilot' || plan === 'free') return 'free';
  if (plan === 'pro' || plan === 'enterprise') return 'enterprise';
  if (plan === 'growth') return 'growth';
  return null;
}

export async function hitRateLimit(scope, key, max, windowMs) {
  const now = Date.now();
  const row = await db.prepare('SELECT count, reset_at FROM rate_limits WHERE scope = ? AND key = ?').get(scope, key);
  if (!row || row.reset_at <= now) {
    await db.prepare(`
      INSERT INTO rate_limits (scope, key, count, reset_at)
      VALUES (?, ?, 1, ?)
      ON CONFLICT(scope, key) DO UPDATE SET count = 1, reset_at = excluded.reset_at
    `).run(scope, key, now + windowMs);
    return { limited: false, remaining: max - 1 };
  }
  if (row.count >= max) {
    return { limited: true, remaining: 0 };
  }
  await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE scope = ? AND key = ?').run(scope, key);
  return { limited: false, remaining: max - (row.count + 1) };
}

export async function clearRateLimit(scope, key) {
  await db.prepare('DELETE FROM rate_limits WHERE scope = ? AND key = ?').run(scope, key);
}

export const ok = (extra = {}) => ({ ok: true, ...extra });
export const fail = (code, error, field) => ({ ok: false, code, error, ...(field ? { field } : {}) });

export const PLATFORM_ROLES = ['platform_admin', 'super_admin', 'operations_onboarding', 'support_agent'];
export const STAFF_ASSIGNABLE_ROLES = ['owner', 'manager', 'kitchen'];

export function isPlatformActor(actor) {
  return !!actor && actor.tenantId == null && PLATFORM_ROLES.includes(actor.role);
}

export async function getActorFromSession(token) {
  if (!token) return null;
  const row = await db.prepare(`
    SELECT s.id, s.tenant_id AS "tenantId", s.name, s.email, s.role, s.active, t.slug AS "tenantSlug"
    FROM sessions sess
    JOIN staff s ON sess.staff_id = s.id
    LEFT JOIN tenants t ON s.tenant_id = t.id
    WHERE sess.token = ? AND sess.expires_at > ? AND s.active = 1
  `).get(hashToken(token), Date.now());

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

