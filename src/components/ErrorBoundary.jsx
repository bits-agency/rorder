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
          <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
          <a className="btn btn-light" href="/">Go to home</a>
        </div>
      </div>
    );
  }
}
