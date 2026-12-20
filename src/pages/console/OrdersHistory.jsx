import { useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Download } from 'lucide-react';
import { ReportTabs } from './ReportsPage';
import OrderDetail from '../../components/OrderDetail';
import { Skeleton } from '../../components/PageLoader';
import { ErrorState } from '../../components/QueryState';
import { downloadCsv } from '../../utils/csv';
import { addDays, todayISO } from '../../utils/hours';
import { formatNaira } from '../../utils/pricing';
import { PAYMENT_LABELS, PAYMENT_METHOD_LABELS, STATUS_LABELS } from '../../utils/orders';

const PAGE_SIZE = 20;
const dayOf = (ts) => new Date(ts + 3600000).toISOString().slice(0, 10);
const stamp = (ts) => new Date(ts).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });

export default function OrdersHistory() {
  const { tenant, orders, ordersLoading, ordersError, refetchOrders } = useOutletContext();
  const today = todayISO();
  const [filters, setFilters] = useState({ q: '', status: 'all', payment: 'all', from: addDays(today, -29), to: today });
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState(null);

  const set = (k) => (e) => {
    setFilters((f) => ({ ...f, [k]: e.target.value }));
    setPage(0);
  };

  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    return orders.filter((o) => {
      const d = dayOf(o.createdAt);
      return (!filters.from || d >= filters.from) && (!filters.to || d <= filters.to)
        && (filters.status === 'all' || o.status === filters.status)
        && (filters.payment === 'all' || o.payment.method === filters.payment)
        && (!q || o.id.toLowerCase().includes(q) || o.customer.name.toLowerCase().includes(q) || o.customer.phone.includes(q));
    });
  }, [orders, filters]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const shown = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const detailOrder = detail && orders.find((o) => o.id === detail);

  const exportCsv = () =>
    downloadCsv(`orders-${filters.from}-to-${filters.to}.csv`, [
      [
        'Order ID', 'Placed At (WAT)', 'Customer Name', 'Phone', 'Order Type',
        'Delivery Area', 'Delivery Address', 'Landmark', 'Status', 'Payment Method',
        'Payment Status', 'Payment Sender / Note', 'Items Summary', 'Subtotal (NGN)',
        'VAT (NGN)', 'Delivery Fee (NGN)', 'Total (NGN)', 'Customer Notes'
      ],
      ...filtered.map((o) => [
        o.id,
        stamp(o.createdAt),
        o.customer.name,
        o.customer.phone,
        o.orderType,
        o.zone?.name ?? '',
        o.address || '',
        o.landmark || '',
        STATUS_LABELS[o.status] || o.status,
        PAYMENT_METHOD_LABELS[o.payment.method] || o.payment.method,
        PAYMENT_LABELS[o.payment.status] || o.payment.status,
        o.payment.note || '',
        o.items.map((l) => `${l.qty}x ${l.name}${l.modifiers?.length ? ` (${l.modifiers.join(', ')})` : ''}`).join('; '),
        o.subtotal,
        o.vat,
        o.deliveryFee,
        o.total,
        o.note || '',
      ]),
    ]);

  return (
    <>
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <ReportTabs />
        <button className="btn btn-light btn-sm" onClick={exportCsv} disabled={filtered.length === 0}>
          <Download size={14} /> Export {filtered.length} orders to CSV
        </button>
      </div>

      <section className="card" style={{ display: 'grid', gap: 14 }}>
        <div className="row-wrap" style={{ alignItems: 'end' }}>
          <label className="field" style={{ flex: '1 1 200px' }}>
            <span>Search</span>
            <input className="input" type="search" placeholder="Order, name or phone" value={filters.q} onChange={set('q')} />
          </label>
          <label className="field">
            <span>Status</span>
            <select className="select" value={filters.status} onChange={set('status')}>
              <option value="all">All Statuses</option>
              {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Payment</span>
            <select className="select" value={filters.payment} onChange={set('payment')}>
              <option value="all">All Methods</option>
              <option value="cash">Cash</option>
              <option value="transfer">Bank transfer</option>
              <option value="card">Card / Online</option>
            </select>
          </label>
          <label className="field">
            <span>From</span>
            <input className="input" type="date" max={filters.to} value={filters.from} onChange={set('from')} />
          </label>
          <label className="field">
            <span>To</span>
            <input className="input" type="date" min={filters.from} max={today} value={filters.to} onChange={set('to')} />
          </label>
        </div>

        {ordersLoading ? (
          <div style={{ display: 'grid', gap: 8 }} aria-busy="true">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={44} radius={12} />)}</div>
        ) : ordersError && orders.length === 0 ? (
          <ErrorState error={ordersError} onRetry={refetchOrders} />
        ) : filtered.length === 0 ? (
          <div className="empty"><b>No orders match these filters.</b><span>Try a wider date range.</span></div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Placed</th>
                  <th>Customer</th>
                  <th>Status</th>
                  <th>Payment</th>
                  <th style={{ textAlign: 'right' }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((o) => (
                  <tr key={o.id}>
                    <td><button className="link-btn" onClick={() => setDetail(o.id)}>{o.id}</button></td>
                    <td className="tiny">{stamp(o.createdAt)}</td>
                    <td>{o.customer.name}<div className="tiny">{o.orderType === 'delivery' ? 'Delivery' : o.orderType === 'walk_in' ? 'Walk-in' : 'Pickup'}</div></td>
                    <td>
                      <span className={`chip ${['cancelled', 'expired'].includes(o.status) ? 'chip-bad' : ['delivered', 'collected'].includes(o.status) ? 'chip-ok' : 'chip-brand'}`}>
                        {STATUS_LABELS[o.status]}
                      </span>
                    </td>
                    <td className="tiny">{PAYMENT_METHOD_LABELS[o.payment.method] || o.payment.method} · {PAYMENT_LABELS[o.payment.status]}</td>
                    <td style={{ textAlign: 'right' }}><b>{formatNaira(o.total)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {filtered.length > PAGE_SIZE && (
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span className="tiny">Page {page + 1} of {pages}</span>
            <span className="row-wrap">
              <button className="btn btn-light btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
              <button className="btn btn-light btn-sm" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</button>
            </span>
          </div>
        )}
      </section>

      {detailOrder && <OrderDetail order={detailOrder} tenant={tenant} onClose={() => setDetail(null)} />}
    </>
  );
}
