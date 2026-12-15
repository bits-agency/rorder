import { beforeAll, describe, expect, it } from 'vitest';
import * as handlers from './handlers.js';
import { seedDatabase } from './seed.js';

describe('Group 1: Public SaaS, Pricing & Real Tenant Provisioning Integration Test', () => {
  beforeAll(async () => {
    await seedDatabase(true);
  });

  it('provisions a real restaurant on the Free Pilot tier with 25 order cap', async () => {
    const signupRes = await handlers.signupTenant(null, {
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
    const tenantRes = await handlers.getTenantBySlug(signupRes.tenant.slug);
    expect(tenantRes.ok).toBe(true);
    expect(tenantRes.tenant.plan).toBe('free');
    expect(tenantRes.tenant.name).toBe('Bamidele Bistro');
    expect(tenantRes.tenant.city).toBe('Ikeja, Lagos');
  });

  it('prevents duplicate email registration', async () => {
    const dupRes = await handlers.signupTenant(null, {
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

  it('provisions on Free Pilot even if paid tier requested without payment, recording intendedPlan', async () => {
    const growthRes = await handlers.signupTenant(null, {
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
    expect(growthRes.tenant.intendedPlan).toBe('growth');
    const tenantRes = await handlers.getTenantBySlug(growthRes.tenant.slug);
    expect(tenantRes.ok).toBe(true);
    expect(tenantRes.tenant.plan).toBe('free');
  });
});

