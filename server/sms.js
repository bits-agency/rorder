// Real SMS Gateway Adapter for Nigerian Numbers (Termii with Fallback Simulator)

export function normalizeNigerianPhone(phone) {
  let cleaned = String(phone || '').replace(/\D/g, '');
  if (cleaned.startsWith('0')) {
    cleaned = '234' + cleaned.slice(1);
  } else if (!cleaned.startsWith('234') && cleaned.length === 10) {
    cleaned = '234' + cleaned;
  }
  return cleaned;
}

export async function sendSms({ to, message, senderId = 'RORDER' }) {
  const normalizedTo = normalizeNigerianPhone(to);
  const apiKey = process.env.TERMII_API_KEY;

  if (apiKey) {
    try {
      const response = await fetch('https://api.ng.termii.com/api/sms/send', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: normalizedTo,
          from: process.env.TERMII_SENDER_ID || senderId,
          sms: message,
          type: 'plain',
          channel: 'generic',
          api_key: apiKey,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (response.ok && (data.code === 'ok' || data.message?.includes('Successfully'))) {
        return { ok: true, provider: 'termii', messageId: data.message_id || null };
      }
      console.warn('[Termii SMS Warning]', data);
      return { ok: false, error: data.message || 'SMS delivery failed' };
    } catch (err) {
      console.error('[Termii SMS Error]', err.message);
      return { ok: false, error: err.message };
    }
  }

  // Fallback simulator for development and local testing (redact message body outside dev)
  if (process.env.NODE_ENV !== 'production') {
    const maskedPhone = normalizedTo.length > 4 ? `***${normalizedTo.slice(-4)}` : '****';
    console.log(`[SMS Simulator] Dispatched verification SMS to ${maskedPhone}`);
  }
  return { ok: true, simulated: true };
}

