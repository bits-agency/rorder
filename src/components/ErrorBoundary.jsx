import { Component } from 'react';

// Last line of defence: a render crash shows a recoverable screen instead of a blank page.
// A kitchen tablet must never sit on white nothing during service.
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Hook for the error-tracking service (e.g. Sentry) once the backend project exists.
    console.error('Unhandled UI error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="center-page">
        <div className="auth-card" style={{ textAlign: 'center' }} role="alert">
          <h1>Something went wrong</h1>
          <p className="muted">The page hit an unexpected problem. Your orders are safe. Reload to continue.</p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16 }}>
            <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
            <a className="btn btn-light" href="/">Go to home</a>
          </div>
          {import.meta.env.DEV && this.state.error && (
            <details style={{ marginTop: 20, textAlign: 'left', fontSize: '0.8rem', color: 'var(--ink-2)', background: 'var(--surface-2, #f5f5f4)', padding: '10px 14px', borderRadius: 8 }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Error details</summary>
              <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', marginTop: 8, fontSize: '0.75rem', fontFamily: 'monospace' }}>
                {this.state.error.message || String(this.state.error)}
                {this.state.error.stack ? `\n\n${this.state.error.stack}` : ''}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  }
}
