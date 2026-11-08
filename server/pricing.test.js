import { beforeAll, describe, expect, it } from 'vitest';
import { db } from './db.js';
import * as handlers from './handlers.js';
import { seedDatabase } from './seed.js';

describe('Group 1: Public SaaS, Pricing & Real Tenant Provisioning Integration Test', () => {
  beforeAll(() => {
    seedDatabase(true);
  });

  it('provisions a real restaurant on the Free Pilot tier with 25 order cap', () => {
    const signupRes = handlers.signupTenant(null, {
      ownerName: 'Ibrahim Bamidele',
      email: 'ibrahim@bamietech.ng',
      password: 'password123',
      restaurantName: 'Bamidele Bistro',
      city: 'Ikeja, Lagos',
      phone: '+234 803 111 2233',
      plan: 'free',
      cycle: 'monthly',
    });

    expect(signupRes.ok).toBe(true);
    expect(signupRes.tenant).toBeDefined();
    expect(signupRes.tenant.name).toBe('Bamidele Bistro');
    expect(signupRes.tenant.slug).toContain('bamidele-bistro');

    // Retrieve the newly created tenant from the database
    const tenantRes = handlers.getTenantBySlug(signupRes.tenant.slug);
    expect(tenantRes.ok).toBe(true);
    expect(tenantRes.tenant.plan).toBe('free');
    expect(tenantRes.tenant.name).toBe('Bamidele Bistro');
    expect(tenantRes.tenant.city).toBe('Ikeja, Lagos');
    expect(tenantRes.tenant.orderCapReached).toBe(false);
  });

  it('prevents duplicate email registration', () => {
    const dupRes = handlers.signupTenant(null, {
      ownerName: 'Another Person',
      email: 'ibrahim@bamietech.ng',
      password: 'password999',
      restaurantName: 'Duplicate Bistro',
      city: 'Lagos',
      phone: '+234 803 999 8877',
      plan: 'growth',
    });

    expect(dupRes.ok).toBe(false);
    expect(dupRes.code).toBe('CONFLICT');
  });

  it('provisions a restaurant on Growth tier when selected from pricing page', () => {
    const growthRes = handlers.signupTenant(null, {
      ownerName: 'Ngozi Okonjo',
      email: 'ngozi@lagoskitchen.ng',
      password: 'password123',
      restaurantName: 'Lagos Island Kitchen',
      city: 'Victoria Island, Lagos',
      phone: '+234 802 222 3344',
      plan: 'growth',
      cycle: 'yearly',
    });

    expect(growthRes.ok).toBe(true);
    const tenantRes = handlers.getTenantBySlug(growthRes.tenant.slug);
    expect(tenantRes.ok).toBe(true);
    expect(tenantRes.tenant.plan).toBe('growth');
  });

  it('enforces 25 orders Freemium cap and rejects order #26 with PLAN_LIMIT', () => {
    // Look up the Bamidele Bistro tenant created in test 1
    const t = db.prepare('SELECT id, slug FROM tenants WHERE slug LIKE ?').get('bamidele-bistro%');
    expect(t).toBeDefined();

    // Enable orders and set active for testing
    db.prepare("UPDATE tenants SET accepting_orders = 1, status = 'active' WHERE id = ?").run(t.id);

    // Insert a test menu item so placeOrder can validate items
    const catId = `cat-test-${Date.now()}`;
    db.prepare('INSERT INTO categories (id, tenant_id, name, sort) VALUES (?, ?, ?, ?)').run(catId, t.id, 'Main', 1);
    const itemId = `item-test-${Date.now()}`;
    db.prepare('INSERT INTO items (id, tenant_id, category_id, name, price, is_available) VALUES (?, ?, ?, ?, ?, 1)')
      .run(itemId, t.id, catId, 'Party Jollof Rice', 2500);

    // Insert 25 simulated orders
    const insertOrder = db.prepare(`
      INSERT INTO orders (id, tenant_id, token, status, order_type, customer_name, customer_phone, payment_method, payment_status, subtotal, vat, delivery_fee, total, eta_minutes, created_at)
      VALUES (?, ?, ?, 'delivered', 'pickup', 'Test Customer', '+2348011223344', 'cash', 'paid', 2500, 0, 0, 2500, 20, ?)
    `);

    for (let i = 1; i <= 25; i++) {
      insertOrder.run(`TEST-ORD-${i}`, t.id, `tok-${i}-${Date.now()}`, Date.now() - (30 - i) * 60000);
    }

    // Now check getTenantBySlug: orderCapReached must be true
    const tenantRes = handlers.getTenantBySlug(t.slug);
    expect(tenantRes.ok).toBe(true);
    expect(tenantRes.tenant.totalOrders).toBe(25);
    expect(tenantRes.tenant.orderCapReached).toBe(true);

    // Attempting to place order 26 must fail with PLAN_LIMIT
    const order26 = handlers.placeOrder({
      tenantId: t.id,
      draft: {
        orderType: 'pickup',
        customerName: 'Customer TwentySix',
        customerPhone: '+2348099887766',
        paymentMethod: 'cash',
        lines: [{ itemId, qty: 1 }],
      },
    });

    expect(order26.ok).toBe(false);
    expect(order26.code).toBe('PLAN_LIMIT');
  });
});
