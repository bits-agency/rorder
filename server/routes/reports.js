import { randomBytes } from 'node:crypto';
import { db, withTransaction } from '../db.js';
import { realtime } from '../realtime.js';
import { addDays, todayISO } from '../../src/utils/hours.js';
import { authorize, DAY_MS, fail, ok, WAT_MS } from './utils.js';

export async function getReport(actor, { tenantId, from, to, days = 7 }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const resolvedTo = /^\d{4}-\d\d-\d\d$/.test(to ?? '') ? to : todayISO();
  const safeDays = Math.min(366, Math.max(1, Number(days) || 7));
  const resolvedFrom = /^\d{4}-\d\d-\d\d$/.test(from ?? '') ? from : addDays(resolvedTo, -(safeDays - 1));

  const start = Date.parse(`${resolvedFrom}T00:00:00+01:00`);
  const end = Date.parse(`${resolvedTo}T00:00:00+01:00`) + DAY_MS;
  if (!(end > start)) return fail('VALIDATION', 'The end date must be on or after the start date.');
  if ((end - start) / DAY_MS > 366) return fail('VALIDATION', 'Choose a range of one year or less.');

  const totalsRow = await db.prepare(`
    SELECT
      COUNT(*) as orders,
      SUM(CASE WHEN status IN ('delivered', 'collected') THEN 1 ELSE 0 END) as completed,
      SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
      SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) as expired,
      COALESCE(SUM(CASE WHEN status IN ('delivered', 'collected') THEN total ELSE 0 END), 0) as sales,
      SUM(CASE WHEN status IN ('delivered', 'collected') AND order_type = 'delivery' THEN 1 ELSE 0 END) as delivery,
      SUM(CASE WHEN status IN ('delivered', 'collected') AND order_type = 'pickup' THEN 1 ELSE 0 END) as pickup,
      SUM(CASE WHEN status IN ('delivered', 'collected') AND order_type = 'walk_in' THEN 1 ELSE 0 END) as walk_in
    FROM orders
    WHERE tenant_id = ? AND created_at >= ? AND created_at < ? AND status != 'awaiting_payment'
  `).get(tenantId, start, end);

  const byDayMap = new Map();
  for (let t = start; t < end; t += DAY_MS) {
    byDayMap.set(new Date(t + WAT_MS).toISOString().slice(0, 10), { orders: 0, sales: 0 });
  }
  const byDaySalesObj = {};
  const dayRows = await db.prepare(`
    SELECT
      to_char(to_timestamp((created_at + ?::bigint) / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD') as day,
      COUNT(*) as orders,
      COALESCE(SUM(CASE WHEN status IN ('delivered', 'collected') THEN total ELSE 0 END), 0) as sales
    FROM orders
    WHERE tenant_id = ? AND created_at >= ? AND created_at < ? AND status != 'awaiting_payment'
    GROUP BY day
  `).all(WAT_MS, tenantId, start, end);
  for (const row of dayRows) {
    const bucket = byDayMap.get(row.day);
    if (bucket) {
      bucket.orders = Number(row.orders || 0);
      bucket.sales = Number(row.sales || 0);
    }
    if (row.sales > 0) {
      byDaySalesObj[row.day] = Number(row.sales);
    }
  }

  const itemsRanked = (await db.prepare(`
    SELECT oi.name, SUM(oi.qty) as qty, SUM(oi.qty * oi.unit_price) as revenue
    FROM order_items oi
    JOIN orders o ON oi.order_id = o.id
    WHERE o.tenant_id = ? AND o.created_at >= ? AND o.created_at < ? AND o.status IN ('delivered', 'collected')
    GROUP BY oi.name
    ORDER BY qty DESC, revenue DESC
    LIMIT 10
  `).all(tenantId, start, end)).map((row) => ({
    name: row.name,
    qty: Number(row.qty),
    count: Number(row.qty),
    revenue: Number(row.revenue),
  }));

  const payments = { cash: { count: 0, sales: 0 }, transfer: { count: 0, sales: 0 }, card: { count: 0, sales: 0 } };
  const paymentRows = await db.prepare(`
    SELECT payment_method as method, COUNT(*) as count, COALESCE(SUM(total), 0) as sales
    FROM orders
    WHERE tenant_id = ? AND created_at >= ? AND created_at < ? AND status IN ('delivered', 'collected')
    GROUP BY payment_method
  `).all(tenantId, start, end);
  for (const row of paymentRows) {
    const m = payments[row.method] ? row.method : 'cash';
    payments[m].count += Number(row.count || 0);
    payments[m].sales += Number(row.sales || 0);
  }

  const hours = new Array(24).fill(0);
  const hourRows = await db.prepare(`
    SELECT
      CAST(MOD(created_at + ?::bigint, ?::bigint) / 3600000 AS INTEGER) as hour,
      COUNT(*) as count
    FROM orders
    WHERE tenant_id = ? AND created_at >= ? AND created_at < ? AND status != 'awaiting_payment'
    GROUP BY hour
  `).all(WAT_MS, DAY_MS, tenantId, start, end);
  for (const row of hourRows) {
    if (row.hour >= 0 && row.hour < 24) {
      hours[row.hour] = Number(row.count || 0);
    }
  }

  const acceptRow = await db.prepare(`
    SELECT AVG((ev.first_prep - o.created_at) / 1000.0) as avg_sec, COUNT(*) as cnt
    FROM orders o
    JOIN (
      SELECT order_id, MIN(at) as first_prep
      FROM order_events
      WHERE kind = 'status' AND status = 'preparing'
      GROUP BY order_id
    ) ev ON ev.order_id = o.id
    WHERE o.tenant_id = ? AND o.created_at >= ? AND o.created_at < ? AND o.status != 'awaiting_payment' AND ev.first_prep >= o.created_at
  `).get(tenantId, start, end);

  const completed = Number(totalsRow?.completed || 0);
  const sales = Number(totalsRow?.sales || 0);
  const byDay = [...byDayMap.entries()].map(([date, v]) => ({ date, ...v }));
  const busiestHours = hours.map((count, hour) => ({ hour, count }));
  const totals = {
    orders: Number(totalsRow?.orders || 0),
    completed,
    cancelled: Number(totalsRow?.cancelled || 0),
    expired: Number(totalsRow?.expired || 0),
    sales,
    averageOrder: completed ? Math.round(sales / completed) : 0,
    delivery: Number(totalsRow?.delivery || 0),
    pickup: Number(totalsRow?.pickup || 0),
    walkIn: Number(totalsRow?.walk_in || 0),
    averageAcceptSeconds: Number(acceptRow?.cnt || 0) > 0 ? Math.round(acceptRow.avg_sec) : null,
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
      orderCount: completed,
      byDay: byDaySalesObj,
      topItems: itemsRanked,
    },
  });
}


export async function getRiderReconciliation(actor, { tenantId, date }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const riders = await db.prepare('SELECT id, name, phone, active FROM riders WHERE tenant_id = ? ORDER BY name ASC').all(tenantId);
  const targetIso = /^\d{4}-\d\d-\d\d$/.test(String(date || '')) ? String(date) : todayISO();
  const startOfDay = Date.parse(`${targetIso}T00:00:00+01:00`) || Date.parse(`${todayISO()}T00:00:00+01:00`);
  const endOfDay = startOfDay + 86400000;

  const rows = await db.prepare(`
    SELECT d.*, o.id AS "orderId", o.total, o.payment_method, o.payment_status, o.created_at, o.customer_name
    FROM deliveries d
    JOIN orders o ON d.order_id = o.id
    WHERE o.tenant_id = ? AND o.created_at >= ? AND o.created_at < ?
    ORDER BY o.created_at DESC
  `).all(tenantId, startOfDay, endOfDay);

  const reconciliations = await db.prepare(`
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

export async function remitRiderCash(actor, { tenantId, riderId, orderIds, note }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const rider = await db.prepare('SELECT * FROM riders WHERE id = ? AND tenant_id = ?').get(riderId, tenantId);
  if (!rider) return fail('NOT_FOUND', 'Rider not found.');

  const ids = Array.isArray(orderIds) ? orderIds : [];
  if (ids.length === 0) return fail('VALIDATION', 'No orders selected for remittance.');

  const now = Date.now();
  let totalAmount = 0;
  try {
    totalAmount = await withTransaction(async () => {
      let sum = 0;
      const remittedIds = [];
      for (const oid of ids) {
        const o = await db.prepare(`
          SELECT o.total FROM orders o
          JOIN deliveries d ON o.id = d.order_id
          WHERE o.id = ? AND o.tenant_id = ? AND d.rider_id = ?
            AND d.status = 'delivered' AND o.payment_method = 'cash' AND d.cash_remitted = 0
        `).get(oid, tenantId, riderId);

        if (o) {
          sum += o.total;
          remittedIds.push(oid);
          await db.prepare(`
            UPDATE deliveries
            SET cash_remitted = 1, cash_remitted_at = ?, cash_remitted_by = ?
            WHERE order_id = ?
          `).run(now, actor.name, oid);
        }
      }
      if (remittedIds.length === 0) {
        throw new Error('NO_ELIGIBLE_CASH_ORDERS');
      }

      const recId = 'remit_' + randomBytes(4).toString('hex');
      await db.prepare(`
        INSERT INTO rider_reconciliations (id, tenant_id, rider_id, rider_name, amount, order_ids, remitted_at, remitted_by, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(recId, tenantId, rider.id, rider.name, sum, JSON.stringify(remittedIds), now, actor.name, note || null);
      return sum;
    });
  } catch (err) {
    if (err.message === 'NO_ELIGIBLE_CASH_ORDERS') {
      return fail('CONFLICT', 'No eligible delivered cash orders found to remit.');
    }
    throw err;
  }

  realtime.publish(`tenant:${tenantId}`, { event: 'orders.changed', tenantId });
  return ok({ message: `Successfully remitted ₦${totalAmount.toLocaleString()} from ${rider.name}.`, amount: totalAmount });
}

