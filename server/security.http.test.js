import { createHash, createHmac } from 'node:crypto';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAppServer } from './index.js';
import { seedDatabase } from './seed.js';
import { db } from './db.js';
import * as handlers from './handlers.js';

describe('HTTP Server Security, RBAC, Webhooks & Contract Integration Tests', () => {
  let server;
  let baseUrl;
  let ownerCookie = '';
  let kitchenCookie = '';

  async function postApi(action, body = {}, headers = {}) {
    const res = await fetch(`${baseUrl}/api/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    return { status: res.status, headers: res.headers, json };
  }

  beforeAll(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-26T12:00:00+01:00'));
    await seedDatabase(true);
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_integration_secret';

    server = createAppServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const ownerLogin = await postApi('login', { email: 'owner@afnah.ng', password: 'afnah-demo' });
    ownerCookie = ownerLogin.headers.get('set-cookie')?.split(';')[0] || '';

    const kitchenLogin = await postApi('login', { email: 'kitchen@afnah.ng', password: 'afnah-kitchen' });
    kitchenCookie = kitchenLogin.headers.get('set-cookie')?.split(';')[0] || '';
  });

  afterAll(async () => {
    vi.useRealTimers();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('SEC-01: /api/requestPasswordReset never leaks demoToken', async () => {
    await db.prepare('DELETE FROM rate_limits').run();
    const res = await postApi('requestPasswordReset', { email: 'owner@afnah.ng' });
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(true);
    expect(res.json.demoToken).toBeUndefined();
  });

  it('SEC-03: rejects privilege escalation to super_admin via inviteStaff or updateStaff', async () => {
    const inviteRes = await postApi('inviteStaff', {
      tenantId: 't-afnah',
      name: 'Rogue Admin',
      email: 'rogue@afnah.ng',
      role: 'super_admin',
    }, { cookie: ownerCookie });
    expect(inviteRes.status).toBe(400);
    expect(inviteRes.json.ok).toBe(false);

    const kitchenStaff = await db.prepare("SELECT id FROM staff WHERE email = 'kitchen@afnah.ng'").get();
    const escalateRes = await postApi('updateStaff', {
      staffId: kitchenStaff.id,
      patch: { role: 'platform_admin' },
    }, { cookie: ownerCookie });
    expect(escalateRes.status).toBe(400);
    expect(escalateRes.json.ok).toBe(false);

    // authorize must reject any actor with non-null tenantId claiming platform role
    const tampered = handlers.authorize({ id: 'x', tenantId: 't-afnah', role: 'super_admin' }, 't-mamaput', ['owner']);
    expect(tampered.ok).toBe(false);
    expect(tampered.code).toBe('FORBIDDEN');
  });

  it('SEC-04: blocks cross-tenant IDOR in saveMenuItem and saveRider', async () => {
    const mamaItem = await db.prepare("SELECT id FROM items WHERE tenant_id = 't-mamaput' LIMIT 1").get();
    const idorItem = await postApi('saveMenuItem', {
      tenantId: 't-afnah',
      item: {
        id: mamaItem.id,
        categoryId: 'grills',
        name: 'Hijacked Dish',
        price: 100,
      },
    }, { cookie: ownerCookie });
    expect(idorItem.status).toBe(404);
    expect(idorItem.json.ok).toBe(false);

    const mamaRider = await db.prepare("SELECT id FROM riders WHERE tenant_id = 't-mamaput' LIMIT 1").get();
    const idorRider = await postApi('saveRider', {
      tenantId: 't-afnah',
      rider: {
        id: mamaRider.id,
        name: 'Hijacked Rider',
        phone: '+234 800 111 2222',
      },
    }, { cookie: ownerCookie });
    expect(idorRider.status).toBe(404);
    expect(idorRider.json.ok).toBe(false);
  });

  it('SEC-05: rejects Paystack webhooks without valid HMAC-SHA512 signature and verifies valid ones', async () => {
    const order = await db.prepare("SELECT * FROM orders WHERE tenant_id = 't-afnah' LIMIT 1").get();
    await db.prepare("UPDATE orders SET payment_status = 'unpaid' WHERE id = ?").run(order.id);

    const payload = JSON.stringify({
      event: 'charge.success',
      data: {
        amount: order.total * 100,
        currency: 'NGN',
        metadata: { orderToken: order.token, tenantCode: 'AFN' },
      },
    });

    // Missing signature -> 401
    const noSig = await fetch(`${baseUrl}/api/paystack/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    expect(noSig.status).toBe(401);

    // Wrong signature -> 401
    const badSig = await fetch(`${baseUrl}/api/paystack/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-paystack-signature': 'deadbeef' },
      body: payload,
    });
    expect(badSig.status).toBe(401);

    // Valid signature -> 200 and marks paid
    const validSig = createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(payload).digest('hex');
    const okRes = await fetch(`${baseUrl}/api/paystack/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-paystack-signature': validSig },
      body: payload,
    });
    expect(okRes.status).toBe(200);
    const updated = await db.prepare('SELECT payment_status FROM orders WHERE id = ?').get(order.id);
    expect(updated.payment_status).toBe('paid');
  });

  it('SEC-06: enforces CORS allowlist and refuses untrusted cross-origin credentials', async () => {
    const evil = await fetch(`${baseUrl}/api/getSession`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example.com' },
      body: '{}',
    });
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
    expect(evil.headers.get('access-control-allow-credentials')).toBeNull();

    const trusted = await fetch(`${baseUrl}/api/getSession`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://roder.com.ng' },
      body: '{}',
    });
    expect(trusted.headers.get('access-control-allow-origin')).toBe('https://roder.com.ng');
    expect(trusted.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('BE-01 & SEC-07: blocks negative qty, hidden items, unverified cash OTP, and OTP brute force', async () => {
    const item = (await handlers.getMenu('t-afnah')).items.find((m) => m.modifierGroups.length === 0);
    const zone = (await handlers.getTenantBySlug('afnah-dutse')).tenant.zones[0];

    const negQty = await postApi('placeOrder', {
      tenantId: 't-afnah',
      draft: {
        lines: [{ itemId: item.id, qty: -2, modifiers: [] }],
        orderType: 'delivery',
        zoneId: zone.id,
        address: '10 Test Road, Dutse',
        customer: { name: 'Tester', phone: '+234 809 111 2233' },
        paymentMethod: 'transfer',
      },
    });
    expect(negQty.status).toBe(400);
    expect(negQty.json.ok).toBe(false);

    const noOtpCash = await postApi('placeOrder', {
      tenantId: 't-afnah',
      draft: {
        lines: [{ itemId: item.id, qty: 1, modifiers: [] }],
        orderType: 'delivery',
        zoneId: zone.id,
        address: '10 Test Road, Dutse',
        customer: { name: 'Tester', phone: '+234 809 111 9988' },
        paymentMethod: 'cash',
      },
    });
    expect(noOtpCash.json.code).toBe('OTP_REQUIRED');

    const otpReq = await postApi('requestOtp', { tenantId: 't-afnah', phone: '+234 809 111 9988' });
    expect(otpReq.json.ok).toBe(true);
    expect(otpReq.json.demoCode).toBeUndefined();

    for (let i = 0; i < 5; i += 1) {
      const wrong = await postApi('verifyOtp', { tenantId: 't-afnah', phone: '+234 809 111 9988', code: '000000' });
      expect(wrong.json.ok).toBe(false);
    }
    const locked = await postApi('verifyOtp', { tenantId: 't-afnah', phone: '+234 809 111 9988', code: '123456' });
    expect(locked.status).toBe(429);
    expect(locked.json.code).toBe('RATE_LIMITED');
  });

  it('BE-02 & BE-03: verifies frontend-backend report contract, kitchen role guards, KYC fullName, and /health', async () => {
    const rep = await postApi('getReport', { tenantId: 't-afnah', from: '2026-10-20', to: '2026-10-26' }, { cookie: ownerCookie });
    expect(rep.status).toBe(200);
    expect(rep.json.totals).toBeDefined();
    expect(Array.isArray(rep.json.byDay)).toBe(true);
    expect(rep.json.payments.cash).toBeDefined();
    expect(Array.isArray(rep.json.busiestHours)).toBe(true);

    // Kitchen cannot dispatch ready orders
    const readyOrder = await db.prepare("SELECT id FROM orders WHERE tenant_id = 't-afnah' AND status = 'preparing' LIMIT 1").get();
    await postApi('transition', { orderId: readyOrder.id, action: 'ready' }, { cookie: kitchenCookie });
    const kitchenDispatch = await postApi('transition', {
      orderId: readyOrder.id,
      action: 'dispatch',
      ctx: { riderId: 'external' },
    }, { cookie: kitchenCookie });
    expect(kitchenDispatch.status).toBe(403);

    // KYC accepts fullName
    const kycRes = await postApi('submitOwnerKyc', {
      tenantId: 't-afnah',
      nin: '12345678909',
      fullName: 'Babangida Sani',
    }, { cookie: ownerCookie });
    expect(kycRes.status).toBe(200);
    expect(kycRes.json.ok).toBe(true);

    // /health and /events access control
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);
    expect((await health.json()).status).toBe('healthy');

    const unauthSse = await fetch(`${baseUrl}/events?tenantId=t-afnah`);
    expect(unauthSse.status).toBe(403);

    const noParamSse = await fetch(`${baseUrl}/events`);
    expect(noParamSse.status).toBe(400);
  });

  it('FEATURE: enforces 4-digit delivery handshake PIN when enabled on tenant', async () => {
    const upd = await postApi('updateTenant', {
      tenantId: 't-afnah',
      patch: { requireDeliveryOtp: true },
    }, { cookie: ownerCookie });
    expect(upd.status).toBe(200);
    expect(upd.json.tenant.requireDeliveryOtp).toBe(true);

    const item = (await handlers.getMenu('t-afnah')).items.find((m) => m.modifierGroups.length === 0);
    const zone = (await handlers.getTenantBySlug('afnah-dutse')).tenant.zones[0];
    const placed = await postApi('placeOrder', {
      tenantId: 't-afnah',
      draft: {
        lines: [{ itemId: item.id, qty: 1, modifiers: [] }],
        orderType: 'delivery',
        zoneId: zone.id,
        address: '15 Handshake Street, Dutse',
        customer: { name: 'PIN Customer', phone: '+234 809 333 4455' },
        paymentMethod: 'transfer',
      },
    });
    expect(placed.json.ok).toBe(true);
    const ordId = placed.json.order.id;
    const ordToken = placed.json.order.token;

    await postApi('markTransferSent', { token: ordToken, senderName: 'PIN Customer' });
    await postApi('transition', { orderId: ordId, action: 'accept' }, { cookie: ownerCookie });
    await postApi('transition', { orderId: ordId, action: 'ready' }, { cookie: ownerCookie });
    const disp = await postApi('transition', {
      orderId: ordId,
      action: 'dispatch',
      ctx: { riderId: 'external', riderName: 'PIN Rider', riderPhone: '+2348011112222' },
    }, { cookie: ownerCookie });
    expect(disp.json.ok).toBe(true);

    const tracked = await postApi('getOrderByToken', { token: ordToken });
    expect(tracked.json.order.deliveryOtp).toMatch(/^\d{4}$/);
    const pin = tracked.json.order.deliveryOtp;
    const riderToken = tracked.json.order.delivery.token;

    const riderJob = await postApi('getRiderJob', { token: riderToken });
    expect(riderJob.json.job.requireDeliveryOtp).toBe(true);
    expect(riderJob.json.job.deliveryOtp).toBeUndefined();

    const wrongPin = await postApi('riderAction', { token: riderToken, action: 'delivered', deliveryOtp: '0000' });
    expect(wrongPin.status).toBe(400);
    expect(wrongPin.json.code).toBe('INVALID_PIN');

    const rightPin = await postApi('riderAction', { token: riderToken, action: 'delivered', deliveryOtp: pin });
    expect(rightPin.status).toBe(200);
    expect(rightPin.json.ok).toBe(true);
  });

  it('DB-03: anonymizes closed order customer PII older than 180 days', async () => {
    const oldTs = Date.now() - (185 * 24 * 60 * 60 * 1000);
    await db.prepare(`
      INSERT INTO orders (
        id, tenant_id, token, status, order_type, delivery_mode, customer_name, customer_phone, address, landmark,
        payment_method, payment_status, eta_minutes, subtotal, vat, delivery_fee, total, created_at
      ) VALUES (
        'AFN-OLD-PII', 't-afnah', 'tok-old-pii', 'delivered', 'delivery', 'zones', 'Old Customer', '+2348012345678', '99 Secret St', 'Near Gate',
        'cash', 'paid', 30, 5000, 375, 1000, 6375, ?
      )
    `).run(oldTs);

    await handlers.cleanupExpiredRecords();
    const row = await db.prepare("SELECT customer_name, customer_phone, address, landmark, total FROM orders WHERE id = 'AFN-OLD-PII'").get();
    expect(row.customer_name).toBe('Anonymized Customer');
    expect(row.customer_phone).toBe('0000000000');
    expect(row.address).toBe('Anonymized');
    expect(row.landmark).toBeNull();
    expect(row.total).toBe(6375);
  });

  it('ARCH/PAY: card orders start in awaiting_payment, transition on verified webhook, and block reference replay', async () => {
    const item = (await handlers.getMenu('t-afnah')).items.find((m) => m.modifierGroups.length === 0);
    const cardDraft = {
      lines: [{ itemId: item.id, qty: 1, modifiers: [] }],
      orderType: 'pickup',
      customer: { name: 'Card Customer', phone: '+234 809 444 5566' },
      paymentMethod: 'card',
    };

    const placed1 = await postApi('placeOrder', { tenantId: 't-afnah', draft: cardDraft });
    expect(placed1.status).toBe(200);
    expect(placed1.json.order.status).toBe('awaiting_payment');
    const order1 = placed1.json.order;

    // Hidden from restaurant queue until paid
    const beforePayList = await postApi('listOrders', { tenantId: 't-afnah' }, { cookie: ownerCookie });
    expect(beforePayList.json.orders.some((o) => o.id === order1.id)).toBe(false);

    // Webhook verifies payment and promotes awaiting_payment -> placed
    const sharedRef = 'pstk_ref_unique_001';
    const webhookBody = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: sharedRef,
        amount: Math.round(order1.total * 100),
        currency: 'NGN',
        metadata: { orderToken: order1.token },
      },
    });
    const sig = createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(webhookBody).digest('hex');
    const hookRes = await fetch(`${baseUrl}/api/paystack/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-paystack-signature': sig },
      body: webhookBody,
    });
    expect(hookRes.status).toBe(200);

    const tracked1 = await postApi('getOrderByToken', { token: order1.token });
    expect(tracked1.json.order.status).toBe('placed');
    expect(tracked1.json.order.payment.status).toBe('paid');

    const afterPayList = await postApi('listOrders', { tenantId: 't-afnah' }, { cookie: ownerCookie });
    expect(afterPayList.json.orders.some((o) => o.id === order1.id)).toBe(true);

    // Replay with the same reference against a second card order must not pay order 2
    const placed2 = await postApi('placeOrder', { tenantId: 't-afnah', draft: cardDraft });
    expect(placed2.status).toBe(200);
    const order2 = placed2.json.order;

    const replayBody = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: sharedRef,
        amount: Math.round(order2.total * 100),
        currency: 'NGN',
        metadata: { orderToken: order2.token },
      },
    });
    const replaySig = createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(replayBody).digest('hex');
    await fetch(`${baseUrl}/api/paystack/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-paystack-signature': replaySig },
      body: replayBody,
    });

    const tracked2 = await postApi('getOrderByToken', { token: order2.token });
    expect(tracked2.json.order.status).toBe('awaiting_payment');
    expect(tracked2.json.order.payment.status).toBe('unpaid');
  });

  it('SEC-03/SEC-04: hashes session tokens at rest, rejects arbitrary .onrender.com origins, and scopes KYC approval', async () => {
    const rawCookieToken = ownerCookie.split('=')[1];
    expect(await db.prepare('SELECT token FROM sessions WHERE token = ?').get(rawCookieToken)).toBeUndefined();
    const hashed = createHash('sha256').update(rawCookieToken).digest('hex');
    expect((await db.prepare('SELECT token FROM sessions WHERE token = ?').get(hashed))?.token).toBe(hashed);

    const evilCorsPreflight = await fetch(`${baseUrl}/api/getSession`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://attacker.onrender.com' },
    });
    expect(evilCorsPreflight.status).toBe(403);
    expect(evilCorsPreflight.headers.get('access-control-allow-origin')).toBeNull();

    const evilCorsPost = await fetch(`${baseUrl}/api/getSession`, {
      method: 'POST',
      headers: { Origin: 'https://attacker.onrender.com', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(evilCorsPost.headers.get('access-control-allow-origin')).toBeNull();
    expect(evilCorsPost.headers.get('content-security-policy')).toContain("default-src 'self'");

    // support_agent cannot approve/reject tenant KYC
    await db.prepare(`
      INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
      VALUES ('s-support-test', NULL, 'Support Agent', 'support-test@rorder.ng', ?, 'support_agent', 1, ?)
      ON CONFLICT (id) DO UPDATE SET password = excluded.password, role = excluded.role, active = excluded.active
    `).run(handlers.hashPassword('support-pass-123'), Date.now());
    const supportLogin = await postApi('login', { email: 'support-test@rorder.ng', password: 'support-pass-123' });
    const supportCookie = supportLogin.headers.get('set-cookie')?.split(';')[0] || '';
    const kycAttempt = await postApi('reviewTenantKyc', { tenantId: 't-afnah', status: 'verified' }, { cookie: supportCookie });
    expect(kycAttempt.status).toBe(403);
    expect(kycAttempt.json.code).toBe('FORBIDDEN');
  });

  it('BE-02/DB-01/QA-01: enforces plan staffCap, validates remitRiderCash, aggregates reports, and serves SSE/uploads', async () => {
    const origPlan = (await db.prepare("SELECT plan FROM tenants WHERE id = 't-afnah'").get()).plan;
    try {
      await db.prepare("UPDATE tenants SET plan = 'free' WHERE id = 't-afnah'").run();
      const capRes = await postApi('inviteStaff', {
        tenantId: 't-afnah',
        name: 'Extra Staff',
        email: 'extra-cap@afnah.ng',
        role: 'kitchen',
      }, { cookie: ownerCookie });
      expect(capRes.status).toBe(400);
      expect(capRes.json.code).toBe('PLAN_LIMIT');
    } finally {
      await db.prepare("UPDATE tenants SET plan = ? WHERE id = 't-afnah'").run(origPlan);
    }

    const riders = await db.prepare("SELECT id FROM riders WHERE tenant_id = 't-afnah'").all();
    if (riders.length > 0) {
      const badRemit = await postApi('remitRiderCash', {
        tenantId: 't-afnah',
        riderId: riders[0].id,
        orderIds: ['NON-EXISTENT-ORDER'],
      }, { cookie: ownerCookie });
      expect(badRemit.status).toBe(409);
      expect(badRemit.json.code).toBe('CONFLICT');
    }

    const rep = await postApi('getReport', { tenantId: 't-afnah', days: 7 }, { cookie: ownerCookie });
    expect(rep.status).toBe(200);
    expect(rep.json.ok).toBe(true);
    expect(rep.json.totals).toBeDefined();
    expect(rep.json.busiestHours).toHaveLength(24);

    // /api/upload -> /uploads/* round-trip
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const upRes = await postApi('upload', { dataUrl: tinyPng }, { cookie: ownerCookie });
    expect(upRes.status).toBe(200);
    expect(upRes.json.url).toMatch(/^\/uploads\//);
    const imgFetch = await fetch(`${baseUrl}${upRes.json.url}`);
    expect(imgFetch.status).toBe(200);

    // Authenticated SSE stream returns 200 text/event-stream
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${baseUrl}/events?tenantId=t-afnah`, {
      headers: { cookie: ownerCookie },
      signal: sseAbort.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    sseAbort.abort();
  });

  it('ISOLATION/COVER: unauth updateMenuItem returns 401, blocks customDomain hijacking, and updates storefront cover photo', async () => {
    const item = (await handlers.getMenu('t-afnah')).items[0];
    const unauthMenu = await postApi('updateMenuItem', { itemId: item.id, patch: { isAvailable: false } });
    expect(unauthMenu.status).toBe(401);
    expect(unauthMenu.json.code).toBe('UNAUTHORIZED');

    // Tenant A claims a custom domain; Tenant B cannot hijack it
    const claimA = await postApi('updateTenant', {
      tenantId: 't-afnah',
      patch: { customDomain: 'order.afnah-unique.ng' },
    }, { cookie: ownerCookie });
    expect(claimA.status).toBe(200);

    const mamaLogin = await postApi('login', { email: 'manager@mamaput.ng', password: 'mamaput-demo' });
    const mamaCookie = mamaLogin.headers.get('set-cookie')?.split(';')[0] || '';
    const hijackB = await postApi('updateTenant', {
      tenantId: 't-mamaput',
      patch: { customDomain: 'order.afnah-unique.ng' },
    }, { cookie: mamaCookie });
    expect(hijackB.status).toBe(409);
    expect(hijackB.json.code).toBe('CONFLICT');

    // Tenant A cannot edit Tenant B's cover photo; Tenant A can edit & clear its own cover photo
    const crossCover = await postApi('updateTenant', {
      tenantId: 't-mamaput',
      patch: { heroImage: '/uploads/stolen.png' },
    }, { cookie: ownerCookie });
    expect(crossCover.status).toBe(403);

    const ownCover = await postApi('updateTenant', {
      tenantId: 't-afnah',
      patch: { heroImage: '/uploads/new-cover.jpg' },
    }, { cookie: ownerCookie });
    expect(ownCover.status).toBe(200);
    expect((await handlers.getTenantBySlug('afnah-dutse')).tenant.heroImage).toBe('/uploads/new-cover.jpg');

    const clearCover = await postApi('updateTenant', {
      tenantId: 't-afnah',
      patch: { heroImage: '' },
    }, { cookie: ownerCookie });
    expect(clearCover.status).toBe(200);
    expect((await handlers.getTenantBySlug('afnah-dutse')).tenant.heroImage).toBe('');
  });

  it('SEO/GEO: serves dynamic sitemap.xml, canonical 301 redirect for www, and SSR JSON-LD meta tags', async () => {
    const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`);
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers.get('content-type')).toContain('application/xml');
    const xml = await sitemapRes.text();
    expect(xml).toContain('https://roder.com.ng/');
    expect(xml).toContain('https://roder.com.ng/about');
    expect(xml).toContain('https://roder.com.ng/locations/lagos');
    expect(xml).toContain('https://roder.com.ng/afnah-dutse');
    expect(xml).not.toContain('https://roder.com.ng/restaurant/afnah-dutse');

    // www.roder.com.ng redirects permanently (301) to canonical apex https://roder.com.ng
    const port = new URL(baseUrl).port;
    const wwwRes = await new Promise((resolveReq, rejectReq) => {
      const req = http.request(
        { hostname: '127.0.0.1', port, path: '/pricing?ref=ig', method: 'GET', headers: { Host: 'www.roder.com.ng' } },
        (res) => {
          res.resume();
          resolveReq({ status: res.statusCode, location: res.headers.location });
        }
      );
      req.on('error', rejectReq);
      req.end();
    });
    expect(wwwRes.status).toBe(301);
    expect(wwwRes.location).toBe('https://roder.com.ng/pricing?ref=ig');

    // Legacy /r/:slug and /restaurant/:slug redirect permanently (301) to /:slug
    const legacyR = await fetch(`${baseUrl}/r/afnah-dutse`, { redirect: 'manual' });
    expect(legacyR.status).toBe(301);
    expect(legacyR.headers.get('location')).toBe('/afnah-dutse');

    const legacyRest = await fetch(`${baseUrl}/restaurant/afnah-dutse/track?ref=qr`, { redirect: 'manual' });
    expect(legacyRest.status).toBe(301);
    expect(legacyRest.headers.get('location')).toBe('/afnah-dutse/track?ref=qr');

    // Reserved slug via legacy prefix must NOT redirect to /admin
    const legacyAdmin = await fetch(`${baseUrl}/r/admin`, { redirect: 'manual' });
    expect(legacyAdmin.status).toBe(404);

    // Root-level /:slug storefront renders 200 with canonical + Restaurant JSON-LD
    const storeRes = await fetch(`${baseUrl}/afnah-dutse`);
    expect(storeRes.status).toBe(200);
    const storeHtml = await storeRes.text();
    expect(storeHtml).toContain('rel="canonical" href="https://roder.com.ng/afnah-dutse"');
    expect(storeHtml).toContain('"@type":"Restaurant"');

    // Unknown or bot paths return real HTTP 404 with noindex
    const notFoundRes = await fetch(`${baseUrl}/does-not-exist-999`);
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.text()).toContain('content="noindex, nofollow"');

    const botRes = await fetch(`${baseUrl}/wp-login.php`);
    expect(botRes.status).toBe(404);

    // Signing up with a reserved platform route name never hijacks /admin or /pricing
    const reservedSignup = await postApi('signupTenant', {
      ownerName: 'Sneaky Owner',
      email: 'admin-clash@example.com',
      password: 'Password123!',
      restaurantName: 'Admin',
      city: 'Lagos',
      phone: '+234 803 111 2222',
    });
    expect(reservedSignup.status).toBe(200);
    expect(reservedSignup.json.ok).toBe(true);
    expect(reservedSignup.json.tenant.slug).toBe('admin-kitchen');
    expect(reservedSignup.json.tenant.slug).not.toBe('admin');

    // Reserved slug lookup is rejected directly
    expect((await handlers.getTenantBySlug('admin')).ok).toBe(false);
    expect((await handlers.getTenantBySlug('pricing')).ok).toBe(false);

    // SSR HTML injects route-specific canonical, OG 1200x630 image, and JSON-LD @graph
    const homeHtml = await (await fetch(`${baseUrl}/`)).text();
    expect(homeHtml).toContain('rel="canonical" href="https://roder.com.ng/"');
    expect(homeHtml).toContain('application/ld+json');
    expect(homeHtml).toContain('"@type":"Organization"');
    expect(homeHtml).toContain('https://roder.com.ng/og-image.jpg');

    const lagosHtml = await (await fetch(`${baseUrl}/locations/lagos`)).text();
    expect(lagosHtml).toContain('rel="canonical" href="https://roder.com.ng/locations/lagos"');
    expect(lagosHtml).toContain('Lagos');
    expect(lagosHtml).toContain('"@type":"FAQPage"');

    const adminHtml = await (await fetch(`${baseUrl}/admin`)).text();
    expect(adminHtml).toContain('content="noindex, nofollow"');

    // Discovery & favicon files are served cleanly
    expect((await fetch(`${baseUrl}/robots.txt`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/llms.txt`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/favicon.ico`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/og-image.jpg`)).status).toBe(200);
  });
});
