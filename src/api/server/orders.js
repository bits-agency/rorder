import { openStatus } from '../../utils/hours';
import { ACTIONS, checkAction, isClosed } from '../../utils/orders';
import { PHONE_PATTERN, calcTotals, deliveryFeeFor, phoneDigits, samePhone } from '../../utils/pricing';
import { MANAGERS, STAFF_ROLES, authorize, event, fail, hitLimit, isInt, isStr, ok, withOrder } from './util';
import { isPhoneVerified } from './otp';

const MAX_OPEN_ORDERS_PER_PHONE = 5;
const LOOKUP_LIMIT = { max: 10, windowMs: 10 * 60 * 1000 };

// Customers get their order back with the restaurant's bank details only while a transfer is
// still owed, so account numbers are not published to everyone who visits a storefront.
function customerView(db, order) {
  const tenant = db.tenants.find((t) => t.id === order.tenantId);
  const owed = order.payment.method === 'transfer' && order.payment.status !== 'paid' && !isClosed(order);
  return { ...order, payTo: owed ? tenant.bank : null };
}

// Turns the customer's chosen option names into priced selections, or explains why not.
// Prices are always taken from the stored menu, never from the browser.
function priceLine(menuItem, line) {
  const chosen = Array.isArray(line.modifiers) ? line.modifiers : [];
  const picked = [];
  for (const group of menuItem.modifierGroups) {
    const inGroup = group.options.filter((o) => chosen.includes(o.name));
    if (group.required && inGroup.length !== 1) return { error: `Choose one option for “${group.name}” on ${menuItem.name}.` };
    if (!group.required && group.options.length && inGroup.length > group.options.length) return { error: 'Invalid options.' };
    picked.push(...inGroup);
  }
  if (chosen.some((name) => !picked.some((p) => p.name === name))) return { error: `An option on ${menuItem.name} is no longer available.` };
  return { picked, unitPrice: menuItem.price + picked.reduce((s, o) => s + o.price, 0) };
}

export function placeOrder(db, _actor, { tenantId, draft }, now) {
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant) return [db, fail('NOT_FOUND', 'Restaurant not found.')];
  const status = openStatus(tenant, now);
  if (!status.open) return [db, fail('CLOSED', status.message)];

  const { customer, orderType, paymentMethod } = draft ?? {};
  if (!isStr(customer?.name, 2, 80)) return [db, fail('VALIDATION', 'Enter your name.', 'name')];
  if (!PHONE_PATTERN.test(String(customer?.phone ?? '').trim())) return [db, fail('VALIDATION', 'Enter a valid phone number.', 'phone')];
  if (!['delivery', 'pickup'].includes(orderType)) return [db, fail('VALIDATION', 'Choose delivery or pickup.')];
  if (!['cash', 'transfer', 'card'].includes(paymentMethod)) return [db, fail('VALIDATION', 'Choose a payment method.')];
  if (paymentMethod === 'transfer' && !tenant.bank.accountNumber) return [db, fail('VALIDATION', 'Bank transfer is not available at this restaurant.')];
  if (tenant.blockedPhones.some((p) => samePhone(p, customer.phone))) {
    return [db, fail('BLOCKED', 'We cannot take this order online. Please call the restaurant.')];
  }

  let address = '';
  let zone = null;
  if (orderType === 'delivery') {
    address = String(draft.address ?? '').trim();
    if (address.length < 5 || address.length > 200) return [db, fail('VALIDATION', 'Enter a delivery address.', 'address')];
    if (tenant.zones.length > 0) {
      zone = tenant.zones.find((z) => z.id === draft.zoneId) ?? null;
      if (!zone) return [db, fail('VALIDATION', 'Choose your delivery area.', 'zoneId')];
    }
  }

  const lines = Array.isArray(draft.lines) ? draft.lines : [];
  if (lines.length === 0 || lines.length > 40) return [db, fail('VALIDATION', 'Your cart is empty.')];
  const items = [];
  for (const line of lines) {
    const menuItem = db.menu.find((m) => m.id === line.itemId && m.tenantId === tenant.id);
    if (!menuItem || !menuItem.isAvailable || menuItem.isHidden) {
      return [db, fail('UNAVAILABLE', `${menuItem?.name ?? 'An item'} is no longer available. Remove it to continue.`)];
    }
    if (!isInt(line.qty, 1, 50)) return [db, fail('VALIDATION', 'Invalid quantity.')];
    const priced = priceLine(menuItem, line);
    if (priced.error) return [db, fail('UNAVAILABLE', priced.error)];
    items.push({
      itemId: menuItem.id,
      name: menuItem.name,
      qty: line.qty,
      modifiers: priced.picked.map((o) => o.name),
      unitPrice: priced.unitPrice,
      note: String(line.note ?? '').slice(0, 200),
    });
  }

  const subtotal = items.reduce((s, l) => s + l.unitPrice * l.qty, 0);
  if (subtotal < tenant.minOrder) return [db, fail('MIN_ORDER', `Minimum order is ₦${tenant.minOrder.toLocaleString('en-NG')}.`)];
  const totals = calcTotals(subtotal, tenant.vatRate, deliveryFeeFor(tenant, orderType, zone?.id));

  if (paymentMethod === 'cash') {
    if (tenant.codCap > 0 && totals.total > tenant.codCap) {
      return [db, fail('COD_LIMIT', `Cash orders are limited to ₦${tenant.codCap.toLocaleString('en-NG')}. Please pay by bank transfer or call the restaurant.`)];
    }
    if (!isPhoneVerified(db, tenant.id, customer.phone, now)) {
      return [db, fail('OTP_REQUIRED', 'Verify your phone number to place a cash order.')];
    }
  }

  const openCount = db.orders.filter(
    (o) => o.tenantId === tenant.id && o.status !== 'awaiting_payment' && !isClosed(o) && samePhone(o.customer.phone, customer.phone),
  ).length;
  if (openCount >= MAX_OPEN_ORDERS_PER_PHONE) {
    return [db, fail('RATE_LIMITED', 'You already have several orders in progress. Please wait for them to finish.')];
  }

  const initialStatus = paymentMethod === 'card' ? 'awaiting_payment' : 'placed';
  const seq = Math.max(1000, ...db.orders.filter((o) => o.tenantId === tenant.id).map((o) => Number(o.id.split('-')[1]) || 0)) + 1;
  const order = {
    id: `${tenant.code}-${seq}`,
    token: crypto.randomUUID(),
    tenantId: tenant.id,
    customer: { name: customer.name.trim(), phone: customer.phone.trim() },
    orderType,
    address,
    landmark: String(draft.landmark ?? '').trim().slice(0, 120),
    zone: zone ? { id: zone.id, name: zone.name } : null,
    payment: { method: paymentMethod, status: 'unpaid', ...(draft.paymentNote ? { note: String(draft.paymentNote).slice(0, 120) } : {}) },
    status: initialStatus,
    etaMinutes: orderType === 'delivery' ? tenant.etaDelivery : tenant.etaPickup,
    createdAt: now,
    delivery: null,
    history: [
      initialStatus === 'awaiting_payment'
        ? event('awaiting_payment', 'Awaiting card payment', 'customer', now, 'event')
        : event('placed', 'Order placed', 'customer', now),
    ],
    items,
    note: items.map((l) => l.note).filter(Boolean).join('; '),
    ...totals,
  };
  const next = { ...db, orders: [order, ...db.orders] };
  return [next, ok({ order: customerView(next, order) })];
}

export function getOrderByToken(db, _actor, { token }) {
  const order = db.orders.find((o) => o.token === token);
  return order ? [db, ok({ order: customerView(db, order) })] : [db, fail('NOT_FOUND', 'Order not found.')];
}

// Lets a phone show "my orders" from the tokens it saved. Tokens are the credential, so nothing
// is returned for a token that does not exist, and only a summary is sent back.
export function getOrdersByTokens(db, _actor, { tokens }) {
  const list = Array.isArray(tokens) ? tokens.slice(0, 20) : [];
  const orders = list
    .map((t) => db.orders.find((o) => o.token === t))
    .filter(Boolean)
    .map((o) => ({ token: o.token, id: o.id, tenantId: o.tenantId, status: o.status, total: o.total, createdAt: o.createdAt, orderType: o.orderType }));
  return [db, ok({ orders })];
}

// Code plus the last four digits of the phone used. Rate limited because order codes are guessable.
export function lookupOrder(db, _actor, { tenantId, code, last4 }, now) {
  const limit = hitLimit(db, 'lookup', tenantId, LOOKUP_LIMIT, now);
  if (limit.limited) return [limit.db, fail('RATE_LIMITED', 'Too many lookups. Please wait a few minutes.')];
  const digits = String(last4 ?? '').replace(/\D/g, '');
  const order = digits.length === 4 && db.orders.find(
    (o) => o.tenantId === tenantId && o.id.toLowerCase() === String(code ?? '').trim().toLowerCase() && phoneDigits(o.customer.phone).endsWith(digits),
  );
  return order ? [limit.db, ok({ token: order.token })] : [limit.db, fail('NOT_FOUND', 'We could not find that order. Check the code and phone digits.')];
}

export function cancelByCustomer(db, _actor, { token }, now) {
  const order = db.orders.find((o) => o.token === token);
  if (!order) return [db, fail('NOT_FOUND', 'Order not found.')];
  if (!checkAction('customer', 'cancel_by_customer', order).ok) {
    return [db, fail('CONFLICT', 'The restaurant has already started this order. Please call them to cancel.')];
  }
  return [withOrder(db, order.id, (o) => ({
    ...o,
    status: 'cancelled',
    history: [...o.history, event('cancelled', ACTIONS.cancel_by_customer.note, 'customer', now)],
  })), ok()];
}

export function markTransferSent(db, _actor, { token, note }, now) {
  const order = db.orders.find((o) => o.token === token);
  if (!order || order.payment.method !== 'transfer' || order.payment.status !== 'unpaid' || isClosed(order)) {
    return [db, fail('CONFLICT', 'Nothing to confirm for this order.')];
  }
  return [withOrder(db, order.id, (o) => ({
    ...o,
    payment: { method: 'transfer', status: 'awaiting_confirmation', ...(note || o.payment?.note ? { note: String(note || o.payment.note).slice(0, 120) } : {}) },
    history: [...o.history, event(o.status, 'Customer says the transfer was sent', 'customer', now, 'event')],
  })), ok()];
}

export function initializePayment(db, _actor, { orderToken, channel = 'card' }) {
  const order = db.orders.find((o) => o.token === orderToken);
  if (!order) return [db, fail('NOT_FOUND', 'Order not found.')];
  const reference = `mock-ref-${Date.now()}`;
  if (channel === 'bank_transfer') {
    return [db, ok({
      mode: 'bank_transfer',
      reference,
      bankName: 'Wema Bank (Paystack Instant)',
      accountName: 'Rorder Instant Checkout',
      accountNumber: '9912345678',
      amount: order.total,
    })];
  }
  return [db, ok({ reference })];
}

export function verifyPayment(db, _actor, { orderToken, reference }, now) {
  const order = db.orders.find((o) => o.token === orderToken);
  if (!order) return [db, fail('NOT_FOUND', 'Order not found.')];
  if (order.payment.status === 'paid') return [db, ok({ paid: true, alreadyPaid: true })];
  if (reference && db.orders.some((o) => o.id !== order.id && o.payment?.reference === reference)) {
    return [db, fail('CONFLICT', 'This payment reference has already been used for another order.')];
  }
  const promoted = order.status === 'awaiting_payment';
  return [withOrder(db, order.id, (o) => ({
    ...o,
    status: promoted ? 'placed' : o.status,
    createdAt: promoted ? now : o.createdAt,
    payment: { ...o.payment, status: 'paid', ...(reference ? { reference } : {}) },
    history: [
      ...o.history,
      ...(promoted ? [event('placed', 'Order placed', 'customer', now)] : []),
      event(promoted ? 'placed' : o.status, 'Payment verified via mock gateway', 'paystack', now, 'event'),
    ],
  })), ok({ paid: true })];
}

// ── Staff ─────────────────────────────────────────────────────────────────────────────

export function listOrders(db, actor, { tenantId }) {
  const denied = authorize(actor, tenantId);
  if (denied) return [db, denied];
  const orders = db.orders.filter((o) => o.tenantId === tenantId && o.status !== 'awaiting_payment').sort((a, b) => b.createdAt - a.createdAt);
  return [db, ok({ orders })];
}

export function transition(db, actor, { orderId, action, ctx = {} }, now) {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return [db, fail('NOT_FOUND', 'Order not found.')];
  const denied = authorize(actor, order.tenantId, STAFF_ROLES);
  if (denied) return [db, denied];
  const check = checkAction(actor.role, action, order);
  if (!check.ok) return [db, fail('CONFLICT', check.error)];

  const tenant = db.tenants.find((t) => t.id === order.tenantId);
  let rider = null;
  if (action === 'dispatch') {
    rider = tenant.riders.find((r) => r.id === ctx.riderId && r.active);
    if (!rider) return [db, fail('VALIDATION', 'Choose an active rider.', 'riderId')];
  }
  if ((action === 'cancel' || action === 'decline') && !isStr(ctx.reason, 2, 120)) {
    return [db, fail('VALIDATION', 'Choose a reason.', 'reason')];
  }

  const { rule } = check;
  return [withOrder(db, orderId, (o) => {
    let note = rule.note;
    let { payment, delivery, deliveryOtp } = o;
    if (action === 'dispatch') {
      note = `Dispatched with ${rider.name}`;
      deliveryOtp = String(Math.floor(1000 + Math.random() * 9000));
      delivery = { token: crypto.randomUUID(), riderId: rider.id, riderName: rider.name, riderPhone: rider.phone, status: 'assigned' };
    }
    if (action === 'cancel' || action === 'decline') note = `${action === 'decline' ? 'Declined' : 'Cancelled'}: ${ctx.reason.trim()}`;
    if (['deliver', 'collect'].includes(action) && payment.method === 'cash' && payment.status === 'unpaid') {
      payment = { ...payment, status: 'paid' };
    }
    if (action === 'deliver' && delivery) delivery = { ...delivery, status: 'delivered' };
    return { ...o, status: rule.to, deliveryOtp, payment, delivery, history: [...o.history, event(rule.to, note, actor.name, now)] };
  }), ok()];
}

// Staff checks their bank app: received -> paid; not found -> customer is asked to check.
export function resolveTransfer(db, actor, { orderId, received }, now) {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return [db, fail('NOT_FOUND', 'Order not found.')];
  const denied = authorize(actor, order.tenantId, MANAGERS);
  if (denied) return [db, denied];
  if (order.payment.method !== 'transfer' || order.payment.status === 'paid') return [db, fail('CONFLICT', 'Nothing to confirm for this order.')];
  return [withOrder(db, orderId, (o) => ({
    ...o,
    payment: { method: 'transfer', status: received ? 'paid' : 'unpaid', ...(received ? {} : { note: 'Transfer not found. Please check and try again.' }) },
    history: [...o.history, event(o.status, received ? `Payment confirmed by ${actor.name}` : 'Transfer not found in the restaurant account', actor.name, now, 'event')],
  })), ok()];
}

// ── Riders (authority comes from the unguessable delivery token) ──────────────────────

export function getRiderJob(db, _actor, { token }) {
  const order = db.orders.find((o) => o.delivery?.token === token);
  if (!order) return [db, fail('NOT_FOUND', 'This delivery link is not valid.')];
  const tenant = db.tenants.find((t) => t.id === order.tenantId);
  // Deliberately partial: a rider does not need the full order, prices or other items.
  return [db, ok({
    job: {
      orderId: order.id,
      restaurant: { name: tenant.name, brandColor: tenant.brandColor, logo: tenant.logo },
      status: order.status,
      address: order.address,
      landmark: order.landmark,
      note: order.note,
      customerName: order.customer.name,
      customerPhone: order.customer.phone,
      itemCount: order.items.reduce((s, l) => s + l.qty, 0),
      collectCash: order.payment.method === 'cash' && order.payment.status === 'unpaid' ? order.total : 0,
      riderName: order.delivery.riderName,
      deliveryStatus: order.delivery.status,
      flag: order.delivery.flag ?? null,
      requireDeliveryOtp: Boolean(tenant?.requireDeliveryOtp),
    },
  })];
}

export function riderAction(db, _actor, { token, action, deliveryOtp }, now) {
  const order = db.orders.find((o) => o.delivery?.token === token);
  if (!order) return [db, fail('NOT_FOUND', 'This delivery link is not valid.')];
  if (isClosed(order)) return [db, fail('CONFLICT', 'This delivery is already closed.')];
  if (order.status !== 'out_for_delivery') return [db, fail('CONFLICT', 'This order is not out for delivery.')];
  const tenant = db.tenants.find((t) => t.id === order.tenantId);
  const name = order.delivery.riderName;

  if (action === 'delivered') {
    if (tenant?.requireDeliveryOtp && order.deliveryOtp) {
      if (String(deliveryOtp ?? '').trim() !== String(order.deliveryOtp)) {
        return [db, fail('INVALID_PIN', 'Ask the customer for the 4-digit delivery PIN shown on their order tracker.', 'deliveryOtp')];
      }
    }
    return [withOrder(db, order.id, (o) => ({
      ...o,
      status: 'delivered',
      delivery: { ...o.delivery, status: 'delivered' },
      payment: o.payment.method === 'cash' && o.payment.status === 'unpaid' ? { ...o.payment, status: 'paid' } : o.payment,
      history: [...o.history, event('delivered', 'Delivered to customer', name, now)],
    })), ok()];
  }
  const notes = { picked_up: 'Rider picked up the order', unreachable: 'Rider could not reach the customer' };
  if (!notes[action]) return [db, fail('VALIDATION', 'Unknown action.')];
  return [withOrder(db, order.id, (o) => ({
    ...o,
    delivery: {
      ...o.delivery,
      status: action === 'picked_up' ? 'picked_up' : o.delivery.status,
      flag: action === 'unreachable' ? 'unreachable' : o.delivery.flag,
    },
    history: [...o.history, event(o.status, notes[action], name, now, 'event')],
  })), ok()];
}

// Orders nobody accepts within the tenant's window expire. Run by a scheduler on the server.
export function expireStaleOrders(db, _actor, _args, now) {
  let changed = false;
  const orders = db.orders.map((o) => {
    if (o.status !== 'placed') return o;
    const tenant = db.tenants.find((t) => t.id === o.tenantId);
    if (!tenant || now < o.createdAt + tenant.acceptWindowMin * 60000) return o;
    changed = true;
    return { ...o, status: 'expired', history: [...o.history, event('expired', ACTIONS.expire.note, 'system', now)] };
  });
  return [changed ? { ...db, orders } : db, ok()];
}
