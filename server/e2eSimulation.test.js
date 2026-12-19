import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as handlers from './handlers.js';
import { db } from './db.js';

describe('Checkpoint 3: Full End-to-End Pilot Simulation Test', () => {
  beforeAll(async () => {
    await db.prepare('DELETE FROM email_logs').run();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-26T12:00:00+01:00'));
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  const runId = Date.now().toString(36);
  const ownerEmail = `fatima_${runId}@mamaputexpress.ng`;
  const customerPhone = `080${Math.floor(10000000 + Math.random() * 89999999)}`;

  let ownerActor = null;
  let tenantId = null;
  let tenantSlug = null;
  let orderToken = null;
  let orderId = null;
  let deliveryToken = null;

  it('Step 1: Restaurant Owner signs up for Free Pilot on rorder.ng', async () => {
    const signupRes = await handlers.signupTenant(null, {
      ownerName: 'Hajia Fatima Aliyu',
      email: ownerEmail,
      password: 'SecurePassword2026!',
      restaurantName: `Mama Put Express ${runId}`,
      city: 'Abuja',
      phone: '08031234567',
      plan: 'pilot',
    });

    expect(signupRes.ok).toBe(true);
    expect(signupRes.session).toBeDefined();
    expect(signupRes.session.token).toBeDefined();
    expect(signupRes.session.tenantId).toBeDefined();

    tenantId = signupRes.session.tenantId;
    ownerActor = {
      id: signupRes.session.staffId,
      name: signupRes.session.name,
      email: signupRes.session.email,
      role: signupRes.session.role,
      tenantId: signupRes.session.tenantId,
    };

    const tenantRow = await db.prepare('SELECT slug, plan, delivery_mode FROM tenants WHERE id = ?').get(tenantId);
    expect(tenantRow).toBeDefined();
    expect(tenantRow.plan).toBe('free');
    expect(tenantRow.delivery_mode).toBe('zones'); // Default before configuration
    tenantSlug = tenantRow.slug;

    // Allow async fire-and-forget welcome email logger to complete (poll up to 1s under CI load)
    let welcomeLog;
    for (let i = 0; i < 40; i++) {
      const emailRes = await handlers.listEmailLogs({ role: 'super_admin' }, {});
      expect(emailRes.ok).toBe(true);
      welcomeLog = emailRes.logs.find((l) => l.recipient === ownerEmail && l.template === 'welcome');
      if (welcomeLog) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(welcomeLog).toBeDefined();
    expect(welcomeLog.subject).toContain('is live');
  });

  it('Step 2: Owner verifies NIN identity, sets Nigerian bank details, opens store, & selects "Pay Bikeman on Arrival" delivery mode', async () => {
    // Owner completes regulatory NIN verification before opening store
    const kycRes = await handlers.submitOwnerKyc(ownerActor, {
      tenantId,
      nin: '55667788990',
      ownerName: 'Mama Put Owner',
      dateOfBirth: '1988-02-14',
    });
    expect(kycRes.ok).toBe(true);

    const updateRes = await handlers.updateTenant(ownerActor, {
      tenantId,
      patch: {
        acceptingOrders: true,
        deliveryMode: 'pay_rider',
        whatsapp: '08031234567',
        phone: '08031234567',
        address: 'Plot 45 Aminu Kano Crescent, Wuse II, Abuja',
        bank: {
          bankName: 'Zenith Bank',
          accountName: 'Mama Put Express Ltd',
          accountNumber: '1012345678',
        },
      },
    });

    expect(updateRes.ok).toBe(true);
    expect(updateRes.tenant.acceptingOrders).toBe(true);
    expect(updateRes.tenant.deliveryMode).toBe('pay_rider');
    expect(updateRes.tenant.bank.bankName).toBe('Zenith Bank');

    // Verify public storefront endpoint reflects configuration
    const publicTenantRes = await handlers.getTenantBySlug(tenantSlug);
    expect(publicTenantRes.ok).toBe(true);
    expect(publicTenantRes.tenant.acceptingOrders).toBe(true);
    expect(publicTenantRes.tenant.deliveryMode).toBe('pay_rider');
    expect(publicTenantRes.tenant.bankTransferEnabled).toBe(true);
    expect(publicTenantRes.tenant.whatsapp).toBe('08031234567');
  });

  it('Step 3: Owner creates menu with both "Ready to Serve" warmer pots and "Made to Order" grills', async () => {
    // 1. Add Category
    const catRes = await handlers.addCategory(ownerActor, {
      tenantId,
      name: 'Traditional Delicacies & Soups',
    });
    expect(catRes.ok).toBe(true);
    const catId = catRes.category.id;

    // 2. Add Pre-cooked Warmer Item (Egusi Soup)
    const egusiRes = await handlers.saveMenuItem(ownerActor, {
      tenantId,
      item: {
        categoryId: catId,
        name: 'Egusi Soup with Pounded Yam & Goat Meat',
        description: 'Hot ready soup in warmers with tender goat meat',
        price: 4500,
        prepTime: '5-10 min',
        prepType: 'ready_to_serve',
        image: '',
        isFeatured: true,
      },
    });
    expect(egusiRes.ok).toBe(true);
    const egusiId = egusiRes.item.id;

    // 3. Add Made-to-Order Item (Spicy Asun)
    const asunRes = await handlers.saveMenuItem(ownerActor, {
      tenantId,
      item: {
        categoryId: catId,
        name: 'Spicy Smoked Asun & Fried Plantain',
        description: 'Peppered goat meat grilled fresh on open coals',
        price: 5000,
        prepTime: '30-40 min',
        prepType: 'made_to_order',
        image: '',
        isFeatured: false,
      },
    });
    expect(asunRes.ok).toBe(true);
    const asunId = asunRes.item.id;

    // Verify public menu displays both items and their preparation tags
    const menuRes = await handlers.getMenu(tenantId);
    expect(menuRes.ok).toBe(true);
    expect(menuRes.items.length).toBe(2);

    const publicEgusi = menuRes.items.find((i) => i.id === egusiId);
    const publicAsun = menuRes.items.find((i) => i.id === asunId);
    expect(publicEgusi.prepType).toBe('ready_to_serve');
    expect(publicAsun.prepType).toBe('made_to_order');
  });

  it('Step 4: Customer discovers storefront, orders food, and sees ₦0 delivery fee (pay bikeman directly)', async () => {
    const digits = customerPhone.replace(/\D/g, '').slice(-10);
    await db.prepare(`
      INSERT INTO phone_verifications (tenant_id, phone, code, sent_at, attempts, verified_until)
      VALUES (?, ?, '', ?, 0, ?)
      ON CONFLICT(tenant_id, phone) DO UPDATE SET verified_until = excluded.verified_until
    `).run(tenantId, digits, Date.now(), Date.now() + 86400000);

    const menuRes = await handlers.getMenu(tenantId);
    const egusi = menuRes.items.find((i) => i.name.includes('Egusi'));
    const asun = menuRes.items.find((i) => i.name.includes('Asun'));

    const placeRes = await handlers.placeOrder({
      tenantId,
      draft: {
        lines: [
          { itemId: egusi.id, qty: 2, modifiers: [], note: 'Extra goat meat tender please' },
          { itemId: asun.id, qty: 1, modifiers: [], note: 'Medium pepper' },
        ],
        orderType: 'delivery',
        customer: { name: 'Tunde Adeleke', phone: customerPhone },
        address: '14 Adetokunbo Ademola Crescent, Wuse II',
        landmark: 'Near Diamond Plaza',
        paymentMethod: 'cash',
      },
    });

    expect(placeRes.ok).toBe(true);
    const order = placeRes.order;
    expect(order.id).toBeDefined();
    expect(order.token).toBeDefined();
    orderId = order.id;
    orderToken = order.token;

    // Verify Financials:
    // Subtotal = (2 * 4500) + (1 * 5000) = 14,000
    // VAT = 14,000 * 0.075 = 1,050
    // Delivery fee = 0 (because deliveryMode === 'pay_rider')
    // Total = 15,050
    expect(order.subtotal).toBe(14000);
    expect(order.vat).toBe(1050);
    expect(order.deliveryFee).toBe(0);
    expect(order.deliveryMode).toBe('pay_rider');
    expect(order.total).toBe(15050);
    expect(order.status).toBe('placed');
  });

  it('Step 5: Kitchen performs 1-tap fast packing (quick_pack) for ready-to-serve food', async () => {
    const packRes = await handlers.transition(ownerActor, {
      orderId,
      action: 'quick_pack',
    });

    expect(packRes.ok).toBe(true);

    const orderRow = await db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId);
    expect(orderRow.status).toBe('ready');

    const trackerRes = await handlers.getOrderByToken(orderToken);
    expect(trackerRes.ok).toBe(true);
    expect(trackerRes.order.status).toBe('ready');
  });

  it('Step 6: Kitchen dispatches instantly to an on-demand street bikeman via WhatsApp link', async () => {
    const dispatchRes = await handlers.transition(ownerActor, {
      orderId,
      action: 'dispatch',
      ctx: {
        riderId: 'external',
        riderName: 'Bikeman Sanusi',
        riderPhone: '08144332211',
      },
    });

    expect(dispatchRes.ok).toBe(true);

    // Verify delivery table assignment
    const deliveryRow = await db.prepare('SELECT * FROM deliveries WHERE order_id = ?').get(orderId);
    expect(deliveryRow).toBeDefined();
    expect(deliveryRow.rider_id).toBe('external');
    expect(deliveryRow.rider_name).toBe('Bikeman Sanusi');
    expect(deliveryRow.rider_phone).toBe('08144332211');
    expect(deliveryRow.status).toBe('dispatched');
    deliveryToken = deliveryRow.token;
  });

  it('Step 7: Bikeman opens rider link, sees Pay-on-Arrival notice, picks up, and marks delivered', async () => {
    // 1. Bikeman opens /rider/:token
    const jobRes = await handlers.getRiderJob(deliveryToken);
    expect(jobRes.ok).toBe(true);
    const job = jobRes.job;
    expect(job.orderId).toBe(orderId);
    expect(job.riderName).toBe('Bikeman Sanusi');
    expect(job.deliveryMode).toBe('pay_rider');
    expect(job.collectCash).toBe(15050); // Total cash for food to remit to restaurant

    // 2. Bikeman picks up food
    const pickRes = await handlers.riderAction({ token: deliveryToken, action: 'picked_up' });
    expect(pickRes.ok).toBe(true);

    const deliveryAfterPick = await db.prepare('SELECT status FROM deliveries WHERE token = ?').get(deliveryToken);
    expect(deliveryAfterPick.status).toBe('picked_up');

    // 3. Bikeman drops off food, collects cash, and completes delivery
    const deliverRes = await handlers.riderAction({ token: deliveryToken, action: 'delivered' });
    expect(deliverRes.ok).toBe(true);

    // Order status should be delivered and cash marked paid
    const orderFinal = await db.prepare('SELECT status, payment_status FROM orders WHERE id = ?').get(orderId);
    expect(orderFinal.status).toBe('delivered');
    expect(orderFinal.payment_status).toBe('paid');
  });

  it('Step 8: Customer live tracker reflects completed delivery and receipt', async () => {
    const trackerRes = await handlers.getOrderByToken(orderToken);
    expect(trackerRes.ok).toBe(true);
    const o = trackerRes.order;
    expect(o.status).toBe('delivered');
    expect(o.payment.status).toBe('paid');
    expect(o.deliveryMode).toBe('pay_rider');
    expect(o.items.length).toBe(2);
    expect(o.total).toBe(15050);
  });

  it('Step 9: Analytics reflect ₦15,050 revenue, and BAMIETECH platform staff can look up the order', async () => {
    // 1. Restaurant owner revenue analytics
    const reportRes = await handlers.getReport(ownerActor, { tenantId, days: 7 });
    expect(reportRes.ok).toBe(true);
    expect(reportRes.report.totalSales).toBe(15050);
    expect(reportRes.report.orderCount).toBe(1);

    // 2. Global platform search across Nigeria by customer phone
    const platformActor = { role: 'super_admin', id: 's-super', name: 'BAMIETECH Admin' };
    const searchRes = await handlers.lookupGlobalOrder(platformActor, { query: customerPhone });
    expect(searchRes.ok).toBe(true);
    expect(searchRes.orders.length).toBeGreaterThanOrEqual(1);
    const found = searchRes.orders.find((ord) => ord.id === orderId);
    expect(found).toBeDefined();
    expect(found.tenant.name).toContain('Mama Put Express');
    expect(found.total).toBe(15050);
  });
});
