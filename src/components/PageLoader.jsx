// Route-level fallback while a lazy chunk or the first data load is in flight.
export default function PageLoader({ label = 'Loading' }) {
  return (
    <div className="center-page" role="status" aria-live="polite">
      <div className="loader-stack">
        <span className="spinner" aria-hidden="true" />
        <span className="tiny">{label}…</span>
      </div>
    </div>
  );
}

export function Skeleton({ height = 16, width = '100%', radius = 8 }) {
  return <span className="skeleton" style={{ height, width, borderRadius: radius }} aria-hidden="true" />;
}
