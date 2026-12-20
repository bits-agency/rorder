import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as handlers from './handlers.js';
import { db } from './db.js';

describe('Phase B: Background Web Push & Instant Order Email Alerts', () => {
  beforeAll(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-26T12:00:00+01:00'));
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('generates and persists VAPID public key for authenticated staff', async () => {
    const anon = await handlers.getPushConfig(null);
    expect(anon.ok).toBe(false);

    const cfg1 = await handlers.getPushConfig({ id: 'staff-test', role: 'super_admin' });
    expect(cfg1.ok).toBe(true);
    expect(typeof cfg1.publicKey).toBe('string');
    expect(cfg1.publicKey.length).toBeGreaterThan(20);

    const cfg2 = await handlers.getPushConfig({ id: 'staff-test', role: 'super_admin' });
    expect(cfg2.publicKey).toBe(cfg1.publicKey);
  });

  it('enforces tenant RBAC on push subscriptions and supports subscribe + unsubscribe', async () => {
    const runId = Date.now().toString(36);
    const ownerEmail = `push_owner_${runId}@roder.test`;
    const signup = await handlers.signupTenant(null, {
      ownerName: 'Push Owner',
      email: ownerEmail,
      password: 'Password123!',
      restaurantName: `Push Kitchen ${runId}`,
      city: 'Lagos',
      phone: '08031112233',
      plan: 'pilot',
    });
    expect(signup.ok).toBe(true);
    const staffRow = await db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(ownerEmail);
    const actor = {
      id: signup.session.staffId || staffRow.id,
      name: signup.session.name,
      email: signup.session.email,
      role: signup.session.role,
      tenantId: signup.session.tenantId,
    };

    const subPayload = {
      endpoint: `https://fcm.googleapis.com/fcm/send/test-${runId}`,
      keys: {
        p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
    };

    // Wrong tenant is rejected
    const forbidden = await handlers.subscribePush(actor, {
      tenantId: 'some-other-tenant',
      subscription: subPayload,
    });
    expect(forbidden.ok).toBe(false);
    expect(forbidden.code).toBe('FORBIDDEN');

    // SSRF / internal endpoints are rejected
    for (const badEndpoint of [
      'https://localhost/push',
      'https://127.0.0.1/push',
      'https://169.254.169.254/latest/meta-data',
      'https://192.168.1.1/push',
      'http://fcm.googleapis.com/fcm/send/insecure',
    ]) {
      const bad = await handlers.subscribePush(actor, {
        tenantId: actor.tenantId,
        subscription: { ...subPayload, endpoint: badEndpoint },
      });
      expect(bad.ok).toBe(false);
      expect(bad.code).toBe('VALIDATION');
    }

    // Own tenant succeeds
    const okSub = await handlers.subscribePush(actor, {
      tenantId: actor.tenantId,
      subscription: subPayload,
    });
    expect(okSub.ok).toBe(true);

    const saved = await db.prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?').get(subPayload.endpoint);
    expect(saved).toBeDefined();
    expect(saved.tenant_id).toBe(actor.tenantId);

    // Unsubscribe removes the row
    const unsub = await handlers.unsubscribePush(actor, { endpoint: subPayload.endpoint });
    expect(unsub.ok).toBe(true);
    const after = await db.prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?').get(subPayload.endpoint);
    expect(after).toBeUndefined();
  });

  it('holds new-order email alert when waitForTransferBeforeRing is ON and fires it when customer marks transfer sent', async () => {
    const runId = `${Date.now().toString(36)}b`;
    const ownerEmail = `alert_owner_${runId}@roder.test`;
    const signup = await handlers.signupTenant(null, {
      ownerName: 'Alert Owner',
      email: ownerEmail,
      password: 'Password123!',
      restaurantName: `Alert Grill ${runId}`,
      city: 'Abuja',
      phone: '08032223344',
      plan: 'pilot',
    });
    expect(signup.ok).toBe(true);
    const tenantId = signup.session.tenantId;
    const actor = {
      id: signup.session.staffId,
      name: signup.session.name,
      email: signup.session.email,
      role: signup.session.role,
      tenantId,
    };

    await handlers.submitOwnerKyc(actor, {
      tenantId,
      nin: '44556677889',
      ownerName: 'Alert Owner',
      dateOfBirth: '1990-05-05',
    });
    await handlers.updateTenant(actor, {
      tenantId,
      patch: {
        acceptingOrders: true,
        waitForTransferBeforeRing: true,
        orderEmailAlerts: true,
        deliveryMode: 'free',
        address: '10 Wuse II, Abuja',
        bank: { bankName: 'GTBank', accountName: 'Alert Grill', accountNumber: '0123456789' },
      },
    });
    const cat = await handlers.addCategory(actor, { tenantId, name: 'Grills' });
    const item = await handlers.saveMenuItem(actor, {
      tenantId,
      item: {
        name: 'Suya Platter',
        description: 'Hot grilled beef',
        categoryId: cat.category.id,
        price: 3500,
        prepTime: '15 min',
        modifierGroups: [],
      },
    });
    expect(item.ok).toBe(true);

    const placed = await handlers.placeOrder({
      tenantId,
      draft: {
        orderType: 'pickup',
        paymentMethod: 'transfer',
        customer: { name: 'Tunde', phone: '08098887766' },
        lines: [{ itemId: item.item.id, qty: 1, modifiers: [] }],
      },
    });
    expect(placed.ok).toBe(true);
    expect(placed.order.status).toBe('awaiting_payment');

    await new Promise((r) => setTimeout(r, 80));
    let logs = await handlers.listEmailLogs({ role: 'super_admin' }, {});
    let alertLog = logs.logs.find((l) => l.recipient === ownerEmail && l.template === 'new_order_alert');
    expect(alertLog).toBeUndefined();

    // Now customer confirms they sent the transfer -> order promotes to 'placed' and alert fires!
    const sent = await handlers.markTransferSent({ token: placed.order.token, note: 'Tunde GTB' });
    expect(sent.ok).toBe(true);

    for (let i = 0; i < 40; i++) {
      logs = await handlers.listEmailLogs({ role: 'super_admin' }, {});
      alertLog = logs.logs.find((l) => l.recipient === ownerEmail && l.template === 'new_order_alert');
      if (alertLog) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(alertLog).toBeDefined();
    expect(alertLog.subject).toContain(placed.order.id);
    expect(alertLog.subject).not.toContain('undefined');
  });
});
