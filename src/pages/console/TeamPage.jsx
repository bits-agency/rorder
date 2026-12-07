import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Copy } from 'lucide-react';
import Modal from '../../components/Modal';
import { useFeedback } from '../../components/feedback';
import { Skeleton } from '../../components/PageLoader';
import { ErrorState } from '../../components/QueryState';
import { getPlan, isStaffLimitReached } from '../../data/plans';
import { useMutation, useQuery, useSession } from '../../api/react';

const ROLE_HELP = {
  owner: 'Everything, including team and billing.',
  manager: 'Orders, menu, prices, settings and reports.',
  kitchen: 'Accept and prepare orders; mark items sold out.',
};

export default function TeamPage() {
  const { tenant } = useOutletContext();
  const session = useSession();
  const { toast, confirm } = useFeedback();
  const query = useQuery('listTeam', { tenantId: tenant.id });
  const [setRole] = useMutation('setStaffRole');
  const [setActive] = useMutation('setStaffActive');
  const [resetPassword] = useMutation('resetStaffPassword');
  const [invite, setInvite] = useState(false);
  const [secret, setSecret] = useState(null); // { name, email, tempPassword }

  const team = query.data?.team ?? [];
  const activeCount = team.filter((m) => m.active).length;
  const plan = getPlan(tenant.plan);
  const atStaffCap = isStaffLimitReached(tenant.plan, activeCount);

  const deactivate = async (m) => {
    const yes = await confirm({ title: `Deactivate ${m.name}?`, body: 'They are signed out immediately and cannot sign in again until you reactivate them.', confirmLabel: 'Deactivate', danger: true });
    if (yes) {
      const result = await setActive({ staffId: m.id, active: false });
      if (result.ok) toast.success(`${m.name} was deactivated.`);
    }
  };

  const reset = async (m) => {
    const yes = await confirm({ title: `Reset password for ${m.name}?`, body: 'You will get a temporary password to share with them. Their old password stops working.', confirmLabel: 'Reset password' });
    if (!yes) return;
    const result = await resetPassword({ staffId: m.id });
    if (result.ok) setSecret({ name: m.name, email: m.email, tempPassword: result.tempPassword });
  };

  return (
    <>
      <section className="card">
        <div className="section-head">
          <div>
            <h2>Your team</h2>
            <span className="tiny">
              {activeCount} / {Number.isFinite(plan.staffCap) ? plan.staffCap : 'Unlimited'} active seats on {plan.name} plan
            </span>
          </div>
          {atStaffCap ? (
            <Link to="../billing" className="btn btn-outline btn-sm">Upgrade for more seats</Link>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={() => setInvite(true)}>Add team member</button>
          )}
        </div>
        {query.loading ? (
          <div style={{ display: 'grid', gap: 8 }} aria-busy="true">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height={48} radius={12} />)}</div>
        ) : query.error && !query.data ? (
          <ErrorState error={query.error} onRetry={query.refetch} />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table table-stack">
              <thead><tr><th>Name</th><th>Role</th><th>Status</th><th /></tr></thead>
              <tbody>
                {team.map((m) => {
                  const self = m.id === session.id;
                  return (
                    <tr key={m.id} style={m.active ? undefined : { opacity: 0.55 }}>
                      <td><b>{m.name}</b>{self && <span className="chip" style={{ marginLeft: 8 }}>You</span>}<div className="tiny">{m.email}</div></td>
                      <td data-label="Role">
                        <select className="select" style={{ width: 130, padding: '7px 12px' }} value={m.role} disabled={self} aria-label={`Role for ${m.name}`}
                          onChange={(e) => setRole({ staffId: m.id, role: e.target.value })}>
                          <option value="owner">Owner</option><option value="manager">Manager</option><option value="kitchen">Kitchen</option>
                        </select>
                      </td>
                      <td data-label="Status"><span className={`chip ${m.active ? 'chip-ok' : ''}`}>{m.active ? 'Active' : 'Deactivated'}</span></td>
                      <td>
                        {!self && (
                          <span className="row-wrap" style={{ flexWrap: 'nowrap' }}>
                            {m.active ? (
                              <>
                                <button className="btn btn-light btn-sm" onClick={() => reset(m)}>Reset password</button>
                                <button className="btn btn-danger btn-sm" onClick={() => deactivate(m)}>Deactivate</button>
                              </>
                            ) : (
                              <button className="btn btn-outline btn-sm" onClick={() => setActive({ staffId: m.id, active: true })}>Reactivate</button>
                            )}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ul className="tiny" style={{ margin: '14px 0 0', paddingLeft: 18 }}>
          {Object.entries(ROLE_HELP).map(([r, t]) => <li key={r}><b style={{ textTransform: 'capitalize' }}>{r}</b>: {t}</li>)}
        </ul>
      </section>

      {invite && <InviteDialog tenantId={tenant.id} onClose={() => setInvite(false)} onDone={(s) => { setInvite(false); setSecret(s); }} />}
      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </>
  );
}

function InviteDialog({ tenantId, onClose, onDone }) {
  const [invite, { pending }] = useMutation('inviteStaff', { silent: true });
  const [form, setForm] = useState({ name: '', email: '', role: 'kitchen' });
  const [errors, setErrors] = useState({});

  const submit = async (e) => {
    e.preventDefault();
    const result = await invite({ tenantId, ...form });
    if (result.ok) onDone({ name: result.member.name, email: result.member.email, tempPassword: result.tempPassword });
    else setErrors({ [result.field ?? 'form']: result.error });
  };

  return (
    <Modal label="Add team member" onClose={onClose} width={460}>
      <form className="sheet-body" onSubmit={submit} noValidate>
        <h2>Add team member</h2>
        <label className="field"><span>Name</span><input className="input" data-autofocus value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} aria-invalid={!!errors.name} />{errors.name && <span className="error-text">{errors.name}</span>}</label>
        <label className="field"><span>Email</span><input className="input" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} aria-invalid={!!errors.email} />{errors.email && <span className="error-text">{errors.email}</span>}</label>
        <label className="field"><span>Role</span>
          <select className="select" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
            <option value="kitchen">Kitchen: {ROLE_HELP.kitchen}</option><option value="manager">Manager: {ROLE_HELP.manager}</option><option value="owner">Owner: {ROLE_HELP.owner}</option>
          </select></label>
        {errors.form && <p className="error-text" role="alert">{errors.form}</p>}
        <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={pending}>{pending ? 'Adding…' : 'Add member'}</button>
        </div>
      </form>
    </Modal>
  );
}

// Shown once. The real backend emails an invitation instead of revealing a password.
function SecretDialog({ secret, onClose }) {
  const { toast } = useFeedback();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret.tempPassword);
      toast.success('Password copied.');
    } catch {
      toast.error('Could not copy. Select the password and copy it by hand.');
    }
  };
  return (
    <Modal label="Temporary password" onClose={onClose} width={460}>
      <div className="sheet-body">
        <h2>Share this with {secret.name}</h2>
        <p className="muted">They sign in with <b>{secret.email}</b> and this temporary password. It is shown only now.</p>
        <div className="order-lines"><code style={{ fontSize: '1.1rem', wordBreak: 'break-all' }} data-testid="temp-password">{secret.tempPassword}</code></div>
        <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-light" onClick={copy}><Copy size={14} /> Copy</button>
          <button className="btn btn-primary" data-autofocus onClick={onClose}>Done</button>
        </div>
      </div>
    </Modal>
  );
}
