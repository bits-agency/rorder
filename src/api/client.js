import { commit, getDb } from './db';
import { ENDPOINTS, READ_ENDPOINTS } from './server';
import { actorOf, fail } from './server/util';

// The only door between the UI and the "server".
// Connects to the real backend via fetch() against /api/<endpointName>,
// with seamless fallback to the local mock database for offline / standalone test environments.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const configuredLatency = Number(import.meta.env.VITE_MOCK_LATENCY_MS);
const LATENCY_MS = Number.isFinite(configuredLatency) ? configuredLatency : 120;

function chaosRate() {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('chaos');
    const raw = fromUrl ?? localStorage.getItem('rorder.chaos');
    const n = Number(raw);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
  } catch {
    return 0;
  }
}

async function call(name, args = {}) {
  // In real browser production mode (when VITE_DEMO_MODE is false), never fall back to mock localStorage
  const isProduction = import.meta.env.VITE_DEMO_MODE === 'false' || import.meta.env.PROD;
  if (typeof window !== 'undefined' && isProduction && import.meta.env.VITE_USE_MOCK !== 'true') {
    try {
      const res = await fetch(`/api/${name}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(args),
      });

      // Valid API JSON responses
      if (res.status >= 200 && res.status < 500) {
        return await res.json();
      }
      return fail('SERVER_ERROR', 'Service temporarily unavailable. Please try again.');
    } catch {
      return fail('NETWORK', 'Unable to reach restaurant servers. Please check your internet connection.');
    }
  }

  // If in browser and not forced to mock-only mode, try real backend first
  if (typeof window !== 'undefined' && import.meta.env.VITE_USE_MOCK !== 'true') {
    try {
      const res = await fetch(`/api/${name}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(args),
      });

      // Valid API JSON responses
      if (res.status === 200 || res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404 || res.status === 422 || res.status === 409) {
        const data = await res.json();
        return data;
      }
    } catch {
      // Real backend not reachable (e.g. offline dev or unit test runner); fallback to mock
    }
  }

  // Mock server fallback
  const read = READ_ENDPOINTS.has(name);
  if (LATENCY_MS > 0) await sleep(read ? LATENCY_MS / 2 : LATENCY_MS + Math.random() * LATENCY_MS);
  if (!read && Math.random() < chaosRate()) {
    return fail('NETWORK', 'Network problem. Check your connection and try again.');
  }
  try {
    const db = getDb();
    const [next, result] = ENDPOINTS[name](db, actorOf(db), args, Date.now());
    if (next !== db) commit(next);
    return result;
  } catch (error) {
    console.error(`API ${name} failed`, error);
    return fail('SERVER_ERROR', 'Something went wrong on our side. Please try again in a moment.');
  }
}

export const api = Object.fromEntries(Object.keys(ENDPOINTS).map((name) => [name, (args) => call(name, args)]));

// Server-side scheduler stand-in: expires orders nobody accepted in time (when running in mock mode)
if (typeof window !== 'undefined') {
  const sweep = () => call('expireStaleOrders');
  sweep();
  setInterval(sweep, 15000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && sweep());
}
