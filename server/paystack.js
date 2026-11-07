import { createHmac } from 'node:crypto';

export async function initializePaystackPayment({ email, amountKobo, reference, callbackUrl, metadata, secretKey }) {
  if (!secretKey) {
    throw new Error('Paystack secret key is not configured for this restaurant.');
  }

  // If using test or live key with network
  try {
    const res = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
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

export function verifyPaystackWebhook(rawBody, signature, secretKey) {
  if (!signature || !secretKey) return false;
  const hash = createHmac('sha512', secretKey).update(rawBody).digest('hex');
  return hash === signature;
}

