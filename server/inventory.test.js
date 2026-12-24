import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as handlers from './handlers.js';
import { db } from './db.js';

describe('Phase A: Live Food Inventory & Walk-in POS', () => {
  beforeAll(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-26T12:00:00+01:00'));
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('deducts tracked stock on online order, restores on cancel, deducts on walk-in POS, and auto-marks sold out at 0', async () => {
    const runId = Date.now().toString(36);
    const ownerEmail = `inv_owner_${runId}@roder.test`;
    const signup = await handlers.signupTenant(null, {
      ownerName: 'Inventory Owner',
      email: ownerEmail,
      password: 'Password123!',
      restaurantName: `Stock Kitchen ${runId}`,
      city: 'Kano',
      phone: '08035556677',
      plan: 'pilot',
    });
    expect(signup.ok).toBe(true);
    const tenantId = signup.session.tenantId;
    const staffRow = await db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(ownerEmail);
    const actor = {
      id: signup.session.staffId || staffRow.id,
      name: signup.session.name,
      email: signup.session.email,
      role: signup.session.role,
      tenantId,
    };

    await handlers.submitOwnerKyc(actor, {
      tenantId,
      nin: '33445566778',
      ownerName: 'Inventory Owner',
      dateOfBirth: '1989-03-10',
    });
    await handlers.updateTenant(actor, {
      tenantId,
      patch: {
        acceptingOrders: true,
        deliveryMode: 'free',
        address: '12 Zoo Road, Kano',
        bank: { bankName: 'GTBank', accountName: 'Stock Kitchen', accountNumber: '0123456789' },
      },
    });

    const cat = await handlers.addCategory(actor, { tenantId, name: 'Rice' });
    const saved = await handlers.saveMenuItem(actor, {
      tenantId,
      item: {
        name: 'Jollof Rice Special',
        description: 'Smoky party jollof',
        categoryId: cat.category.id,
        price: 2000,
        stockQty: 5,
        prepTime: '10 min',
        modifierGroups: [],
      },
    });
    expect(saved.ok).toBe(true);
    expect(saved.item.stockQty).toBe(5);
    const itemId = saved.item.id;

    // 1. Over-ordering (6 when only 5 left) is rejected cleanly
    const tooMany = await handlers.placeOrder({
      tenantId,
      draft: {
        orderType: 'pickup',
        paymentMethod: 'transfer',
        customer: { name: 'Musa', phone: '08091112233' },
        lines: [{ itemId, qty: 6, modifiers: [] }],
      },
    });
    expect(tooMany.ok).toBe(false);
    expect(tooMany.code).toBe('OUT_OF_STOCK');

    // 2. Ordering 2 deducts stock from 5 -> 3
    const order1 = await handlers.placeOrder({
      tenantId,
      draft: {
        orderType: 'pickup',
        paymentMethod: 'transfer',
        customer: { name: 'Musa', phone: '08091112233' },
        lines: [{ itemId, qty: 2, modifiers: [] }],
      },
    });
    expect(order1.ok).toBe(true);
    let row = await db.prepare('SELECT stock_qty, is_available FROM items WHERE id = ?').get(itemId);
    expect(row.stock_qty).toBe(3);
    expect(row.is_available).toBe(1);

    // 3. Customer cancels -> stock restores 3 -> 5
    const cancelled = await handlers.cancelByCustomer(order1.order.token);
    expect(cancelled.ok).toBe(true);
    row = await db.prepare('SELECT stock_qty, is_available FROM items WHERE id = ?').get(itemId);
    expect(row.stock_qty).toBe(5);

    // 4. Walk-in POS sale of 5 plates -> deducts to 0, auto-marks sold out, and logs collected paid order
    const posRes = await handlers.recordWalkInSale(actor, {
      tenantId,
      lines: [{ itemId, qty: 5 }],
      paymentMethod: 'cash',
      customerName: 'Counter Buyer',
    });
    expect(posRes.ok).toBe(true);
    expect(posRes.order.status).toBe('collected');
    expect(posRes.order.payment.status).toBe('paid');
    expect(posRes.order.orderType).toBe('walk_in');

    row = await db.prepare('SELECT stock_qty, is_available FROM items WHERE id = ?').get(itemId);
    expect(row.stock_qty).toBe(0);
    expect(row.is_available).toBe(0);

    // 5. Public menu no longer shows the sold-out item
    const publicMenu = await handlers.getMenu(tenantId);
    expect(publicMenu.items.find((i) => i.id === itemId)).toBeUndefined();

    // 6. Restocking via updateMenuItem (+10) flips is_available back to 1
    const restocked = await handlers.updateMenuItem(actor, { itemId, patch: { stockQty: 10 } });
    expect(restocked.ok).toBe(true);
    row = await db.prepare('SELECT stock_qty, is_available FROM items WHERE id = ?').get(itemId);
    expect(row.stock_qty).toBe(10);
    expect(row.is_available).toBe(1);

    // 7. Walk-in POS idempotency: duplicate submission with same key does NOT double-deduct stock
    const posA = await handlers.recordWalkInSale(actor, {
      tenantId,
      lines: [{ itemId, qty: 2 }],
      paymentMethod: 'cash',
      idempotencyKey: `pos-key-${runId}`,
    });
    const posB = await handlers.recordWalkInSale(actor, {
      tenantId,
      lines: [{ itemId, qty: 2 }],
      paymentMethod: 'cash',
      idempotencyKey: `pos-key-${runId}`,
    });
    expect(posA.ok).toBe(true);
    expect(posB.ok).toBe(true);
    expect(posB.order.id).toBe(posA.order.id);
    row = await db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(itemId);
    expect(row.stock_qty).toBe(8);

    // 8. Abandoned awaiting_payment order expires after 30 mins and restores stock
    await handlers.updateTenant(actor, { tenantId, patch: { waitForTransferBeforeRing: true } });
    const abandoned = await handlers.placeOrder({
      tenantId,
      draft: {
        orderType: 'pickup',
        paymentMethod: 'transfer',
        customer: { name: 'Abandoner', phone: '08094445566' },
        lines: [{ itemId, qty: 3, modifiers: [] }],
      },
    });
    expect(abandoned.ok).toBe(true);
    expect(abandoned.order.status).toBe('awaiting_payment');
    row = await db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(itemId);
    expect(row.stock_qty).toBe(5);

    vi.advanceTimersByTime(31 * 60000);
    await handlers.expireStaleOrders();
    row = await db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(itemId);
    expect(row.stock_qty).toBe(8);

    // 9. Shared combo protein stock + ACID atomicity + stock_movements ledger
    const chicken = await handlers.saveMenuItem(actor, {
      tenantId,
      item: {
        name: 'Grilled Chicken',
        description: 'Spiced grilled chicken',
        categoryId: cat.category.id,
        price: 1500,
        stockQty: 2,
        prepTime: '15 min',
        modifierGroups: [],
      },
    });
    expect(chicken.ok).toBe(true);
    const chickenId = chicken.item.id;

    // Link "Add Chicken" modifier on Jollof Rice -> Grilled Chicken's shared stock
    const jollofUpdated = await handlers.saveMenuItem(actor, {
      tenantId,
      item: {
        id: itemId,
        name: 'Jollof Rice Special',
        description: 'Smoky party jollof',
        categoryId: cat.category.id,
        price: 2000,
        stockQty: 8,
        prepTime: '10 min',
        modifierGroups: [
          {
            name: 'Pick a protein',
            required: false,
            options: [{ name: 'Chicken', price: 1500, linkedItemId: chickenId }],
          },
        ],
      },
    });
    expect(jollofUpdated.ok).toBe(true);

    // 9a. ACID Atomicity: ordering 3x Jollof+Chicken when only 2 Chicken left rolls back BOTH (Jollof stays 8!)
    const rollbackOrder = await handlers.placeOrder({
      tenantId,
      draft: {
        orderType: 'pickup',
        paymentMethod: 'transfer',
        customer: { name: 'Rollback Test', phone: '08097776655' },
        lines: [{ itemId, qty: 3, modifiers: ['Chicken'] }],
      },
    });
    expect(rollbackOrder.ok).toBe(false);
    expect(rollbackOrder.code).toBe('OUT_OF_STOCK');
    expect((await db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(itemId)).stock_qty).toBe(8);
    expect((await db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(chickenId)).stock_qty).toBe(2);

    // 9b. Ordering 2x Jollof+Chicken deducts BOTH Jollof (8->6) and Chicken (2->0, Sold Out!)
    const comboOrder = await handlers.placeOrder({
      tenantId,
      draft: {
        orderType: 'pickup',
        paymentMethod: 'transfer',
        customer: { name: 'Combo Buyer', phone: '08097776655' },
        lines: [{ itemId, qty: 2, modifiers: ['Chicken'] }],
      },
    });
    expect(comboOrder.ok).toBe(true);
    expect((await db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(itemId)).stock_qty).toBe(6);
    const chickenRow = await db.prepare('SELECT stock_qty, is_available FROM items WHERE id = ?').get(chickenId);
    expect(chickenRow.stock_qty).toBe(0);
    expect(chickenRow.is_available).toBe(0);

    // Public menu shows Jollof is still available, while its Chicken option is marked soldOut: true
    const menuAfterCombo = await handlers.getMenu(tenantId);
    const publicJollof = menuAfterCombo.items.find((i) => i.id === itemId);
    expect(publicJollof).toBeDefined();
    expect(publicJollof.modifierGroups[0].options[0].soldOut).toBe(true);

    // 9c. Cancelling combo order restores BOTH Jollof (6->8) and Chicken (0->2, back available)
    const cancelCombo = await handlers.cancelByCustomer(comboOrder.order.token);
    expect(cancelCombo.ok).toBe(true);
    expect((await db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(itemId)).stock_qty).toBe(8);
    const chickenRestored = await db.prepare('SELECT stock_qty, is_available FROM items WHERE id = ?').get(chickenId);
    expect(chickenRestored.stock_qty).toBe(2);
    expect(chickenRestored.is_available).toBe(1);

    // 9d. ACID Stock Movements ledger captured all deductions, restorations, saveMenuItem init, and manual restocks
    const ledger = await handlers.listStockMovements(actor, { tenantId, limit: 50 });
    expect(ledger.ok).toBe(true);
    expect(ledger.movements.some((m) => m.itemId === chickenId && m.delta === 2 && m.reason === 'stock_initialized')).toBe(true);
    expect(ledger.movements.some((m) => m.itemId === chickenId && m.delta === -2 && m.reason === 'online_order')).toBe(true);
    expect(ledger.movements.some((m) => m.itemId === chickenId && m.delta === 2 && m.reason === 'customer_cancelled')).toBe(true);

    // 9e. Manually marking an in-stock item Sold Out stays Sold Out even if an older order is cancelled
    const oManual = await handlers.placeOrder({
      tenantId,
      draft: {
        orderType: 'pickup',
        paymentMethod: 'transfer',
        customer: { name: 'Manual Out Test', phone: '08093334455' },
        lines: [{ itemId: chickenId, qty: 1, modifiers: [] }],
      },
    });
    expect(oManual.ok).toBe(true);
    await handlers.updateMenuItem(actor, { itemId: chickenId, patch: { isAvailable: false } });
    await handlers.cancelByCustomer(oManual.order.token);
    const afterManualCancel = await db.prepare('SELECT stock_qty, is_available FROM items WHERE id = ?').get(chickenId);
    expect(afterManualCancel.stock_qty).toBe(2);
    expect(afterManualCancel.is_available).toBe(0);
  });
});
