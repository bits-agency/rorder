import { randomBytes } from 'node:crypto';
import * as webpushModule from 'web-push';
import { db } from './db.js';
import { sendNewOrderAlertEmail } from './email.js';
import { authorize, fail, hitRateLimit, isPlatformActor, ok } from './routes/utils.js';

const webpush = webpushModule.default?.generateVAPIDKeys ? webpushModule.default : webpushModule;

const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:hello@roder.com.ng';
const MAX_PUSH_SUBS_PER_TENANT = 20;

let cachedVapid = null;
let vapidPromise = null;

function isSafePushEndpoint(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (host.includes(':') && (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:'))) {
      return false;
    }
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
      if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function ensureVapidKeys() {
  if (cachedVapid) return cachedVapid;
  if (!vapidPromise) {
    vapidPromise = (async () => {
      const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
      const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
      if (envPub && envPriv) {
        cachedVapid = { publicKey: envPub, privateKey: envPriv };
        webpush.setVapidDetails(VAPID_SUBJECT, envPub, envPriv);
        return cachedVapid;
      }

      const pubRow = await db.prepare("SELECT value FROM platform_settings WHERE key = 'vapid_public_key'").get();
      const privRow = await db.prepare("SELECT value FROM platform_settings WHERE key = 'vapid_private_key'").get();
      if (pubRow?.value && privRow?.value) {
        cachedVapid = { publicKey: pubRow.value, privateKey: privRow.value };
        webpush.setVapidDetails(VAPID_SUBJECT, cachedVapid.publicKey, cachedVapid.privateKey);
        return cachedVapid;
      }

      const generated = webpush.generateVAPIDKeys();
      const now = Date.now();
      await db.prepare(`
        INSERT INTO platform_settings (key, value, updated_at)
        VALUES ('vapid_public_key', ?, ?)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at
      `).run(generated.publicKey, now);
      await db.prepare(`
        INSERT INTO platform_settings (key, value, updated_at)
        VALUES ('vapid_private_key', ?, ?)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at
      `).run(generated.privateKey, now);

      cachedVapid = generated;
      webpush.setVapidDetails(VAPID_SUBJECT, cachedVapid.publicKey, cachedVapid.privateKey);
      return cachedVapid;
    })().finally(() => {
      vapidPromise = null;
    });
  }
  return vapidPromise;
}

export async function getPushConfig(actor) {
  if (!actor) return fail('UNAUTHENTICATED', 'Sign in to enable background alerts.');
  const { publicKey } = await ensureVapidKeys();
  return ok({ publicKey });
}

export async function subscribePush(actor, { tenantId, subscription, userAgent = '' }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const endpoint = String(subscription?.endpoint || '').trim();
  const p256dh = String(subscription?.keys?.p256dh || '').trim();
  const auth = String(subscription?.keys?.auth || '').trim();
  if (!isSafePushEndpoint(endpoint) || endpoint.length > 2048 || !p256dh || !auth) {
    return fail('VALIDATION', 'Invalid push subscription payload.');
  }

  const staffId = actor.id || actor.staffId;
  if (!staffId) return fail('UNAUTHENTICATED', 'Missing staff identity.');

  const now = Date.now();
  const id = `push-${randomBytes(6).toString('hex')}`;
  await db.prepare(`
    INSERT INTO push_subscriptions (id, tenant_id, staff_id, endpoint, p256dh, auth, user_agent, created_at, last_used_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (endpoint) DO UPDATE SET
      tenant_id = EXCLUDED.tenant_id,
      staff_id = EXCLUDED.staff_id,
      p256dh = EXCLUDED.p256dh,
      auth = EXCLUDED.auth,
      user_agent = EXCLUDED.user_agent,
      last_used_at = EXCLUDED.last_used_at
  `).run(id, tenantId, staffId, endpoint, p256dh, auth, String(userAgent || '').slice(0, 200), now, now);

  // Keep per-tenant subscriptions bounded by pruning oldest stale devices above cap.
  await db.prepare(`
    DELETE FROM push_subscriptions
    WHERE id IN (
      SELECT id FROM push_subscriptions
      WHERE tenant_id = ?
      ORDER BY COALESCE(last_used_at, created_at) DESC
      OFFSET ?
    )
  `).run(tenantId, MAX_PUSH_SUBS_PER_TENANT);

  return ok({ subscribed: true });
}

export async function unsubscribePush(actor, { endpoint }) {
  if (!actor) return fail('UNAUTHENTICATED', 'Sign in first.');
  const cleanEndpoint = String(endpoint || '').trim();
  if (!cleanEndpoint) return fail('VALIDATION', 'Missing push endpoint.');

  const staffId = actor.id || actor.staffId;
  if (isPlatformActor(actor)) {
    await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(cleanEndpoint);
  } else {
    await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND staff_id = ?').run(cleanEndpoint, staffId);
  }
  return ok({ unsubscribed: true });
}

async function deliverPushToRows(rows, payloadObj) {
  if (!rows || rows.length === 0) return { sent: 0, removed: 0 };
  await ensureVapidKeys();
  const payload = JSON.stringify(payloadObj);
  let sent = 0;
  let removed = 0;

  await Promise.all(
    rows.map(async (row) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: row.endpoint,
            keys: { p256dh: row.p256dh, auth: row.auth },
          },
          payload,
          { TTL: 300, urgency: 'high', timeout: 8000 }
        );
        sent += 1;
        await db.prepare('UPDATE push_subscriptions SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id);
      } catch (err) {
        const status = err?.statusCode;
        if (status === 404 || status === 410) {
          removed += 1;
          await db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(row.id);
        } else {
          console.error('[WebPush] Delivery error:', status || err?.message || err);
        }
      }
    })
  );

  return { sent, removed };
}

export async function sendTestPush(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const staffId = actor.id || actor.staffId;
  const rl = await hitRateLimit('test_push', String(staffId || tenantId), 10, 10 * 60 * 1000);
  if (rl.limited) {
    return fail('RATE_LIMITED', 'Too many test notifications sent. Please wait a few minutes.');
  }

  const tenant = await db.prepare('SELECT name, slug FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) return fail('NOT_FOUND', 'Restaurant not found.');

  const rows = await db.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE tenant_id = ? AND staff_id = ?').all(tenantId, staffId);
  if (rows.length === 0) {
    return fail('NOT_FOUND', 'No active alert subscription found on this device. Tap Enable alerts first.');
  }

  const result = await deliverPushToRows(rows, {
    title: `🔔 ${tenant.name} — Alerts are active!`,
    body: 'New orders will buzz your phone even while you are on WhatsApp or another app.',
    url: `/staff/${tenant.slug}/orders`,
    tag: `roder-test-${tenantId}`,
  });

  return ok(result);
}

/**
 * Fire-and-forget notification for a new actionable order:
 * 1. Sends high-priority Web Push notifications to all subscribed kitchen/staff devices for the restaurant.
 * 2. Sends an instant new-order email alert to active owner/manager emails if `order_email_alerts` is enabled.
 */
export async function notifyTenantNewOrder(tenantId, order) {
  try {
    const tenant = await db.prepare('SELECT id, name, slug, order_email_alerts FROM tenants WHERE id = ?').get(tenantId);
    if (!tenant) return;

    const orderCode = order.id || order.code || 'Order';
    const totalText = `₦${Math.round(Number(order.total) || 0).toLocaleString('en-NG')}`;
    const orderLines = Array.isArray(order.lines) ? order.lines : Array.isArray(order.items) ? order.items : [];
    const itemSummary = orderLines.length > 0
      ? orderLines.slice(0, 3).map((l) => `${l.qty}× ${l.name}`).join(', ')
      : 'Tap to view order';

    const subs = await db.prepare(`
      SELECT p.id, p.endpoint, p.p256dh, p.auth
      FROM push_subscriptions p
      JOIN staff s ON s.id = p.staff_id
      WHERE p.tenant_id = ? AND s.active = 1
    `).all(tenantId);
    if (subs.length > 0) {
      await deliverPushToRows(subs, {
        title: `🔔 New Order ${orderCode} · ${totalText}`,
        body: `${order.customer?.name || 'Customer'} (${(order.orderType || order.type) === 'pickup' ? 'Pickup' : 'Delivery'}) — ${itemSummary}`,
        url: `/staff/${tenant.slug}/orders`,
        tag: `roder-order-${order.id}`,
      });
    }

    if (tenant.order_email_alerts !== 0) {
      const managers = await db.prepare(`
        SELECT email FROM staff
        WHERE tenant_id = ? AND active = 1 AND role IN ('owner', 'manager')
      `).all(tenantId);
      const uniqueEmails = [...new Set(managers.map((m) => String(m.email || '').trim().toLowerCase()).filter(Boolean))];
      await Promise.all(
        uniqueEmails.map((to) =>
          sendNewOrderAlertEmail({ to, restaurantName: tenant.name, slug: tenant.slug, order }).catch(() => {})
        )
      );
    }
  } catch (err) {
    console.error('[Alerts] Failed notifying tenant of new order:', err?.message || err);
  }
}

const reminderCounts = new Map();

/**
 * Background sweep: re-buzzes subscribed kitchen phones at 45s and 90s if a new 'placed' order
 * has still not been accepted, so staff on WhatsApp or with a locked screen never miss an order.
 */
export async function remindUnacceptedOrders() {
  try {
    const now = Date.now();
    const pendingOrders = await db.prepare(`
      SELECT o.id, o.tenant_id, o.customer_name, o.total, o.order_type, o.created_at, t.slug, t.name AS tenant_name
      FROM orders o
      JOIN tenants t ON t.id = o.tenant_id
      WHERE o.status = 'placed' AND o.created_at <= ?
    `).all(now - 45_000);

    const activeIds = new Set(pendingOrders.map((o) => o.id));
    for (const id of reminderCounts.keys()) {
      if (!activeIds.has(id)) reminderCounts.delete(id);
    }

    for (const o of pendingOrders) {
      const sentCount = reminderCounts.get(o.id) || 0;
      const ageMs = now - Number(o.created_at);
      const shouldSend = (sentCount === 0 && ageMs >= 45_000) || (sentCount === 1 && ageMs >= 90_000);
      if (!shouldSend) continue;

      reminderCounts.set(o.id, sentCount + 1);
      const subs = await db.prepare(`
        SELECT p.id, p.endpoint, p.p256dh, p.auth
        FROM push_subscriptions p
        JOIN staff s ON s.id = p.staff_id
        WHERE p.tenant_id = ? AND s.active = 1
      `).all(o.tenant_id);
      if (subs.length === 0) continue;

      const totalText = `₦${Math.round(Number(o.total) || 0).toLocaleString('en-NG')}`;
      await deliverPushToRows(subs, {
        title: `⏰ STILL WAITING: ${o.id} · ${totalText}`,
        body: `${o.customer_name || 'Customer'} (${o.order_type === 'pickup' ? 'Pickup' : 'Delivery'}) — Tap now to accept!`,
        url: `/staff/${o.slug}/orders`,
        tag: `roder-order-${o.id}`,
      });
    }
  } catch (err) {
    console.error('[Alerts] Failed sending unaccepted order reminders:', err?.message || err);
  }
}
