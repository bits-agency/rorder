// Pure pricing helpers. The same logic runs in the (mock, later real) server when an order
// is placed; the browser copy only previews the total.

export const formatNaira = (value) => `₦${Math.round(Number(value) || 0).toLocaleString('en-NG')}`;

export function lineUnitPrice(item, selectedModifiers) {
  const extras = Object.values(selectedModifiers).flat().reduce((sum, m) => sum + m.price, 0);
  return item.price + extras;
}

// Delivery fee comes from the chosen zone when the restaurant defines zones, otherwise
// from its flat fee. If deliveryMode is 'free' or 'pay_rider', fee is 0 on the food bill. Pickup is always free.
export function deliveryFeeFor(tenant, orderType, zoneId) {
  if (orderType !== 'delivery') return 0;
  if (tenant.deliveryMode === 'free' || tenant.deliveryMode === 'pay_rider') return 0;
  if (!tenant.zones || tenant.zones.length === 0) return tenant.deliveryFee || 0;
  return tenant.zones.find((z) => z.id === zoneId)?.fee ?? 0;
}

export function calcTotals(subtotal, vatRate, deliveryFee) {
  const vat = Math.round(subtotal * vatRate);
  const fee = subtotal > 0 ? deliveryFee : 0;
  return { subtotal, vat, deliveryFee: fee, total: subtotal + vat + fee };
}

// Phone helpers shared by forms and the server.
// Accepts 11-digit Nigerian local numbers (070/080/081/090/091..., optional spaces/dashes)
// or international numbers (+234 / 234 + 10 digits, or E.164 10-15 digits). Rejects typos like 14+ local digits.
export const PHONE_PATTERN = /^(?:0\d(?:[\s-]?\d){9}|\+?234(?:[\s-]?\d){10}|\+\d(?:[\s-]?\d){9,14})$/;
export const phoneDigits = (phone) => String(phone ?? '').replace(/\D/g, '');
export const samePhone = (a, b) => phoneDigits(a).slice(-10) === phoneDigits(b).slice(-10);

// wa.me needs international digits without a plus; Nigerian local numbers start with 0.
export function waNumber(phone) {
  const digits = phoneDigits(phone);
  if (!digits) return '';
  return digits.startsWith('0') ? `234${digits.slice(1)}` : digits;
}
