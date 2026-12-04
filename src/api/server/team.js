import { authorize, fail, isStr, ok, publicStaff, uid } from './util';

const ASSIGNABLE_ROLES = ['owner', 'manager', 'kitchen'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Only owners (and platform admins) manage who can sign in to a restaurant.
const OWNERS = ['owner', 'platform_admin'];

export function listTeam(db, actor, { tenantId }) {
  const denied = authorize(actor, tenantId, OWNERS);
  if (denied) return [db, denied];
  return [db, ok({ team: db.staff.filter((s) => s.tenantId === tenantId).map(publicStaff) })];
}

const tempPassword = () => `${uid()}-${uid()}`;

export function inviteStaff(db, actor, { tenantId, name, email, role }) {
  const denied = authorize(actor, tenantId, OWNERS);
  if (denied) return [db, denied];
  if (!isStr(name, 2, 80)) return [db, fail('VALIDATION', 'Enter the person’s name.', 'name')];
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  if (!EMAIL.test(cleanEmail)) return [db, fail('VALIDATION', 'Enter a valid email address.', 'email')];
  if (!ASSIGNABLE_ROLES.includes(role)) return [db, fail('VALIDATION', 'Choose a role.', 'role')];
  if (db.staff.some((s) => s.email === cleanEmail)) return [db, fail('CONFLICT', 'Someone with that email already has an account.', 'email')];
  // Real backend: email an invitation link instead of showing a password.
  const password = tempPassword();
  const member = { id: uid('u-'), name: name.trim(), email: cleanEmail, password, role, tenantId, active: true };
  return [{ ...db, staff: [...db.staff, member] }, ok({ member: publicStaff(member), tempPassword: password })];
}

function activeOwners(db, tenantId) {
  return db.staff.filter((s) => s.tenantId === tenantId && s.role === 'owner' && s.active);
}

export function setStaffRole(db, actor, { staffId, role }) {
  const target = db.staff.find((s) => s.id === staffId);
  if (!target) return [db, fail('NOT_FOUND', 'Team member not found.')];
  const denied = authorize(actor, target.tenantId, OWNERS);
  if (denied) return [db, denied];
  if (!ASSIGNABLE_ROLES.includes(role)) return [db, fail('VALIDATION', 'Choose a role.')];
  if (target.id === actor.id) return [db, fail('CONFLICT', 'You cannot change your own role.')];
  if (target.role === 'owner' && role !== 'owner' && activeOwners(db, target.tenantId).length <= 1) {
    return [db, fail('CONFLICT', 'A restaurant needs at least one owner.')];
  }
  return [{ ...db, staff: db.staff.map((s) => (s.id === staffId ? { ...s, role } : s)) }, ok()];
}

export function setStaffActive(db, actor, { staffId, active }) {
  const target = db.staff.find((s) => s.id === staffId);
  if (!target) return [db, fail('NOT_FOUND', 'Team member not found.')];
  const denied = authorize(actor, target.tenantId, OWNERS);
  if (denied) return [db, denied];
  if (target.id === actor.id) return [db, fail('CONFLICT', 'You cannot deactivate your own account.')];
  if (!active && target.role === 'owner' && activeOwners(db, target.tenantId).length <= 1) {
    return [db, fail('CONFLICT', 'A restaurant needs at least one active owner.')];
  }
  return [{ ...db, staff: db.staff.map((s) => (s.id === staffId ? { ...s, active: !!active } : s)) }, ok()];
}

export function resetStaffPassword(db, actor, { staffId }) {
  const target = db.staff.find((s) => s.id === staffId);
  if (!target) return [db, fail('NOT_FOUND', 'Team member not found.')];
  const denied = authorize(actor, target.tenantId, OWNERS);
  if (denied) return [db, denied];
  const password = tempPassword();
  return [{ ...db, staff: db.staff.map((s) => (s.id === staffId ? { ...s, password } : s)) }, ok({ tempPassword: password })];
}

export function updateStaff(db, actor, { staffId, patch }) {
  if (!patch || typeof patch !== 'object') return [db, fail('VALIDATION', 'Invalid update.')];
  let nextDb = db;
  if ('role' in patch) {
    const [d1, r1] = setStaffRole(nextDb, actor, { staffId, role: patch.role });
    if (!r1.ok) return [d1, r1];
    nextDb = d1;
  }
  if ('active' in patch) {
    const [d2, r2] = setStaffActive(nextDb, actor, { staffId, active: patch.active });
    if (!r2.ok) return [d2, r2];
    nextDb = d2;
  }
  return [nextDb, ok()];
}

export function deleteStaff(db, actor, { staffId }) {
  const target = db.staff.find((s) => s.id === staffId);
  if (!target) return [db, fail('NOT_FOUND', 'Team member not found.')];
  const denied = authorize(actor, target.tenantId, OWNERS);
  if (denied) return [db, denied];
  if (target.id === actor.id) return [db, fail('CONFLICT', 'You cannot delete your own account.')];
  if (target.role === 'owner' && target.active && activeOwners(db, target.tenantId).length <= 1) {
    return [db, fail('CONFLICT', 'A restaurant needs at least one active owner.')];
  }
  return [{ ...db, staff: db.staff.filter((s) => s.id !== staffId) }, ok()];
}
