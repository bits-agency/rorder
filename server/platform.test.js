import { describe, it, expect, beforeEach } from 'vitest';
import { seedDatabase } from './seed.js';
import * as handlers from './handlers.js';
import { db } from './db.js';

describe('Group 2: BAMIETECH Platform Administration & RBAC', () => {
  beforeEach(async () => {
    await seedDatabase(true);
  });

  const superAdminActor = { id: 'u-plat', role: 'super_admin', name: 'BAMIETECH MD' };
  const onboardingActor = { id: 'u-plat-ops', role: 'operations_onboarding', name: 'Onboarding Rep' };
  const supportActor = { id: 'u-plat-sup', role: 'support_agent', name: 'Customer Care' };
  const restaurantActor = { id: 'u-afn', role: 'owner', tenantId: 't-afnah', name: 'Restaurant Owner' };

  it('superadmin and onboarding staff can list tenant stats and view platform metrics', async () => {
    const res = await handlers.listTenantStats(superAdminActor);
    expect(res.ok).toBe(true);
    expect(res.rows.length).toBeGreaterThanOrEqual(1);

    const afnah = res.rows.find((r) => r.tenant.slug === 'afnah-dutse');
    expect(afnah).toBeDefined();
    expect(afnah.tenant.name).toBe('AFNAH Restaurant');

    // Support agent can also view stats
    const supRes = await handlers.listTenantStats(supportActor);
    expect(supRes.ok).toBe(true);

    // Restaurant staff is denied
    const denied = await handlers.listTenantStats(restaurantActor);
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe('FORBIDDEN');
  });

  it('superadmin can create, list, and delete internal BAMIETECH staff accounts', async () => {
    // List existing platform staff
    const listRes = await handlers.listPlatformStaff(superAdminActor);
    expect(listRes.ok).toBe(true);
    expect(listRes.staff.length).toBeGreaterThanOrEqual(1);

    // Create a new support agent
    const newStaff = await handlers.createPlatformStaff(superAdminActor, {
      name: 'Chioma Adebayo',
      email: 'chioma@bamietech.ng',
      password: 'password123',
      role: 'support_agent',
    });
    expect(newStaff.ok).toBe(true);
    expect(newStaff.staff.email).toBe('chioma@bamietech.ng');
    expect(newStaff.staff.role).toBe('support_agent');

    // Onboarding rep cannot create staff
    const opsDenied = await handlers.createPlatformStaff(onboardingActor, {
      name: 'Hassan Bello',
      email: 'hassan@bamietech.ng',
      password: 'password123',
      role: 'support_agent',
    });
    expect(opsDenied.ok).toBe(false);
    expect(opsDenied.code).toBe('FORBIDDEN');

    // Delete created staff
    const delRes = await handlers.deletePlatformStaff(superAdminActor, { staffId: newStaff.staff.id });
    expect(delRes.ok).toBe(true);

    // Superadmin cannot delete themselves
    const selfDel = await handlers.deletePlatformStaff(superAdminActor, { staffId: superAdminActor.id });
    expect(selfDel.ok).toBe(false);
    expect(selfDel.code).toBe('FORBIDDEN');
  });

  it('onboarding staff can perform assisted registration for a restaurant with payment record', async () => {
    const regRes = await handlers.createTenant(onboardingActor, {
      name: 'Kano Grill Spot',
      city: 'Kano',
      phone: '+234 803 999 8888',
      ownerName: 'Aliyu Kano',
      email: 'aliyu@kanogrill.ng',
      password: 'securepassword123',
      plan: 'growth',
      cycle: 'half_yearly',
      paymentMethod: 'bank_transfer',
      amountPaid: 76500,
      reference: 'TX-KANO-76500',
      note: 'Transferred to BAMIETECH Stanbic Account',
    });

    expect(regRes.ok).toBe(true);
    expect(regRes.tenant.slug).toBe('kano-grill-spot');
    expect(regRes.tenant.plan).toBe('growth');

    // Verify invoice was logged in tenant_invoices
    const invoices = await handlers.listTenantInvoices(superAdminActor, { tenantId: regRes.tenant.id });
    expect(invoices.ok).toBe(true);
    expect(invoices.invoices.length).toBe(1);
    expect(invoices.invoices[0].amount).toBe(76500);
    expect(invoices.invoices[0].paymentMethod).toBe('bank_transfer');
    expect(invoices.invoices[0].reference).toBe('TX-KANO-76500');

    // Verify renewal date was set (+180 days)
    const tenantInDb = await db.prepare('SELECT plan, subscription_status, subscription_renews_at FROM tenants WHERE id = ?').get(regRes.tenant.id);
    expect(tenantInDb.plan).toBe('growth');
    expect(tenantInDb.subscription_status).toBe('active');
    expect(new Date(tenantInDb.subscription_renews_at).getTime()).toBeGreaterThan(Date.now() + 150 * 86400000);
  });

  it('operations and superadmin can record manual subscription bank transfers', async () => {
    const recordRes = await handlers.recordManualSubscription(onboardingActor, {
      tenantId: 't-afnah',
      plan: 'enterprise',
      cycle: 'yearly',
      amount: 315000,
      reference: 'ZENITH-315000-AFNAH',
      paymentMethod: 'bank_transfer',
      note: 'Yearly enterprise bank transfer confirmed',
    });

    expect(recordRes.ok).toBe(true);

    const afnah = await db.prepare('SELECT plan, subscription_renews_at FROM tenants WHERE id = ?').get('t-afnah');
    expect(afnah.plan).toBe('enterprise');
    expect(new Date(afnah.subscription_renews_at).getTime()).toBeGreaterThan(Date.now() + 300 * 86400000);

    // Support agent is forbidden from recording subscriptions
    const supDenied = await handlers.recordManualSubscription(supportActor, {
      tenantId: 't-afnah',
      plan: 'growth',
      cycle: 'monthly',
      amount: 15000,
      reference: 'REF-1',
    });
    expect(supDenied.ok).toBe(false);
    expect(supDenied.code).toBe('FORBIDDEN');
  });

  it('all platform staff can look up orders globally across Nigeria', async () => {
    // Search by token
    const tokenRes = await handlers.lookupGlobalOrder(supportActor, { query: 'demo-afn-1041' });
    expect(tokenRes.ok).toBe(true);
    expect(tokenRes.orders.length).toBe(1);
    expect(tokenRes.orders[0].id).toBe('AFN-1041');
    expect(tokenRes.orders[0].tenant.name).toBe('AFNAH Restaurant');

    // Search by customer phone
    const phoneRes = await handlers.lookupGlobalOrder(onboardingActor, { query: '0814 550 2211' });
    expect(phoneRes.ok).toBe(true);
    expect(phoneRes.orders.length).toBeGreaterThanOrEqual(1);

    // Search by customer name
    const nameRes = await handlers.lookupGlobalOrder(superAdminActor, { query: 'Aminu Garba' });
    expect(nameRes.ok).toBe(true);
    expect(nameRes.orders.length).toBe(1);

    // Restaurant staff cannot use global order lookup
    const denied = await handlers.lookupGlobalOrder(restaurantActor, { query: 'demo-afn-1041' });
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe('FORBIDDEN');
  });

  it('only superadmin can permanently delete a restaurant and cascade its data', async () => {
    const created = await handlers.createTenant(superAdminActor, {
      name: 'Temp Test Spot',
      city: 'Akure',
      phone: '+2348099988776',
      ownerName: 'Temp Owner',
      email: 'temp-delete@example.ng',
      password: 'TempPassword123!',
    });
    expect(created.ok).toBe(true);
    const tid = created.tenant.id;
    const slug = created.tenant.slug;

    // Onboarding & support staff cannot delete restaurants
    const opsDenied = await handlers.deleteTenant(onboardingActor, { tenantId: tid });
    expect(opsDenied.ok).toBe(false);
    expect(opsDenied.code).toBe('FORBIDDEN');

    const supDenied = await handlers.deleteTenant(supportActor, { tenantId: tid });
    expect(supDenied.ok).toBe(false);
    expect(supDenied.code).toBe('FORBIDDEN');

    // Superadmin can permanently delete it
    const delRes = await handlers.deleteTenant(superAdminActor, { tenantId: tid });
    expect(delRes.ok).toBe(true);
    expect(delRes.deletedId).toBe(tid);

    // Slug is no longer found
    const lookup = await handlers.getTenantBySlug(slug);
    expect(lookup.ok).toBe(false);
    expect(lookup.code).toBe('NOT_FOUND');
  });
});

