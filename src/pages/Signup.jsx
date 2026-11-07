import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft, UtensilsCrossed } from 'lucide-react';
import { useMutation, useSession } from '../api/react';
import { PHONE_PATTERN } from '../utils/pricing';
import { useDocumentMeta } from '../utils/hooks';

const slugPreview = (name) => name.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Two short steps. The restaurant starts closed to customers; the setup checklist in the console
// walks the owner through the rest before they turn orders on.
export default function Signup() {
  const session = useSession();
  const navigate = useNavigate();
  const [signup, { pending }] = useMutation('signupTenant', { silent: true });
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({ ownerName: '', email: '', password: '', restaurantName: '', city: '', phone: '' });
  const [errors, setErrors] = useState({});
  useDocumentMeta('Start your free pilot · rorder');

  if (session?.tenantSlug) return <Navigate to={`/staff/${session.tenantSlug}/orders`} replace />;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = (fields) => {
    const next = {};
    if (fields.includes('ownerName') && form.ownerName.trim().length < 2) next.ownerName = 'Enter your name.';
    if (fields.includes('email') && !EMAIL.test(form.email.trim())) next.email = 'Enter a valid email address.';
    if (fields.includes('password') && form.password.length < 8) next.password = 'Use at least 8 characters.';
    if (fields.includes('restaurantName') && form.restaurantName.trim().length < 2) next.restaurantName = 'Enter your restaurant’s name.';
    if (fields.includes('city') && form.city.trim().length < 2) next.city = 'Enter your city.';
    if (fields.includes('phone') && !PHONE_PATTERN.test(form.phone.trim())) next.phone = 'Enter a valid phone number.';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const next = (e) => {
    e.preventDefault();
    if (validate(['ownerName', 'email', 'password'])) setStep(2);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!validate(['restaurantName', 'city', 'phone'])) return;
    const result = await signup(form);
    if (result.ok) {
      navigate(`/staff/${result.tenant.slug}/orders`, { replace: true });
      return;
    }
    if (result.field) {
      setErrors({ [result.field]: result.error });
      if (['ownerName', 'email', 'password'].includes(result.field)) setStep(1);
    } else {
      setErrors({ form: result.error });
    }
  };

  const field = (key, label, props = {}) => (
    <label className="field">
      <span>{label}</span>
      <input className="input" value={form[key]} onChange={set(key)} aria-invalid={!!errors[key]} {...props} />
      {errors[key] && <span className="error-text">{errors[key]}</span>}
    </label>
  );

  return (
    <div className="center-page">
      <form className="auth-card" onSubmit={step === 1 ? next : submit} noValidate>
        <Link to="/" className="muted tiny" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><ArrowLeft size={14} /> Back to home</Link>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <img src="/rorder-logo.png" alt="rorder" style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover' }} />
            <span className="avatar"><UtensilsCrossed size={18} /></span>
          </div>
          <h1>Start your free pilot</h1>
          <p className="muted" style={{ marginTop: 6 }}>Step {step} of 2: {step === 1 ? 'create your account' : 'tell us about your restaurant'}</p>
        </div>

        {step === 1 ? (
          <>
            {field('ownerName', 'Your name', { autoComplete: 'name' })}
            {field('email', 'Email', { type: 'email', autoComplete: 'username' })}
            {field('password', 'Password', { type: 'password', autoComplete: 'new-password' })}
            <button className="btn btn-primary btn-block">Continue</button>
          </>
        ) : (
          <>
            {field('restaurantName', 'Restaurant name', { autoComplete: 'organization' })}
            {form.restaurantName.trim().length >= 2 && <p className="tiny">Your ordering page: <b>/r/{slugPreview(form.restaurantName) || 'your-restaurant'}</b></p>}
            {field('city', 'City', { autoComplete: 'address-level2', placeholder: 'e.g. Dutse' })}
            {field('phone', 'Restaurant phone', { type: 'tel', autoComplete: 'tel', placeholder: '+234…' })}
            {errors.form && <p className="error-text" role="alert">{errors.form}</p>}
            <div className="row-wrap" style={{ flexWrap: 'nowrap' }}>
              <button type="button" className="btn btn-light" onClick={() => setStep(1)}>Back</button>
              <button className="btn btn-primary" style={{ flex: 1 }} disabled={pending}>{pending ? 'Creating…' : 'Create my restaurant'}</button>
            </div>
          </>
        )}
        <p className="tiny" style={{ textAlign: 'center' }}>By creating an account you agree to our <Link to="/terms" target="_blank" style={{ textDecoration: 'underline' }}>Terms</Link> and <Link to="/privacy" target="_blank" style={{ textDecoration: 'underline' }}>Privacy notice</Link>.</p>
        <p className="tiny" style={{ textAlign: 'center' }}>Already have an account? <Link to="/staff/login" style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>Sign in</Link></p>
      </form>
    </div>
  );
}
