import { PHONE_PATTERN, phoneDigits } from '../../utils/pricing';
import { fail, hitLimit, ok } from './util';

const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_MS = 30 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;
const VERIFIED_FOR_MS = 30 * 24 * 60 * 60 * 1000;

const key = (tenantId, phone) => `${tenantId}:${phoneDigits(phone).slice(-10)}`;

export function isPhoneVerified(db, tenantId, phone, now) {
  const until = db.verified[key(tenantId, phone)];
  return !!until && until > now;
}

export function checkPhone(db, _actor, { tenantId, phone }, now) {
  return [db, ok({ verified: isPhoneVerified(db, tenantId, phone, now) })];
}

// Sends a 6-digit code by SMS/WhatsApp in production. The mock returns it as `demoCode` so the
// flow can be tried; the real endpoint must never return the code.
export function requestOtp(db, _actor, { tenantId, phone }, now) {
  if (!PHONE_PATTERN.test(String(phone ?? '').trim())) return [db, fail('VALIDATION', 'Enter a valid phone number.', 'phone')];
  const k = key(tenantId, phone);
  const existing = db.otps[k];
  if (existing && now - existing.sentAt < RESEND_MS) {
    return [db, fail('RATE_LIMITED', `Please wait ${Math.ceil((RESEND_MS - (now - existing.sentAt)) / 1000)} seconds before asking for another code.`, 'phone')];
  }
  const daily = hitLimit(db, 'otp-daily', k, { max: 10, windowMs: 24 * 60 * 60 * 1000 }, now);
  if (daily.limited) return [daily.db, fail('RATE_LIMITED', 'Too many codes requested today. Please try again tomorrow or call the restaurant.')];
  const code = String(Math.floor(100000 + Math.random() * 900000));
  return [{ ...daily.db, otps: { ...daily.db.otps, [k]: { code, sentAt: now, attempts: 0 } } }, ok({ resendInSec: RESEND_MS / 1000, demoCode: code })];
}

export function verifyOtp(db, _actor, { tenantId, phone, code }, now) {
  const k = key(tenantId, phone);
  const otp = db.otps[k];
  if (!otp || now - otp.sentAt > OTP_TTL_MS) return [db, fail('EXPIRED', 'That code has expired. Request a new one.', 'code')];
  if (otp.attempts >= MAX_VERIFY_ATTEMPTS) return [db, fail('RATE_LIMITED', 'Too many wrong attempts. Request a new code.', 'code')];
  if (String(code ?? '').trim() !== otp.code) {
    return [{ ...db, otps: { ...db.otps, [k]: { ...otp, attempts: otp.attempts + 1 } } }, fail('INVALID_CODE', 'That code is not correct.', 'code')];
  }
  const { [k]: _used, ...otps } = db.otps;
  return [{ ...db, otps, verified: { ...db.verified, [k]: now + VERIFIED_FOR_MS } }, ok({ verified: true })];
}
