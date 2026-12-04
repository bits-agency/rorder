import { API_BASE_URL } from '../config';

const EMPTY_SEED = () => ({
  tenants: [],
  menu: [],
  orders: [],
  staff: [],
  leads: [],
  session: null,
  otps: {},
  verified: {},
  limits: { login: {}, lookup: {}, lead: {}, 'otp-daily': {} },
});

const USE_SEED = import.meta.env?.VITE_DEMO_MODE !== 'false' || import.meta.env?.VITE_USE_MOCK === 'true';
const { seed } = USE_SEED ? await import('./seed') : { seed: EMPTY_SEED };

// The mock "database" and realtime state coordinator.
// It syncs between tabs via the storage event AND via Server-Sent Events from the real backend.

const KEY = 'rorder.db.v4';

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...seed(), ...JSON.parse(raw) };
  } catch {
    // corrupt or unavailable storage: start from the seed
  }
  return seed();
}

let db = load();
let version = 0;
const listeners = new Set();
const errorListeners = new Set();

const emit = () => listeners.forEach((l) => l());

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch (error) {
    errorListeners.forEach((l) => l(error));
  }
}

export const getDb = () => db;
export const getVersion = () => version;

export function commit(next) {
  db = next;
  version += 1;
  persist();
  emit();
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Called when the browser refuses to store more (photos are the usual cause).
export function onPersistError(listener) {
  errorListeners.add(listener);
  return () => errorListeners.delete(listener);
}

// Test and demo helper: wipe everything back to the seed data.
export function resetDb() {
  commit(seed());
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) {
      db = { ...seed(), ...JSON.parse(e.newValue) };
      version += 1;
      emit();
    }
  });
}

/**
 * Subscribe to a parameterized Server-Sent Events (SSE) realtime channel (`tenantId`,
 * `orderToken`, `deliveryToken`, or empty params for authenticated platform admins).
 */
export function subscribeRealtimeChannel({ tenantId, orderToken, deliveryToken, wildcard = false } = {}) {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return () => {};
  if (import.meta.env.VITE_USE_MOCK === 'true') return () => {};
  if (!tenantId && !orderToken && !deliveryToken && !wildcard) return () => {};

  const qs = new URLSearchParams();
  if (tenantId) qs.set('tenantId', tenantId);
  if (orderToken) qs.set('orderToken', orderToken);
  if (deliveryToken) qs.set('deliveryToken', deliveryToken);

  let sse = null;
  try {
    const queryStr = qs.toString();
    const url = `${API_BASE_URL}/events${queryStr ? `?${queryStr}` : ''}`;
    sse = new EventSource(url, { withCredentials: true });
    const bump = () => {
      version += 1;
      emit();
    };
    sse.onmessage = bump;
    for (const ev of ['orders.changed', 'menu.changed', 'tenant.changed', 'order.changed', 'delivery.changed']) {
      sse.addEventListener(ev, bump);
    }
  } catch {
    return () => {};
  }

  return () => {
    try {
      sse?.close();
    } catch {
      // ignore close errors
    }
  };
}
