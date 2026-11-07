import { describe, expect, it } from 'vitest';
import { week } from '../../data/tenants';
import { ACCOUNTS, NOON, placeOrder, world } from '../testkit';

const owner = (w) => w.as(ACCOUNTS.afnahOwner);
const update = (w, patch) => w.call('updateTenant', { tenantId: 't-afnah', patch });

describe('restaurant settings', () => {
  it('validates every field and names the one that is wrong', () => {
    const w = owner(world());
    expect(update(w, { deliveryFee: -5 })).toMatchObject({ ok: false, field: 'deliveryFee' });
    expect(update(w, { vatRate: 0.5 })).toMatchObject({ ok: false, field: 'vatRate' });
    expect(update(w, { acceptWindowMin: 1 })).toMatchObject({ ok: false, field: 'acceptWindowMin' });
    expect(update(w, { whatsapp: '+234 80' })).toMatchObject({ ok: false, field: 'whatsapp' });
    expect(update(w, { phone: 'abc' })).toMatchObject({ ok: false, field: 'phone' });
    expect(update(w, { bank: { bankName: 'Bank', accountName: '', accountNumber: '123' } })).toMatchObject({ ok: false, field: 'bank' });
  });

  it('accepts any valid brand colour and rejects malformed ones', () => {
    const w = owner(world());
    expect(update(w, { brandColor: 'orange' })).toMatchObject({ ok: false, field: 'brandColor' });
    expect(update(w, { brandColor: '#fff' })).toMatchObject({ ok: false, field: 'brandColor' });
    expect(update(w, { brandColor: '#ffff00' }).ok).toBe(true); // pale colours are fine: the UI picks dark text
    expect(update(w, { brandColor: '#15803d' }).ok).toBe(true);
  });

  it('ignores fields a restaurant must never edit', () => {
    const w = owner(world());
    update(w, { status: 'suspended', trialEndsAt: '2099-01-01', createdAt: 'x', id: 'hack', riders: [] });
    const t = w.tenant('t-afnah');
    expect(t.status).toBe('active');
    expect(t.id).toBe('t-afnah');
    expect(t.riders.length).toBeGreaterThan(0);
  });

  it('validates delivery zones', () => {
    const w = owner(world());
    expect(update(w, { zones: [{ name: 'A', fee: 100 }] })).toMatchObject({ ok: false, field: 'zones' });
    expect(update(w, { zones: [{ name: 'Town', fee: 100 }, { name: 'town', fee: 200 }] })).toMatchObject({ ok: false, field: 'zones' });
    expect(update(w, { zones: [{ name: 'Town', fee: -1 }] })).toMatchObject({ ok: false, field: 'zones' });
    const ok = update(w, { zones: [{ name: 'Town', fee: 1000 }] });
    expect(ok.ok).toBe(true);
    expect(w.tenant('t-afnah').zones[0].id).toBeTruthy();
  });

  it('validates the weekly schedule', () => {
    const w = owner(world());
    expect(update(w, { hours: { ...week('09:00', '09:00') } })).toMatchObject({ ok: false, field: 'hours' });
    const allClosed = Object.fromEntries(Object.keys(week('1:00', '2:00')).map((d) => [d, { open: '09:00', close: '17:00', closed: true }]));
    expect(update(w, { hours: allClosed })).toMatchObject({ ok: false, field: 'hours' });
    expect(update(w, { hours: week('08:00', '20:00') }).ok).toBe(true);
  });

  it('only managers and owners may change settings, only in their own restaurant', () => {
    const w = world();
    expect(w.as(ACCOUNTS.afnahKitchen).call('updateTenant', { tenantId: 't-afnah', patch: { minOrder: 1 } }).code).toBe('FORBIDDEN');
    expect(w.as(ACCOUNTS.mamaManager).call('updateTenant', { tenantId: 't-afnah', patch: { minOrder: 1 } }).code).toBe('FORBIDDEN');
    expect(w.anon().call('updateTenant', { tenantId: 't-afnah', patch: { minOrder: 1 } }).code).toBe('UNAUTHORIZED');
  });

  it('never exposes bank, riders or blocked numbers publicly', () => {
    const w = owner(world());
    update(w, { blockedPhones: ['+234 809 000 0000'], bank: { bankName: 'B', accountName: 'Name', accountNumber: '1234567890' } });
    const pub = JSON.stringify(w.anon().call('getTenantBySlug', { slug: 'afnah-dutse' }).tenant);
    expect(pub).not.toContain('1234567890');
    expect(pub).not.toContain('809 000 0000');
    expect(pub).not.toContain('Musa');
    expect(w.anon().call('listPublicTenants').tenants).toHaveLength(3);
  });
});

describe('menu', () => {
  const base = { name: 'Test Dish', description: 'Nice', categoryId: 'grills', price: 2500, prepTime: '10 min', image: 'https://example.com/x.jpg', modifierGroups: [] };

  it('creates, edits and deletes items, scoped to the restaurant', () => {
    const w = owner(world());
    const created = w.call('saveMenuItem', { tenantId: 't-afnah', item: base });
    expect(created.item.id.startsWith('t-afnah:')).toBe(true);
    const edited = w.call('saveMenuItem', { tenantId: 't-afnah', item: { ...created.item, price: 3000 } });
    expect(edited.item.price).toBe(3000);
    expect(w.call('deleteMenuItem', { itemId: created.item.id }).ok).toBe(true);
    expect(w.as(ACCOUNTS.mamaManager).call('deleteMenuItem', { itemId: 't-afnah:chapman' }).code).toBe('FORBIDDEN');
  });

  it('validates items', () => {
    const w = owner(world());
    const save = (item) => w.call('saveMenuItem', { tenantId: 't-afnah', item: { ...base, ...item } });
    expect(save({ price: 0 }).field).toBe('price');
    expect(save({ price: 10.5 }).field).toBe('price');
    expect(save({ image: '' }).field).toBe('image');
    expect(save({ categoryId: 'nope' }).field).toBe('categoryId');
    expect(save({ modifierGroups: [{ name: 'Size', required: true, options: [] }] }).field).toBe('modifierGroups');
    expect(save({ modifierGroups: [{ name: 'Size', required: true, options: [{ name: 'A', price: 0 }, { name: 'a', price: 0 }] }] }).field).toBe('modifierGroups');
  });

  it('lets kitchen change availability only, and hides hidden items from customers', () => {
    const w = world();
    expect(w.as(ACCOUNTS.afnahKitchen).call('updateMenuItem', { itemId: 't-afnah:chapman', patch: { isAvailable: false } }).ok).toBe(true);
    expect(w.call('updateMenuItem', { itemId: 't-afnah:chapman', patch: { isHidden: true } }).code).toBe('FORBIDDEN');
    owner(w).call('updateMenuItem', { itemId: 't-afnah:zobo', patch: { isHidden: true } });
    const names = w.anon().call('getMenu', { tenantId: 't-afnah' }).items.map((i) => i.id);
    expect(names).not.toContain('t-afnah:zobo');
    expect(owner(w).call('getMenuAdmin', { tenantId: 't-afnah' }).items.map((i) => i.id)).toContain('t-afnah:zobo');
  });

  it('reorders items and categories', () => {
    const w = owner(world());
    const ids = () => w.db.menu.filter((m) => m.categoryId === 'grills').map((m) => m.id);
    const [first, second] = ids();
    w.call('moveMenuItem', { itemId: first, direction: 'down' });
    expect(ids()).toEqual([second, first]);
    const cats = () => w.tenant('t-afnah').categories.map((c) => c.id);
    const before = cats();
    w.call('moveCategory', { tenantId: 't-afnah', categoryId: before[1], direction: 'up' });
    expect(cats()[0]).toBe(before[1]);
  });

  it('manages categories', () => {
    const w = owner(world());
    expect(w.call('addCategory', { tenantId: 't-afnah', name: 'Breakfast' }).ok).toBe(true);
    expect(w.call('addCategory', { tenantId: 't-afnah', name: 'breakfast' }).field).toBe('name');
    expect(w.call('deleteCategory', { tenantId: 't-afnah', categoryId: 'grills' }).code).toBe('CONFLICT');
    const id = w.tenant('t-afnah').categories.find((c) => c.name === 'Breakfast').id;
    expect(w.call('renameCategory', { tenantId: 't-afnah', categoryId: id, name: 'Morning' }).ok).toBe(true);
    expect(w.call('deleteCategory', { tenantId: 't-afnah', categoryId: id }).ok).toBe(true);
  });
});

describe('auth', () => {
  it('signs in, signs out and locks after repeated failures', () => {
    const w = world();
    expect(w.call('login', { email: 'OWNER@afnah.ng ', password: 'afnah-demo' }).ok).toBe(true);
    expect(w.call('logout').ok).toBe(true);
    for (let i = 0; i < 5; i += 1) w.call('login', { email: 'kitchen@afnah.ng', password: 'wrong' });
    expect(w.call('login', { email: 'kitchen@afnah.ng', password: 'afnah-kitchen' }).code).toBe('RATE_LIMITED');
    w.now = NOON + 11 * 60000;
    expect(w.call('login', { email: 'kitchen@afnah.ng', password: 'afnah-kitchen' }).ok).toBe(true);
  });

  it('does not return passwords', () => {
    const w = world();
    expect(JSON.stringify(w.call('login', { email: 'owner@afnah.ng', password: 'afnah-demo' }))).not.toContain('afnah-demo');
  });
});

describe('team', () => {
  it('lets owners invite, change roles and deactivate, but protects the last owner', () => {
    const w = owner(world());
    const invited = w.call('inviteStaff', { tenantId: 't-afnah', name: 'New Cook', email: 'cook@afnah.ng', role: 'kitchen' });
    expect(invited.ok).toBe(true);
    expect(invited.tempPassword.length).toBeGreaterThan(8);
    expect(w.call('inviteStaff', { tenantId: 't-afnah', name: 'Dup', email: 'cook@afnah.ng', role: 'kitchen' }).field).toBe('email');
    expect(w.call('setStaffRole', { staffId: invited.member.id, role: 'manager' }).ok).toBe(true);
    const self = w.db.staff.find((s) => s.email === ACCOUNTS.afnahOwner);
    expect(w.call('setStaffRole', { staffId: self.id, role: 'manager' }).code).toBe('CONFLICT');
    expect(w.call('setStaffActive', { staffId: self.id, active: false }).code).toBe('CONFLICT');
    expect(w.call('setStaffActive', { staffId: invited.member.id, active: false }).ok).toBe(true);
  });

  it('takes effect immediately: a deactivated account loses access', () => {
    const w = owner(world());
    const kitchen = w.db.staff.find((s) => s.email === ACCOUNTS.afnahKitchen);
    w.call('setStaffActive', { staffId: kitchen.id, active: false });
    expect(w.as(ACCOUNTS.afnahKitchen).call('listOrders', { tenantId: 't-afnah' }).code).toBe('UNAUTHORIZED');
    expect(w.anon().call('login', { email: ACCOUNTS.afnahKitchen, password: 'afnah-kitchen' }).ok).toBe(false);
  });

  it('is owner-only and tenant-scoped', () => {
    const w = world();
    expect(w.as(ACCOUNTS.afnahKitchen).call('listTeam', { tenantId: 't-afnah' }).code).toBe('FORBIDDEN');
    expect(w.as(ACCOUNTS.mamaManager).call('listTeam', { tenantId: 't-mamaput' }).code).toBe('FORBIDDEN');
    expect(JSON.stringify(owner(w).call('listTeam', { tenantId: 't-afnah' }))).not.toContain('afnah-demo');
  });
});

describe('platform and signup', () => {
  const signup = (w, over = {}) => w.call('signupTenant', {
    ownerName: 'Zainab Bello', email: 'zainab@example.com', password: 'longenough1',
    restaurantName: 'Zainab’s Kitchen', city: 'Kano', phone: '+234 803 111 2222', ...over,
  });

  it('creates a restaurant that starts closed, with a signed-in owner', () => {
    const w = world();
    const result = signup(w);
    expect(result.ok).toBe(true);
    const tenant = w.tenant(result.tenant.id);
    expect(tenant.acceptingOrders).toBe(false);
    expect(tenant.slug).toBe('zainabs-kitchen');
    expect(w.db.session).toBeTruthy();
    expect(w.call('listOrders', { tenantId: tenant.id }).ok).toBe(true);
    expect(w.call('listOrders', { tenantId: 't-afnah' }).code).toBe('FORBIDDEN');
  });

  it('keeps slugs unique and reserved words unusable', () => {
    const w = world();
    signup(w);
    const second = signup(w, { email: 'other@example.com' });
    expect(second.tenant.slug).toBe('zainabs-kitchen-2');
    const reserved = signup(w, { email: 'third@example.com', restaurantName: 'Admin' });
    expect(reserved.tenant.slug).not.toBe('admin');
  });

  it('validates signup input', () => {
    const w = world();
    expect(signup(w, { password: 'short' }).field).toBe('password');
    expect(signup(w, { email: 'not-an-email' }).field).toBe('email');
    expect(signup(w, { email: 'owner@afnah.ng' }).code).toBe('CONFLICT');
    expect(signup(w, { phone: '12' }).field).toBe('phone');
  });

  it('suspending a restaurant closes its storefront and hides it from the directory', () => {
    const w = world();
    expect(w.as(ACCOUNTS.afnahOwner).call('setTenantStatus', { tenantId: 't-afnah', status: 'suspended' }).code).toBe('FORBIDDEN');
    w.as(ACCOUNTS.admin).call('setTenantStatus', { tenantId: 't-afnah', status: 'suspended' });
    expect(w.anon().call('listPublicTenants').tenants.some((t) => t.id === 't-afnah')).toBe(false);
  });

  it('collects leads, throttles repeats and is admin-only to read', () => {
    const w = world();
    const lead = { name: 'Owner', restaurant: 'Test', phone: '+234 803 000 0001', city: 'Dutse' };
    expect(w.call('submitLead', lead).ok).toBe(true);
    for (let i = 0; i < 5; i += 1) w.call('submitLead', lead);
    expect(w.db.leads.length).toBe(3);
    expect(w.call('submitLead', { ...lead, phone: '1' }).field).toBe('phone');
    expect(w.call('listLeads').code).toBe('UNAUTHORIZED');
    expect(w.as(ACCOUNTS.admin).call('listLeads').leads).toHaveLength(3);
  });
});

describe('otp', () => {
  const args = { tenantId: 't-afnah', phone: '+234 803 555 0000' };

  it('rate limits resends and wrong guesses', () => {
    const w = world();
    const sent = w.call('requestOtp', args);
    expect(w.call('requestOtp', args).code).toBe('RATE_LIMITED');
    for (let i = 0; i < 5; i += 1) expect(w.call('verifyOtp', { ...args, code: '000000' }).ok).toBe(false);
    expect(w.call('verifyOtp', { ...args, code: sent.demoCode }).code).toBe('RATE_LIMITED');
    w.now += 31000;
    const fresh = w.call('requestOtp', args);
    expect(w.call('verifyOtp', { ...args, code: fresh.demoCode }).ok).toBe(true);
  });

  it('expires codes', () => {
    const w = world();
    const sent = w.call('requestOtp', args);
    w.now += 11 * 60000;
    expect(w.call('verifyOtp', { ...args, code: sent.demoCode }).code).toBe('EXPIRED');
  });
});

describe('reports', () => {
  it('summarises completed orders only, by day, item and payment method', () => {
    const w = world();
    const a = placeOrder(w);
    const b = placeOrder(w, { lines: [{ itemId: 't-afnah:chapman', qty: 3, modifiers: [] }] });
    owner(w);
    for (const id of [a.id, b.id]) for (const action of ['accept', 'ready', 'collect']) w.call('transition', { orderId: id, action });
    const cancelled = placeOrder(w.anon());
    owner(w).call('transition', { orderId: cancelled.id, action: 'decline', ctx: { reason: 'Too busy right now' } });
    const r = w.call('getReport', { tenantId: 't-afnah', from: '2026-10-26', to: '2026-10-26' });
    expect(r.totals).toMatchObject({ completed: 2, cancelled: 1, sales: 4838 + 14513 });
    expect(r.topItems[0]).toMatchObject({ name: 'Classic Nigerian Chapman', qty: 4 });
    expect(r.payments.cash.count).toBe(2);
    expect(r.byDay).toHaveLength(1);
  });

  it('is limited to managers and sane ranges', () => {
    const w = world();
    expect(w.as(ACCOUNTS.afnahKitchen).call('getReport', { tenantId: 't-afnah', from: '2026-10-01', to: '2026-10-02' }).code).toBe('FORBIDDEN');
    owner(w);
    expect(w.call('getReport', { tenantId: 't-afnah', from: '2026-10-05', to: '2026-10-01' }).ok).toBe(false);
    expect(w.call('getReport', { tenantId: 't-afnah', from: '2024-01-01', to: '2026-10-01' }).ok).toBe(false);
  });
});
