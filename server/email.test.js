import { beforeAll, describe, expect, it } from 'vitest';
import { db } from './db.js';
import { seedDatabase } from './seed.js';
import {
  sendWelcomeEmail,
  sendPasswordResetEmail,
  listEmailLogs as listEmailLogsService,
} from './email.js';
import * as handlers from './handlers.js';

describe('Group 3: Transactional Email Infrastructure & Diagnostics', () => {
  beforeAll(async () => {
    await seedDatabase(true);
  });
  it('sendWelcomeEmail generates well-formed email and logs outbox record', async () => {
    const res = await sendWelcomeEmail({
      to: 'owner@testrestaurant.ng',
      ownerName: 'Ibrahim Test',
      restaurantName: 'Mama Put Grill',
      slug: 'mama-put-grill',
      tempPassword: 'secretTempPassword123',
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBeDefined();

    // Verify written to database email_logs table
    const logs = await listEmailLogsService(10);
    const welcomeLog = logs.find((l) => l.recipient === 'owner@testrestaurant.ng');
    expect(welcomeLog).toBeDefined();
    expect(welcomeLog.template).toBe('welcome');
    expect(welcomeLog.subject).toContain('Mama Put Grill');
  });

  it('sendPasswordResetEmail formats reset URL and logs correctly', async () => {
    const token = 'abcdef1234567890abcdef1234567890';
    const resetLink = `https://rorder.shop/staff/reset-password?token=${token}`;

    const res = await sendPasswordResetEmail({
      to: 'staff@testrestaurant.ng',
      name: 'Chidi Kitchen',
      resetLink,
    });

    expect(res.ok).toBe(true);
    const logs = await listEmailLogsService(10);
    const resetLog = logs.find((l) => l.recipient === 'staff@testrestaurant.ng');
    expect(resetLog).toBeDefined();
    expect(resetLog.template).toBe('password_reset');
    expect(resetLog.subject).toContain('Reset your roder password');
  });

  it('sendTestEmail allows superadmin to trigger test and validates recipient', async () => {
    const superActor = { id: 's-super', email: 'superadmin@bamietech.ng', role: 'super_admin' };
    const kitchenActor = { id: 's-kitchen', email: 'cook@kitchen.ng', role: 'kitchen' };

    // Kitchen staff is forbidden
    const forbiddenRes = await handlers.sendTestEmail(kitchenActor, { recipient: 'test@bamietech.ng' });
    expect(forbiddenRes.ok).toBe(false);
    expect(forbiddenRes.code).toBe('FORBIDDEN');

    // Invalid email validation
    const invalidEmailRes = await handlers.sendTestEmail(superActor, { recipient: 'not-an-email' });
    expect(invalidEmailRes.ok).toBe(false);
    expect(invalidEmailRes.code).toBe('VALIDATION');

    // Superadmin succeeds
    const successRes = await handlers.sendTestEmail(superActor, { recipient: 'admin@bamietech.ng' });
    expect(successRes.ok).toBe(true);
    expect(successRes.status).toBeDefined();

    const logsRes = await handlers.listEmailLogs(superActor, { limit: 10 });
    expect(logsRes.ok).toBe(true);
    const testLog = logsRes.logs.find((l) => l.recipient === 'admin@bamietech.ng');
    expect(testLog).toBeDefined();
    expect(testLog.template).toBe('test');
  });

  it('requestPasswordReset issues hashed token, never leaks demoToken, and handles unknown emails safely', async () => {
    // Known email (seeded owner@afnah.ng)
    await db.prepare('DELETE FROM rate_limits').run();
    const staff = await db.prepare("SELECT id FROM staff WHERE lower(email) = 'owner@afnah.ng'").get();
    const knownRes = await handlers.requestPasswordReset({ email: 'owner@afnah.ng' });
    expect(knownRes.ok).toBe(true);
    expect(knownRes.sent).toBe(true);
    expect(knownRes.demoToken).toBeUndefined();

    const row = await db.prepare('SELECT token FROM password_resets WHERE staff_id = ?').get(staff.id);
    expect(row).toBeDefined();
    expect(row.token).toHaveLength(64); // SHA-256 hex digest

    // Unknown email returns safe true without leaking whether account exists
    const unknownRes = await handlers.requestPasswordReset({ email: 'nonexistent@nowhere.ng' });
    expect(unknownRes.ok).toBe(true);
    expect(unknownRes.sent).toBe(true);
    expect(unknownRes.demoToken).toBeUndefined();
  });
});
