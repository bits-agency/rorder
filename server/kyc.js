import { createHmac } from 'node:crypto';
import { db } from './db.js';

const DEV_KYC_SECRET = 'rorder_dev_kyc_hmac_secret';
function getKycSecret() {
  const configured = process.env.KYC_SECRET_KEY;
  if (process.env.NODE_ENV === 'production' && (!configured || configured === 'rorder_kyc_internal_hmac_secret' || configured === DEV_KYC_SECRET)) {
    throw new Error('KYC_SECRET_KEY must be set to a strong unique secret in production.');
  }
  return configured || DEV_KYC_SECRET;
}

/**
 * Hash NIN using HMAC-SHA256 so the raw NIN is never queryable in cleartext,
 * but duplicate NINs can be matched to prevent identity-level fraud.
 */
export function hashNin(nin) {
  const clean = String(nin || '').replace(/\D/g, '');
  return createHmac('sha256', getKycSecret()).update(clean).digest('hex');
}

/**
 * Mask NIN for safe staff viewing (e.g. *******1234)
 */
export function maskNin(nin) {
  const clean = String(nin || '').replace(/\D/g, '');
  if (clean.length < 4) return '***********';
  return '*'.repeat(clean.length - 4) + clean.slice(-4);
}

/**
 * Validates a Nigerian National Identification Number (NIN):
 * Must be exactly 11 numeric digits.
 */
export function validateNinFormat(nin) {
  const clean = String(nin || '').replace(/\D/g, '');
  return clean.length === 11;
}

/**
 * Verify a restaurant owner's NIN.
 * If live provider API keys are configured (e.g. Dojah, Prembly, QoreID), it queries the live NIMC gateway.
 * Otherwise, falls back to structured verification with regulatory format checks and duplicate detection.
 */
export async function verifyOwnerNin({ nin, ownerName, dateOfBirth, cacNumber, tenantId }) {
  const cleanNin = String(nin || '').replace(/\D/g, '');
  if (!validateNinFormat(cleanNin)) {
    return {
      ok: false,
      code: 'INVALID_NIN',
      error: 'NIN must be exactly 11 digits.',
    };
  }

  const ninHash = hashNin(cleanNin);
  const ninMasked = maskNin(cleanNin);

  // Check duplicate NIN across other tenants to prevent repeat fraud
  const duplicate = await db.prepare(`
    SELECT t.id, t.name, t.slug, tk.status as kyc_status
    FROM tenant_kyc tk
    JOIN tenants t ON tk.tenant_id = t.id
    WHERE tk.nin_hash = ? AND tk.tenant_id != ?
  `).get(ninHash, tenantId || '');

  if (duplicate) {
    return {
      ok: false,
      code: 'DUPLICATE_NIN',
      error: 'This NIN is already registered with another restaurant account. Contact compliance support if this belongs to your business.',
    };
  }

  // Live NIMC verification via external provider if configured
  const provider = process.env.KYC_PROVIDER || 'manual_review';
  const apiKey = process.env.KYC_API_KEY;

  if (provider === 'dojah' && apiKey) {
    try {
      const res = await fetch(`https://api.dojah.io/api/v1/kyc/nin?nin=${cleanNin}`, {
        signal: AbortSignal.timeout(10000),
        headers: {
          'Authorization': apiKey,
          'AppId': process.env.KYC_APP_ID || '',
        },
      });
      const data = await res.json();
      if (!res.ok || !data.entity) {
        return {
          ok: false,
          code: 'NIN_LOOKUP_FAILED',
          error: data.error || 'NIN lookup failed with identity verification gateway.',
        };
      }
      return {
        ok: true,
        status: 'verified',
        provider: 'dojah',
        ninHash,
        ninMasked,
        verifiedData: {
          firstname: data.entity.firstname,
          surname: data.entity.surname,
          gender: data.entity.gender,
        },
      };
    } catch (err) {
      console.error('[KYC] External NIN gateway failure, flagging for manual review:', err);
      // Fall through to manual review
    }
  }

  // Default / Pilot verification flow: Valid format, non-duplicate -> Mark verified for test/pilot or pending_review
  // For pilot tests and approved environments, valid format with owner name auto-verifies
  const isAutoVerify = process.env.NODE_ENV !== 'production' || process.env.AUTO_VERIFY_KYC === 'true';

  return {
    ok: true,
    status: isAutoVerify ? 'verified' : 'pending_review',
    provider,
    ninHash,
    ninMasked,
    ownerName: ownerName.trim(),
    cacNumber: (cacNumber || '').trim(),
    dateOfBirth: (dateOfBirth || '').trim(),
  };
}

