import { useMemo, useState } from 'react';
import { NavLink, useOutletContext } from 'react-router-dom';
import { Download, FileSpreadsheet } from 'lucide-react';
import { BarChart, RankedBars } from '../../components/Charts';
import { Skeleton } from '../../components/PageLoader';
import { ErrorState } from '../../components/QueryState';
import { useQuery } from '../../api/react';
import { downloadCsv } from '../../utils/csv';
import { addDays, todayISO } from '../../utils/hours';
import { formatNaira } from '../../utils/pricing';

const PRESETS = [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['custom', 'Custom']];
const hourLabel = (h) => `${((h + 11) % 12) + 1}${h >= 12 ? 'p' : 'a'}`;
const compactNaira = (v) => (v >= 1000 ? `₦${+(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `₦${Math.round(v)}`);
const shortDay = (iso) => new Date(`${iso}T12:00:00+01:00`).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
const seconds = (s) => (s === null ? 'n/a' : s < 90 ? `${s}s` : `${Math.round(s / 60)} min`);

export function ReportTabs() {
  const { tenant } = useOutletContext();
  return (
    <nav className="tabs" aria-label="Reports sections">
      <NavLink to={`/staff/${tenant.slug}/reports`} className={({ isActive }) => (isActive ? 'on' : '')} end>Overview</NavLink>
      <NavLink to={`/staff/${tenant.slug}/history`} className={({ isActive }) => (isActive ? 'on' : '')}>Order history</NavLink>
    </nav>
  );
}

export default function ReportsPage() {
  const { tenant } = useOutletContext();
  const today = todayISO();
  const [preset, setPreset] = useState('7');
  const [custom, setCustom] = useState({ from: addDays(today, -13), to: today });

  const range = useMemo(() => {
    if (preset === 'today') return { from: today, to: today };
    if (preset === 'custom') return custom;
    return { from: addDays(today, -(Number(preset) - 1)), to: today };
  }, [preset, custom, today]);

  const query = useQuery('getReport', { tenantId: tenant.id, ...range });
  const r = query.data;

  const days = r?.byDay ?? [];
  const labelEvery = days.length > 45 ? 14 : days.length > 20 ? 5 : days.length > 10 ? 2 : 1;

  const exportDailyCsv = () =>
    downloadCsv(`daily-sales-${range.from}-to-${range.to}.csv`, [
      ['Date', 'Completed Orders', 'Total Sales (NGN)'],
      ...days.map((d) => [d.date, d.orders, d.sales]),
    ]);

  const exportProductMixCsv = () => {
    if (!r?.topItems) return;
    downloadCsv(`product-mix-${range.from}-to-${range.to}.csv`, [
      ['Dish Name', 'Units Sold', 'Total Revenue (NGN)', 'Average Unit Price (NGN)'],
      ...r.topItems.map((item) => [
        item.name,
        item.qty,
        item.revenue,
        item.qty > 0 ? Math.round(item.revenue / item.qty) : 0,
      ]),
    ]);
  };

  return (
    <>
      <div className="row-wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <ReportTabs />
        <div className="row-wrap" style={{ gap: 8 }}>
          <div className="tabs" role="group" aria-label="Date range">
            {PRESETS.map(([k, label]) => <button key={k} className={preset === k ? 'on' : ''} aria-pressed={preset === k} onClick={() => setPreset(k)}>{label}</button>)}
          </div>
          <button className="btn btn-light btn-sm" onClick={exportDailyCsv} disabled={!r} title="Download Daily Sales Summary CSV">
            <Download size={14} /> Daily Sales CSV
          </button>
          <button className="btn btn-light btn-sm" onClick={exportProductMixCsv} disabled={!r || !r.topItems?.length} title="Download Product Mix / Best Sellers CSV">
            <FileSpreadsheet size={14} /> Product Mix CSV
          </button>
        </div>
      </div>

      {preset === 'custom' && (
        <div className="row-wrap">
          <label className="field"><span>From</span><input className="input" type="date" max={custom.to} value={custom.from} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} /></label>
          <label className="field"><span>To</span><input className="input" type="date" min={custom.from} max={today} value={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} /></label>
        </div>
      )}
      {query.error && !r && <ErrorState error={query.error} onRetry={query.refetch} title="We could not build this report" />}

      {query.loading ? (
        <div className="stats" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={84} radius={18} />)}</div>
      ) : r && (
        <>
          <div className="stats">
            <div className="stat"><small>Sales (completed orders)</small><b>{formatNaira(r.totals.sales)}</b></div>
            <div className="stat"><small>Orders</small><b>{r.totals.orders}</b><small>{r.totals.completed} completed</small></div>
            <div className="stat"><small>Average order</small><b>{formatNaira(r.totals.averageOrder)}</b></div>
            <div className="stat"><small>Average time to accept</small><b>{seconds(r.totals.averageAcceptSeconds)}</b></div>
            <div className="stat"><small>Declined or expired</small><b>{r.totals.cancelled + r.totals.expired}</b><small>{r.totals.orders ? `${Math.round(((r.totals.cancelled + r.totals.expired) / r.totals.orders) * 100)}% of orders` : ' '}</small></div>
          </div>

          <section className="card">
            <BarChart
              title="Sales per day"
              unitLabel="Day"
              data={days.map((d) => ({ key: d.date, label: shortDay(d.date), fullLabel: shortDay(d.date), value: d.sales, detail: `${d.orders} order${d.orders === 1 ? '' : 's'}` }))}
              formatValue={formatNaira}
              formatTick={compactNaira}
              labelEvery={labelEvery}
            />
          </section>

          <div className="grid-2">
            <section className="card">
              <RankedBars title="Best sellers" rows={r.topItems.map((t) => ({ label: t.name, value: t.qty, detail: `· ${formatNaira(t.revenue)}` }))} formatValue={(v) => `${v} sold`} />
            </section>
            <section className="card" style={{ display: 'grid', gap: 22, alignContent: 'start' }}>
              <RankedBars
                title="How customers paid (completed sales)"
                rows={[
                  { label: 'Cash', value: r.payments.cash?.sales || 0, detail: `· ${r.payments.cash?.count || 0} orders` },
                  { label: 'Bank transfer', value: r.payments.transfer?.sales || 0, detail: `· ${r.payments.transfer?.count || 0} orders` },
                  { label: 'Card / Online', value: r.payments.card?.sales || 0, detail: `· ${r.payments.card?.count || 0} orders` },
                ].filter((p) => p.value > 0 || p.label === 'Cash')}
                formatValue={formatNaira}
              />
              <RankedBars
                title="Order channels (completed orders)"
                rows={[
                  { label: 'Delivery', value: r.totals.delivery },
                  { label: 'Pickup', value: r.totals.pickup },
                  ...(r.totals.walkIn > 0 ? [{ label: 'Walk-in', value: r.totals.walkIn }] : []),
                ]}
                formatValue={(v) => `${v}`}
              />
            </section>
          </div>

          <section className="card">
            <BarChart
              title="When orders arrive (all orders in the period, by hour)"
              unitLabel="Hour"
              data={r.busiestHours.map((h) => ({ key: h.hour, label: hourLabel(h.hour), fullLabel: `${hourLabel(h.hour)} hour`, value: h.count }))}
              formatValue={(v) => `${v} order${v === 1 ? '' : 's'}`}
              formatTick={(v) => `${Math.round(v)}`}
              labelEvery={3}
              height={160}
            />
          </section>
        </>
      )}
    </>
  );
}
