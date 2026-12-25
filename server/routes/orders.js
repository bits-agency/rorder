import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { db, withTransaction } from '../db.js';
import { realtime } from '../realtime.js';
import { notifyTenantNewOrder } from '../push.js';
import { createPaystackBankTransferCharge, verifyPaystackTransaction, initializePaystackPayment } from '../paystack.js';
import { openStatus } from '../../src/utils/hours.js';
import { checkAction, isClosed } from '../../src/utils/orders.js';
import { PHONE_PATTERN, calcTotals, phoneDigits, samePhone } from '../../src/utils/pricing.js';
import { authorize, clearRateLimit, fail, getPlan, hitRateLimit, isPlatformActor, isTenantImg, isTenantInt, isTenantStr, normalizePlanId, ok } from './utils.js';
import { getTenantHours } from './tenants.js';
import { isPhoneVerified } from './otp.js';

const MAX_OPEN_ORDERS_PER_PHONE = 5;

async function deductTrackedStock(tenantId, resolvedItems, { orderId = null, reason = 'online_order', actorName = 'customer' } = {}) {
  const qtyByItem = new Map();
  const nameByItem = new Map();
  for (const line of resolvedItems) {
    qtyByItem.set(line.itemId, (qtyByItem.get(line.itemId) || 0) + line.qty);
    nameByItem.set(line.itemId, line.name);
    if (Array.isArray(line.linkedItems)) {
      for (const linked of line.linkedItems) {
        if (!linked?.id) continue;
        qtyByItem.set(linked.id, (qtyByItem.get(linked.id) || 0) + line.qty);
        if (!nameByItem.has(linked.id)) nameByItem.set(linked.id, linked.name || 'Add-on');
      }
    }
  }

  // Deterministic sorted lock order prevents deadlocks when concurrent carts share items in reverse order.
  const sortedItemIds = [...qtyByItem.keys()].sort();
  let changed = false;
  const now = Date.now();

  for (const itemId of sortedItemIds) {
    const totalQty = qtyByItem.get(itemId);
    const row = await db.prepare('SELECT name, stock_qty, is_available FROM items WHERE id = ? AND tenant_id = ?').get(itemId, tenantId);
    if (!row) continue;
    if (row.stock_qty === null || row.stock_qty === undefined) {
      if (!row.is_available) {
        return fail('OUT_OF_STOCK', `${row.name || nameByItem.get(itemId) || 'This item'} is currently sold out.`);
      }
      continue;
    }

    const updated = await db.prepare(`
      UPDATE items
      SET stock_qty = stock_qty - ?,
          is_available = CASE WHEN stock_qty - ? <= 0 THEN 0 ELSE is_available END
      WHERE id = ? AND tenant_id = ? AND stock_qty >= ?
      RETURNING stock_qty
    `).get(totalQty, totalQty, itemId, tenantId, totalQty);

    if (!updated) {
      const remaining = Math.max(0, Number(row.stock_qty) || 0);
      const dish = row.name || nameByItem.get(itemId) || 'this item';
      return fail(
        'OUT_OF_STOCK',
        remaining === 0
          ? `${dish} just sold out.`
          : `Only ${remaining} left of ${dish}. Reduce the quantity to continue.`
      );
    }

    await db.prepare(`
      INSERT INTO stock_movements (id, tenant_id, item_id, order_id, delta, balance_after, reason, by_actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `sm-${randomBytes(6).toString('hex')}`,
      tenantId,
      itemId,
      orderId,
      -totalQty,
      Number(updated.stock_qty),
      reason,
      String(actorName || 'system').slice(0, 80),
      now
    );
    changed = true;
  }

  return ok({ changed });
}

async function restoreTrackedStock(orderId, tenantId, { reason = 'order_cancelled', actorName = 'system' } = {}) {
  // Idempotent guard: never restore stock twice for the same order.
  const alreadyRestored = await db.prepare(
    'SELECT id FROM stock_movements WHERE order_id = ? AND tenant_id = ? AND delta > 0 LIMIT 1'
  ).get(orderId, tenantId);
  if (alreadyRestored) return false;

  const ledgerRows = await db.prepare(`
    SELECT item_id, SUM(-delta) AS qty
    FROM stock_movements
    WHERE order_id = ? AND tenant_id = ? AND delta < 0
    GROUP BY item_id
  `).all(orderId, tenantId);

  const itemsToRestore = ledgerRows.length > 0
    ? ledgerRows
    : await db.prepare('SELECT item_id, SUM(qty) AS qty FROM order_items WHERE order_id = ? GROUP BY item_id').all(orderId);

  const sorted = itemsToRestore
    .filter((r) => r.item_id && Number(r.qty) > 0)
    .sort((a, b) => String(a.item_id).localeCompare(String(b.item_id)));

  let changed = false;
  const now = Date.now();
  for (const r of sorted) {
    const qty = Number(r.qty);
    const updated = await db.prepare(`
      UPDATE items
      SET stock_qty = stock_qty + ?,
          is_available = CASE WHEN stock_qty = 0 THEN 1 ELSE is_available END
      WHERE id = ? AND tenant_id = ? AND stock_qty IS NOT NULL
      RETURNING stock_qty
    `).get(qty, r.item_id, tenantId);
    if (updated) {
      await db.prepare(`
        INSERT INTO stock_movements (id, tenant_id, item_id, order_id, delta, balance_after, reason, by_actor, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `sm-${randomBytes(6).toString('hex')}`,
        tenantId,
        r.item_id,
        orderId,
        qty,
        Number(updated.stock_qty),
        reason,
        String(actorName || 'system').slice(0, 80),
        now
      );
      changed = true;
    }
  }
  return changed;
}

export async function placeOrder({ tenantId, draft, idempotencyKey = null, clientIp = 'global' }) {
  const rl = await hitRateLimit('order', `${tenantId}:${clientIp}`, 20, 10 * 60 * 1000);
  if (rl.limited) {
    return fail('RATE_LIMITED', 'Too many orders placed from this network. Please wait a few minutes.');
  }
  const result = await withTransaction(async () => {
    const now = Date.now();
    const tenant = await db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
    if (!tenant) return fail('NOT_FOUND', 'Restaurant not found.');

    if (idempotencyKey) {
      const existingKey = await db.prepare('SELECT order_id FROM idempotency_keys WHERE tenant_id = ? AND key = ?').get(tenantId, idempotencyKey);
      if (existingKey) {
        const existingOrder = await db.prepare('SELECT * FROM orders WHERE id = ?').get(existingKey.order_id);
        if (existingOrder) return ok({ order: await formatOrder(existingOrder) });
      }
    }

    const statusCheck = openStatus({
      name: tenant.name,
      status: tenant.status,
      acceptingOrders: !!tenant.accepting_orders,
      closedOn: tenant.closed_on || '',
      hours: await getTenantHours(tenantId),
    }, now);
    if (!statusCheck.open) {
      return fail('CLOSED', statusCheck.message);
    }

    // Anti-fraud gate: Restaurant must be KYC verified before accepting live public orders
    if (tenant.kyc_status !== 'verified') {
      return fail('KYC_REQUIRED', 'This restaurant is undergoing identity verification and cannot accept orders yet.');
    }

    const { customer, orderType, paymentMethod } = draft ?? {};
    if (!isTenantStr(customer?.name, 2, 80)) return fail('VALIDATION', 'Enter your name.', 'name');
    if (!PHONE_PATTERN.test(String(customer?.phone ?? '').trim())) return fail('VALIDATION', 'Enter a valid phone number.', 'phone');
    if (!['delivery', 'pickup'].includes(orderType)) return fail('VALIDATION', 'Choose delivery or pickup.');
    if (!['cash', 'transfer', 'card'].includes(paymentMethod)) return fail('VALIDATION', 'Choose a payment method.');

    const bank = await db.prepare('SELECT * FROM tenant_bank WHERE tenant_id = ?').get(tenantId);
    if (paymentMethod === 'transfer' && !bank?.account_number) {
      return fail('VALIDATION', 'Bank transfer is not available at this restaurant.');
    }

    const blocked = await db.prepare('SELECT phone FROM blocked_phones WHERE tenant_id = ?').all(tenantId);
    if (blocked.some((b) => samePhone(b.phone, customer.phone))) {
      return fail('BLOCKED', 'We cannot take this order online. Please call the restaurant.');
    }

    let address = '';
    let deliveryFee = 0;
    let zoneId = null;
    let zoneName = null;
    const tenantDeliveryMode = tenant.delivery_mode || 'zones';
    const tenantZones = await db.prepare('SELECT id, name, fee FROM delivery_zones WHERE tenant_id = ? ORDER BY sort ASC').all(tenantId);

    if (orderType === 'delivery') {
      address = String(draft?.address ?? '').trim();
      if (address.length < 5 || address.length > 200) {
        return fail('VALIDATION', 'Enter a delivery address.', 'address');
      }
      if (tenantDeliveryMode === 'free' || tenantDeliveryMode === 'pay_rider') {
        deliveryFee = 0;
      } else if (tenantZones.length > 0) {
        const zone = tenantZones.find((z) => z.id === draft?.zoneId);
        if (!zone) return fail('VALIDATION', 'Choose your delivery area.', 'zoneId');
        zoneId = zone.id;
        zoneName = zone.name;
        deliveryFee = zone.fee;
      } else {
        deliveryFee = tenant.delivery_fee;
      }
    }

    const lines = Array.isArray(draft?.lines) ? draft.lines : [];
    if (lines.length === 0 || lines.length > 40) {
      return fail('VALIDATION', 'Your cart is empty.');
    }

    const countRow = await db.prepare("SELECT count(*) as count FROM orders WHERE tenant_id = ? AND status != 'awaiting_payment' AND order_type != 'walk_in'").get(tenantId);
    const planId = normalizePlanId(tenant.plan);
    const planCap = getPlan(planId).orderCap;
    if (Number.isFinite(planCap) && countRow.count >= planCap) {
      return fail('PLAN_LIMIT', `This restaurant has reached its ${planCap} free pilot orders limit. Please contact them directly on WhatsApp.`);
    }

    // Atomic per-tenant order sequence (monotonically increasing even if orders are purged)
    const seqRow = await db.prepare('UPDATE tenants SET order_seq = COALESCE(order_seq, 1000) + 1 WHERE id = ? RETURNING order_seq').get(tenantId);
    const seq = seqRow?.order_seq || (1001 + countRow.count);
    const orderId = `${tenant.code}-${seq}`;
    const token = randomUUID();

    let subtotal = 0;
    const resolvedItems = [];
    for (const line of lines) {
      if (!line || typeof line !== 'object' || !isTenantInt(line.qty, 1, 50)) {
        return fail('VALIDATION', 'Invalid quantity.');
      }
      const item = await db.prepare('SELECT * FROM items WHERE id = ? AND tenant_id = ? AND is_available = 1 AND is_hidden = 0').get(line.itemId, tenantId);
      if (!item) return fail('UNAVAILABLE', 'One or more items in your cart is no longer available.');

      const groups = await db.prepare('SELECT * FROM modifier_groups WHERE item_id = ? ORDER BY sort ASC').all(item.id);
      const chosen = Array.isArray(line.modifiers) ? line.modifiers.map((m) => String(m)) : [];
      const picked = [];

      for (const g of groups) {
        const opts = await db.prepare('SELECT * FROM modifier_options WHERE group_id = ? ORDER BY sort ASC').all(g.id);
        const inGroup = opts.filter((o) => chosen.includes(o.name));
        if (g.required && inGroup.length !== 1) {
          return fail('UNAVAILABLE', `Choose one option for “${g.name}” on ${item.name}.`);
        }
        picked.push(...inGroup);
      }

      if (chosen.some((name) => !picked.some((p) => p.name === name))) {
        return fail('UNAVAILABLE', `An option on ${item.name} is no longer available.`);
      }

      const lineUnitPrice = item.price + picked.reduce((s, o) => s + o.price, 0);
      subtotal += lineUnitPrice * line.qty;
      resolvedItems.push({
        id: `${orderId}_${resolvedItems.length}`,
        itemId: item.id,
        name: item.name,
        qty: line.qty,
        unitPrice: lineUnitPrice,
        modifiers: picked.map((o) => o.name),
        linkedItems: picked.filter((o) => o.linked_item_id).map((o) => ({ id: o.linked_item_id, name: o.name })),
        note: String(line.note ?? '').slice(0, 200),
      });
    }

    if (tenant.min_order > 0 && subtotal < tenant.min_order) {
      return fail('MIN_ORDER', `Minimum order is ₦${tenant.min_order.toLocaleString('en-NG')}.`);
    }

    const totals = calcTotals(subtotal, tenant.vat_rate, deliveryFee);

    if (paymentMethod === 'cash') {
      if (tenant.cod_cap > 0 && totals.total > tenant.cod_cap) {
        return fail('COD_LIMIT', `Cash orders are limited to ₦${tenant.cod_cap.toLocaleString('en-NG')}. Please pay by bank transfer or call the restaurant.`);
      }
      // Only require SMS phone OTP in production when an SMS provider (Termii) is configured.
      const smsOtpEnabled = Boolean(process.env.TERMII_API_KEY) || process.env.NODE_ENV !== 'production';
      if (smsOtpEnabled && !(await isPhoneVerified(tenantId, customer.phone))) {
        return fail('OTP_REQUIRED', 'Verify your phone number to place a cash order.');
      }
    }

    const activeOrders = await db.prepare("SELECT customer_phone FROM orders WHERE tenant_id = ? AND status NOT IN ('delivered', 'collected', 'cancelled', 'expired')").all(tenantId);
    const openCount = activeOrders.filter((o) => samePhone(o.customer_phone, customer.phone)).length;
    if (openCount >= MAX_OPEN_ORDERS_PER_PHONE) {
      return fail('RATE_LIMITED', 'You already have several orders in progress. Please wait for them to finish.');
    }

    const etaMinutes = orderType === 'delivery' ? tenant.eta_delivery : tenant.eta_pickup;
    const customerName = customer.name.trim();
    const customerPhone = customer.phone.trim();
    const landmark = String(draft?.landmark ?? '').trim().slice(0, 120);
    const paymentNote = draft?.paymentNote ? String(draft.paymentNote).slice(0, 120) : null;
    const orderNote = String(draft?.note ?? resolvedItems.map((l) => l.note).filter(Boolean).join('; ')).slice(0, 300);

    const stockRes = await deductTrackedStock(tenantId, resolvedItems, {
      orderId,
      reason: 'online_order',
      actorName: customerName,
    });
    if (!stockRes.ok) return stockRes;

    const initialStatus = (paymentMethod === 'card' || (paymentMethod === 'transfer' && tenant.wait_for_transfer_before_ring))
      ? 'awaiting_payment'
      : 'placed';

    await db.prepare(`
      INSERT INTO orders (
        id, tenant_id, token, status, order_type, delivery_mode, customer_name, customer_phone, address, landmark,
        zone_id, zone_name, payment_method, payment_status, payment_note, eta_minutes, subtotal, vat,
        delivery_fee, total, note, created_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, 'unpaid', ?, ?, ?, ?,
        ?, ?, ?, ?
      )
    `).run(
      orderId, tenantId, token, initialStatus, orderType, tenantDeliveryMode, customerName, customerPhone,
      address, landmark, zoneId, zoneName,
      paymentMethod, paymentNote, etaMinutes, totals.subtotal, totals.vat,
      totals.deliveryFee, totals.total, orderNote, now
    );

    const insertOrderItem = db.prepare(`
      INSERT INTO order_items (id, order_id, item_id, name, qty, unit_price, modifiers, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of resolvedItems) {
      await insertOrderItem.run(
        item.id, orderId, item.itemId, item.name, item.qty, item.unitPrice,
        JSON.stringify(item.modifiers), item.note
      );
    }

    await db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', ?, ?, 'customer', ?)
    `).run(orderId, initialStatus, initialStatus === 'awaiting_payment' ? 'Awaiting online payment' : 'Order placed', now);

    if (idempotencyKey) {
      await db.prepare('INSERT INTO idempotency_keys (tenant_id, key, order_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, key) DO NOTHING').run(
        tenantId, idempotencyKey, orderId, now
      );
    }

    const order = await formatOrder(await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
    if (paymentMethod === 'transfer' && bank?.account_number) {
      order.payTo = {
        bankName: bank.bank_name,
        accountName: bank.account_name,
        accountNumber: bank.account_number,
      };
    }

    if (initialStatus !== 'awaiting_payment') {
      realtime.publish(`tenant:${tenantId}`, { event: 'orders.changed', tenantId });
    }
    if (stockRes.changed) {
      realtime.publish(`tenant:${tenantId}`, { event: 'menu.changed', tenantId });
    }
    realtime.publish(`order:${token}`, { event: 'order.changed', orderId, token });

    return ok({ order, _notify: initialStatus !== 'awaiting_payment' });
  });

  if (result.ok && result._notify && result.order) {
    notifyTenantNewOrder(tenantId, result.order).catch(() => {});
  }
  if (result.ok) {
    delete result._notify;
  }
  return result;
}

export async function getOrderByToken(token) {
  const o = await db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
  if (!o) return fail('NOT_FOUND', 'Order not found.');

  const order = await formatOrder(o);

  if (o.payment_method === 'transfer' && o.payment_status !== 'paid' && !isClosed({ status: o.status })) {
    const bank = await db.prepare('SELECT bank_name AS "bankName", account_name AS "accountName", account_number AS "accountNumber" FROM tenant_bank WHERE tenant_id = ?').get(o.tenant_id);
    if (bank && bank.accountNumber) {
      order.payTo = bank;
    }
  }

  return ok({ order });
}

export async function getOrdersByTokens(tokens) {
  if (!Array.isArray(tokens) || tokens.length === 0) return ok({ orders: [] });
  const safeTokens = tokens.slice(0, 20).map((t) => String(t));
  const placeholders = safeTokens.map(() => '?').join(',');
  const rows = await db.prepare(`SELECT * FROM orders WHERE token IN (${placeholders}) ORDER BY created_at DESC LIMIT 20`).all(...safeTokens);
  return ok({ orders: await formatOrdersBatch(rows) });
}

export async function lookupOrder({ tenantId, code, last4, clientIp = 'global' }) {
  const rl = await hitRateLimit('lookup', `${tenantId}:${clientIp}`, 10, 10 * 60 * 1000);
  if (rl.limited) return fail('RATE_LIMITED', 'Too many lookups. Please wait a few minutes.');
  const rlGlobal = await hitRateLimit('lookup-tenant', tenantId, 30, 10 * 60 * 1000);
  if (rlGlobal.limited) return fail('RATE_LIMITED', 'Too many lookups. Please wait a few minutes.');

  const digits = String(last4 ?? '').replace(/\D/g, '');
  if (digits.length !== 4) {
    return fail('NOT_FOUND', 'Order not found. Check the code and last 4 phone digits.');
  }
  const cleanCode = String(code ?? '').trim().toUpperCase();
  const o = await db.prepare('SELECT token, customer_phone FROM orders WHERE tenant_id = ? AND upper(id) = ?').get(tenantId, cleanCode);
  if (!o || !phoneDigits(o.customer_phone).endsWith(digits)) {
    return fail('NOT_FOUND', 'Order not found. Check the code and last 4 phone digits.');
  }
  return ok({ token: o.token });
}

export async function cancelByCustomer(token) {
  return withTransaction(async () => {
    const o = await db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
    if (!o) return fail('NOT_FOUND', 'Order not found.');
    if (!['placed', 'awaiting_payment'].includes(o.status)) {
      return fail('CONFLICT', 'The restaurant has already begun preparing this order and it can no longer be cancelled online.');
    }

    const now = Date.now();
    const res = await db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status IN ('placed', 'awaiting_payment')").run(o.id);
    if (!res.changes) {
      return fail('CONFLICT', 'The restaurant has already begun preparing this order and it can no longer be cancelled online.');
    }
    await db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', 'cancelled', 'Cancelled by customer', 'customer', ?)
    `).run(o.id, now);

    const stockRestored = await restoreTrackedStock(o.id, o.tenant_id, {
      reason: 'customer_cancelled',
      actorName: o.customer_name || 'customer',
    });
    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    if (stockRestored) {
      realtime.publish(`tenant:${o.tenant_id}`, { event: 'menu.changed', tenantId: o.tenant_id });
    }
    realtime.publish(`order:${token}`, { event: 'order.changed', orderId: o.id, token });
    return ok();
  });
}

export async function markTransferSent({ token, note, senderName, proofUrl }) {
  const result = await withTransaction(async () => {
    const o = await db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
    if (!o) return fail('NOT_FOUND', 'Order not found.');
    if (o.payment_method !== 'transfer' || o.payment_status !== 'unpaid' || isClosed({ status: o.status })) {
      return fail('CONFLICT', 'Payment is already resolved or order is closed.');
    }

    const cleanSender = String(senderName || '').trim().slice(0, 80);
    const cleanProof = proofUrl ? String(proofUrl).trim() : '';
    if (cleanProof && !isTenantImg(cleanProof)) {
      return fail('VALIDATION', 'Invalid payment receipt image.');
    }

    const now = Date.now();
    const paymentNote = cleanSender
      ? `Sender: ${cleanSender}`
      : note
        ? String(note).slice(0, 120)
        : o.payment_note;
    const paymentProof = cleanProof || o.payment_proof || null;
    const promoted = o.status === 'awaiting_payment';
    const nextStatus = promoted ? 'placed' : o.status;
    const res = await db.prepare(
      "UPDATE orders SET payment_status = 'awaiting_confirmation', payment_note = ?, payment_proof = ?, status = ?, created_at = ? WHERE id = ? AND payment_status = 'unpaid'"
    ).run(paymentNote, paymentProof, nextStatus, promoted ? now : o.created_at, o.id);
    if (!res.changes) {
      return fail('CONFLICT', 'Payment is already resolved.');
    }
    if (promoted) {
      await db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'status', 'placed', 'Order placed', 'customer', ?)
      `).run(o.id, now);
    }
    const eventDesc = cleanSender
      ? `Customer sent transfer (Sender: ${cleanSender})${cleanProof ? ' with receipt' : ''}`
      : cleanProof
        ? 'Customer sent transfer with payment receipt'
        : 'Customer says the transfer was sent';
    await db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'event', ?, ?, 'customer', ?)
    `).run(o.id, nextStatus, eventDesc, now);

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    realtime.publish(`order:${token}`, { event: 'order.changed', orderId: o.id, token });
    const updated = promoted ? await formatOrder(await db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) : null;
    return ok({ _notifyTenantId: promoted ? o.tenant_id : null, _notifyOrder: updated });
  });

  if (result.ok && result._notifyTenantId && result._notifyOrder) {
    notifyTenantNewOrder(result._notifyTenantId, result._notifyOrder).catch(() => {});
  }
  if (result.ok) {
    delete result._notifyTenantId;
    delete result._notifyOrder;
  }
  return result;
}

export async function confirmDeliveryByCustomer(token) {
  return withTransaction(async () => {
    const o = await db.prepare('SELECT * FROM orders WHERE token = ?').get(token);
    if (!o) return fail('NOT_FOUND', 'Order not found.');
    if (o.status !== 'out_for_delivery') {
      return fail('CONFLICT', 'This order is not currently out for delivery.');
    }

    const now = Date.now();
    const res = await db.prepare("UPDATE orders SET status = 'delivered' WHERE id = ? AND status = 'out_for_delivery'").run(o.id);
    if (!res.changes) return fail('CONFLICT', 'This order is already closed.');

    await db.prepare("UPDATE deliveries SET status = 'delivered' WHERE order_id = ?").run(o.id);
    if (o.payment_method === 'cash') {
      await db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
    }
    await db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', 'delivered', 'Confirmed delivered by customer', 'customer', ?)
    `).run(o.id, now);

    const delivery = await db.prepare('SELECT token FROM deliveries WHERE order_id = ?').get(o.id);
    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    realtime.publish(`order:${token}`, { event: 'order.changed', orderId: o.id, token });
    if (delivery?.token) {
      realtime.publish(`delivery:${delivery.token}`, { event: 'delivery.changed', orderId: o.id, token: delivery.token });
    }
    return ok();
  });
}

export async function recordWalkInSale(actor, { tenantId, lines, paymentMethod = 'cash', customerName = 'Walk-in Customer', note = '', idempotencyKey = null }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;
  if (!Array.isArray(lines) || lines.length === 0) {
    return fail('VALIDATION', 'Select at least one dish to record a walk-in sale.');
  }
  const cleanMethod = ['cash', 'transfer', 'card'].includes(paymentMethod) ? paymentMethod : 'cash';
  const cleanKey = idempotencyKey ? `walkin:${String(idempotencyKey).slice(0, 100)}` : null;

  return withTransaction(async () => {
    const tenant = await db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
    if (!tenant) return fail('NOT_FOUND', 'Restaurant not found.');

    if (cleanKey) {
      const existingKey = await db.prepare('SELECT order_id FROM idempotency_keys WHERE tenant_id = ? AND key = ?').get(tenantId, cleanKey);
      if (existingKey) {
        const existingOrder = await db.prepare('SELECT * FROM orders WHERE id = ?').get(existingKey.order_id);
        if (existingOrder) return ok({ order: await formatOrder(existingOrder), deduplicated: true });
      }
    }

    const now = Date.now();
    const seqRow = await db.prepare('UPDATE tenants SET order_seq = order_seq + 1 WHERE id = ? RETURNING order_seq').get(tenantId);
    const seq = seqRow?.order_seq ?? 1001;
    const orderId = `${tenant.code}-${seq}`;
    const token = randomBytes(16).toString('hex');

    let subtotal = 0;
    const resolvedItems = [];

    for (const line of lines) {
      if (!line || typeof line !== 'object' || !isTenantInt(line.qty, 1, 100)) {
        return fail('VALIDATION', 'Invalid quantity.');
      }
      const item = await db.prepare('SELECT * FROM items WHERE id = ? AND tenant_id = ?').get(line.itemId, tenantId);
      if (!item) return fail('NOT_FOUND', 'One of the selected menu items was not found.');

      const unitPrice = item.price;
      subtotal += unitPrice * line.qty;
      resolvedItems.push({
        id: `${orderId}_${resolvedItems.length}`,
        itemId: item.id,
        name: item.name,
        qty: line.qty,
        unitPrice,
        modifiers: [],
        note: '',
      });
    }

    const stockRes = await deductTrackedStock(tenantId, resolvedItems, {
      orderId,
      reason: 'walk_in_pos',
      actorName: actor.name || actor.email || 'staff',
    });
    if (!stockRes.ok) return stockRes;

    const totals = calcTotals(subtotal, tenant.vat_rate || 0, 0);
    const cleanName = String(customerName || 'Walk-in Customer').trim().slice(0, 80) || 'Walk-in Customer';
    const cleanNote = String(note || '').trim().slice(0, 200);

    await db.prepare(`
      INSERT INTO orders (
        id, tenant_id, token, status, order_type, delivery_mode, customer_name, customer_phone, address, landmark,
        zone_id, zone_name, payment_method, payment_status, payment_note, eta_minutes, subtotal, vat,
        delivery_fee, total, note, created_at
      ) VALUES (
        ?, ?, ?, 'collected', 'walk_in', 'free', ?, '', '', '',
        NULL, '', ?, 'paid', 'Walk-in counter sale', 0, ?, ?,
        0, ?, ?, ?
      )
    `).run(
      orderId, tenantId, token, cleanName, cleanMethod,
      totals.subtotal, totals.vat, totals.total, cleanNote, now
    );

    const insertOrderItem = db.prepare(`
      INSERT INTO order_items (id, order_id, item_id, name, qty, unit_price, modifiers, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of resolvedItems) {
      await insertOrderItem.run(
        item.id, orderId, item.itemId, item.name, item.qty, item.unitPrice,
        JSON.stringify(item.modifiers), item.note
      );
    }

    await db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', 'collected', ?, ?, ?)
    `).run(orderId, `Walk-in sale recorded by ${actor.name} (${cleanMethod})`, actor.name, now);

    if (cleanKey) {
      await db.prepare('INSERT INTO idempotency_keys (tenant_id, key, order_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, key) DO NOTHING').run(
        tenantId, cleanKey, orderId, now
      );
    }

    realtime.publish(`tenant:${tenantId}`, { event: 'orders.changed', tenantId });
    if (stockRes.changed) {
      realtime.publish(`tenant:${tenantId}`, { event: 'menu.changed', tenantId });
    }

    const order = await formatOrder(await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
    return ok({ order });
  });
}

export async function listOrders(actor, { tenantId, limit = 200, before } = {}) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 200));
  const rows = before
    ? await db.prepare("SELECT * FROM orders WHERE tenant_id = ? AND status != 'awaiting_payment' AND created_at < ? ORDER BY created_at DESC LIMIT ?").all(tenantId, Number(before), safeLimit)
    : await db.prepare("SELECT * FROM orders WHERE tenant_id = ? AND status != 'awaiting_payment' ORDER BY created_at DESC LIMIT ?").all(tenantId, safeLimit);

  return ok({ orders: await formatOrdersBatch(rows) });
}

export async function transition(actor, { orderId, action, ctx = {} }) {
  return withTransaction(async () => {
    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!o) return fail('NOT_FOUND', 'Order not found.');

    const denied = authorize(actor, o.tenant_id, ['owner', 'manager', 'kitchen', 'platform_admin']);
    if (denied) return denied;

    const canonicalAction = action === 'collected' ? 'collect' : action === 'delivered' ? 'deliver' : action;
    const effectiveRole = isPlatformActor(actor) ? 'platform_admin' : actor.role;

    const verdict = checkAction(effectiveRole, canonicalAction, { status: o.status, orderType: o.order_type });
    if (!verdict.ok) {
      const code = verdict.error === 'You are not allowed to do that.' ? 'FORBIDDEN' : 'CONFLICT';
      return fail(code, verdict.error);
    }

    const now = Date.now();
    const nextStatus = verdict.rule.to;
    let eventNote = verdict.rule.note || '';

    if (canonicalAction === 'accept') {
      eventNote = `Accepted by ${actor.name}`;
    } else if (canonicalAction === 'decline') {
      const reason = String(ctx.reason || 'Restaurant busy').trim().slice(0, 120);
      eventNote = `Declined: ${reason}`;
    } else if (canonicalAction === 'ready') {
      eventNote = `Marked ready by ${actor.name}`;
    } else if (canonicalAction === 'quick_pack') {
      eventNote = `Packed directly (ready-to-serve) by ${actor.name}`;
    } else if (canonicalAction === 'dispatch') {
      let riderId = ctx.riderId;
      let riderName = ctx.riderName;
      let riderPhone = ctx.riderPhone;

      if (riderId && riderId !== 'external') {
        const rider = await db.prepare('SELECT * FROM riders WHERE id = ? AND tenant_id = ? AND active = 1').get(riderId, o.tenant_id);
        if (!rider) return fail('VALIDATION', 'Please pick an active rider.');
        riderName = rider.name;
        riderPhone = rider.phone;
      } else {
        riderId = 'external';
        riderName = String(riderName || 'Dispatch Rider').trim().slice(0, 80);
        riderPhone = String(riderPhone || '').trim().slice(0, 30);
      }

      const deliveryToken = randomUUID();
      const deliveryOtp = String(randomInt(1000, 10000));
      await db.prepare('UPDATE orders SET delivery_otp = ? WHERE id = ?').run(deliveryOtp, o.id);
      await db.prepare(`
        INSERT INTO deliveries (order_id, token, rider_id, rider_name, rider_phone, status)
        VALUES (?, ?, ?, ?, ?, 'dispatched')
        ON CONFLICT(order_id) DO UPDATE SET token = excluded.token, rider_id = excluded.rider_id, rider_name = excluded.rider_name, rider_phone = excluded.rider_phone, status = 'dispatched', flag = null
      `).run(o.id, deliveryToken, riderId, riderName, riderPhone);
      eventNote = `Dispatched with ${riderName}`;
    } else if (canonicalAction === 'collect') {
      eventNote = `Collected by customer (${actor.name})`;
      if (o.payment_method === 'cash') {
        await db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
      }
    } else if (canonicalAction === 'deliver') {
      eventNote = `Delivered to customer (${actor.name})`;
      if (o.payment_method === 'cash') {
        await db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
      }
      await db.prepare("UPDATE deliveries SET status = 'delivered' WHERE order_id = ?").run(o.id);
    } else if (canonicalAction === 'cancel') {
      const reason = String(ctx.reason || 'Cancelled by restaurant').trim().slice(0, 120);
      eventNote = `Cancelled by restaurant: ${reason}`;
    }

    await db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(nextStatus, o.id);
    await db.prepare(`
      INSERT INTO order_events (order_id, kind, status, note, by, at)
      VALUES (?, 'status', ?, ?, ?, ?)
    `).run(o.id, nextStatus, eventNote, actor.name, now);

    let stockRestored = false;
    if (nextStatus === 'cancelled') {
      stockRestored = await restoreTrackedStock(o.id, o.tenant_id, {
        reason: canonicalAction === 'decline' ? 'order_declined' : 'restaurant_cancelled',
        actorName: actor.name || 'staff',
      });
    }

    const delivery = await db.prepare('SELECT token FROM deliveries WHERE order_id = ?').get(o.id);

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    if (stockRestored) {
      realtime.publish(`tenant:${o.tenant_id}`, { event: 'menu.changed', tenantId: o.tenant_id });
    }
    realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
    if (delivery) {
      realtime.publish(`delivery:${delivery.token}`, { event: 'delivery.changed', orderId: o.id, token: delivery.token });
    }

    return ok();
  });
}

export async function resolveTransfer(actor, { orderId, received }) {
  return withTransaction(async () => {
    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!o) return fail('NOT_FOUND', 'Order not found.');

    const denied = authorize(actor, o.tenant_id, ['owner', 'manager', 'platform_admin']);
    if (denied) return denied;

    if (o.payment_method !== 'transfer' || o.payment_status === 'paid') {
      return fail('CONFLICT', 'Nothing to confirm for this order.');
    }

    const now = Date.now();
    if (received) {
      await db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ? AND payment_status != 'paid'").run(o.id);
      await db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'event', ?, ?, ?, ?)
      `).run(o.id, o.status, `Payment confirmed by ${actor.name}`, actor.name, now);
    } else {
      await db.prepare("UPDATE orders SET payment_status = 'unpaid', payment_note = 'Transfer not found in the restaurant account. Please check and try again.' WHERE id = ? AND payment_status != 'paid'").run(o.id);
      await db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'event', ?, 'Transfer not found in the restaurant account', ?, ?)
      `).run(o.id, o.status, actor.name, now);
    }

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
    return ok();
  });
}

export async function initializePayment({ orderToken, callbackUrl, channel = 'card' }) {
  const o = await db.prepare('SELECT * FROM orders WHERE token = ?').get(orderToken);
  if (!o) return fail('NOT_FOUND', 'Order not found.');
  if (o.payment_status === 'paid') return fail('CONFLICT', 'Order is already paid.');
  if (isClosed({ status: o.status })) return fail('CONFLICT', 'Order is already closed.');

  const t = await db.prepare('SELECT id, code, name, paystack_secret_key FROM tenants WHERE id = ?').get(o.tenant_id);
  const secretKey = t?.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    return fail('PAYMENT_UNAVAILABLE', 'Online payment is not enabled for this restaurant.');
  }

  const ref = `ord-${o.id}-${randomBytes(4).toString('hex')}`;
  const cleanPhone = phoneDigits(o.customer_phone) || 'customer';
  const metadata = {
    orderToken: o.token,
    orderId: o.id,
    tenantCode: t.code,
  };

  if (channel === 'bank_transfer') {
    const res = await createPaystackBankTransferCharge({
      email: `${cleanPhone}@orders.roder.com.ng`,
      amountKobo: Math.round(Number(o.total) * 100),
      reference: ref,
      metadata,
      secretKey,
    });
    if (!res.ok) {
      return fail('PAYMENT_ERROR', res.error || 'Could not generate Paystack transfer account.');
    }
    return ok({
      mode: 'bank_transfer',
      reference: res.reference,
      accountNumber: res.accountNumber,
      accountName: res.accountName,
      bankName: res.bankName,
      expiresAt: res.expiresAt,
      amount: res.amount,
    });
  }

  const res = await initializePaystackPayment({
    email: `${cleanPhone}@orders.rorder.shop`,
    amountKobo: Math.round(Number(o.total) * 100),
    reference: ref,
    callbackUrl: callbackUrl || undefined,
    metadata,
    secretKey,
  });

  if (!res.ok) {
    return fail('PAYMENT_ERROR', res.error || 'Could not initialize Paystack checkout.');
  }
  return ok({ authorizationUrl: res.authorizationUrl, reference: res.reference });
}

export async function verifyPayment({ orderToken, reference }) {
  const cleanRef = String(reference || '').trim();
  if (!cleanRef) return fail('VALIDATION', 'Payment reference is required.', 'reference');

  const o = await db.prepare('SELECT * FROM orders WHERE token = ?').get(orderToken);
  if (!o) return fail('NOT_FOUND', 'Order not found.');
  if (o.payment_status === 'paid') return ok({ paid: true });

  const refUsed = await db.prepare('SELECT id FROM orders WHERE payment_reference = ? AND id != ?').get(cleanRef, o.id);
  if (refUsed) {
    return fail('CONFLICT', 'This payment reference has already been used for another order.');
  }

  const t = await db.prepare('SELECT paystack_secret_key FROM tenants WHERE id = ?').get(o.tenant_id);
  const secretKey = t?.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    return fail('PAYMENT_UNAVAILABLE', 'Paystack verification is not configured.');
  }

  const verification = await verifyPaystackTransaction(cleanRef, secretKey);
  if (!verification.ok) {
    return fail('PAYMENT_FAILED', verification.error || 'Payment verification failed.');
  }

  if (verification.metadata?.orderToken && verification.metadata.orderToken !== o.token) {
    return fail('PAYMENT_MISMATCH', 'Payment reference does not match this order.');
  }

  const expectedKobo = Math.round(Number(o.total) * 100);
  if (verification.currency !== 'NGN' || verification.amountKobo < expectedKobo) {
    return fail('PAYMENT_MISMATCH', 'Verified amount does not match order total.');
  }

  const outcome = await withTransaction(async () => {
    const dup = await db.prepare('SELECT id FROM orders WHERE payment_reference = ? AND id != ?').get(cleanRef, o.id);
    if (dup) {
      return fail('CONFLICT', 'This payment reference has already been used for another order.');
    }
    const current = await db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id);
    if (!current) return fail('NOT_FOUND', 'Order not found.');
    if (current.payment_status === 'paid') return ok({ paid: true });

    const now = Date.now();
    let promoted = false;
    if (current.status === 'awaiting_payment' || current.status === 'expired') {
      promoted = true;
      const placedNote = current.status === 'expired'
        ? 'Order reopened after late Paystack payment verification'
        : 'Order placed (Card payment verified via Paystack)';
      await db.prepare("UPDATE orders SET payment_status = 'paid', payment_reference = ?, status = 'placed', created_at = ? WHERE id = ? AND payment_status != 'paid'")
        .run(cleanRef, now, current.id);
      await db.prepare("INSERT INTO order_events (order_id, kind, status, note, by, at) VALUES (?, 'status', 'placed', ?, 'paystack', ?)")
        .run(current.id, placedNote, now);
    } else {
      const res = await db.prepare("UPDATE orders SET payment_status = 'paid', payment_reference = ? WHERE id = ? AND payment_status != 'paid'")
        .run(cleanRef, current.id);
      if (res.changes) {
        await db.prepare("INSERT INTO order_events (order_id, kind, status, note, by, at) VALUES (?, 'event', ?, 'Payment verified via Paystack', 'paystack', ?)")
          .run(current.id, current.status, now);
      }
    }
    return ok({ paid: true, promoted });
  });

  if (!outcome.ok) return outcome;
  realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
  if (outcome.promoted) {
    const updated = await formatOrder(await db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id));
    if (updated) notifyTenantNewOrder(o.tenant_id, updated).catch(() => {});
  }
  realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
  return outcome;
}

export async function expireStaleOrders() {
  const now = Date.now();
  const placed = await db.prepare(`
    SELECT o.id, o.tenant_id, o.token
    FROM orders o
    JOIN tenants t ON o.tenant_id = t.id
    WHERE o.status = 'placed'
      AND (? >= o.created_at + t.accept_window_min * 60000)
  `).all(now);

  for (const o of placed) {
    const expired = await withTransaction(async () => {
      const updated = await db.prepare("UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'placed'").run(o.id);
      if (!updated.changes) return null;
      await db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'status', 'expired', 'Order expired after no response', 'system', ?)
      `).run(o.id, now);
      const stockRestored = await restoreTrackedStock(o.id, o.tenant_id, { reason: 'order_expired', actorName: 'system' });
      return { stockRestored };
    });
    if (!expired) continue;

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    if (expired.stockRestored) {
      realtime.publish(`tenant:${o.tenant_id}`, { event: 'menu.changed', tenantId: o.tenant_id });
    }
    realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
  }

  // Expire abandoned awaiting_payment orders older than 30 minutes so reserved tracked stock is restored.
  const abandonedCutoff = now - 30 * 60000;
  const abandoned = await db.prepare(`
    SELECT id, tenant_id, token
    FROM orders
    WHERE status = 'awaiting_payment' AND created_at <= ?
  `).all(abandonedCutoff);

  for (const o of abandoned) {
    const expired = await withTransaction(async () => {
      const updated = await db.prepare("UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'awaiting_payment'").run(o.id);
      if (!updated.changes) return null;
      await db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'status', 'expired', 'Unpaid checkout expired after 30 minutes', 'system', ?)
      `).run(o.id, now);
      const stockRestored = await restoreTrackedStock(o.id, o.tenant_id, { reason: 'checkout_expired', actorName: 'system' });
      return { stockRestored };
    });
    if (!expired) continue;

    if (expired.stockRestored) {
      realtime.publish(`tenant:${o.tenant_id}`, { event: 'menu.changed', tenantId: o.tenant_id });
    }
    realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
  }

  return ok();
}

// ── Rider ─────────────────────────────────────────────────────────────────────

export async function getRiderJob(token) {
  const d = await db.prepare('SELECT * FROM deliveries WHERE token = ?').get(token);
  if (!d) return fail('NOT_FOUND', 'Delivery link not valid.');

  const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(d.order_id);
  if (!o) return fail('NOT_FOUND', 'Order not found.');
  const t = await db.prepare('SELECT name, city, brand_color AS "brandColor", phone, logo, require_delivery_otp AS "requireDeliveryOtp" FROM tenants WHERE id = ?').get(o.tenant_id);
  const itemCount = (await db.prepare('SELECT SUM(qty) as count FROM order_items WHERE order_id = ?').get(o.id))?.count || 0;

  const collectCash = (o.payment_method === 'cash' && o.payment_status === 'unpaid') ? o.total : 0;

  return ok({
    job: {
      orderId: o.id,
      riderName: d.rider_name,
      status: o.status,
      deliveryStatus: d.status,
      flag: d.flag,
      address: o.address,
      landmark: o.landmark,
      note: o.note,
      customerName: o.customer_name,
      customerPhone: o.customer_phone,
      collectCash,
      itemCount,
      restaurant: { name: t.name, city: t.city, brandColor: t.brandColor, phone: t.phone, logo: t.logo },
      deliveryMode: o.delivery_mode || 'zones',
      orderTotal: o.total,
      paymentMethod: o.payment_method,
      paymentStatus: o.payment_status,
      requireDeliveryOtp: Boolean(t?.requireDeliveryOtp),
    },
  });
}

export async function riderAction({ token, action, deliveryOtp }) {
  if (!['picked_up', 'delivered', 'unreachable'].includes(action)) {
    return fail('VALIDATION', 'Invalid rider action.');
  }

  return withTransaction(async () => {
    const d = await db.prepare('SELECT * FROM deliveries WHERE token = ?').get(token);
    if (!d) return fail('NOT_FOUND', 'Delivery not valid.');

    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(d.order_id);
    if (!o || o.status !== 'out_for_delivery') {
      return fail('CONFLICT', 'This delivery is already closed.');
    }

    const now = Date.now();
    if (action === 'picked_up') {
      await db.prepare("UPDATE deliveries SET status = 'picked_up' WHERE token = ?").run(token);
      await db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'event', ?, 'Rider picked up the order', ?, ?)
      `).run(o.id, o.status, d.rider_name, now);
    } else if (action === 'delivered') {
      const tenant = await db.prepare('SELECT require_delivery_otp FROM tenants WHERE id = ?').get(o.tenant_id);
      if (tenant?.require_delivery_otp && o.delivery_otp) {
        if (String(deliveryOtp ?? '').trim() !== String(o.delivery_otp)) {
          const pinRl = await hitRateLimit('delivery_pin', token, 5, 10 * 60 * 1000);
          if (pinRl.limited) {
            return fail('RATE_LIMITED', 'Too many wrong delivery PIN attempts. Please wait 10 minutes or ask the restaurant manager to mark it delivered.', 'deliveryOtp');
          }
          return fail('INVALID_PIN', 'Ask the customer for the 4-digit delivery PIN shown on their order tracker.', 'deliveryOtp');
        }
        await clearRateLimit('delivery_pin', token);
      }
      await db.prepare("UPDATE orders SET status = 'delivered' WHERE id = ? AND status = 'out_for_delivery'").run(o.id);
      await db.prepare("UPDATE deliveries SET status = 'delivered' WHERE token = ?").run(token);
      if (o.payment_method === 'cash') {
        await db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(o.id);
      }
      await db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'status', 'delivered', 'Delivered to customer', ?, ?)
      `).run(o.id, d.rider_name, now);
    } else if (action === 'unreachable') {
      await db.prepare("UPDATE deliveries SET flag = 'unreachable' WHERE token = ?").run(token);
      await db.prepare(`
        INSERT INTO order_events (order_id, kind, status, note, by, at)
        VALUES (?, 'event', ?, 'Rider could not reach customer', ?, ?)
      `).run(o.id, o.status, d.rider_name, now);
    }

    realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
    realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
    realtime.publish(`delivery:${token}`, { event: 'delivery.changed', orderId: o.id, token });
    return ok();
  });
}

async function formatOrdersBatch(orders) {
  if (!orders || orders.length === 0) return [];
  const ids = orders.map((o) => o.id);
  const placeholders = ids.map(() => '?').join(',');

  const allItems = await db.prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`).all(...ids);
  const allEvents = await db.prepare(`SELECT * FROM order_events WHERE order_id IN (${placeholders}) ORDER BY at ASC, id ASC`).all(...ids);
  const allDeliveries = await db.prepare(`SELECT * FROM deliveries WHERE order_id IN (${placeholders})`).all(...ids);

  const itemsByOrder = new Map();
  for (const i of allItems) {
    const list = itemsByOrder.get(i.order_id) || [];
    list.push({
      itemId: i.item_id,
      name: i.name,
      qty: i.qty,
      unitPrice: i.unit_price,
      modifiers: JSON.parse(i.modifiers || '[]'),
      note: i.note,
    });
    itemsByOrder.set(i.order_id, list);
  }

  const eventsByOrder = new Map();
  for (const e of allEvents) {
    const list = eventsByOrder.get(e.order_id) || [];
    list.push({
      kind: e.kind,
      status: e.status,
      note: e.note,
      by: e.by,
      at: e.at,
    });
    eventsByOrder.set(e.order_id, list);
  }

  const deliveryByOrder = new Map();
  for (const d of allDeliveries) {
    deliveryByOrder.set(d.order_id, {
      token: d.token,
      riderId: d.rider_id,
      riderName: d.rider_name,
      riderPhone: d.rider_phone,
      status: d.status,
      flag: d.flag,
    });
  }

  return orders.map((o) => ({
    id: o.id,
    tenantId: o.tenant_id,
    token: o.token,
    status: o.status,
    orderType: o.order_type,
    deliveryMode: o.delivery_mode || 'zones',
    customer: { name: o.customer_name, phone: o.customer_phone },
    address: o.address,
    landmark: o.landmark,
    zone: o.zone_id ? { id: o.zone_id, name: o.zone_name } : null,
    payment: {
      method: o.payment_method,
      status: o.payment_status,
      note: o.payment_note || undefined,
      proofUrl: o.payment_proof || undefined,
    },
    paymentNote: o.payment_note || undefined,
    etaMinutes: o.eta_minutes,
    subtotal: o.subtotal,
    vat: o.vat,
    deliveryFee: o.delivery_fee,
    total: o.total,
    note: o.note,
    deliveryOtp: o.status === 'out_for_delivery' ? (o.delivery_otp || null) : null,
    createdAt: o.created_at,
    items: itemsByOrder.get(o.id) || [],
    history: eventsByOrder.get(o.id) || [],
    delivery: deliveryByOrder.get(o.id) || null,
  }));
}

async function formatOrder(o) {
  return (await formatOrdersBatch(o ? [o] : []))[0];
}

