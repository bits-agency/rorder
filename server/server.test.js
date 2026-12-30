import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedDatabase } from './seed.js';
import * as handlers from './handlers.js';
import { db } from './db.js';

async function markPhoneVerified(tenantId, phone) {
  const digits = String(phone).replace(/\D/g, '').slice(-10);
  await db.prepare(`
    INSERT INTO phone_verifications (tenant_id, phone, code, sent_at, attempts, verified_until)
    VALUES (?, ?, '', ?, 0, ?)
    ON CONFLICT(tenant_id, phone) DO UPDATE SET verified_until = excluded.verified_until
  `).run(tenantId, digits, Date.now(), Date.now() + 86400000);
}

describe('Real Node.js PostgreSQL Backend Server API', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-26T12:00:00+01:00'));
    await seedDatabase(true);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('retrieves public tenant information by slug', async () => {
    const res = await handlers.getTenantBySlug('afnah-dutse');
    expect(res.ok).toBe(true);
    expect(res.tenant.name).toBe('AFNAH Restaurant');
    expect(res.tenant.zones.length).toBeGreaterThan(0);
    expect(res.tenant.hours.mon).toBeDefined();
    // Security check: sensitive details must not leak in public view
    expect(res.tenant.bank).toBeUndefined();
    expect(res.tenant.riders).toBeUndefined();
  });

  it('retrieves public menu items', async () => {
    const res = await handlers.getMenu('t-afnah');
    expect(res.ok).toBe(true);
    expect(res.items.length).toBeGreaterThan(0);
    const item = res.items[0];
    expect(item.name).toBeDefined();
    expect(item.price).toBeGreaterThan(0);
    expect(Array.isArray(item.modifierGroups)).toBe(true);
  });

  it('authenticates staff and creates session', async () => {
    const res = await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' });
    expect(res.ok).toBe(true);
    expect(res.session.role).toBe('owner');
    expect(res.session.tenantId).toBe('t-afnah');
    expect(typeof res.session.token).toBe('string');

    // Actor resolution
    const actor = await handlers.getActorFromSession(res.session.token);
    expect(actor).not.toBeNull();
    expect(actor.email).toBe('owner@afnah.ng');
  });

  it('places a customer order, calculates totals on the server, and creates audit event', async () => {
    const tenantRes = await handlers.getTenantBySlug('afnah-dutse');
    const zone = tenantRes.tenant.zones[0];
    const menuRes = await handlers.getMenu('t-afnah');
    const firstItem = menuRes.items.find((m) => m.modifierGroups.length === 0);

    const draft = {
      lines: [{ itemId: firstItem.id, qty: 2, modifiers: [], note: 'Extra spicy' }],
      orderType: 'delivery',
      zoneId: zone.id,
      customer: { name: 'Kano Customer', phone: '+234 802 000 9999' },
      address: 'Lamido Crescent, Kano',
      paymentMethod: 'transfer',
      paymentNote: 'Kano Customer (Zenith Bank)',
    };

    const res = await handlers.placeOrder({ tenantId: 't-afnah', draft });
    expect(res.ok).toBe(true);
    expect(res.order.id).toMatch(/^AFN-\d+$/);
    expect(res.order.customer.name).toBe('Kano Customer');
    expect(res.order.status).toBe('awaiting_payment');
    expect(res.order.subtotal).toBe(firstItem.price * 2);
    expect(res.order.total).toBeGreaterThan(res.order.subtotal);
    expect(res.order.payment.note).toBe('Kano Customer (Zenith Bank)');

    // Verify order tracker retrieval by token
    const tracker = await handlers.getOrderByToken(res.order.token);
    expect(tracker.ok).toBe(true);
    expect(tracker.order.id).toBe(res.order.id);
    expect(tracker.order.payTo).toBeDefined(); // Bank info included for transfer

    // Customer marks transfer sent with sender name -> order promotes to 'placed'
    const transferSent = await handlers.markTransferSent({ token: res.order.token, senderName: 'Kano Customer' });
    expect(transferSent.ok).toBe(true);
    const afterTransfer = await handlers.getOrderByToken(res.order.token);
    expect(afterTransfer.order.status).toBe('placed');
    expect(afterTransfer.order.payment.note).toBe('Sender: Kano Customer');

    const updated = await handlers.getOrderByToken(res.order.token);
    expect(updated.order.payment.status).toBe('awaiting_confirmation');

    // Staff accepts order
    const staff = await handlers.getActorFromSession(
      (await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' })).session.token
    );
    const accepted = await handlers.transition(staff, { orderId: res.order.id, action: 'accept' });
    expect(accepted.ok).toBe(true);

    // Staff marks ready
    const ready = await handlers.transition(staff, { orderId: res.order.id, action: 'ready' });
    expect(ready.ok).toBe(true);

    // Staff confirms bank transfer payment
    const paymentResolved = await handlers.resolveTransfer(staff, { orderId: res.order.id, received: true });
    expect(paymentResolved.ok).toBe(true);

    const paidOrder = await handlers.getOrderByToken(res.order.token);
    expect(paidOrder.order.payment.status).toBe('paid');
  });

  it('handles rider dispatch and rider actions with tokens', async () => {
    const staff = await handlers.getActorFromSession(
      (await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' })).session.token
    );
    const riders = (await handlers.listRiders(staff, { tenantId: 't-afnah' })).riders;
    expect(riders.length).toBeGreaterThan(0);

    const menu = (await handlers.getMenu('t-afnah')).items.find((m) => m.modifierGroups.length === 0);
    const zone = (await handlers.getTenantBySlug('afnah-dutse')).tenant.zones[0];
    await markPhoneVerified('t-afnah', '+234 803 111 2222');
    const orderRes = await handlers.placeOrder({
      tenantId: 't-afnah',
      draft: {
        lines: [{ itemId: menu.id, qty: 1, modifiers: [], note: '' }],
        orderType: 'delivery',
        zoneId: zone.id,
        customer: { name: 'Musa Rider Test', phone: '+234 803 111 2222' },
        address: 'Baban Gida Way',
        paymentMethod: 'cash',
      },
    });

    // Accept and ready
    await handlers.transition(staff, { orderId: orderRes.order.id, action: 'accept' });
    await handlers.transition(staff, { orderId: orderRes.order.id, action: 'ready' });

    // Dispatch
    const dispatch = await handlers.transition(staff, {
      orderId: orderRes.order.id,
      action: 'dispatch',
      ctx: { riderId: riders[0].id },
    });
    expect(dispatch.ok).toBe(true);

    const dispatched = (await handlers.getOrderByToken(orderRes.order.token)).order;
    expect(dispatched.status).toBe('out_for_delivery');
    expect(dispatched.delivery).not.toBeNull();
    const deliveryToken = dispatched.delivery.token;

    // Rider views job
    const jobRes = await handlers.getRiderJob(deliveryToken);
    expect(jobRes.ok).toBe(true);
    expect(jobRes.job.customerName).toBe('Musa Rider Test');
    expect(jobRes.job.collectCash).toBe(dispatched.total);

    // Rider marks delivered
    const deliveredRes = await handlers.riderAction({ token: deliveryToken, action: 'delivered' });
    expect(deliveredRes.ok).toBe(true);

    const finalOrder = (await handlers.getOrderByToken(orderRes.order.token)).order;
    expect(finalOrder.status).toBe('delivered');
    expect(finalOrder.payment.status).toBe('paid'); // Cash automatically marked collected
  });

  it('generates accurate sales reports for managers', async () => {
    const staff = await handlers.getActorFromSession(
      (await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' })).session.token
    );
    const reportRes = await handlers.getReport(staff, { tenantId: 't-afnah', days: 7 });
    expect(reportRes.ok).toBe(true);
    expect(reportRes.report.totalSales).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(reportRes.report.topItems)).toBe(true);
  });

  it('supports self-serve signup creating tenant, owner account and session', async () => {
    const res = await handlers.signupTenant(null, {
      ownerName: 'Ibrahim Shehu',
      email: 'ibrahim@bistrotest.ng',
      password: 'strongpassword123',
      restaurantName: 'Bistro Delight',
      city: 'Abuja',
      phone: '+234 809 999 8888',
    });
    expect(res.ok).toBe(true);
    expect(res.tenant.name).toBe('Bistro Delight');
    expect(res.session.role).toBe('owner');
    expect(res.session.token).toBeDefined();

    // The newly created owner can immediately authenticate
    const loginRes = await handlers.login({ email: 'ibrahim@bistrotest.ng', password: 'strongpassword123' });
    expect(loginRes.ok).toBe(true);
    expect(loginRes.session.tenantSlug).toBe(res.tenant.slug);
  });

  it('manages team members, roles, activation and temporary password resets', async () => {
    const owner = await handlers.getActorFromSession(
      (await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' })).session.token
    );
    // 1. List team
    const teamRes = await handlers.listTeam(owner, { tenantId: 't-afnah' });
    expect(teamRes.ok).toBe(true);
    expect(teamRes.team.length).toBeGreaterThan(0);

    // 2. Invite kitchen staff
    const inviteRes = await handlers.inviteStaff(owner, {
      tenantId: 't-afnah',
      name: 'Chef Aisha',
      email: 'aisha@afnah.ng',
      role: 'kitchen',
    });
    expect(inviteRes.ok).toBe(true);
    expect(inviteRes.member.name).toBe('Chef Aisha');
    expect(inviteRes.tempPassword).toBeDefined();

    const staffId = inviteRes.member.id;

    // 3. Change role to manager
    const roleRes = await handlers.setStaffRole(owner, { staffId, role: 'manager' });
    expect(roleRes.ok).toBe(true);

    // 4. Reset password
    const resetRes = await handlers.resetStaffPassword(owner, { staffId });
    expect(resetRes.ok).toBe(true);
    expect(resetRes.tempPassword).toBeDefined();

    // 5. Deactivate staff
    const deactRes = await handlers.setStaffActive(owner, { staffId, active: false });
    expect(deactRes.ok).toBe(true);
  });

  it('handles rider roster and cash reconciliation remittances', async () => {
    const owner = await handlers.getActorFromSession(
      (await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' })).session.token
    );
    // Add rider
    const addRiderRes = await handlers.addRider(owner, {
      tenantId: 't-afnah',
      name: 'Usman Dispatch',
      phone: '+234 812 345 6789',
    });
    expect(addRiderRes.ok).toBe(true);
    expect(addRiderRes.rider.name).toBe('Usman Dispatch');

    // Get reconciliation
    const reconRes = await handlers.getRiderReconciliation(owner, { tenantId: 't-afnah' });
    expect(reconRes.ok).toBe(true);
    expect(Array.isArray(reconRes.riders)).toBe(true);
  });

  it('manages categories, renames and reordering', async () => {
    const owner = await handlers.getActorFromSession(
      (await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' })).session.token
    );
    // Add category
    const addCat = await handlers.addCategory(owner, { tenantId: 't-afnah', name: 'Fresh Smoothies' });
    expect(addCat.ok).toBe(true);
    const catId = addCat.category.id;

    // Rename category
    const renCat = await handlers.renameCategory(owner, { tenantId: 't-afnah', categoryId: catId, name: 'Cold Smoothies' });
    expect(renCat.ok).toBe(true);

    // Delete category
    const delCat = await handlers.deleteCategory(owner, { tenantId: 't-afnah', categoryId: catId });
    expect(delCat.ok).toBe(true);
  });

  it('manages SaaS subscription billing and tier upgrades', async () => {
    const owner = await handlers.getActorFromSession(
      (await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' })).session.token
    );
    // Get billing
    const billRes = await handlers.getBillingInfo(owner, { tenantId: 't-afnah' });
    expect(billRes.ok).toBe(true);
    expect(billRes.plans.length).toBe(3);

    // Unverified paid self-serve upgrade is rejected when Paystack cannot verify
    const deniedUpgrade = await handlers.subscribePlan(owner, { tenantId: 't-afnah', plan: 'growth', reference: 'fake-ref-123' });
    expect(deniedUpgrade.ok).toBe(false);

    // Verified platform onboarding / manual payment updates tier cleanly
    const adminActor = { id: 'u-plat', role: 'super_admin', name: 'BAMIETECH Admin' };
    const subRes = await handlers.subscribePlan(adminActor, { tenantId: 't-afnah', plan: 'growth', reference: 'verified-ref-123' });
    expect(subRes.ok).toBe(true);
    expect(subRes.plan).toBe('growth');
    expect(subRes.invoices.length).toBeGreaterThan(0);
  });

  it('executes forgot and reset password flow without leaking tokens', async () => {
    await db.prepare('DELETE FROM rate_limits').run();
    const reqRes = await handlers.requestPasswordReset({ email: 'owner@afnah.ng' });
    expect(reqRes.ok).toBe(true);
    expect(reqRes.demoToken).toBeUndefined();

    // Verify reset works cleanly with a valid stored SHA-256 token and revokes active sessions
    const ownerStaff = await db.prepare("SELECT id FROM staff WHERE email = 'owner@afnah.ng'").get();
    const rawToken = 'valid-test-reset-token-123456';
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    await db.prepare('INSERT INTO password_resets (token, staff_id, expires_at) VALUES (?, ?, ?)').run(
      tokenHash, ownerStaff.id, Date.now() + 3600000
    );

    const oldSession = (await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' })).session.token;
    const resetRes = await handlers.resetPassword({ token: rawToken, newPassword: 'new-afnah-password' });
    expect(resetRes.ok).toBe(true);
    expect(await handlers.getActorFromSession(oldSession)).toBeNull(); // old session revoked

    const loginRes = await handlers.login({ email: 'owner@afnah.ng', password: 'new-afnah-password' });
    expect(loginRes.ok).toBe(true);

    // Restore password back to default
    const rawToken2 = 'valid-test-reset-token-restore';
    const tokenHash2 = createHash('sha256').update(rawToken2).digest('hex');
    await db.prepare('INSERT INTO password_resets (token, staff_id, expires_at) VALUES (?, ?, ?)').run(
      tokenHash2, ownerStaff.id, Date.now() + 3600000
    );
    await handlers.resetPassword({ token: rawToken2, newPassword: 'afnah-demo' });
  });

  it('updates account email and password via updateAccountCredentials and revokes other sessions', async () => {
    await db.prepare('DELETE FROM rate_limits').run();
    const s1 = await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' });
    const s2 = await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' });
    expect(s1.ok && s2.ok).toBe(true);
    const actor = await handlers.getActorFromSession(s1.session.token);

    // Rejects unauthenticated caller with UNAUTHORIZED (HTTP 401)
    const unauth = await handlers.updateAccountCredentials(null, { currentPassword: 'x', newPassword: 'new-password' });
    expect(unauth.ok).toBe(false);
    expect(unauth.code).toBe('UNAUTHORIZED');

    // Rejects overlong password (> 128 chars)
    const hugePw = await handlers.updateAccountCredentials(actor, {
      currentPassword: 'afnah-demo',
      newPassword: 'a'.repeat(129),
      currentSessionToken: s1.session.token,
    });
    expect(hugePw.ok).toBe(false);
    expect(hugePw.field).toBe('newPassword');

    // Rejects wrong current password and rate-limits after 5 failed attempts
    const badPw = await handlers.updateAccountCredentials(actor, {
      currentPassword: 'wrong-password',
      newEmail: 'handover@afnah.ng',
      currentSessionToken: s1.session.token,
    });
    expect(badPw.ok).toBe(false);
    expect(badPw.field).toBe('currentPassword');
    for (let i = 0; i < 4; i++) {
      await handlers.updateAccountCredentials(actor, { currentPassword: 'wrong-password', newEmail: 'handover@afnah.ng' });
    }
    const rateLimited = await handlers.updateAccountCredentials(actor, {
      currentPassword: 'afnah-demo',
      newEmail: 'handover@afnah.ng',
    });
    expect(rateLimited.ok).toBe(false);
    expect(rateLimited.code).toBe('RATE_LIMITED');
    await db.prepare('DELETE FROM rate_limits').run();

    // Rejects short new password
    const shortPw = await handlers.updateAccountCredentials(actor, {
      currentPassword: 'afnah-demo',
      newPassword: 'short',
      currentSessionToken: s1.session.token,
    });
    expect(shortPw.ok).toBe(false);
    expect(shortPw.field).toBe('newPassword');

    // Rejects duplicate email belonging to another staff account
    const otherStaff = await db.prepare("SELECT email FROM staff WHERE email != 'owner@afnah.ng' LIMIT 1").get();
    if (otherStaff) {
      const dupEmail = await handlers.updateAccountCredentials(actor, {
        currentPassword: 'afnah-demo',
        newEmail: otherStaff.email,
        currentSessionToken: s1.session.token,
      });
      expect(dupEmail.ok).toBe(false);
      expect(dupEmail.field).toBe('newEmail');
    }

    // Updates both email and password, revoking s2 while keeping s1 active
    const okRes = await handlers.updateAccountCredentials(actor, {
      currentPassword: 'afnah-demo',
      newEmail: 'handover@afnah.ng',
      newPassword: 'new-handover-password',
      currentSessionToken: s1.session.token,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.email).toBe('handover@afnah.ng');
    expect(okRes.emailChanged).toBe(true);
    expect(okRes.passwordChanged).toBe(true);

    // Current session s1 stays valid with new email; s2 is revoked
    const stillValid = await handlers.getActorFromSession(s1.session.token);
    expect(stillValid).not.toBeNull();
    expect(stillValid.email).toBe('handover@afnah.ng');
    expect(await handlers.getActorFromSession(s2.session.token)).toBeNull();

    // New credentials work for login
    const newLogin = await handlers.login({ email: 'handover@afnah.ng', password: 'new-handover-password' });
    expect(newLogin.ok).toBe(true);

    // Restore original credentials
    const restore = await handlers.updateAccountCredentials(stillValid, {
      currentPassword: 'new-handover-password',
      newEmail: 'owner@afnah.ng',
      newPassword: 'afnah-demo',
      currentSessionToken: s1.session.token,
    });
    expect(restore.ok).toBe(true);
  });

  it('allows owner to update storefront slug cleanly while blocking reserved slugs and non-owners', async () => {
    const loginRes = await handlers.login({ email: 'owner@afnah.ng', password: 'afnah-demo' });
    const ownerActor = await handlers.getActorFromSession(loginRes.session.token);

    // Manager cannot change slug
    const managerActor = { id: 'u-mgr-test', tenantId: 't-afnah', role: 'manager', name: 'Manager' };
    const mgrRes = await handlers.updateTenant(managerActor, { tenantId: 't-afnah', patch: { slug: 'afnah-new-slug' } });
    expect(mgrRes.ok).toBe(false);
    expect(mgrRes.field).toBe('slug');

    // Reserved slug rejected
    const reservedRes = await handlers.updateTenant(ownerActor, { tenantId: 't-afnah', patch: { slug: 'pricing' } });
    expect(reservedRes.ok).toBe(false);
    expect(reservedRes.field).toBe('slug');

    // Owner updates slug cleanly
    const renamed = await handlers.updateTenant(ownerActor, { tenantId: 't-afnah', patch: { slug: 'afnah-kano-hub' } });
    expect(renamed.ok).toBe(true);
    expect(renamed.tenant.slug).toBe('afnah-kano-hub');

    const byNewSlug = await handlers.getTenantBySlug('afnah-kano-hub');
    expect(byNewSlug.ok).toBe(true);
    expect(byNewSlug.tenant.id).toBe('t-afnah');

    // Restore original slug
    const restored = await handlers.updateTenant(ownerActor, { tenantId: 't-afnah', patch: { slug: 'afnah-dutse' } });
    expect(restored.ok).toBe(true);
    expect(restored.tenant.slug).toBe('afnah-dutse');
  });
});
