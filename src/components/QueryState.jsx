import PageLoader from './PageLoader';

// Standard handling for a failed read: say what happened and let the user retry.
export function ErrorState({ error, onRetry, title = 'We could not load this' }) {
  return (
    <div className="card empty" role="alert">
      <h2>{title}</h2>
      <p>{error?.error ?? 'Something went wrong. Check your connection and try again.'}</p>
      {onRetry && <button className="btn btn-primary" onClick={onRetry}>Try again</button>}
    </div>
  );
}

// Renders a loader, an error, or nothing (so the caller renders the data).
export function Gate({ query, label, children }) {
  if (query.loading) return <PageLoader label={label} />;
  if (query.error && !query.data) return <ErrorState error={query.error} onRetry={query.refetch} />;
  return children;
}
