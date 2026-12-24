import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useMutation, useSession } from '../api/react';
import { getPlan } from '../data/plans';
import { PHONE_PATTERN } from '../utils/pricing';
import { previewTenantSlug } from '../utils/slugs';
import { isStandalonePwa, useDocumentMeta } from '../utils/hooks';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Two short steps. Creates a real restaurant in the database.
export default function Signup() {
  const session = useSession();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const selectedPlanId = searchParams.get('plan') || 'free';
  const selectedCycle = searchParams.get('cycle') || 'monthly';
  const selectedPlan = getPlan(selectedPlanId);

  const [signup, { pending }] = useMutation('signupTenant', { silent: true });
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({
    ownerName: '',
    email: '',
    password: '',
    restaurantName: '',
    city: '',
    phone: '',
    plan: selectedPlanId,
    cycle: selectedCycle,
  });
  const [errors, setErrors] = useState({});

  useDocumentMeta('Start your restaurant online · roder by BAMIETECH');

  if (session?.tenantSlug) return <Navigate to={`/staff/${session.tenantSlug}/orders`} replace />;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = (fields) => {
    const next = {};
    if (fields.includes('ownerName') && form.ownerName.trim().length < 2) next.ownerName = 'Enter your name.';
    if (fields.includes('email') && !EMAIL.test(form.email.trim())) next.email = 'Enter a valid email address.';
    if (fields.includes('password') && form.password.length < 8) next.password = 'Use at least 8 characters.';
    if (fields.includes('restaurantName') && form.restaurantName.trim().length < 2) next.restaurantName = 'Enter your restaurant’s name.';
    if (fields.includes('city') && form.city.trim().length < 2) next.city = 'Enter your city.';
    if (fields.includes('phone') && !PHONE_PATTERN.test(form.phone.trim())) next.phone = 'Enter a valid 11-digit phone number (e.g. 08031234567) or +2348031234567.';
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
      {errors[key] && <span className="error-text" role="alert">{errors[key]}</span>}
    </label>
  );

  return (
    <div className="center-page">
      <form className="auth-card" onSubmit={step === 1 ? next : submit} noValidate style={{ maxWidth: 460 }}>
        {isStandalonePwa() ? (
          <Link to="/staff/login" className="muted tiny" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <ArrowLeft size={14} /> Back to sign in
          </Link>
        ) : (
          <Link to="/" className="muted tiny" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <ArrowLeft size={14} /> Back to home
          </Link>
        )}

        <div>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
            <img src="/rorder-logo.png" alt="roder" style={{ height: 48, width: 'auto', borderRadius: 10, objectFit: 'contain' }} />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h1 style={{ fontSize: '1.45rem', margin: 0 }}>Create your restaurant</h1>
            <span className="chip chip-brand" style={{ fontSize: '0.74rem' }}>
              {selectedPlan.name}
            </span>
          </div>
          <p className="muted" style={{ marginTop: 6, fontSize: '0.86rem' }}>
            Step {step} of 2: {step === 1 ? 'Personal account' : 'Restaurant & location details'}
          </p>
        </div>

        {/* Selected Plan banner */}
        <div
          style={{
            background: '#f8fafc',
            border: '1px solid var(--line)',
            borderRadius: 'var(--r-md)',
            padding: '10px 14px',
            fontSize: '0.82rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <span className="muted">Selected Tier: </span>
            <b>{selectedPlan.name}</b>
            <span className="tiny muted" style={{ display: 'block' }}>
              {selectedPlan.id === 'free' ? 'First 25 orders 100% free · 0% commission' : 'Full access · 0% commission'}
            </span>
          </div>
          <Link to="/pricing" style={{ fontSize: '0.78rem', color: 'var(--brand-strong)', fontWeight: 600 }}>
            Change plan
          </Link>
        </div>

        {step === 1 ? (
          <>
            {field('ownerName', 'Your full name', { autoComplete: 'name', placeholder: 'e.g. Babangida Sani' })}
            {field('email', 'Email address', { type: 'email', autoComplete: 'username', placeholder: 'e.g. owner@restaurant.ng' })}
            {field('password', 'Password (min 8 characters)', { type: 'password', autoComplete: 'new-password', placeholder: '••••••••' })}
            <button className="btn btn-primary btn-block" style={{ padding: '12px', fontWeight: 700 }}>
              Continue to Step 2
            </button>
          </>
        ) : (
          <>
            {field('restaurantName', 'Restaurant name', { autoComplete: 'organization', placeholder: 'e.g. Mama Put Express' })}
            {form.restaurantName.trim().length >= 2 && (
              <p className="tiny" style={{ background: 'var(--brand-soft)', padding: '6px 10px', borderRadius: 8, color: 'var(--brand-strong)' }}>
                Your online ordering link: <b>roder.com.ng/{previewTenantSlug(form.restaurantName) || 'your-restaurant'}</b>
              </p>
            )}
            {field('city', 'City & State', { autoComplete: 'address-level2', placeholder: 'e.g. Ikeja, Lagos or Dutse' })}
            {field('phone', 'Phone / WhatsApp number', { type: 'tel', autoComplete: 'tel', placeholder: '+234 80…' })}
            {errors.form && <p className="error-text" role="alert">{errors.form}</p>}
            <div className="row-wrap" style={{ flexWrap: 'nowrap', gap: 10 }}>
              <button type="button" className="btn btn-light" onClick={() => setStep(1)}>
                Back
              </button>
              <button className="btn btn-primary" style={{ flex: 1, padding: '12px', fontWeight: 700 }} disabled={pending}>
                {pending ? 'Provisioning kitchen…' : 'Launch My Restaurant'}
              </button>
            </div>
          </>
        )}

        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, marginTop: 4 }}>
          <p className="tiny" style={{ textAlign: 'center', margin: '0 0 6px 0' }}>
            By creating an account, you agree to our{' '}
            <Link to="/terms" target="_blank" style={{ textDecoration: 'underline' }}>
              Terms of Service
            </Link>{' '}
            and{' '}
            <Link to="/privacy" target="_blank" style={{ textDecoration: 'underline' }}>
              Privacy Notice
            </Link>
            .
          </p>
          <p className="tiny" style={{ textAlign: 'center', margin: 0 }}>
            Already registered?{' '}
            <Link to="/staff/login" style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>
              Staff Sign In
            </Link>
          </p>
        </div>
      </form>
    </div>
  );
}
