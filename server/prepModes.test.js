import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as handlers from './handlers.js';
import { db } from './db.js';
import { seedDatabase } from './seed.js';

async function markPhoneVerified(tenantId, phone) {
  const digits = String(phone).replace(/\D/g, '').slice(-10);
  await db.prepare(`
    INSERT INTO phone_verifications (tenant_id, phone, code, sent_at, attempts, verified_until)
    VALUES (?, ?, '', ?, 0, ?)
    ON CONFLICT(tenant_id, phone) DO UPDATE SET verified_until = excluded.verified_until
  `).run(tenantId, digits, Date.now(), Date.now() + 86400000);
}

describe('Group 4: Nigerian Kitchen Preparation Modes & Fast Packing', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-26T12:00:00+01:00'));
    await seedDatabase(true);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  const actor = {
    id: 's-owner',
    name: 'Afnah Manager',
    email: 'owner@afnah.ng',
    role: 'owner',
    tenantId: 't-afnah',
  };

  it('saves menu item with prepType (ready_to_serve vs made_to_order)', async () => {
    // 1. Pre-cooked Jollof Rice
    const jollofId = 'm-jollof-test';
    const jollofRes = await handlers.saveMenuItem(actor, {
      tenantId: 't-afnah',
      item: {
        id: jollofId,
        categoryId: 'nigerian',
        name: 'Party Jollof & Dodo (Warm Pot)',
        description: 'Pre-cooked in hot warmers, fast packing',
        price: 3500,
        prepTime: '5-10 min',
        prepType: 'ready_to_serve',
        image: '',
        isFeatured: true,
      },
    });
    expect(jollofRes.ok).toBe(true);

    // 2. Cooked Fresh Whole Grilled Catfish
    const catfishId = 'm-catfish-test';
    const catfishRes = await handlers.saveMenuItem(actor, {
      tenantId: 't-afnah',
      item: {
        id: catfishId,
        categoryId: 'grills',
        name: 'Whole Roasted Catfish with Chips',
        description: 'Grilled fresh on hot coals upon ticket arrival',
        price: 9000,
        prepTime: '35 min',
        prepType: 'made_to_order',
        image: '',
        isFeatured: false,
      },
    });
    expect(catfishRes.ok).toBe(true);

    // Verify getMenu returns correct prepType
    const menuRes = await handlers.getMenu('t-afnah');
    expect(menuRes.ok).toBe(true);
    const jollof = menuRes.items.find((m) => m.id === jollofId);
    expect(jollof).toBeDefined();
    expect(jollof.prepType).toBe('ready_to_serve');

    const catfish = menuRes.items.find((m) => m.id === catfishId);
    expect(catfish).toBeDefined();
    expect(catfish.prepType).toBe('made_to_order');
  });

  it('allows 1-tap "Pack Now" transition directly from placed to ready for pre-cooked dishes', async () => {
    await markPhoneVerified('t-afnah', '+234 803 123 4567');
    const zone = (await handlers.getTenantBySlug('afnah-dutse')).tenant.zones[0];
    // Place a new order
    const orderRes = await handlers.placeOrder({
      tenantId: 't-afnah',
      draft: {
        orderType: 'delivery',
        zoneId: zone.id,
        address: 'Plot 12, Garki 2, Abuja',
        customer: { name: 'Amina Bello', phone: '+234 803 123 4567' },
        lines: [
          { itemId: 'm-jollof-test', qty: 2, modifiers: [], note: '' },
        ],
        paymentMethod: 'cash',
      },
    });
    expect(orderRes.ok).toBe(true);
    const orderId = orderRes.order.id;
    expect(orderRes.order.status).toBe('placed');

    // 1-tap Fast Pack: staff transition directly from 'placed' to 'ready'
    const transitionRes = await handlers.transition(actor, { orderId, action: 'quick_pack' });
    expect(transitionRes.ok).toBe(true);

    const updated = await db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId);
    expect(updated.status).toBe('ready');

    const event = await db.prepare('SELECT note FROM order_events WHERE order_id = ? AND status = ?').get(orderId, 'ready');
    expect(event.note).toContain('Packed directly');
  });

  it('supports standard 2-step prep (placed -> preparing -> ready) for cooked-to-order grills', async () => {
    await markPhoneVerified('t-afnah', '+234 802 987 6543');
    const zone = (await handlers.getTenantBySlug('afnah-dutse')).tenant.zones[0];
    const orderRes = await handlers.placeOrder({
      tenantId: 't-afnah',
      draft: {
        orderType: 'delivery',
        zoneId: zone.id,
        address: 'Maitama, Abuja',
        customer: { name: 'Emeka Okafor', phone: '+234 802 987 6543' },
        lines: [
          { itemId: 'm-catfish-test', qty: 1, modifiers: [], note: '' },
        ],
        paymentMethod: 'cash',
      },
    });
    expect(orderRes.ok).toBe(true);
    const orderId = orderRes.order.id;

    // Step 1: Cook accepts and starts grilling
    const prepRes = await handlers.transition(actor, { orderId, action: 'accept' });
    expect(prepRes.ok).toBe(true);
    expect((await db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId)).status).toBe('preparing');

    // Step 2: Fish is done, cook marks ready
    const readyRes = await handlers.transition(actor, { orderId, action: 'ready' });
    expect(readyRes.ok).toBe(true);
    expect((await db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId)).status).toBe('ready');
  });
});
