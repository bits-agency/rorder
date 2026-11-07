import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ExternalLink, LayoutGrid, LogOut, MessageCircle,
  Plus, Search, ShieldCheck, Store
} from 'lucide-react';
import AppShell from '../components/AppShell';
import Modal from '../components/Modal';
import { useFeedback } from '../components/feedback';
import { Skeleton } from '../components/PageLoader';
import { ErrorState } from '../components/QueryState';
import { useMutation, useQuery, useSession } from '../api/react';
import { DEMO_MODE } from '../config';
import { formatNaira } from '../utils/pricing';
import { timeAgo } from '../utils/orders';
import { useDocumentMeta, useNow, useNoIndex } from '../utils/hooks';

const LEAD_STATUSES = ['new', 'contacted', 'won', 'lost'];
const PLANS = [
  { id: 'pilot', name: 'Pilot', price: 0, color: '#6b7280' },
  { id: 'growth', name: 'Growth', price: 15000, color: '#2563eb' },
  { id: 'pro', name: 'Pro', price: 30000, color: '#9333ea' },
];
const DAY_MS = 24 * 60 * 60 * 1000;

export default function PlatformDashboard() {
  const session = useSession();
  const navigate = useNavigate();
  const { confirm, toast } = useFeedback();
  useDocumentMeta('Platform Admin · rorder');
  useNoIndex();
  const now = useNow(60000);

  const stats = useQuery('listTenantStats');
  const leads = useQuery('listLeads');
  const [logout] = useMutation('logout', { silent: true });
  const [setStatus] = useMutation('setTenantStatus');
  const [setPlan] = useMutation('setTenantPlan');
  const [setLeadStatus] = useMutation('setLeadStatus');

  const [creating, setCreating] = useState(false);
  const [planModalTenant, setPlanModalTenant] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // all | active | suspended
  const [planFilter, setPlanFilter] = useState('all'); // all | pilot | growth | pro

  const rows = useMemo(() => stats.data?.rows ?? [], [stats.data]);

  // Metrics calculations
  const totalOrders = useMemo(() => rows.reduce((s, r) => s + r.totalOrders, 0), [rows]);
  const sales30d = useMemo(() => rows.reduce((s, r) => s + r.sales30d, 0), [rows]);

  // MRR based on subscriptions
  const mrr = useMemo(() => {
    return rows.reduce((sum, r) => {
      if (r.tenant.status === 'suspended') return sum;
      const plan = r.tenant.plan || 'pilot';
      return sum + (plan === 'pro' ? 30000 : plan === 'growth' ? 15000 : 0);
    }, 0);
  }, [rows]);

  const planCounts = useMemo(() => {
    const counts = { pilot: 0, growth: 0, pro: 0 };
    for (const r of rows) {
      const p = r.tenant.plan || 'pilot';
      counts[p] = (counts[p] || 0) + 1;
    }
    return counts;
  }, [rows]);

  // Filtered rows
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      const t = r.tenant;
      const matchesSearch = !q || t.name.toLowerCase().includes(q) || t.city.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'suspended' ? t.status === 'suspended' : t.status === 'active');
      const matchesPlan = planFilter === 'all' || (t.plan || 'pilot') === planFilter;
      return matchesSearch && matchesStatus && matchesPlan;
    });
  }, [rows, search, statusFilter, planFilter]);

  const toggleStatus = async (row) => {
    const suspend = row.tenant.status === 'active';
    const yes = await confirm({
      title: `${suspend ? 'Suspend' : 'Reactivate'} ${row.tenant.name}?`,
      body: suspend
        ? 'Its storefront stops taking orders immediately. Staff can still sign in to finish open orders.'
        : 'Its storefront will be open to customers again.',
      confirmLabel: suspend ? 'Suspend Restaurant' : 'Reactivate Restaurant',
      danger: suspend,
    });
    if (!yes) return;
    const result = await setStatus({ tenantId: row.tenant.id, status: suspend ? 'suspended' : 'active' });
    if (result.ok) {
      toast.success(suspend ? 'Restaurant suspended.' : 'Restaurant reactivated.');
      stats.refetch();
    }
  };

  const handleChangePlan = async (tenantId, newPlan) => {
    const result = await setPlan({ tenantId, plan: newPlan });
    if (result.ok) {
      toast.success('Subscription plan updated.');
      setPlanModalTenant(null);
      stats.refetch();
    } else {
      toast.error(result.error || 'Failed to update plan.');
    }
  };

  const signOut = async () => {
    await logout();
    navigate('/staff/login');
  };

  return (
    <AppShell
      title="Platform Operations"
      profile={{ name: session.name, subtitle: 'Platform Admin' }}
      nav={[
        { icon: ShieldCheck, label: 'Platform Hub', to: '/platform', end: true },
        { icon: LayoutGrid, label: 'Marketing Site', to: '/' },
      ]}
      navSecondary={[{ icon: LogOut, label: 'Sign out', onClick: signOut }]}
    >
      {/* Executive KPI Overview */}
      {stats.loading ? (
        <div className="stats" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={84} radius={18} />)}</div>
      ) : (
        <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
          <div className="stat">
            <small>Active Restaurants</small>
            <b>{rows.filter((r) => r.tenant.status !== 'suspended').length} / {rows.length}</b>
            <span className="tiny">{rows.filter((r) => r.tenant.status === 'suspended').length} suspended</span>
          </div>

          <div className="stat">
            <small>Platform MRR (SaaS)</small>
            <b style={{ color: '#16a34a' }}>{formatNaira(mrr)}/mo</b>
            <span className="tiny">ARR: {formatNaira(mrr * 12)}</span>
          </div>

          <div className="stat">
            <small>Platform 30d GMV</small>
            <b style={{ color: '#2563eb' }}>{formatNaira(sales30d)}</b>
            <span className="tiny">{totalOrders} lifetime orders</span>
          </div>

          <div className="stat">
            <small>Inbound Leads</small>
            <b>{leads.data?.leads.length ?? 0}</b>
            <span className="tiny" style={{ color: '#ea580c' }}>
              {leads.data?.leads.filter((l) => l.status === 'new').length ?? 0} uncontacted
            </span>
          </div>
        </div>
      )}

      {/* Subscription Breakdown Chips */}
      <section className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
        <div>
          <b style={{ fontSize: '1rem', display: 'block' }}>Subscription Tier Distribution</b>
          <span className="tiny muted">Track active commercial tier adoption across the tenant network.</span>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <span className="chip" style={{ backgroundColor: '#f3f4f6', color: '#374151', padding: '6px 14px', fontSize: '0.85rem' }}>
            <b>{planCounts.pilot || 0}</b> Pilot (Free)
          </span>
          <span className="chip" style={{ backgroundColor: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', padding: '6px 14px', fontSize: '0.85rem' }}>
            <b>{planCounts.growth || 0}</b> Growth (₦15k/mo)
          </span>
          <span className="chip" style={{ backgroundColor: '#faf5ff', color: '#7e22ce', border: '1px solid #e9d5ff', padding: '6px 14px', fontSize: '0.85rem' }}>
            <b>{planCounts.pro || 0}</b> Pro (₦30k/mo)
          </span>
        </div>
      </section>

      {/* Restaurants Table with Search & Filters */}
      <section className="card" style={{ display: 'grid', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Restaurant Network</h2>
            <span className="tiny muted">{filteredRows.length} of {rows.length} restaurants match</span>
          </div>

          <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
            <Plus size={15} /> Create Restaurant
          </button>
        </div>

        {/* Search & Filters Bar */}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="searchbar" style={{ flex: '1 1 240px', height: 38 }}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search by restaurant name, city, or slug…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>

          <select
            className="select"
            style={{ width: 'auto', height: 38, padding: '0 12px', fontSize: '0.85rem' }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="suspended">Suspended Only</option>
          </select>

          <select
            className="select"
            style={{ width: 'auto', height: 38, padding: '0 12px', fontSize: '0.85rem' }}
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value)}
          >
            <option value="all">All Plans</option>
            <option value="pilot">Pilot Tier</option>
            <option value="growth">Growth Tier</option>
            <option value="pro">Pro Tier</option>
          </select>
        </div>

        {stats.error && !stats.data ? (
          <ErrorState error={stats.error} onRetry={stats.refetch} />
        ) : filteredRows.length === 0 ? (
          <div className="empty" style={{ padding: '30px 20px', textAlign: 'center' }}>
            <Store size={36} className="muted" style={{ opacity: 0.5, marginBottom: 8 }} />
            <p className="muted">No restaurants match your filters.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Restaurant</th>
                  <th>Plan Tier</th>
                  <th>Status</th>
                  <th>Orders</th>
                  <th>30d Sales</th>
                  <th>Last Active</th>
                  <th>Pilot Window</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r) => {
                  const t = r.tenant;
                  const daysLeft = t.trialEndsAt ? Math.ceil((Date.parse(t.trialEndsAt) - now) / DAY_MS) : 0;
                  const currentPlan = PLANS.find((p) => p.id === (t.plan || 'pilot')) || PLANS[0];

                  return (
                    <tr key={t.id}>
                      <td>
                        <b>{t.name}</b>
                        <div className="tiny muted">{t.city} · {r.menuItems} dishes · {r.staff} staff</div>
                      </td>

                      <td>
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => setPlanModalTenant(t)}
                          style={{
                            fontWeight: 700,
                            fontSize: '0.82rem',
                            color: currentPlan.color,
                            backgroundColor: `${currentPlan.color}15`,
                            padding: '3px 8px',
                            borderRadius: 6,
                            border: `1px solid ${currentPlan.color}30`
                          }}
                        >
                          {currentPlan.name} ✎
                        </button>
                      </td>

                      <td>
                        <span className={`chip ${t.status === 'suspended' ? 'chip-bad' : t.acceptingOrders ? 'chip-ok' : 'chip-warn'}`} style={{ fontSize: '0.75rem' }}>
                          {t.status === 'suspended' ? 'Suspended' : t.acceptingOrders ? 'Live' : 'Not live yet'}
                        </span>
                      </td>

                      <td><b>{r.totalOrders}</b> <span className="tiny muted">({r.liveOrders} live)</span></td>
                      <td><b>{formatNaira(r.sales30d)}</b></td>
                      <td className="tiny">{r.lastOrderAt ? timeAgo(r.lastOrderAt) : 'Never'}</td>
                      <td className="tiny">{daysLeft > 0 ? `${daysLeft} days` : 'Ended'}</td>

                      <td style={{ textAlign: 'right' }}>
                        <span className="row-wrap" style={{ flexWrap: 'nowrap', justifyContent: 'flex-end', gap: 6 }}>
                          <Link className="btn btn-outline btn-sm" to={`/staff/${t.slug}/orders`} title="Open Kitchen / Manager Console">
                            Console
                          </Link>
                          <a className="btn btn-light btn-sm" href={`/r/${t.slug}`} target="_blank" rel="noreferrer" title="Open Public Storefront">
                            <ExternalLink size={13} />
                          </a>
                          <button
                            className={`btn btn-sm ${t.status === 'active' ? 'btn-danger' : 'btn-light'}`}
                            onClick={() => toggleStatus(r)}
                          >
                            {t.status === 'active' ? 'Suspend' : 'Reactivate'}
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Inbound Sales Leads CRM */}
      <section className="card" style={{ display: 'grid', gap: 14 }}>
        <div className="section-head">
          <div>
            <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Website Sales Leads</h2>
            <span className="tiny muted">{leads.data?.leads.length ?? 0} prospective restaurants registered interest</span>
          </div>
        </div>

        {leads.loading ? (
          <Skeleton height={80} radius={14} />
        ) : (leads.data?.leads.length ?? 0) === 0 ? (
          <p className="muted">No sales leads recorded yet.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Restaurant & City</th>
                  <th>Contact Person</th>
                  <th>WhatsApp Outreach</th>
                  <th>Lead Status</th>
                </tr>
              </thead>
              <tbody>
                {leads.data.leads.map((l) => {
                  const cleanPhone = l.phone.replace(/\D/g, '').replace(/^0/, '234');
                  const waGreeting = encodeURIComponent(`Hello ${l.name}! I'm following up from rorder regarding your demo request for ${l.restaurant}. When is a good time to set up your online menu?`);

                  return (
                    <tr key={l.id}>
                      <td className="tiny">{timeAgo(l.at)}</td>
                      <td>
                        <b>{l.restaurant}</b>
                        <div className="tiny muted">{l.city}</div>
                      </td>
                      <td>
                        {l.name}
                        <div className="tiny muted">{l.phone}</div>
                      </td>
                      <td>
                        <a
                          className="btn btn-outline btn-sm"
                          href={`https://wa.me/${cleanPhone}?text=${waGreeting}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#16a34a' }}
                        >
                          <MessageCircle size={14} /> Message on WhatsApp
                        </a>
                      </td>
                      <td>
                        <select
                          className="select"
                          style={{ width: 130, padding: '6px 10px', fontSize: '0.82rem' }}
                          value={l.status}
                          aria-label={`Status for ${l.restaurant}`}
                          onChange={(e) => setLeadStatus({ leadId: l.id, status: e.target.value })}
                        >
                          {LEAD_STATUSES.map((s) => (
                            <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {DEMO_MODE && <p className="tiny muted" style={{ textAlign: 'center' }}>Demo mode: data is stored in local database.</p>}

      {/* Create Restaurant Modal */}
      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onDone={(name) => {
            setCreating(false);
            toast.success(`${name} was created successfully.`);
            stats.refetch();
          }}
        />
      )}

      {/* Change Plan Modal */}
      {planModalTenant && (
        <Modal label="Change Subscription Plan" onClose={() => setPlanModalTenant(null)} width={460}>
          <div className="sheet-body" style={{ display: 'grid', gap: 16 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Change Plan for {planModalTenant.name}</h2>
              <p className="tiny muted" style={{ marginTop: 4 }}>
                Select the subscription tier for this restaurant.
              </p>
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              {PLANS.map((p) => {
                const isSelected = (planModalTenant.plan || 'pilot') === p.id;
                return (
                  <div
                    key={p.id}
                    onClick={() => handleChangePlan(planModalTenant.id, p.id)}
                    style={{
                      border: isSelected ? `2px solid ${p.color}` : '1px solid var(--border, #e5e7eb)',
                      borderRadius: 10,
                      padding: 12,
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      backgroundColor: isSelected ? `${p.color}08` : 'transparent'
                    }}
                  >
                    <div>
                      <b style={{ color: p.color }}>{p.name}</b>
                      <span className="tiny muted" style={{ display: 'block' }}>
                        {p.price === 0 ? 'Free pilot tier (50 order limit)' : `${formatNaira(p.price)} / month billing`}
                      </span>
                    </div>
                    {isSelected && <span className="chip chip-ok" style={{ fontSize: '0.75rem' }}>Active</span>}
                  </div>
                );
              })}
            </div>

            <div className="row-wrap" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
              <button className="btn btn-light" onClick={() => setPlanModalTenant(null)}>Close</button>
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}

function CreateDialog({ onClose, onDone }) {
  const [create, { pending }] = useMutation('signupTenant', { silent: true });
  const [form, setForm] = useState({ restaurantName: '', city: '', phone: '', ownerName: '', email: '', password: '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const result = await create(form);
    if (result.ok) onDone(result.tenant.name);
    else setError(result.error);
  };

  return (
    <Modal label="Create restaurant" onClose={onClose} width={520}>
      <form className="sheet-body" onSubmit={submit}>
        <h2>Create a restaurant</h2>
        <p className="muted tiny">It starts closed to customers. Give the owner their email and the password you set.</p>
        <div className="row-wrap">
          <label className="field" style={{ flex: 1 }}><span>Restaurant name</span><input className="input" data-autofocus value={form.restaurantName} onChange={set('restaurantName')} required /></label>
          <label className="field" style={{ flex: 1 }}><span>City</span><input className="input" value={form.city} onChange={set('city')} required /></label>
        </div>
        <label className="field"><span>Restaurant phone</span><input className="input" type="tel" value={form.phone} onChange={set('phone')} required /></label>
        <div className="row-wrap">
          <label className="field" style={{ flex: 1 }}><span>Owner name</span><input className="input" value={form.ownerName} onChange={set('ownerName')} required /></label>
          <label className="field" style={{ flex: 1 }}><span>Owner email</span><input className="input" type="email" value={form.email} onChange={set('email')} required /></label>
        </div>
        <label className="field"><span>Temporary password (8+ characters)</span><input className="input" value={form.password} onChange={set('password')} required minLength={8} /></label>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={pending}>{pending ? 'Creating…' : 'Create restaurant'}</button>
        </div>
      </form>
    </Modal>
  );
}
