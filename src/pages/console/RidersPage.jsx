import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Bike, CheckCircle2, ChevronDown, ChevronRight,
  Plus, RefreshCw, Wallet
} from 'lucide-react';
import { useMutation, useQuery } from '../../api/react';
import { formatNaira, PHONE_PATTERN } from '../../utils/pricing';
import { todayISO } from '../../utils/hours';
import { useFeedback } from '../../components/feedback';
import { Skeleton } from '../../components/PageLoader';

export default function RidersPage() {
  const { tenant } = useOutletContext();
  const { toast, confirm } = useFeedback();

  const [tab, setTab] = useState('reconcile'); // 'reconcile' | 'roster'
  const [selectedDate, setSelectedDate] = useState(() => todayISO());
  const [expandedRider, setExpandedRider] = useState(null);
  const [selectedOrders, setSelectedOrders] = useState({}); // { [riderId]: [orderId, ...] }
  const [remitNote, setRemitNote] = useState('');

  const [addRider, { pending: addingRider }] = useMutation('addRider', { silent: true });
  const [setActive] = useMutation('setRiderActive');
  const [remitCash, { pending: remitting }] = useMutation('remitRiderCash');

  const [form, setForm] = useState({ name: '', phone: '' });
  const [errors, setErrors] = useState({});

  const reconQuery = useQuery('getRiderReconciliation', {
    tenantId: tenant.id,
    date: selectedDate,
  });

  const reconData = reconQuery.data ?? { riders: [], history: [] };
  const riderSummaries = reconData.riders ?? [];
  const history = reconData.history ?? [];

  const totalCollected = riderSummaries.reduce((s, r) => s + r.cashCollected, 0);
  const totalRemitted = riderSummaries.reduce((s, r) => s + r.cashRemitted, 0);
  const totalPending = totalCollected - totalRemitted;

  const submitRider = async (e) => {
    e.preventDefault();
    setErrors({});
    if (form.name.trim().length < 2) {
      setErrors({ name: 'Enter the rider’s full name.' });
      return;
    }
    if (!PHONE_PATTERN.test(form.phone.trim())) {
      setErrors({ phone: 'Enter a valid 11-digit Nigerian phone number (e.g. 08031234567) or +2348031234567.' });
      return;
    }

    const result = await addRider({ tenantId: tenant.id, ...form });
    if (result.ok) {
      setForm({ name: '', phone: '' });
      toast.success('Rider added successfully.');
      reconQuery.refetch();
    } else {
      setErrors({ [result.field ?? 'form']: result.error });
    }
  };

  const handleToggleSelect = (riderId, orderId) => {
    setSelectedOrders((prev) => {
      const current = prev[riderId] || [];
      const next = current.includes(orderId)
        ? current.filter((id) => id !== orderId)
        : [...current, orderId];
      return { ...prev, [riderId]: next };
    });
  };

  const handleSelectAllPending = (riderId, pendingOrders) => {
    setSelectedOrders((prev) => {
      const current = prev[riderId] || [];
      const pendingIds = pendingOrders.map((o) => o.orderId);
      const allSelected = pendingIds.every((id) => current.includes(id));
      return { ...prev, [riderId]: allSelected ? [] : pendingIds };
    });
  };

  const handleRemit = async (riderId, riderName) => {
    const ids = selectedOrders[riderId] || [];
    if (ids.length === 0) {
      toast.error('Select at least one delivery order to remit.');
      return;
    }

    const riderSummary = riderSummaries.find((r) => r.rider.id === riderId);
    const amountToRemit = riderSummary?.deliveries
      .filter((d) => ids.includes(d.orderId))
      .reduce((s, d) => s + d.total, 0) || 0;

    const ok = await confirm({
      title: `Confirm ₦${amountToRemit.toLocaleString()} Remittance?`,
      body: `Confirm that ${riderName} has physically handed over ₦${amountToRemit.toLocaleString()} in cash for ${ids.length} delivery order(s).`,
      confirmLabel: 'Confirm Cash Received',
      cancelLabel: 'Cancel',
    });

    if (!ok) return;

    const result = await remitCash({
      tenantId: tenant.id,
      riderId,
      orderIds: ids,
      note: remitNote.trim() || undefined,
    });

    if (result.ok) {
      toast.success(result.message || 'Cash remitted successfully.');
      setSelectedOrders((prev) => ({ ...prev, [riderId]: [] }));
      setRemitNote('');
      reconQuery.refetch();
    } else {
      toast.error(result.error || 'Failed to record remittance.');
    }
  };

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      {/* Top Header & Tab Switcher */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: '1.4rem', fontWeight: 800, margin: 0 }}>Dispatch & Rider Fleet</h1>
          <p className="muted" style={{ margin: '4px 0 0 0', fontSize: '0.9rem' }}>
            Manage delivery staff and daily cash on delivery (COD) settlements.
          </p>
        </div>

        <div className="segmented" role="group" aria-label="Rider view mode">
          <button
            type="button"
            className={tab === 'reconcile' ? 'on' : ''}
            onClick={() => setTab('reconcile')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Wallet size={15} /> Cash Reconciliation
          </button>
          <button
            type="button"
            className={tab === 'roster' ? 'on' : ''}
            onClick={() => setTab('roster')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Bike size={15} /> Rider Roster ({tenant.riders.length})
          </button>
        </div>
      </div>

      {tab === 'reconcile' ? (
        <>
          {/* Daily Reconciliation Controls & Summary */}
          <section className="card" style={{ display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <label htmlFor="rider-shift-date" style={{ fontSize: '0.88rem', fontWeight: 700 }}>Select Shift Date:</label>
                <input
                  id="rider-shift-date"
                  type="date"
                  className="input"
                  style={{ width: 'auto', padding: '6px 10px', fontSize: '0.9rem' }}
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                />
              </div>

              <button
                className="btn btn-outline btn-sm"
                onClick={() => reconQuery.refetch()}
                disabled={reconQuery.loading}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <RefreshCw size={13} className={reconQuery.loading ? 'spin' : ''} /> Refresh
              </button>
            </div>

            {/* Shift Metric Counters */}
            <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              <div className="stat">
                <small>Total Cash Collected</small>
                <b style={{ color: '#15803d' }}>{formatNaira(totalCollected)}</b>
                <span className="tiny">{riderSummaries.reduce((s, r) => s + r.cashDeliveriesCount, 0)} cash drop(s)</span>
              </div>
              <div className="stat">
                <small>Remitted to Cashier</small>
                <b style={{ color: '#2563eb' }}>{formatNaira(totalRemitted)}</b>
                <span className="tiny">Settled in register</span>
              </div>
              <div className="stat">
                <small>Pending with Riders</small>
                <b style={{ color: totalPending > 0 ? '#c2410c' : '#15803d' }}>{formatNaira(totalPending)}</b>
                <span className="tiny">{totalPending > 0 ? 'Awaiting remittance' : 'All balanced'}</span>
              </div>
            </div>
          </section>

          {/* Per-Rider Shift Accordion */}
          <section className="card" style={{ display: 'grid', gap: 14 }}>
            <div className="section-head">
              <h2>Rider Shifts ({riderSummaries.length})</h2>
              <span className="tiny">Click a rider to view deliveries & settle cash</span>
            </div>

            {reconQuery.loading ? (
              <div style={{ display: 'grid', gap: 10 }}>
                <Skeleton height={60} radius={12} />
                <Skeleton height={60} radius={12} />
              </div>
            ) : riderSummaries.length === 0 ? (
              <div className="empty" style={{ padding: '30px 20px', textAlign: 'center' }}>
                <Bike size={36} className="muted" style={{ opacity: 0.5, marginBottom: 8 }} />
                <p className="muted">No riders active on this date.</p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 12 }}>
                {riderSummaries.map(({ rider, totalDeliveries, cashCollected, cashPending, deliveries }) => {
                  const isExpanded = expandedRider === rider.id;
                  const selectedForRider = selectedOrders[rider.id] || [];
                  const pendingCashDeliveries = deliveries.filter((d) => d.paymentMethod === 'cash' && !d.cashRemitted && d.deliveryStatus === 'delivered');

                  return (
                    <div
                      key={rider.id}
                      style={{
                        border: '1px solid var(--border, #e5e7eb)',
                        borderRadius: 12,
                        backgroundColor: 'var(--surface, #fff)',
                        overflow: 'hidden',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
                      }}
                    >
                      {/* Rider Header Bar */}
                      <div
                        onClick={() => setExpandedRider(isExpanded ? null : rider.id)}
                        style={{
                          padding: '14px 18px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          cursor: 'pointer',
                          backgroundColor: isExpanded ? 'rgba(0,0,0,0.02)' : 'transparent',
                          flexWrap: 'wrap',
                          gap: 10
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <b style={{ fontSize: '1rem' }}>{rider.name}</b>
                              <span className={`chip ${rider.active ? 'chip-ok' : 'chip-warn'}`} style={{ fontSize: '0.72rem' }}>
                                {rider.active ? 'On duty' : 'Off duty'}
                              </span>
                            </div>
                            <span className="tiny muted">{rider.phone} · {totalDeliveries} delivery trip{totalDeliveries === 1 ? '' : 's'}</span>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                          <div style={{ textAlign: 'right' }}>
                            <small className="muted" style={{ display: 'block', fontSize: '0.75rem' }}>Cash Collected</small>
                            <b style={{ fontSize: '0.95rem' }}>{formatNaira(cashCollected)}</b>
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <small className="muted" style={{ display: 'block', fontSize: '0.75rem' }}>Pending Remittance</small>
                            <b style={{ fontSize: '0.95rem', color: cashPending > 0 ? '#c2410c' : '#15803d' }}>
                              {formatNaira(cashPending)}
                            </b>
                          </div>
                          <button
                            type="button"
                            className={`btn btn-sm ${rider.active ? 'btn-outline' : 'btn-light'}`}
                            onClick={async (e) => {
                              e.stopPropagation();
                              const res = await setActive({ tenantId: tenant.id, riderId: rider.id, active: !rider.active });
                              if (res?.ok) reconQuery.refetch();
                            }}
                          >
                            {rider.active ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </div>

                      {/* Expanded Orders & Remittance Table */}
                      {isExpanded && (
                        <div style={{ padding: '0 18px 18px 18px', borderTop: '1px solid var(--border, #e5e7eb)', marginTop: 8 }}>
                          {deliveries.length === 0 ? (
                            <p className="tiny muted" style={{ marginTop: 12 }}>No trips recorded for {rider.name} on this date.</p>
                          ) : (
                            <>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                                <span style={{ fontSize: '0.85rem', fontWeight: 700 }}>Orders Dispatched to {rider.name}:</span>
                                {pendingCashDeliveries.length > 0 && (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() => handleSelectAllPending(rider.id, pendingCashDeliveries)}
                                  >
                                    {pendingCashDeliveries.every((d) => selectedForRider.includes(d.orderId)) ? 'Deselect All' : 'Select All Pending'}
                                  </button>
                                )}
                              </div>

                              <div style={{ overflowX: 'auto' }}>
                                <table className="table" style={{ fontSize: '0.85rem' }}>
                                  <thead>
                                    <tr>
                                      <th style={{ width: 40 }}></th>
                                      <th>Order ID</th>
                                      <th>Customer</th>
                                      <th>Method</th>
                                      <th>Amount</th>
                                      <th>Trip Status</th>
                                      <th>Cash Status</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {deliveries.map((d) => {
                                      const isCash = d.paymentMethod === 'cash';
                                      const isPending = isCash && !d.cashRemitted && d.deliveryStatus === 'delivered';
                                      const isChecked = selectedForRider.includes(d.orderId);

                                      return (
                                        <tr key={d.orderId} style={{ opacity: d.cashRemitted ? 0.7 : 1 }}>
                                          <td>
                                            {isPending && (
                                              <input
                                                type="checkbox"
                                                checked={isChecked}
                                                onChange={() => handleToggleSelect(rider.id, d.orderId)}
                                                style={{ cursor: 'pointer', width: 16, height: 16 }}
                                              />
                                            )}
                                          </td>
                                          <td><b>{d.orderId}</b></td>
                                          <td>{d.customerName}</td>
                                          <td><span className="tiny" style={{ textTransform: 'capitalize' }}>{d.paymentMethod}</span></td>
                                          <td><b>{formatNaira(d.total)}</b></td>
                                          <td>
                                            <span className={`chip ${d.deliveryStatus === 'delivered' ? 'chip-ok' : 'chip-warn'}`} style={{ fontSize: '0.72rem' }}>
                                              {d.deliveryStatus}
                                            </span>
                                          </td>
                                          <td>
                                            {!isCash ? (
                                              <span className="tiny muted">Prepaid / Transfer</span>
                                            ) : d.cashRemitted ? (
                                              <span className="chip chip-ok" style={{ fontSize: '0.72rem' }}>Remitted ✓</span>
                                            ) : d.deliveryStatus === 'delivered' ? (
                                              <span className="chip chip-bad" style={{ fontSize: '0.72rem' }}>Cash with Rider</span>
                                            ) : (
                                              <span className="tiny muted">In transit</span>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>

                              {/* Remittance Action Box */}
                              {pendingCashDeliveries.length > 0 && (
                                <div style={{
                                  backgroundColor: 'rgba(0,0,0,0.02)',
                                  border: '1px solid var(--border, #e5e7eb)',
                                  borderRadius: 10,
                                  padding: 14,
                                  marginTop: 14,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  flexWrap: 'wrap',
                                  gap: 12
                                }}>
                                  <div>
                                    <b>{selectedForRider.length} order(s) selected for remittance</b>
                                    <span className="tiny muted" style={{ display: 'block' }}>
                                      Confirm that the rider has handed over the collected paper naira cash.
                                    </span>
                                  </div>

                                  <button
                                    className="btn btn-primary btn-sm"
                                    disabled={remitting || selectedForRider.length === 0}
                                    onClick={() => handleRemit(rider.id, rider.name)}
                                  >
                                    <CheckCircle2 size={15} style={{ verticalAlign: -2, marginRight: 4 }} />
                                    {remitting ? 'Confirming…' : `Confirm Remittance (${formatNaira(
                                      deliveries.filter((d) => selectedForRider.includes(d.orderId)).reduce((s, d) => s + d.total, 0)
                                    )})`}
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Audit History of Cash Remittances */}
          {history.length > 0 && (
            <section className="card">
              <div className="section-head">
                <h2>Remittance Audit Trail</h2>
                <span className="tiny">{history.length} settled transfer(s)</span>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Rider</th>
                      <th>Amount Remitted</th>
                      <th>Orders Count</th>
                      <th>Cashier / Verified By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((rec) => (
                      <tr key={rec.id}>
                        <td className="tiny">{new Date(rec.remitted_at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })}</td>
                        <td><b>{rec.rider_name}</b></td>
                        <td style={{ color: '#16a34a', fontWeight: 700 }}>{formatNaira(rec.amount)}</td>
                        <td>{rec.orderIds?.length || 0} order(s)</td>
                        <td className="tiny">{rec.remitted_by}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      ) : (
        /* Tab 2: Rider Roster Management */
        <>
          <section className="card">
            <div className="section-head">
              <h2>Active Fleet Roster</h2>
              <span className="tiny">{tenant.riders.filter((r) => r.active).length} on duty</span>
            </div>
            {tenant.riders.length === 0 ? (
              <p className="muted">No riders added yet. Register your delivery riders below.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="table table-stack">
                  <thead>
                    <tr>
                      <th>Rider Name</th>
                      <th>Phone Number (WhatsApp)</th>
                      <th>Duty Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tenant.riders.map((r) => (
                      <tr key={r.id}>
                        <td><b>{r.name}</b></td>
                        <td data-label="Phone">{r.phone}</td>
                        <td data-label="Status">
                          <span className={`chip ${r.active ? 'chip-ok' : 'chip-warn'}`} style={{ fontSize: '0.78rem' }}>
                            {r.active ? 'On duty' : 'Off duty'}
                          </span>
                        </td>
                        <td data-label="Actions">
                          <button
                            className={`btn btn-sm ${r.active ? 'btn-outline' : 'btn-light'}`}
                            onClick={() => setActive({ tenantId: tenant.id, riderId: r.id, active: !r.active })}
                          >
                            {r.active ? 'Mark Off Duty' : 'Put On Duty'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="tiny" style={{ marginTop: 14 }}>
              When an order is ready, select any active rider from the kitchen board. The rider receives an instant WhatsApp link showing customer GPS address, one-tap calling, and delivery status without downloading any app.
            </p>
          </section>

          <form className="card" onSubmit={submitRider} style={{ display: 'grid', gap: 14, maxWidth: 480 }} noValidate>
            <h2 style={{ fontSize: '1.15rem' }}>Register New Rider</h2>
            <label className="field">
              <span>Full Name</span>
              <input
                className="input"
                placeholder="e.g. Musa Ibrahim"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                aria-invalid={!!errors.name}
              />
              {errors.name && <span className="error-text">{errors.name}</span>}
            </label>
            <label className="field">
              <span>Phone Number (WhatsApp Enabled)</span>
              <input
                className="input"
                type="tel"
                maxLength={15}
                placeholder="08012345678"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                aria-invalid={!!errors.phone}
              />
              {errors.phone && <span className="error-text">{errors.phone}</span>}
            </label>
            {errors.form && <p className="error-text" role="alert">{errors.form}</p>}
            <button className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={addingRider}>
              <Plus size={16} style={{ verticalAlign: -2, marginRight: 4 }} />
              {addingRider ? 'Adding…' : 'Add Rider to Fleet'}
            </button>
          </form>
        </>
      )}
    </div>
  );
}
