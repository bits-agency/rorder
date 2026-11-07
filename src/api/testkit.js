import { seed } from './seed';
import { ENDPOINTS } from './server';
import { actorOf } from './server/util';

// Test harness: a throwaway world you can call endpoints on, signed in as any seeded account.
// Monday 26 Oct 2026 at noon Nigerian time: every seeded restaurant is open.
export const NOON = Date.parse('2026-10-26T12:00:00+01:00');

export const ACCOUNTS = {
  afnahOwner: 'owner@afnah.ng',
  afnahKitchen: 'kitchen@afnah.ng',
  mamaManager: 'manager@mamaput.ng',
  admin: 'admin@rorder.io',
};

export function world(overrides = {}) {
  const w = {
    db: { ...seed(), ...overrides },
    now: NOON,
    as(email) {
      const staff = w.db.staff.find((s) => s.email === email);
      w.db = { ...w.db, session: staff ? { staffId: staff.id, at: w.now } : null };
      return w;
    },
    anon() {
      w.db = { ...w.db, session: null };
      return w;
    },
    call(name, args = {}) {
      const [next, result] = ENDPOINTS[name](w.db, actorOf(w.db), args, w.now);
      w.db = next;
      return result;
    },
    tenant(id) {
      return w.db.tenants.find((t) => t.id === id);
    },
    order(id) {
      return w.db.orders.find((o) => o.id === id);
    },
  };
  return w;
}

export const draft = (over = {}) => ({
  lines: [{ itemId: 't-afnah:chapman', qty: 1, modifiers: [], note: '' }],
  orderType: 'pickup',
  customer: { name: 'Ada Obi', phone: '+234 801 000 1111' },
  paymentMethod: 'cash',
  ...over,
});

// Verifies a phone through the real OTP endpoints, as a customer would.
export function verifyPhone(w, tenantId, phone) {
  const sent = w.call('requestOtp', { tenantId, phone });
  return w.call('verifyOtp', { tenantId, phone, code: sent.demoCode });
}

// Places a normal pickup cash order and returns it.
export function placeOrder(w, over = {}, tenantId = 't-afnah') {
  const phone = over.customer?.phone ?? '+234 801 000 1111';
  verifyPhone(w, tenantId, phone);
  const result = w.call('placeOrder', { tenantId, draft: draft(over) });
  if (!result.ok) throw new Error(`placeOrder failed: ${result.error}`);
  return result.order;
}
