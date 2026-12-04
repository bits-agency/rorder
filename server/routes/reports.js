import { db, withTransaction } from '../db.js';
import { addDays, startOfDay as watStartOfDay, todayISO } from '../../src/utils/hours.js';
import { authorize, DAY_MS, fail, ok, WAT_MS } from './utils.js';

export function getReport(actor, { tenantId, from, to, days = 7 }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const resolvedTo = /^\d{4}-\d\d-\d\d$/.test(to ?? '') ? to : todayISO();
  const safeDays = Math.min(366, Math.max(1, Number(days) || 7));
  const resolvedFrom = /^\d{4}-\d\d-\d\d$/.test(from ?? '') ? from : addDays(resolvedTo, -(safeDays - 1));

  const start = Date.parse(`${resolvedFrom}T00:00:00+01:00`);
  const end = Date.parse(`${resolvedTo}T00:00:00+01:00`) + DAY_MS;
  if (!(end > start)) return fail('VALIDATION', 'The end date must be on or after the start date.');
  if ((end - start) / DAY_MS > 366) return fail('VALIDATION', 'Choose a range of one year or less.');

  const orders = db.prepare(`
    SELECT * FROM orders
    WHERE tenant_id = ? AND created_at >= ? AND created_at < ?
  `).all(tenantId, start, end);

  const done = orders.filter((o) => o.status === 'delivered' || o.status === 'collected');

  const byDayMap = new Map();
  for (let t = start; t < end; t += DAY_MS) {
    byDayMap.set(new Date(t + WAT_MS).toISOString().slice(0, 10), { orders: 0, sales: 0 });
  }
  const byDaySalesObj = {};
  for (const o of orders) {
    const dayStr = new Date(o.created_at + WAT_MS).toISOString().slice(0, 10);
    const bucket = byDayMap.get(dayStr);
    if (!bucket) continue;
    bucket.orders += 1;
    if (o.status === 'delivered' || o.status === 'collected') {
      bucket.sales += o.total;
      byDaySalesObj[dayStr] = (byDaySalesObj[dayStr] || 0) + o.total;
    }
  }

  const itemsRanked = db.prepare(`
    SELECT oi.name, SUM(oi.qty) as qty, SUM(oi.qty * oi.unit_price) as revenue
    FROM order_items oi
    JOIN orders o ON oi.order_id = o.id
    WHERE o.tenant_id = ? AND o.created_at >= ? AND o.created_at < ? AND o.status IN ('delivered', 'collected')
    GROUP BY oi.name
    ORDER BY qty DESC, revenue DESC
    LIMIT 10
  `).all(tenantId, start, end).map((row) => ({
    name: row.name,
    qty: row.qty,
    count: row.qty,
    revenue: row.revenue,
  }));

  const payments = { cash: { count: 0, sales: 0 }, transfer: { count: 0, sales: 0 }, card: { count: 0, sales: 0 } };
  for (const o of done) {
    const m = payments[o.payment_method] ? o.payment_method : 'cash';
    payments[m].count += 1;
    payments[m].sales += o.total;
  }

  const hours = new Array(24).fill(0);
  for (const o of orders) {
    hours[Math.floor(((o.created_at + WAT_MS) % DAY_MS) / 3600000)] += 1;
  }

  let acceptSum = 0;
  let acceptCount = 0;
  if (orders.length > 0) {
    const orderIds = orders.map((o) => o.id);
    const placeholders = orderIds.map(() => '?').join(',');
    const prepEvents = db.prepare(`
      SELECT order_id, MIN(at) as at FROM order_events
      WHERE order_id IN (${placeholders}) AND kind = 'status' AND status = 'preparing'
      GROUP BY order_id
    `).all(...orderIds);
    const createdByOrder = new Map(orders.map((o) => [o.id, o.created_at]));
    for (const ev of prepEvents) {
      const created = createdByOrder.get(ev.order_id);
      if (created != null && ev.at >= created) {
        acceptSum += (ev.at - created) / 1000;
        acceptCount += 1;
      }
    }
  }

  const sales = done.reduce((s, o) => s + o.total, 0);
  const byDay = [...byDayMap.entries()].map(([date, v]) => ({ date, ...v }));
  const busiestHours = hours.map((count, hour) => ({ hour, count }));
  const totals = {
    orders: orders.length,
    completed: done.length,
    cancelled: orders.filter((o) => o.status === 'cancelled').length,
    expired: orders.filter((o) => o.status === 'expired').length,
    sales,
    averageOrder: done.length ? Math.round(sales / done.length) : 0,
    delivery: done.filter((o) => o.order_type === 'delivery').length,
    pickup: done.filter((o) => o.order_type === 'pickup').length,
    averageAcceptSeconds: acceptCount > 0 ? Math.round(acceptSum / acceptCount) : null,
  };

  return ok({
    range: { from: resolvedFrom, to: resolvedTo },
    totals,
    byDay,
    topItems: itemsRanked,
    payments,
    busiestHours,
    // Compatibility field for server tests
    report: {
      totalSales: sales,
      orderCount: done.length,
      byDay: byDaySalesObj,
      topItems: itemsRanked,
    },
  });
}


export function getRiderReconciliation(actor, { tenantId, date }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const riders = db.prepare('SELECT id, name, phone, active FROM riders WHERE tenant_id = ? ORDER BY name ASC').all(tenantId);
  const targetIso = /^\d{4}-\d\d-\d\d$/.test(String(date || '')) ? String(date) : todayISO();
  const startOfDay = Date.parse(`${targetIso}T00:00:00+01:00`) || watStartOfDay();
  const endOfDay = startOfDay + 86400000;

  const rows = db.prepare(`
    SELECT d.*, o.id as orderId, o.total, o.payment_method, o.payment_status, o.created_at, o.customer_name
    FROM deliveries d
    JOIN orders o ON d.order_id = o.id
    WHERE o.tenant_id = ? AND o.created_at >= ? AND o.created_at < ?
    ORDER BY o.created_at DESC
  `).all(tenantId, startOfDay, endOfDay);

  const reconciliations = db.prepare(`
    SELECT * FROM rider_reconciliations
    WHERE tenant_id = ? AND remitted_at >= ? AND remitted_at < ?
    ORDER BY remitted_at DESC
  `).all(tenantId, startOfDay, endOfDay);

  const riderSummaries = riders.map((r) => {
    const riderDeliveries = rows.filter((row) => row.rider_id === r.id);
    const delivered = riderDeliveries.filter((d) => d.status === 'delivered');
    const cashDeliveries = delivered.filter((d) => d.payment_method === 'cash');
    const cashCollected = cashDeliveries.reduce((sum, d) => sum + d.total, 0);
    const cashRemitted = cashDeliveries.filter((d) => d.cash_remitted === 1).reduce((sum, d) => sum + d.total, 0);
    const cashPending = cashCollected - cashRemitted;

    return {
      rider: { ...r, active: !!r.active },
      totalDeliveries: delivered.length,
      cashDeliveriesCount: cashDeliveries.length,
      cashCollected,
      cashRemitted,
      cashPending,
      deliveries: riderDeliveries.map((d) => ({
        orderId: d.orderId,
        customerName: d.customer_name,
        total: d.total,
        paymentMethod: d.payment_method,
        paymentStatus: d.payment_status,
        deliveryStatus: d.status,
        cashRemitted: !!d.cash_remitted,
        createdAt: d.created_at,
      })),
    };
  });

  return ok({
    date: startOfDay,
    riders: riderSummaries,
    history: reconciliations.map((rec) => ({
      ...rec,
      orderIds: JSON.parse(rec.order_ids || '[]'),
    })),
  });
}

export function remitRiderCash(actor, { tenantId, riderId, orderIds, note }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const rider = db.prepare('SELECT * FROM riders WHERE id = ? AND tenant_id = ?').get(riderId, tenantId);
  if (!rider) return fail('NOT_FOUND', 'Rider not found.');

  const ids = Array.isArray(orderIds) ? orderIds : [];
  if (ids.length === 0) return fail('VALIDATION', 'No orders selected for remittance.');

  const now = Date.now();
  const totalAmount = withTransaction(() => {
    let sum = 0;
    for (const oid of ids) {
      const o = db.prepare(`
        SELECT o.total FROM orders o
        JOIN deliveries d ON o.id = d.order_id
        WHERE o.id = ? AND o.tenant_id = ? AND d.rider_id = ? AND d.cash_remitted = 0
      `).get(oid, tenantId, riderId);

      if (o) {
        sum += o.total;
        db.prepare(`
          UPDATE deliveries
          SET cash_remitted = 1, cash_remitted_at = ?, cash_remitted_by = ?
          WHERE order_id = ?
        `).run(now, actor.name, oid);
      }
    }

    const recId = 'remit_' + randomBytes(4).toString('hex');
    db.prepare(`
      INSERT INTO rider_reconciliations (id, tenant_id, rider_id, rider_name, amount, order_ids, remitted_at, remitted_by, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(recId, tenantId, rider.id, rider.name, sum, JSON.stringify(ids), now, actor.name, note || null);
    return sum;
  });

  realtime.publish(`tenant:${tenantId}`, { event: 'orders.changed', tenantId });
  return ok({ message: `Successfully remitted ₦${totalAmount.toLocaleString()} from ${rider.name}.`, amount: totalAmount });
}

