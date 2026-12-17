// Order lifecycle rules (docs/SPEC.md sections 3 and 4). Pure functions: the backend
// must enforce the same table; the UI only uses it to decide which buttons to show.

export const STATUS_LABELS = {
  awaiting_payment: 'Awaiting payment',
  placed: 'New order',
  preparing: 'Preparing',
  ready: 'Ready',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  collected: 'Collected',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

export const CLOSED_STATUSES = ['delivered', 'collected', 'cancelled', 'expired'];
export const isClosed = (order) => CLOSED_STATUSES.includes(order.status);

// Statuses a customer sees as progress steps.
export function statusFlow(orderType) {
  return orderType === 'pickup'
    ? ['placed', 'preparing', 'ready', 'collected']
    : ['placed', 'preparing', 'ready', 'out_for_delivery', 'delivered'];
}

const STAFF = ['owner', 'manager', 'kitchen', 'platform_admin', 'super_admin'];
const MANAGERS = ['owner', 'manager', 'platform_admin', 'super_admin'];

// action -> allowed source statuses, target status, who may do it, optional order type
export const ACTIONS = {
  accept: { from: ['placed'], to: 'preparing', roles: STAFF, note: 'Restaurant accepted the order' },
  ready: { from: ['preparing'], to: 'ready', roles: STAFF, note: 'Order is ready' },
  quick_pack: { from: ['placed'], to: 'ready', roles: STAFF, note: 'Dishes already prepared; packed & ready' },
  dispatch: { from: ['ready'], to: 'out_for_delivery', roles: MANAGERS, orderType: 'delivery' },
  collect: { from: ['ready'], to: 'collected', roles: STAFF, orderType: 'pickup', note: 'Handed over to customer' },
  deliver: { from: ['out_for_delivery'], to: 'delivered', roles: [...MANAGERS, 'rider'], orderType: 'delivery', note: 'Delivered to customer' },
  cancel: { from: ['placed', 'preparing', 'ready', 'out_for_delivery'], to: 'cancelled', roles: MANAGERS },
  decline: { from: ['placed'], to: 'cancelled', roles: STAFF },
  cancel_by_customer: { from: ['awaiting_payment', 'placed'], to: 'cancelled', roles: ['customer'], note: 'Cancelled by customer' },
  expire: { from: ['placed'], to: 'expired', roles: ['system'], note: 'Not accepted in time' },
};

export function checkAction(role, action, order) {
  const rule = ACTIONS[action];
  if (!rule) return { ok: false, error: 'Unknown action.' };
  if (!rule.roles.includes(role)) return { ok: false, error: 'You are not allowed to do that.' };
  if (!rule.from.includes(order.status)) return { ok: false, error: `Order is already ${STATUS_LABELS[order.status].toLowerCase()}.` };
  if (rule.orderType && rule.orderType !== order.orderType) return { ok: false, error: 'Not valid for this order type.' };
  return { ok: true, rule };
}

// The one obvious next step for staff, or null when closed.
export function primaryAction(order) {
  switch (order.status) {
    case 'placed': return 'accept';
    case 'preparing': return 'ready';
    case 'ready': return order.orderType === 'pickup' ? 'collect' : 'dispatch';
    case 'out_for_delivery': return 'deliver';
    default: return null;
  }
}

export const ACTION_LABELS = {
  accept: 'Accept & start cooking',
  ready: 'Mark ready',
  quick_pack: '⚡ Pack Now',
  dispatch: 'Dispatch',
  collect: 'Mark collected',
  deliver: 'Mark delivered',
};

export const DECLINE_REASONS = ['Out of stock', 'Too busy right now', 'Outside delivery area', 'Could not reach customer', 'Other'];

export const PAYMENT_LABELS = {
  unpaid: 'Unpaid',
  awaiting_confirmation: 'Confirm transfer',
  paid: 'Paid',
  failed: 'Failed',
  refunded: 'Refunded',
};

export const PAYMENT_METHOD_LABELS = { cash: 'Cash', transfer: 'Bank transfer', card: 'Card' };

export const formatTime = (ts) =>
  new Date(ts).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' });

export const timeAgo = (ts) => {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
};
