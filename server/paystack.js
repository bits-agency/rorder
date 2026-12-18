import { createHmac, timingSafeEqual } from 'node:crypto';

export async function initializePaystackPayment({ email, amountKobo, reference, callbackUrl, metadata, secretKey }) {
  if (!secretKey) {
    throw new Error('Paystack secret key is not configured for this restaurant.');
  }

  try {
    const res = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email,
        amount: amountKobo, // Paystack requires amount in kobo (integer)
        reference,
        callback_url: callbackUrl,
        metadata,
      }),
    });

    const data = await res.json();
    if (!data.status) {
      throw new Error(data.message || 'Paystack initialization failed');
    }

    return {
      ok: true,
      authorizationUrl: data.data.authorization_url,
      accessCode: data.data.access_code,
      reference: data.data.reference,
    };
  } catch (err) {
    return {
      ok: false,
      error: err.message,
    };
  }
}

export async function verifyPaystackTransaction(reference, secretKey) {
  if (!secretKey) return { ok: false, error: 'Paystack secret key is not configured.' };
  if (!reference || typeof reference !== 'string') return { ok: false, error: 'Invalid payment reference.' };
  try {
    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${secretKey}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.status || data.data?.status !== 'success') {
      return { ok: false, error: data.data?.gateway_response || data.message || 'Transaction not verified.' };
    }
    return {
      ok: true,
      amountKobo: Number(data.data.amount || 0),
      currency: data.data.currency || 'NGN',
      reference: data.data.reference,
      metadata: data.data.metadata || {},
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function verifyPaystackWebhook(rawBody, signature, secretKey) {
  if (!signature || !secretKey || typeof signature !== 'string') return false;
  const hash = createHmac('sha512', secretKey).update(rawBody).digest('hex');
  const expected = Buffer.from(hash, 'hex');
  const provided = Buffer.from(signature.trim(), 'hex');
  if (expected.length === 0 || expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

/**
 * Create a one-time dynamic virtual bank account via Paystack Charge API (`bank_transfer`).
 * When paid, Paystack dispatches `charge.success` with the exact reference & order metadata.
 */
export async function createPaystackBankTransferCharge({ email, amountKobo, reference, metadata, secretKey }) {
  if (!secretKey) {
    return { ok: false, error: 'Paystack secret key is not configured for this restaurant.' };
  }
  try {
    const res = await fetch('https://api.paystack.co/charge', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email,
        amount: Math.round(amountKobo),
        reference,
        bank_transfer: {},
        metadata,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.status || !data.data) {
      return { ok: false, error: data.message || 'Could not generate Paystack transfer account.' };
    }
    const d = data.data;
    return {
      ok: true,
      reference: d.reference || reference,
      accountNumber: d.account_number,
      accountName: d.account_name || 'Paystack Checkout',
      bankName: d.bank?.name || 'Paystack Virtual Bank',
      expiresAt: d.account_expires_at || null,
      amount: Math.round((d.amount || amountKobo) / 100),
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

