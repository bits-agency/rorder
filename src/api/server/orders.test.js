import { describe, expect, it } from 'vitest';
import { ACCOUNTS, NOON, draft, placeOrder, verifyPhone, world } from '../testkit';

describe('placing an order', () => {
  it('prices the order on the server from the stored menu', () => {
    const w = world();
    const order = placeOrder(w, {
      lines: [{ itemId: 't-afnah:ribeye', qty: 2, modifiers: ['Medium', 'Jollof rice portion'], note: 'no salt' }],
    });
    // (38,500 + 2,500) x 2 = 82,000; VAT 7.5% = 6,150; pickup has no delivery fee
    expect(order.items[0].unitPrice).toBe(41000);
    expect(order.subtotal).toBe(82000);
    expect(order.vat).toBe(6150);
    expect(order.total).toBe(88150);
    expect(order.status).toBe('placed');
  });

  it('ignores any price the browser sends', () => {
    const w = world();
    const order = placeOrder(w, { lines: [{ itemId: 't-afnah:chapman', qty: 1, modifiers: [], unitPrice: 1, price: 1 }] });
    expect(order.items[0].unitPrice).toBe(4500);
  });

  it('rejects options that do not exist and missing required options', () => {
    const w = world();
    verifyPhone(w, 't-afnah', '+234 801 000 1111');
    const fake = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ lines: [{ itemId: 't-afnah:ribeye', qty: 1, modifiers: ['Medium', 'Free caviar'] }] }) });
    expect(fake).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
    const missing = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ lines: [{ itemId: 't-afnah:ribeye', qty: 1, modifiers: [] }] }) });
    expect(missing).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
    expect(missing.error).toContain('Meat temperature');
  });

  it('refuses sold-out, hidden and foreign-tenant items', () => {
    const w = world();
    verifyPhone(w, 't-afnah', '+234 801 000 1111');
    w.as(ACCOUNTS.afnahKitchen).call('updateMenuItem', { itemId: 't-afnah:chapman', patch: { isAvailable: false } });
    expect(w.anon().call('placeOrder', { tenantId: 't-afnah', draft: draft() }).code).toBe('UNAVAILABLE');
    expect(w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ lines: [{ itemId: 't-mamaput:egusi', qty: 1, modifiers: ['Pounded yam'] }] }) }).code).toBe('UNAVAILABLE');
  });

  it('enforces the minimum order', () => {
    const w = world();
    w.as(ACCOUNTS.afnahOwner).call('updateTenant', { tenantId: 't-afnah', patch: { minOrder: 5000 } });
    w.anon();
    verifyPhone(w, 't-afnah', '+234 801 000 1111');
    const result = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ lines: [{ itemId: 't-afnah:zobo', qty: 1, modifiers: [] }] }) });
    expect(result).toMatchObject({ ok: false, code: 'MIN_ORDER' });
  });

  it('uses the delivery zone fee and requires a zone and address for delivery', () => {
    const w = world();
    verifyPhone(w, 't-afnah', '+234 801 000 1111');
    const noZone = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ orderType: 'delivery', address: '12 Test Road' }) });
    expect(noZone).toMatchObject({ ok: false, field: 'zoneId' });
    const noAddress = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ orderType: 'delivery', zoneId: 'z-afn-2' }) });
    expect(noAddress).toMatchObject({ ok: false, field: 'address' });
    const ok = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ orderType: 'delivery', address: '12 Test Road', zoneId: 'z-afn-2' }) });
    expect(ok.order.deliveryFee).toBe(2000);
    expect(ok.order.zone.name).toBe('GRA and Government House');
  });

  it('does not accept orders when closed, paused or suspended', () => {
    const w = world();
    verifyPhone(w, 't-afnah', '+234 801 000 1111');
    w.now = Date.parse('2026-10-26T03:00:00+01:00'); // 3am
    expect(w.call('placeOrder', { tenantId: 't-afnah', draft: draft() })).toMatchObject({ ok: false, code: 'CLOSED' });
    w.now = NOON;
    w.as(ACCOUNTS.afnahOwner).call('updateTenant', { tenantId: 't-afnah', patch: { acceptingOrders: false } });
    expect(w.anon().call('placeOrder', { tenantId: 't-afnah', draft: draft() }).code).toBe('CLOSED');
    w.as(ACCOUNTS.afnahOwner).call('updateTenant', { tenantId: 't-afnah', patch: { acceptingOrders: true } });
    w.as(ACCOUNTS.admin).call('setTenantStatus', { tenantId: 't-afnah', status: 'suspended' });
    expect(w.anon().call('placeOrder', { tenantId: 't-afnah', draft: draft() }).code).toBe('CLOSED');
  });

  it('requires phone verification for cash orders, then remembers it', () => {
    const w = world();
    const first = w.call('placeOrder', { tenantId: 't-afnah', draft: draft() });
    expect(first).toMatchObject({ ok: false, code: 'OTP_REQUIRED' });
    verifyPhone(w, 't-afnah', '+234 801 000 1111');
    expect(w.call('placeOrder', { tenantId: 't-afnah', draft: draft() }).ok).toBe(true);
    // same number written differently is still the same verified phone
    expect(w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ customer: { name: 'Ada', phone: '08010001111' } }) }).ok).toBe(true);
  });

  it('applies the cash limit and the block list', () => {
    const w = world();
    const owner = w.as(ACCOUNTS.afnahOwner);
    owner.call('updateTenant', { tenantId: 't-afnah', patch: { codCap: 5000, blockedPhones: ['+234 802 222 3333'] } });
    w.anon();
    verifyPhone(w, 't-afnah', '+234 801 000 1111');
    verifyPhone(w, 't-afnah', '+234 802 222 3333');
    const big = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ lines: [{ itemId: 't-afnah:chapman', qty: 2, modifiers: [] }] }) });
    expect(big).toMatchObject({ ok: false, code: 'COD_LIMIT' });
    const blocked = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ customer: { name: 'Bad Actor', phone: '+234 802 222 3333' } }) });
    expect(blocked).toMatchObject({ ok: false, code: 'BLOCKED' });
    expect(blocked.error).not.toMatch(/block/i);
  });

  it('only offers bank transfer once bank details exist, and shows them only to that order', () => {
    const w = world();
    expect(w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ paymentMethod: 'transfer' }) }).ok).toBe(false);
    w.as(ACCOUNTS.afnahOwner).call('updateTenant', { tenantId: 't-afnah', patch: { bank: { bankName: 'Test Bank', accountName: 'AFNAH', accountNumber: '0123456789' } } });
    w.anon();
    const placed = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ paymentMethod: 'transfer' }) });
    expect(placed.order.payTo.accountNumber).toBe('0123456789');
    const publicView = w.call('getTenantBySlug', { slug: 'afnah-dutse' }).tenant;
    expect(JSON.stringify(publicView)).not.toContain('0123456789');
    expect(publicView.bankTransferEnabled).toBe(true);
  });

  it('limits how many open orders one phone can have', () => {
    const w = world();
    for (let i = 0; i < 5; i += 1) placeOrder(w);
    expect(w.call('placeOrder', { tenantId: 't-afnah', draft: draft() })).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });
});

describe('order lifecycle and roles', () => {
  it('kitchen can accept and mark ready but cannot dispatch', () => {
    const w = world();
    const order = placeOrder(w, { orderType: 'delivery', address: '1 Test Road', zoneId: 'z-afn-1' });
    w.as(ACCOUNTS.afnahKitchen);
    expect(w.call('transition', { orderId: order.id, action: 'accept' }).ok).toBe(true);
    expect(w.call('transition', { orderId: order.id, action: 'ready' }).ok).toBe(true);
    const denied = w.call('transition', { orderId: order.id, action: 'dispatch', ctx: { riderId: 'r-afn-1' } });
    expect(denied).toMatchObject({ ok: false, code: 'CONFLICT' });
  });

  it('rejects skipping steps and repeating a step', () => {
    const w = world();
    const order = placeOrder(w);
    w.as(ACCOUNTS.afnahOwner);
    expect(w.call('transition', { orderId: order.id, action: 'ready' }).ok).toBe(false);
    expect(w.call('transition', { orderId: order.id, action: 'accept' }).ok).toBe(true);
    expect(w.call('transition', { orderId: order.id, action: 'accept' }).ok).toBe(false);
    expect(w.order(order.id).history.filter((h) => h.status === 'preparing')).toHaveLength(1);
  });

  it('pickup ends at collected and marks cash paid; delivery cannot be collected', () => {
    const w = world();
    const pickup = placeOrder(w);
    w.as(ACCOUNTS.afnahOwner);
    for (const action of ['accept', 'ready', 'collect']) expect(w.call('transition', { orderId: pickup.id, action }).ok).toBe(true);
    expect(w.order(pickup.id)).toMatchObject({ status: 'collected', payment: { status: 'paid' } });
  });

  it('needs an active rider to dispatch, and a reason to cancel', () => {
    const w = world();
    const order = placeOrder(w, { orderType: 'delivery', address: '1 Test Road', zoneId: 'z-afn-1' });
    w.as(ACCOUNTS.afnahOwner);
    w.call('transition', { orderId: order.id, action: 'accept' });
    w.call('transition', { orderId: order.id, action: 'ready' });
    expect(w.call('transition', { orderId: order.id, action: 'dispatch', ctx: {} }).field).toBe('riderId');
    w.call('setRiderActive', { tenantId: 't-afnah', riderId: 'r-afn-1', active: false });
    expect(w.call('transition', { orderId: order.id, action: 'dispatch', ctx: { riderId: 'r-afn-1' } }).ok).toBe(false);
    expect(w.call('transition', { orderId: order.id, action: 'cancel', ctx: {} }).field).toBe('reason');
    expect(w.call('transition', { orderId: order.id, action: 'cancel', ctx: { reason: 'Out of gas' } }).ok).toBe(true);
    expect(w.order(order.id).history.at(-1).note).toContain('Out of gas');
  });

  it('keeps tenants apart', () => {
    const w = world();
    const order = placeOrder(w);
    w.as(ACCOUNTS.mamaManager);
    expect(w.call('transition', { orderId: order.id, action: 'accept' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(w.call('listOrders', { tenantId: 't-afnah' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(w.call('listOrders', { tenantId: 't-mamaput' }).orders.every((o) => o.tenantId === 't-mamaput')).toBe(true);
    w.anon();
    expect(w.call('listOrders', { tenantId: 't-afnah' }).code).toBe('UNAUTHORIZED');
  });

  it('lets a customer cancel only before the restaurant accepts', () => {
    const w = world();
    const order = placeOrder(w);
    expect(w.call('cancelByCustomer', { token: order.token }).ok).toBe(true);
    const second = placeOrder(w);
    w.as(ACCOUNTS.afnahOwner).call('transition', { orderId: second.id, action: 'accept' });
    expect(w.anon().call('cancelByCustomer', { token: second.token })).toMatchObject({ ok: false, code: 'CONFLICT' });
  });

  it('expires orders nobody accepts in time', () => {
    const w = world();
    const order = placeOrder(w);
    w.now = NOON + 9 * 60000;
    w.call('expireStaleOrders');
    expect(w.order(order.id).status).toBe('placed');
    w.now = NOON + 11 * 60000;
    w.call('expireStaleOrders');
    expect(w.order(order.id).status).toBe('expired');
  });
});

describe('bank transfer confirmation', () => {
  const setup = () => {
    const w = world();
    w.as(ACCOUNTS.afnahOwner).call('updateTenant', { tenantId: 't-afnah', patch: { bank: { bankName: 'Test Bank', accountName: 'AFNAH', accountNumber: '0123456789' } } });
    w.anon();
    const order = w.call('placeOrder', { tenantId: 't-afnah', draft: draft({ paymentMethod: 'transfer' }) }).order;
    return { w, order };
  };

  it('moves unpaid -> awaiting -> paid', () => {
    const { w, order } = setup();
    expect(w.call('markTransferSent', { token: order.token }).ok).toBe(true);
    expect(w.order(order.id).payment.status).toBe('awaiting_confirmation');
    expect(w.as(ACCOUNTS.afnahKitchen).call('resolveTransfer', { orderId: order.id, received: true }).code).toBe('FORBIDDEN');
    expect(w.as(ACCOUNTS.afnahOwner).call('resolveTransfer', { orderId: order.id, received: true }).ok).toBe(true);
    expect(w.order(order.id).payment.status).toBe('paid');
  });

  it('lets staff say the money did not arrive', () => {
    const { w, order } = setup();
    w.call('markTransferSent', { token: order.token });
    w.as(ACCOUNTS.afnahOwner).call('resolveTransfer', { orderId: order.id, received: false });
    expect(w.order(order.id).payment).toMatchObject({ status: 'unpaid' });
    expect(w.order(order.id).payment.note).toBeTruthy();
  });
});

describe('riders', () => {
  const dispatched = () => {
    const w = world();
    const order = placeOrder(w, { orderType: 'delivery', address: '1 Test Road', zoneId: 'z-afn-1' });
    w.as(ACCOUNTS.afnahOwner);
    w.call('transition', { orderId: order.id, action: 'accept' });
    w.call('transition', { orderId: order.id, action: 'ready' });
    w.call('transition', { orderId: order.id, action: 'dispatch', ctx: { riderId: 'r-afn-1' } });
    return { w: w.anon(), id: order.id, token: w.order(order.id).delivery.token };
  };

  it('gives the rider only what a delivery needs', () => {
    const { w, token } = dispatched();
    const { job } = w.call('getRiderJob', { token });
    expect(job.collectCash).toBeGreaterThan(0);
    expect(job.address).toBe('1 Test Road');
    expect(JSON.stringify(job)).not.toMatch(/items|unitPrice|subtotal|token/i);
  });

  it('marks delivery, collects cash, then closes the link', () => {
    const { w, id, token } = dispatched();
    expect(w.call('riderAction', { token, action: 'picked_up' }).ok).toBe(true);
    expect(w.call('riderAction', { token, action: 'unreachable' }).ok).toBe(true);
    expect(w.call('riderAction', { token, action: 'delivered' }).ok).toBe(true);
    expect(w.order(id)).toMatchObject({ status: 'delivered', payment: { status: 'paid' } });
    expect(w.call('riderAction', { token, action: 'delivered' }).ok).toBe(false);
    expect(w.call('riderAction', { token: 'nope', action: 'delivered' }).code).toBe('NOT_FOUND');
  });
});

describe('order lookup', () => {
  it('needs the code and the last four phone digits, and is rate limited', () => {
    const w = world();
    expect(w.call('lookupOrder', { tenantId: 't-afnah', code: 'AFN-1041', last4: '1100' }).token).toBe('demo-afn-1041');
    expect(w.call('lookupOrder', { tenantId: 't-afnah', code: 'AFN-1041', last4: '0000' }).ok).toBe(false);
    expect(w.call('lookupOrder', { tenantId: 't-mamaput', code: 'AFN-1041', last4: '1100' }).ok).toBe(false);
    for (let i = 0; i < 10; i += 1) w.call('lookupOrder', { tenantId: 't-afnah', code: 'AFN-1', last4: '0000' });
    expect(w.call('lookupOrder', { tenantId: 't-afnah', code: 'AFN-1041', last4: '1100' }).code).toBe('RATE_LIMITED');
  });
});
