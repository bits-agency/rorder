import { randomInt } from 'node:crypto';
import { db } from '../db.js';
import { sendSms } from '../sms.js';
import { PHONE_PATTERN, phoneDigits } from '../../src/utils/pricing.js';
import { DAY_MS, fail, hashToken, ok } from './utils.js';

function phoneKey(phone) {
  const digits = phoneDigits(phone);
  return digits.length >= 10 ? digits.slice(-10) : String(phone || '').trim();
}

export async function isPhoneVerified(tenantId, phone) {
  const key = phoneKey(phone);
  const row = await db.prepare('SELECT verified_until FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, key);
  return !!(row && row.verified_until && row.verified_until > Date.now());
}

export async function checkPhone({ tenantId, phone }) {
  return ok({ verified: await isPhoneVerified(tenantId, phone) });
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
  const existing = await db.prepare('SELECT * FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, key);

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

  await db.prepare(`
    INSERT INTO phone_verifications (tenant_id, phone, code, sent_at, attempts, daily_count, daily_reset_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(tenant_id, phone) DO UPDATE SET
      code = excluded.code,
      sent_at = excluded.sent_at,
      attempts = 0,
      daily_count = excluded.daily_count,
      daily_reset_at = excluded.daily_reset_at
  `).run(tenantId, key, codeHash, now, dailyCount, dailyResetAt);

  const tenant = await db.prepare('SELECT name FROM tenants WHERE id = ?').get(tenantId);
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

export async function verifyOtp({ tenantId, phone, code }) {
  const key = phoneKey(phone);
  const row = await db.prepare('SELECT * FROM phone_verifications WHERE tenant_id = ? AND phone = ?').get(tenantId, key);
  const now = Date.now();

  if (!row || !row.code || now - row.sent_at > OTP_TTL_MS) {
    return fail('EXPIRED', 'That code has expired. Request a new one.', 'code');
  }
  if ((row.attempts || 0) >= OTP_MAX_ATTEMPTS) {
    return fail('RATE_LIMITED', 'Too many wrong attempts. Request a new code.', 'code');
  }

  const submittedHash = hashToken(String(code ?? '').trim());
  if (row.code !== submittedHash) {
    await db.prepare('UPDATE phone_verifications SET attempts = attempts + 1 WHERE tenant_id = ? AND phone = ?').run(tenantId, key);
    return fail('INVALID_CODE', 'That code is not correct.', 'code');
  }

  const verifiedUntil = now + 30 * 86400000;
  await db.prepare("UPDATE phone_verifications SET verified_until = ?, code = '', attempts = 0 WHERE tenant_id = ? AND phone = ?")
    .run(verifiedUntil, tenantId, key);
  return ok({ verified: true });
}

