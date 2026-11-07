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
