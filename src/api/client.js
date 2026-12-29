import { commit, getDb } from './db';
import { API_BASE_URL } from '../config';

let _mockServer = null;
async function getMockServer() {
  if (import.meta.env.VITE_DEMO_MODE === 'true' || import.meta.env.VITE_USE_MOCK === 'true') {
    if (_mockServer) return _mockServer;
    const [srv, util] = await Promise.all([import('./server'), import('./server/util')]);
    _mockServer = { ...srv, ...util };
    return _mockServer;
  }
  return null;
}

const IS_PROD_HTTP = typeof window !== 'undefined' && import.meta.env.VITE_DEMO_MODE !== 'true' && import.meta.env.VITE_USE_MOCK !== 'true';
// In same-origin production deployments, rely strictly on the HttpOnly session cookie
// instead of persisting bearer tokens in localStorage (mitigates XSS token exfiltration).
const STORE_BEARER_TOKEN = !IS_PROD_HTTP || Boolean(API_BASE_URL);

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

function syncSessionState(name, data) {
  if (!data) return;
  if (name === 'login' || name === 'signupTenant' || name === 'getSession') {
    const s = data.session;
    const db = getDb();
    if (!s) {
      // Only clear session if explicitly confirmed logged out or during logout
      if (name === 'logout' || (name === 'getSession' && data.ok)) {
        if (db.session) {
          commit({ ...db, session: null });
        }
      }
      return;
    }
    const staffId = s.staffId || s.id;
    const staffMember = {
      id: staffId,
      name: s.name,
      email: s.email,
      role: s.role,
      tenantId: s.tenantId || null,
      active: true,
    };
    const currentStaff = Array.isArray(db.staff) ? db.staff : [];
    const nextStaff = currentStaff.some((item) => item.id === staffId)
      ? currentStaff.map((item) => (item.id === staffId ? staffMember : item))
      : [...currentStaff, staffMember];

    const currentTenants = Array.isArray(db.tenants) ? db.tenants : [];
    let nextTenants = currentTenants;
    const t = data.tenant;
    if (t && !currentTenants.some((item) => item.id === t.id)) {
      nextTenants = [...currentTenants, { ...t, slug: t.slug || s.tenantSlug }];
    } else if (s.tenantId && s.tenantSlug && !currentTenants.some((item) => item.id === s.tenantId)) {
      nextTenants = [...currentTenants, { id: s.tenantId, slug: s.tenantSlug, name: s.name }];
    }

    commit({
      ...db,
      session: {
        staffId,
        ...(STORE_BEARER_TOKEN ? { token: data.token || s.token || db.session?.token } : {}),
        createdAt: Date.now(),
      },
      staff: nextStaff,
      tenants: nextTenants,
    });
  } else if (name === 'updateAccountCredentials' && data.email) {
    const db = getDb();
    const staffId = db.session?.staffId;
    if (staffId && Array.isArray(db.staff)) {
      const nextStaff = db.staff.map((item) => (item.id === staffId ? { ...item, email: data.email } : item));
      commit({ ...db, staff: nextStaff });
    }
  } else if (name === 'logout') {
    const db = getDb();
    commit({ ...db, session: null });
  }
}

async function call(name, args = {}) {
  // In real browser production mode (when VITE_DEMO_MODE is false), never fall back to mock localStorage
  const sessionToken = STORE_BEARER_TOKEN ? getDb()?.session?.token : undefined;
  const authHeaders = {
    'Content-Type': 'application/json',
    ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
  };

  if (IS_PROD_HTTP) {
    try {
      const res = await fetch(`${API_BASE_URL}/api/${name}`, {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
        body: JSON.stringify(args),
      });

      // Valid API JSON responses
      if (res.status >= 200 && res.status < 500) {
        const data = await res.json();
        if (data && data.ok) {
          syncSessionState(name, data);
        }
        return data;
      }
      return { ok: false, code: 'SERVER_ERROR', error: 'Service temporarily unavailable. Please try again.' };
    } catch {
      return { ok: false, code: 'NETWORK', error: 'Unable to reach restaurant servers. Please check your internet connection.' };
    }
  }

  // If in browser and not forced to mock-only mode, try real backend first
  if (typeof window !== 'undefined' && import.meta.env.VITE_USE_MOCK !== 'true') {
    try {
      const res = await fetch(`${API_BASE_URL}/api/${name}`, {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
        body: JSON.stringify(args),
      });

      // Valid API JSON responses
      if (res.status >= 200 && res.status < 500) {
        const data = await res.json();
        if (data && data.ok) {
          syncSessionState(name, data);
        }
        return data;
      }
    } catch {
      // Real backend not reachable (e.g. offline dev or unit test runner); fallback to mock
    }
  }

  // Mock server fallback
  const { ENDPOINTS, READ_ENDPOINTS, actorOf, fail } = await getMockServer();
  const read = READ_ENDPOINTS.has(name);
  if (LATENCY_MS > 0) await sleep(read ? LATENCY_MS / 2 : LATENCY_MS + Math.random() * LATENCY_MS);
  if (!read && Math.random() < chaosRate()) {
    return fail('NETWORK', 'Network problem. Check your connection and try again.');
  }
  try {
    const db = getDb();
    const fn = ENDPOINTS[name];
    if (typeof fn !== 'function') return fail('NOT_FOUND', `Unknown API action: ${name}`);
    const [next, result] = fn(db, actorOf(db), args, Date.now());
    if (next !== db) commit(next);
    return result;
  } catch (error) {
    console.error(`API ${name} failed`, error);
    return fail('SERVER_ERROR', 'Something went wrong on our side. Please try again in a moment.');
  }
}

export const api = new Proxy({}, {
  get(_, name) {
    if (typeof name !== 'string' || name === 'then') return undefined;
    return (args) => call(name, args);
  },
});

// Server-side scheduler stand-in: expires orders nobody accepted in time (only needed in mock/demo mode)
if (typeof window !== 'undefined') {
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    const sweep = () => call('expireStaleOrders');
    sweep();
    setInterval(sweep, 15000);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && sweep());
  }

  // Rehydrate session from real backend on boot
  if (import.meta.env.VITE_USE_MOCK !== 'true') {
    call('getSession').catch(() => {});
  }
}
