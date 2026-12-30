import { randomBytes } from 'node:crypto';
import { db, withTransaction } from '../db.js';
import { sendPasswordResetEmail } from '../email.js';
import { clearRateLimit, fail, hashPassword, hashToken, hitRateLimit, ok, verifyPassword } from './utils.js';

export async function login({ email, password, clientIp = 'global' }) {
  const cleanEmail = String(email || '').toLowerCase().trim();
  if (!cleanEmail) return fail('INVALID_CREDENTIALS', 'Email or password not recognised.');

  const rlKey = `${clientIp}:${cleanEmail}`;
  const rl = await hitRateLimit('login', rlKey, 5, 10 * 60 * 1000);
  const rlEmail = await hitRateLimit('login_email', cleanEmail, 15, 15 * 60 * 1000);
  const rlIp = await hitRateLimit('login_ip', clientIp, 25, 10 * 60 * 1000);
  if (rl.limited || rlEmail.limited || rlIp.limited) {
    return fail('RATE_LIMITED', 'Too many sign-in attempts. Please wait a few minutes and try again.');
  }

  const s = await db.prepare('SELECT * FROM staff WHERE lower(email) = ? AND active = 1').get(cleanEmail);
  if (!s || !verifyPassword(password, s.password)) {
    return fail('INVALID_CREDENTIALS', 'Email or password not recognised.');
  }

  await clearRateLimit('login', rlKey);
  await clearRateLimit('login_email', cleanEmail);

  const token = randomBytes(24).toString('hex');
  const now = Date.now();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000; // 30 days

  await db.prepare('INSERT INTO sessions (token, staff_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    hashToken(token), s.id, now, expiresAt
  );

  const t = s.tenant_id ? await db.prepare('SELECT slug FROM tenants WHERE id = ?').get(s.tenant_id) : null;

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

export async function logout(actor, token) {
  if (token) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
  }
  return ok();
}

export function getSession(actor) {
  if (!actor) return ok({ session: null });
  return ok({ session: actor });
}

export async function requestPasswordReset({ email }) {
  if (!email || !String(email).includes('@')) return fail('VALIDATION', 'Enter a valid email address.', 'email');
  const cleanEmail = email.trim().toLowerCase();

  const rl = await hitRateLimit('pwd_reset', cleanEmail, 5, 60 * 60 * 1000);
  if (rl.limited) {
    return ok({ sent: true });
  }

  const staff = await db.prepare('SELECT id, name, email FROM staff WHERE lower(email) = ? AND active = 1').get(cleanEmail);
  if (!staff) {
    return ok({ sent: true });
  }

  const token = randomBytes(24).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = Date.now() + 60 * 60 * 1000;

  await withTransaction(async () => {
    await db.prepare('DELETE FROM password_resets WHERE staff_id = ?').run(staff.id);
    await db.prepare('INSERT INTO password_resets (token, staff_id, expires_at) VALUES (?, ?, ?)')
      .run(tokenHash, staff.id, expiresAt);
  });

  const baseUrl = (process.env.APP_BASE_URL || 'https://roder.com.ng').replace(/\/+$/, '');
  const resetLink = `${baseUrl}/staff/reset-password?token=${token}`;
  sendPasswordResetEmail({
    to: staff.email,
    name: staff.name,
    resetLink,
  }).catch((err) => console.error('[Password Reset Email Error]', err));

  return ok({ sent: true });
}

export async function resetPassword({ token, newPassword }) {
  if (!token) return fail('VALIDATION', 'Reset token is required.');
  if (!newPassword || String(newPassword).length < 8) {
    return fail('VALIDATION', 'Password must be at least 8 characters.', 'newPassword');
  }

  const tokenHash = hashToken(String(token).trim());
  const now = Date.now();

  return withTransaction(async () => {
    const reset = await db.prepare('SELECT staff_id, expires_at FROM password_resets WHERE token = ?').get(tokenHash);
    if (!reset) return fail('NOT_FOUND', 'This password reset link is invalid or has expired.');
    if (reset.expires_at < now) {
      await db.prepare('DELETE FROM password_resets WHERE token = ?').run(tokenHash);
      return fail('EXPIRED', 'This reset link has expired. Request a new one.');
    }

    await db.prepare('UPDATE staff SET password = ? WHERE id = ?').run(hashPassword(newPassword), reset.staff_id);
    await db.prepare('DELETE FROM password_resets WHERE token = ?').run(tokenHash);
    await db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(reset.staff_id);
    return ok({ message: 'Password reset successfully. You can now sign in.' });
  });
}

export async function updateAccountCredentials(actor, { currentPassword, newEmail, newPassword, currentSessionToken } = {}) {
  if (!actor) return fail('UNAUTHORIZED', 'Sign in first.');
  const staffId = actor.id || actor.staffId;
  if (!staffId) return fail('UNAUTHORIZED', 'Missing account identity.');

  if (!currentPassword || typeof currentPassword !== 'string') {
    return fail('VALIDATION', 'Enter your current password to confirm changes.', 'currentPassword');
  }
  if (currentPassword.length > 128) {
    return fail('VALIDATION', 'Current password is too long.', 'currentPassword');
  }

  const rl = await hitRateLimit('acct_creds', staffId, 5, 10 * 60 * 1000);
  if (rl.limited) {
    return fail('RATE_LIMITED', 'Too many failed password attempts. Please wait a few minutes and try again.', 'currentPassword');
  }

  const staff = await db.prepare('SELECT id, name, email, password, role, tenant_id FROM staff WHERE id = ? AND active = 1').get(staffId);
  if (!staff) return fail('NOT_FOUND', 'Account not found.');

  if (!verifyPassword(currentPassword, staff.password)) {
    return fail('INVALID_CREDENTIALS', 'Current password is incorrect.', 'currentPassword');
  }

  await clearRateLimit('acct_creds', staffId);

  const wantsEmail = newEmail !== undefined && String(newEmail).trim() !== '' && String(newEmail).trim().toLowerCase() !== String(staff.email).toLowerCase();
  const wantsPassword = newPassword !== undefined && String(newPassword) !== '';

  if (!wantsEmail && !wantsPassword) {
    return fail('VALIDATION', 'Enter a new email address or a new password to update.');
  }

  let cleanEmail = staff.email;
  if (wantsEmail) {
    cleanEmail = String(newEmail).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail) || cleanEmail.length > 120) {
      return fail('VALIDATION', 'Enter a valid email address.', 'newEmail');
    }
  }

  if (wantsPassword) {
    const pwStr = String(newPassword);
    if (pwStr.length < 8) {
      return fail('VALIDATION', 'New password must be at least 8 characters.', 'newPassword');
    }
    if (pwStr.length > 128) {
      return fail('VALIDATION', 'New password must be 128 characters or fewer.', 'newPassword');
    }
  }

  const res = await withTransaction(async () => {
    if (wantsEmail) {
      const taken = await db.prepare('SELECT id FROM staff WHERE lower(email) = ? AND id != ?').get(cleanEmail, staff.id);
      if (taken) {
        return fail('CONFLICT', 'That email address is already registered to another account.', 'newEmail');
      }
      await db.prepare('UPDATE staff SET email = ? WHERE id = ?').run(cleanEmail, staff.id);
    }

    if (wantsPassword) {
      await db.prepare('UPDATE staff SET password = ? WHERE id = ?').run(hashPassword(String(newPassword)), staff.id);
      if (currentSessionToken) {
        await db.prepare('DELETE FROM sessions WHERE staff_id = ? AND token != ?').run(staff.id, hashToken(currentSessionToken));
      } else {
        await db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staff.id);
      }
    }

    return ok({
      email: cleanEmail,
      emailChanged: wantsEmail,
      passwordChanged: wantsPassword,
    });
  });

  if (res.ok) {
    console.info('[Account Security]', JSON.stringify({
      staffId: staff.id,
      emailChanged: wantsEmail,
      passwordChanged: wantsPassword,
    }));
  }

  return res;
}

