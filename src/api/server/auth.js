import { fail, ok, hitLimit, actorOf } from './util';

const LOGIN_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 };

// Throttled per email so a guessed password cannot be brute-forced from the login form.
export function login(db, _actor, { email, password }, now) {
  const key = String(email ?? '').trim().toLowerCase();
  const limit = hitLimit(db, 'login', key, LOGIN_LIMIT, now);
  if (limit.limited) {
    return [limit.db, fail('RATE_LIMITED', 'Too many sign-in attempts. Please wait a few minutes and try again.')];
  }
  const staff = db.staff.find((s) => s.email === key && s.password === password && s.active);
  if (!staff) return [limit.db, fail('INVALID_CREDENTIALS', 'Email or password is incorrect.')];
  const cleared = { ...limit.db, limits: { ...limit.db.limits, login: { ...limit.db.limits.login, [key]: undefined } } };
  return [{ ...cleared, session: { staffId: staff.id, at: now } }, ok({ session: actorOf({ ...limit.db, session: { staffId: staff.id } }) })];
}

export function logout(db) {
  return [{ ...db, session: null }, ok()];
}

export function getSession(db) {
  const actor = actorOf(db);
  return [db, ok({ session: actor })];
}

export function requestPasswordReset(db, _actor, { email }) {
  if (!email || !String(email).includes('@')) return [db, fail('VALIDATION', 'Enter a valid email address.', 'email')];
  const staff = db.staff.find((s) => s.email.toLowerCase() === email.trim().toLowerCase() && s.active);
  if (!staff) return [db, ok({ sent: true })];
  const token = 'mock-reset-' + Math.random().toString(36).substring(2, 10);
  const reset = { token, staffId: staff.id, expiresAt: Date.now() + 3600000 };
  const resets = [...(db.passwordResets || []), reset];
  return [{ ...db, passwordResets: resets }, ok({ sent: true, demoToken: token, message: 'Reset token generated.' })];
}

export function resetPassword(db, _actor, { token, newPassword }) {
  if (!token) return [db, fail('VALIDATION', 'Reset token is required.')];
  if (!newPassword || newPassword.length < 8) return [db, fail('VALIDATION', 'Password must be at least 8 characters.', 'newPassword')];
  const resets = db.passwordResets || [];
  const reset = resets.find((r) => r.token === token.trim());
  if (!reset) return [db, fail('NOT_FOUND', 'This password reset link is invalid or has expired.')];
  if (reset.expiresAt < Date.now()) {
    return [{ ...db, passwordResets: resets.filter((r) => r.token !== token) }, fail('EXPIRED', 'This reset link has expired.')];
  }
  const staff = db.staff.map((s) => s.id === reset.staffId ? { ...s, password: newPassword } : s);
  return [{ ...db, staff, passwordResets: resets.filter((r) => r.token !== token) }, ok({ message: 'Password reset successfully. You can now sign in.' })];
}

export function updateAccountCredentials(db, actor, { currentPassword, newEmail, newPassword }) {
  if (!actor) return [db, fail('UNAUTHORIZED', 'Sign in first.')];
  const staff = db.staff.find((s) => s.id === actor.id && s.active);
  if (!staff) return [db, fail('NOT_FOUND', 'Account not found.')];
  if (!currentPassword || staff.password !== currentPassword) {
    return [db, fail('INVALID_CREDENTIALS', 'Current password is incorrect.', 'currentPassword')];
  }
  const cleanEmail = newEmail ? String(newEmail).trim().toLowerCase() : staff.email;
  const wantsEmail = cleanEmail !== staff.email.toLowerCase();
  const wantsPassword = Boolean(newPassword);
  if (!wantsEmail && !wantsPassword) {
    return [db, fail('VALIDATION', 'Enter a new email address or a new password to update.')];
  }
  if (wantsEmail && db.staff.some((s) => s.id !== staff.id && s.email.toLowerCase() === cleanEmail)) {
    return [db, fail('CONFLICT', 'That email address is already registered to another account.', 'newEmail')];
  }
  if (wantsPassword && String(newPassword).length < 8) {
    return [db, fail('VALIDATION', 'New password must be at least 8 characters.', 'newPassword')];
  }
  const nextStaff = db.staff.map((s) => (
    s.id === staff.id
      ? { ...s, ...(wantsEmail ? { email: cleanEmail } : {}), ...(wantsPassword ? { password: String(newPassword) } : {}) }
      : s
  ));
  return [{ ...db, staff: nextStaff }, ok({ email: cleanEmail, emailChanged: wantsEmail, passwordChanged: wantsPassword })];
}
