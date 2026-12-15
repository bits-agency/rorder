import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { db, withTransaction } from './db.js';
import { seedDatabase } from './seed.js';
import {
  validateNinFormat,
  hashNin,
  maskNin,
  verifyOwnerNin,
} from './kyc.js';
import {
  placeOrder,
  submitOwnerKyc,
  updateTenant,
  getMenu,
} from './handlers.js';

describe('KYC & Anti-Fraud Engine', () => {
  beforeAll(async () => {
    await seedDatabase();
  });
  describe('Format Validation & Masking', () => {
    it('accepts strictly 11 numeric digits', () => {
      expect(validateNinFormat('12345678901')).toBe(true);
      expect(validateNinFormat('  98765432109  ')).toBe(true);
    });

    it('rejects invalid lengths or non-numeric characters', () => {
      expect(validateNinFormat('1234567890')).toBe(false);
      expect(validateNinFormat('123456789012')).toBe(false);
      expect(validateNinFormat('12345ABC901')).toBe(false);
      expect(validateNinFormat('')).toBe(false);
      expect(validateNinFormat(null)).toBe(false);
    });

    it('masks NIN to hide the first 7 digits for PII privacy', () => {
      expect(maskNin('12345678901')).toBe('*******8901');
      expect(maskNin('08012345678')).toBe('*******5678');
      expect(maskNin('123')).toBe('***********');
    });

    it('produces deterministic HMAC-SHA256 hashes for duplicate indexing', () => {
      const h1 = hashNin('12345678901');
      const h2 = hashNin('12345678901');
      const h3 = hashNin('99999999999');
      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
      expect(h1).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  describe('Database Verification & Duplicate Prevention', () => {
    const testTenant1 = 't-test-kyc-1';
    const testTenant2 = 't-test-kyc-2';
    const ninA = '11223344556';
    const ninB = '99887766554';

    beforeEach(async () => {
      await db.prepare('DELETE FROM tenant_kyc WHERE tenant_id IN (?, ?) OR nin_hash IN (?, ?)').run(testTenant1, testTenant2, hashNin(ninA), hashNin(ninB));
      await db.prepare('DELETE FROM tenants WHERE id IN (?, ?)').run(testTenant1, testTenant2);

      const now = Date.now();
      await db.prepare(`
        INSERT INTO tenants (id, slug, code, name, city, address, phone, kyc_status, accepting_orders, created_at)
        VALUES (?, 'kyc-slug-1', 'KC1', 'KYC Test 1', 'Lagos', '12 Marina St', '+2348011112222', 'unverified', 0, ?),
               (?, 'kyc-slug-2', 'KC2', 'KYC Test 2', 'Abuja', '44 Wuse Rd', '+2348033334444', 'unverified', 0, ?)
      `).run(testTenant1, now, testTenant2, now);
    });

    afterEach(async () => {
      await db.prepare('DELETE FROM tenant_kyc WHERE tenant_id IN (?, ?) OR nin_hash IN (?, ?)').run(testTenant1, testTenant2, hashNin(ninA), hashNin(ninB));
      await db.prepare('DELETE FROM tenants WHERE id IN (?, ?)').run(testTenant1, testTenant2);
    });

    it('verifies owner NIN and updates tenant kyc_status', async () => {
      const result = await verifyOwnerNin({
        tenantId: testTenant1,
        nin: ninA,
        ownerName: 'Aliyu Dangote',
        dateOfBirth: '1985-05-15',
      });

      expect(result.ok).toBe(true);
      expect(result.status).toBe('verified');
      expect(result.ninMasked).toBe('*******4556');
    });

    it('blocks duplicate NIN across different restaurants to prevent identity fraud', async () => {
      // First restaurant registers NIN
      const ownerActor1 = { kind: 'tenant', role: 'owner', tenantId: testTenant1, name: 'Owner 1' };
      const first = await submitOwnerKyc(ownerActor1, {
        tenantId: testTenant1,
        nin: ninB,
        ownerName: 'Chinedu Eze',
      });
      expect(first.ok).toBe(true);

      // Second restaurant tries to reuse the same NIN
      const ownerActor2 = { kind: 'tenant', role: 'owner', tenantId: testTenant2, name: 'Owner 2' };
      const second = await submitOwnerKyc(ownerActor2, {
        tenantId: testTenant2,
        nin: ninB,
        ownerName: 'Fraud Impersonator',
      });
      expect(second.ok).toBe(false);
      expect(second.code).toBe('DUPLICATE_NIN');
    });
  });

  describe('ACID Transactions & Atomicity', () => {
    it('commits atomic modifications within withTransaction', async () => {
      const testId = 't-atom-commit-' + Math.random().toString(36).slice(2, 6);
      const now = Date.now();
      await withTransaction(async () => {
        await db.prepare(`
          INSERT INTO tenants (id, slug, code, name, city, address, phone, kyc_status, created_at)
          VALUES (?, ?, ?, 'Atom Tenant', 'Kano', '1 Atom St', '+2348000000000', 'verified', ?)
        `).run(testId, 'slug-' + testId, 'CD-' + testId.slice(-3).toUpperCase(), now);
      });

      const found = await db.prepare('SELECT * FROM tenants WHERE id = ?').get(testId);
      expect(found).toBeDefined();
      expect(found.name).toBe('Atom Tenant');

      // Cleanup
      await db.prepare('DELETE FROM tenants WHERE id = ?').run(testId);
    });

    it('rolls back completely when an error occurs within withTransaction', async () => {
      const testId = 't-atom-rollback-' + Math.random().toString(36).slice(2, 6);
      const now = Date.now();

      await expect(
        withTransaction(async () => {
          await db.prepare(`
            INSERT INTO tenants (id, slug, code, name, city, address, phone, kyc_status, created_at)
            VALUES (?, ?, ?, 'Rollback Tenant', 'Kaduna', '2 Rollback Way', '+2348000000001', 'verified', ?)
          `).run(testId, 'slug-' + testId, 'RB-' + testId.slice(-3).toUpperCase(), now);

          throw new Error('Forced failure to trigger rollback');
        })
      ).rejects.toThrow('Forced failure to trigger rollback');

      const found = await db.prepare('SELECT * FROM tenants WHERE id = ?').get(testId);
      expect(found).toBeUndefined();
    });
  });

  describe('Regulatory Gate Enforcement in Handlers', () => {
    const unverifiedId = 't-unverified-gate';
    const verifiedId = 't-verified-gate';

    beforeEach(async () => {
      await db.prepare('DELETE FROM orders WHERE tenant_id IN (?, ?)').run(unverifiedId, verifiedId);
      await db.prepare('DELETE FROM tenant_kyc WHERE tenant_id IN (?, ?)').run(unverifiedId, verifiedId);
      await db.prepare('DELETE FROM tenants WHERE id IN (?, ?)').run(unverifiedId, verifiedId);

      const now = Date.now();
      await db.prepare(`
        INSERT INTO tenants (id, slug, code, name, city, address, phone, kyc_status, accepting_orders, created_at)
        VALUES (?, 'unver-gate', 'UG1', 'Unverified Restaurant', 'Ibadan', '5 Gate St', '+2348022223333', 'unverified', 0, ?),
               (?, 'ver-gate', 'VG1', 'Verified Restaurant', 'Abuja', '10 Gate St', '+2348033334444', 'verified', 1, ?)
      `).run(unverifiedId, now, verifiedId, now);
    });

    afterEach(async () => {
      await db.prepare('DELETE FROM orders WHERE tenant_id IN (?, ?)').run(unverifiedId, verifiedId);
      await db.prepare('DELETE FROM tenant_kyc WHERE tenant_id IN (?, ?)').run(unverifiedId, verifiedId);
      await db.prepare('DELETE FROM tenants WHERE id IN (?, ?)').run(unverifiedId, verifiedId);
    });

    it('forbids unverified restaurant from setting acceptingOrders to true', async () => {
      const ownerActor = { kind: 'tenant', role: 'owner', tenantId: unverifiedId, name: 'Owner' };
      const res = await updateTenant(ownerActor, {
        tenantId: unverifiedId,
        patch: { acceptingOrders: true },
      });

      expect(res.ok).toBe(false);
      expect(res.code).toBe('KYC_REQUIRED');
      expect(res.error).toMatch(/Identity.*verification/i);
    });

    it('rejects order placement if restaurant is not verified', async () => {
      const menuRes = await getMenu('t-afnah');
      const firstItem = menuRes.items[0];

      const draft = {
        lines: [{ itemId: firstItem.id, qty: 1, modifiers: [], note: '' }],
        orderType: 'pickup',
        customer: { name: 'Customer Test', phone: '+234 801 234 5678' },
        paymentMethod: 'cash',
      };

      const orderRes = await placeOrder({
        tenantId: unverifiedId,
        draft,
      });

      expect(orderRes.ok).toBe(false);
      expect(orderRes.code).toBe('CLOSED'); // Because accepting_orders is 0 for unverified
    });

    it('allows owner KYC submission and subsequently allows accepting orders', async () => {
      const ownerActor = { kind: 'tenant', role: 'owner', tenantId: unverifiedId, name: 'Owner' };
      const kycRes = await submitOwnerKyc(ownerActor, {
        tenantId: unverifiedId,
        nin: '12345678999',
        ownerName: 'Verified Owner',
        dateOfBirth: '1992-04-20',
      });

      expect(kycRes.ok).toBe(true);

      const updateRes = await updateTenant(ownerActor, {
        tenantId: unverifiedId,
        patch: { acceptingOrders: true },
      });
      expect(updateRes.ok).toBe(true);

      const tenant = await db.prepare('SELECT accepting_orders, kyc_status FROM tenants WHERE id = ?').get(unverifiedId);
      expect(tenant.accepting_orders).toBe(1);
      expect(tenant.kyc_status).toBe('verified');
    });
  });
});
