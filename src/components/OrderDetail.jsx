import { Printer, X } from 'lucide-react';
import Modal from './Modal';
import { formatNaira } from '../utils/pricing';
import { PAYMENT_LABELS, PAYMENT_METHOD_LABELS, STATUS_LABELS, formatTime } from '../utils/orders';

// Full record of one order for staff: customer, items, money and the audit trail. The same panel
// prints as an 80 mm kitchen ticket or customer receipt.
export default function OrderDetail({ order, tenant, onClose }) {
  const created = new Date(order.createdAt).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Modal label={`Order ${order.id}`} onClose={onClose} width={620}>
      <button className="icon-btn close-btn no-print" onClick={onClose} aria-label="Close"><X size={18} /></button>
      <div className="sheet-body print-area">
        <div>
          <h2>{order.id} <span className="chip chip-dark" style={{ verticalAlign: 'middle' }}>{STATUS_LABELS[order.status]}</span></h2>
          <p className="tiny" style={{ marginTop: 4 }}>{tenant.name} · {created} · {order.orderType === 'delivery' ? 'Delivery' : order.orderType === 'walk_in' ? 'Walk-in' : 'Pickup'}</p>
        </div>

        <div style={{ display: 'grid', gap: 4, fontSize: '0.9rem' }}>
          <b>{order.customer.name}</b>
          <span>{order.customer.phone}</span>
          {order.orderType === 'delivery' && <span>{order.address}{order.zone ? ` · ${order.zone.name}` : ''}{order.landmark ? ` (${order.landmark})` : ''}</span>}
        </div>

        <div className="order-lines">
          {order.items.map((l, i) => (
            <div key={i}>
              <div className="row"><span><b>{l.qty}×</b> {l.name}</span><b>{formatNaira(l.unitPrice * l.qty)}</b></div>
              {l.modifiers.length > 0 && <div className="tiny">{l.modifiers.join(' · ')}</div>}
              {l.note && <div className="tiny">Note: {l.note}</div>}
            </div>
          ))}
        </div>

        <div className="totals">
          <div><span>Subtotal</span><span>{formatNaira(order.subtotal)}</span></div>
          <div><span>VAT</span><span>{formatNaira(order.vat)}</span></div>
          <div><span>Delivery</span><span>{order.deliveryFee ? formatNaira(order.deliveryFee) : 'Free'}</span></div>
          <div className="grand"><span>Total</span><span>{formatNaira(order.total)}</span></div>
          <div><span>Payment</span><span>{PAYMENT_METHOD_LABELS[order.payment.method]} · {PAYMENT_LABELS[order.payment.status]}</span></div>
          {order.payment?.note && <div><span>Transfer note</span><b>{order.payment.note}</b></div>}
          {order.payment?.proofUrl && (
            <div className="no-print" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 6 }}>
              <span>Payment receipt</span>
              <a href={order.payment.proofUrl} target="_blank" rel="noreferrer" className="btn btn-outline btn-xs">
                Open receipt image
              </a>
            </div>
          )}
        </div>

        <div className="no-print">
          <b style={{ fontSize: '0.9rem' }}>History</b>
          <ol className="history">
            {order.history.map((h, i) => (
              <li key={i}><span className="tiny">{formatTime(h.at)}</span><span>{h.note}</span><span className="tiny">{h.by}</span></li>
            ))}
          </ol>
        </div>
      </div>
      <div className="sheet-foot no-print">
        <span style={{ flex: 1 }} />
        <button className="btn btn-light" onClick={onClose}>Close</button>
        <button className="btn btn-primary" onClick={() => window.print()}><Printer size={15} /> Print ticket</button>
      </div>
    </Modal>
  );
}
