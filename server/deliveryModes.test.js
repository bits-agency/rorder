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

describe('Flexible Delivery Modes & Dispatch (zones, free, pay_rider)', () => {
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

  it('updates tenant delivery_mode to pay_rider, free, and zones', async () => {
    // 1. Set to pay_rider
    const update1 = await handlers.updateTenant(actor, {
      tenantId: 't-afnah',
      patch: { deliveryMode: 'pay_rider' },
    });
    expect(update1.ok).toBe(true);
    expect(update1.tenant.deliveryMode).toBe('pay_rider');

    const public1 = await handlers.getTenantBySlug('afnah-dutse');
    expect(public1.ok).toBe(true);
    expect(public1.tenant.deliveryMode).toBe('pay_rider');

    // 2. Set to free
    const update2 = await handlers.updateTenant(actor, {
      tenantId: 't-afnah',
      patch: { deliveryMode: 'free' },
    });
    expect(update2.ok).toBe(true);
    expect(update2.tenant.deliveryMode).toBe('free');

    // 3. Reset back to zones
    const update3 = await handlers.updateTenant(actor, {
      tenantId: 't-afnah',
      patch: { deliveryMode: 'zones' },
    });
    expect(update3.ok).toBe(true);
    expect(update3.tenant.deliveryMode).toBe('zones');
  });

  it('charges ₦0 delivery fee and sets delivery_mode on order when tenant is pay_rider', async () => {
    // Ensure tenant is pay_rider
    await handlers.updateTenant(actor, {
      tenantId: 't-afnah',
      patch: { deliveryMode: 'pay_rider' },
    });

    const item = (await handlers.getMenu('t-afnah')).items.find((m) => m.modifierGroups.length === 0);
    expect(item).toBeDefined();
    await markPhoneVerified('t-afnah', '08023456789');

    const orderRes = await handlers.placeOrder({
      tenantId: 't-afnah',
      draft: {
        lines: [{ itemId: item.id, qty: 1, modifiers: [], note: '' }],
        orderType: 'delivery',
        customer: { name: 'Emeka Okonkwo', phone: '08023456789' },
        address: '15 Admiralty Way, Lekki Phase 1',
        paymentMethod: 'cash',
      },
    });

    expect(orderRes.ok).toBe(true);
    const order = orderRes.order;
    expect(order.deliveryMode).toBe('pay_rider');
    expect(order.deliveryFee).toBe(0);
    expect(order.total).toBe(order.subtotal + order.vat);
  });

  it('charges ₦0 delivery fee when tenant is free delivery mode', async () => {
    await handlers.updateTenant(actor, {
      tenantId: 't-afnah',
      patch: { deliveryMode: 'free' },
    });

    const item = (await handlers.getMenu('t-afnah')).items.find((m) => m.modifierGroups.length === 0);
    await markPhoneVerified('t-afnah', '08033445566');

    const orderRes = await handlers.placeOrder({
      tenantId: 't-afnah',
      draft: {
        lines: [{ itemId: item.id, qty: 1, modifiers: [], note: '' }],
        orderType: 'delivery',
        customer: { name: 'Amina Bello', phone: '08033445566' },
        address: '24 Gana Street, Maitama',
        paymentMethod: 'cash',
      },
    });

    expect(orderRes.ok).toBe(true);
    const order = orderRes.order;
    expect(order.deliveryMode).toBe('free');
    expect(order.deliveryFee).toBe(0);
  });

  it('supports instant dispatch to external / on-demand bikemen without pre-registration', async () => {
    // 1. Place an order in pay_rider mode
    await handlers.updateTenant(actor, {
      tenantId: 't-afnah',
      patch: { deliveryMode: 'pay_rider' },
    });

    const item = (await handlers.getMenu('t-afnah')).items.find((m) => m.modifierGroups.length === 0);
    await markPhoneVerified('t-afnah', '08123456780');
    const orderRes = await handlers.placeOrder({
      tenantId: 't-afnah',
      draft: {
        lines: [{ itemId: item.id, qty: 2, modifiers: [], note: 'Add extra pepper' }],
        orderType: 'delivery',
        customer: { name: 'Chinedu Eze', phone: '08123456780' },
        address: 'Plot 12 Victoria Island',
        paymentMethod: 'cash',
      },
    });
    expect(orderRes.ok).toBe(true);
    const orderId = orderRes.order.id;

    // 2. Kitchen packs it
    const packRes = await handlers.transition(actor, {
      orderId,
      action: 'quick_pack',
    });
    expect(packRes.ok).toBe(true);

    // 3. Dispatch to external bikeman (no registered rider)
    const dispatchRes = await handlers.transition(actor, {
      orderId,
      action: 'dispatch',
      ctx: { riderId: 'external', riderName: 'Okada Rider Musa' },
    });
    expect(dispatchRes.ok).toBe(true);

    // 4. Verify delivery row created
    const delivery = await db.prepare('SELECT * FROM deliveries WHERE order_id = ?').get(orderId);
    expect(delivery).toBeDefined();
    expect(delivery.rider_id).toBe('external');
    expect(delivery.rider_name).toBe('Okada Rider Musa');

    // 5. Check rider portal details via getRiderJob
    const jobRes = await handlers.getRiderJob(delivery.token);
    expect(jobRes.ok).toBe(true);
    expect(jobRes.job.orderId).toBe(orderId);
    expect(jobRes.job.deliveryMode).toBe('pay_rider');
    expect(jobRes.job.riderName).toBe('Okada Rider Musa');
    expect(jobRes.job.collectCash).toBe(orderRes.order.total);

    // 6. Rider marks picked up and delivered
    const pickupRes = await handlers.riderAction({ token: delivery.token, action: 'picked_up' });
    expect(pickupRes.ok).toBe(true);

    const deliverRes = await handlers.riderAction({ token: delivery.token, action: 'delivered' });
    expect(deliverRes.ok).toBe(true);

    // Order status should be delivered and cash paid
    const updatedOrder = await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    expect(updatedOrder.status).toBe('delivered');
    expect(updatedOrder.payment_status).toBe('paid');
  });
});
