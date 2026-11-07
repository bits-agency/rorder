import { seed } from './seed';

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

  if (typeof EventSource !== 'undefined') {
    try {
      const sse = new EventSource('/events');
      sse.onmessage = () => {
        version += 1;
        emit();
      };
      for (const ev of ['orders.changed', 'menu.changed', 'tenant.changed', 'order.changed', 'delivery.changed']) {
        sse.addEventListener(ev, () => {
          version += 1;
          emit();
        });
      }
    } catch {
      // SSE not available
    }
  }
}
