import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Circle, CircleCheck, Sparkles, X } from 'lucide-react';
import Modal from '../../components/Modal';
import { useMutation, useQuery } from '../../api/react';

// Setup checklist & guided wizard for new restaurants. Customers cannot order until the
// required steps are done and the owner switches orders on.
export default function GoLive({ tenant }) {
  const navigate = useNavigate();
  const menu = useQuery('getMenuAdmin', { tenantId: tenant.id });
  const [update, { pending }] = useMutation('updateTenant');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const base = `/staff/${tenant.slug}`;

  if (!menu.data) return null;
  const sellable = menu.data.items.filter((m) => m.isAvailable && !m.isHidden).length;

  const steps = [
    {
      done: sellable > 0,
      required: true,
      label: 'Add at least one dish to your menu',
      detail: 'Add your dishes with prices in ₦, photos, and any required choices or extras.',
      cta: 'Open Menu Manager',
      to: `${base}/menu`,
    },
    {
      done: (tenant.address || '').trim().length >= 5,
      required: true,
      label: 'Add your restaurant address',
      detail: 'Enter your street address, city, logo, and storefront cover photo under Profile & Brand.',
      cta: 'Open Profile & Brand',
      to: `${base}/settings`,
    },
    {
      done: !!tenant.bank?.accountNumber,
      required: true,
      label: 'Add bank details so customers can pay directly by transfer (0% fee)',
      detail: 'Customers transfer directly to your Nigerian bank account with zero platform commission.',
      cta: 'Add Bank Account',
      to: `${base}/settings`,
    },
    {
      done: tenant.kycStatus === 'verified',
      required: true,
      label: tenant.kycStatus === 'verified' ? 'National Identity (NIN) verified' : 'Verify National Identity (NIN) to prevent fraud & activate ordering',
      detail: 'Submit your 11-digit NIN under Settings → Identity & NIN Verification to unlock live ordering.',
      cta: 'Verify NIN',
      to: `${base}/settings`,
    },
    {
      done: (tenant.zones || []).length > 0,
      required: false,
      label: 'Set delivery areas and fees (or use one flat fee)',
      detail: 'Add every neighbourhood you deliver to and its transport fee (₦) under Settings → Delivery and timing.',
      cta: 'Set Delivery Areas',
      to: `${base}/settings`,
    },
    {
      done: (tenant.riders || []).length > 0,
      required: false,
      label: 'Add a rider if you deliver',
      detail: 'Save your dispatch riders so you can send them 1-tap WhatsApp delivery links.',
      cta: 'Manage Riders',
      to: `${base}/riders`,
    },
    {
      done: !!tenant.logo && !!tenant.heroImage,
      required: false,
      label: 'Upload your restaurant logo & storefront cover photo',
      detail: 'Make your ordering page look like your brand with your logo and a delicious cover photo.',
      cta: 'Upload Branding',
      to: `${base}/settings`,
    },
  ];
  const ready = steps.filter((s) => s.required).every((s) => s.done);
  const complete = steps.every((s) => s.done);
  if (tenant.acceptingOrders && complete) return null;

  const openWizard = () => {
    const firstPending = steps.findIndex((s) => !s.done);
    setStepIndex(firstPending >= 0 ? firstPending : 0);
    setWizardOpen(true);
  };

  const activeStep = steps[stepIndex] || steps[0];

  return (
    <>
      <section className="card" aria-labelledby="golive-h" style={{ display: 'grid', gap: 12 }}>
        <div className="section-head" style={{ marginBottom: 0 }}>
          <h2 id="golive-h" style={{ fontSize: '1.1rem' }}>{tenant.acceptingOrders ? 'Finish setting up' : 'Get ready for your first order'}</h2>
          <div className="row-wrap" style={{ gap: 8 }}>
            <span className="chip chip-brand">{steps.filter((s) => s.done).length}/{steps.length} done</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={openWizard}>
              <Sparkles size={14} /> Guided setup
            </button>
          </div>
        </div>
        <ul className="checklist">
          {steps.map((s) => (
            <li key={s.label} className={s.done ? 'done' : ''}>
              {s.done ? <CircleCheck size={18} aria-label="Done" /> : <Circle size={18} aria-label="To do" />}
              {s.done ? <span>{s.label}</span> : <Link to={s.to}>{s.label}</Link>}
              {!s.required && !s.done && <span className="tiny">optional</span>}
            </li>
          ))}
        </ul>
        {!tenant.acceptingOrders && (
          <div className="row-wrap">
            <button className="btn btn-primary" disabled={!ready || pending} onClick={() => update({ tenantId: tenant.id, patch: { acceptingOrders: true } })}>
              {pending ? 'Turning on…' : 'Start taking orders'}
            </button>
            {!ready && <span className="tiny">Finish the required steps first.</span>}
          </div>
        )}
      </section>

      {wizardOpen && (
        <Modal label="Guided restaurant setup" onClose={() => setWizardOpen(false)} width={460}>
          <button type="button" className="icon-btn close-btn" onClick={() => setWizardOpen(false)} aria-label="Close"><X size={18} /></button>
          <div className="sheet-body" style={{ gap: 14 }}>
            <div className="row-wrap" style={{ gap: 8 }}>
              <span className="chip chip-brand">Step {stepIndex + 1} of {steps.length}</span>
              {activeStep.done ? (
                <span className="chip chip-ok"><CircleCheck size={12} /> Completed</span>
              ) : activeStep.required ? (
                <span className="chip chip-warn">Required</span>
              ) : (
                <span className="chip">Optional</span>
              )}
            </div>
            <div>
              <h2 style={{ fontSize: '1.15rem' }}>{activeStep.label}</h2>
              <p className="muted" style={{ marginTop: 6, fontSize: '0.9rem' }}>{activeStep.detail}</p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => { setWizardOpen(false); navigate(activeStep.to); }}
            >
              {activeStep.cta}
            </button>
          </div>
          <div className="sheet-foot">
            <button type="button" className="btn btn-light btn-sm" disabled={stepIndex === 0} onClick={() => setStepIndex((i) => Math.max(0, i - 1))}>
              <ArrowLeft size={14} /> Back
            </button>
            <span style={{ flex: 1 }} />
            {stepIndex < steps.length - 1 ? (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setStepIndex((i) => Math.min(steps.length - 1, i + 1))}>
                Next <ArrowRight size={14} />
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setWizardOpen(false)}>
                Done
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
