import { authorize, fail, ok } from './util';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;
const REPORT_ROLES = ['owner', 'manager', 'platform_admin'];
const DONE = ['delivered', 'collected'];

// `from` and `to` are 'YYYY-MM-DD' in Nigerian time, inclusive. Sales count completed orders only.
export function getReport(db, actor, { tenantId, from, to }) {
  const denied = authorize(actor, tenantId, REPORT_ROLES);
  if (denied) return [db, denied];
  if (!/^\d{4}-\d\d-\d\d$/.test(from ?? '') || !/^\d{4}-\d\d-\d\d$/.test(to ?? '')) return [db, fail('VALIDATION', 'Choose a start and end date.')];
  const start = Date.parse(`${from}T00:00:00+01:00`);
  const end = Date.parse(`${to}T00:00:00+01:00`) + DAY_MS;
  if (!(end > start)) return [db, fail('VALIDATION', 'The end date must be on or after the start date.')];
  if ((end - start) / DAY_MS > MAX_RANGE_DAYS) return [db, fail('VALIDATION', 'Choose a range of one year or less.')];

  const orders = db.orders.filter((o) => o.tenantId === tenantId && o.createdAt >= start && o.createdAt < end);
  const done = orders.filter((o) => DONE.includes(o.status));

  const byDay = new Map();
  for (let t = start; t < end; t += DAY_MS) byDay.set(new Date(t + 3600000).toISOString().slice(0, 10), { orders: 0, sales: 0 });
  for (const o of orders) {
    const bucket = byDay.get(new Date(o.createdAt + 3600000).toISOString().slice(0, 10));
    if (!bucket) continue;
    bucket.orders += 1;
    if (DONE.includes(o.status)) bucket.sales += o.total;
  }

  const items = new Map();
  for (const o of done) {
    for (const l of o.items) {
      const row = items.get(l.name) ?? { name: l.name, qty: 0, revenue: 0 };
      row.qty += l.qty;
      row.revenue += l.qty * l.unitPrice;
      items.set(l.name, row);
    }
  }

  const payments = { cash: { count: 0, sales: 0 }, transfer: { count: 0, sales: 0 }, card: { count: 0, sales: 0 } };
  for (const o of done) {
    const m = payments[o.payment.method] ? o.payment.method : 'cash';
    payments[m].count += 1;
    payments[m].sales += o.total;
  }

  const hours = new Array(24).fill(0);
  for (const o of orders) hours[Math.floor(((o.createdAt + 3600000) % DAY_MS) / 3600000)] += 1;

  const accepted = orders
    .map((o) => {
      const e = o.history.find((h) => h.kind === 'status' && h.status === 'preparing');
      return e ? (e.at - o.createdAt) / 1000 : null;
    })
    .filter((v) => v !== null);

  const sales = done.reduce((s, o) => s + o.total, 0);
  return [db, ok({
    range: { from, to },
    totals: {
      orders: orders.length,
      completed: done.length,
      cancelled: orders.filter((o) => o.status === 'cancelled').length,
      expired: orders.filter((o) => o.status === 'expired').length,
      sales,
      averageOrder: done.length ? Math.round(sales / done.length) : 0,
      delivery: done.filter((o) => o.orderType === 'delivery').length,
      pickup: done.filter((o) => o.orderType === 'pickup').length,
      averageAcceptSeconds: accepted.length ? Math.round(accepted.reduce((a, b) => a + b, 0) / accepted.length) : null,
    },
    byDay: [...byDay.entries()].map(([date, v]) => ({ date, ...v })),
    topItems: [...items.values()].sort((a, b) => b.qty - a.qty).slice(0, 10),
    payments,
    busiestHours: hours.map((count, hour) => ({ hour, count })),
  })];
}
