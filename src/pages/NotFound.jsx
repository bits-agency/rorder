import { Link } from 'react-router-dom';

export default function NotFound({ what = 'page' }) {
  return (
    <div className="center-page">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <h1>That {what} doesn’t exist</h1>
        <p className="muted">The link may be wrong or the {what} may have been removed.</p>
        <Link to="/" className="btn btn-primary">Back to home</Link>
      </div>
    </div>
  );
}
