import { useId, useState } from 'react';

// Minimal, dependency-free charts. One series, one hue (the restaurant's brand colour), thin bars
// with a rounded data end, recessive gridlines, a tooltip on hover or keyboard focus, and a table
// view for anyone who prefers numbers. Never two y-axes.

const niceMax = (max) => {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  const n = max / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
};

export function BarChart({ title, data, formatValue, formatTick = formatValue, height = 200, labelEvery = 1, unitLabel }) {
  const id = useId();
  const [active, setActive] = useState(null);
  const [asTable, setAsTable] = useState(false);
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const total = data.reduce((s, d) => s + d.value, 0);

  return (
    <figure className="chart" aria-labelledby={`${id}-t`}>
      <div className="row">
        <figcaption id={`${id}-t`} className="chart-title">{title}</figcaption>
        <button type="button" className="link-btn tiny" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>{asTable ? 'View chart' : 'View as table'}</button>
      </div>

      {asTable ? (
        <div style={{ overflowX: 'auto', maxHeight: height + 40 }}>
          <table className="table"><thead><tr><th>{unitLabel ?? 'Item'}</th><th>Value</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.key ?? d.label}><td>{d.fullLabel ?? d.label}</td><td>{formatValue(d.value)}</td></tr>)}</tbody></table>
        </div>
      ) : total === 0 ? (
        <p className="tiny" style={{ padding: '30px 0', textAlign: 'center' }}>No data for this period.</p>
      ) : (
        <div className="chart-plot" style={{ height }} onMouseLeave={() => setActive(null)}>
          {[1, 0.5, 0].map((f) => (
            <div key={f} className="chart-grid" style={{ bottom: `${f * 100}%` }}>
              <span>{formatTick(max * f)}</span>
            </div>
          ))}
          <div className="chart-bars" role="group" aria-label={title}>
            {data.map((d, i) => (
              <button
                key={d.key ?? d.label}
                type="button"
                className={`chart-col${active === i ? ' on' : ''}`}
                aria-label={`${d.fullLabel ?? d.label}: ${formatValue(d.value)}`}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              >
                <span className="chart-bar" style={{ height: `${(d.value / max) * 100}%` }} />
                {i % labelEvery === 0 && <span className="chart-x" aria-hidden="true">{d.label}</span>}
              </button>
            ))}
          </div>
          {active !== null && (
            <div className="chart-tip" role="status" style={{ left: `${((active + 0.5) / data.length) * 100}%` }}>
              <b>{data[active].fullLabel ?? data[active].label}</b>
              <span>{formatValue(data[active].value)}{data[active].detail ? ` · ${data[active].detail}` : ''}</span>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}

// Ranked list with the value written at the end of each bar (few rows, so direct labels beat a legend).
export function RankedBars({ title, rows, formatValue }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure className="chart">
      <figcaption className="chart-title">{title}</figcaption>
      {rows.length === 0 ? <p className="tiny" style={{ padding: '20px 0' }}>No data for this period.</p> : (
        <ol className="ranked">
          {rows.map((r) => (
            <li key={r.label}>
              <span className="ranked-label">{r.label}</span>
              <span className="ranked-track"><span className="ranked-fill" style={{ width: `${(r.value / max) * 100}%` }} /></span>
              <span className="ranked-value">{formatValue(r.value)}{r.detail ? <small> {r.detail}</small> : null}</span>
            </li>
          ))}
        </ol>
      )}
    </figure>
  );
}
