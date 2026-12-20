import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle, CheckCircle2, Clock, CreditCard, ExternalLink, Eye, LayoutGrid, LogOut, Mail, MapPin, MessageCircle,
  Phone, Plus, RefreshCw, Search, Send, ShieldCheck, Store, Trash2, Users, X
} from 'lucide-react';
import AppShell from '../components/AppShell';
import Modal from '../components/Modal';
import { useFeedback } from '../components/feedback';
import { Skeleton } from '../components/PageLoader';
import { ErrorState } from '../components/QueryState';
import { subscribeRealtimeChannel } from '../api/db';
import { brandTokens } from '../utils/color';
import { useMutation, useQuery, useSession } from '../api/react';
import { formatNaira, waNumber } from '../utils/pricing';
import { timeAgo } from '../utils/orders';
import { DAYS, DAY_LABELS } from '../data/tenants';
import { formatClock } from '../utils/hours';
import { useDocumentMeta, useNoIndex } from '../utils/hooks';
import { PLANS, BILLING_CYCLES, getPlanPrice } from '../data/plans';
import {
  PLATFORM_ROLES,
  PLATFORM_ROLE_LABELS,
  isSuperAdmin,
  canOnboardOrBill,
} from '../data/platformRoles';

const LEAD_STATUSES = ['new', 'contacted', 'won', 'lost'];

export default function PlatformDashboard() {
  const session = useSession();
  const navigate = useNavigate();
  const { confirm, toast } = useFeedback();
  useDocumentMeta('BAMIETECH Platform Administration · roder');
  useNoIndex();

  useEffect(() => subscribeRealtimeChannel({ wildcard: true }), []);

  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'onboard' | 'billing' | 'support' | 'team'
  const role = session?.role || 'support_agent';

  // Platform Queries
  const stats = useQuery('listTenantStats');
  const leads = useQuery('listLeads');
  const invoicesQuery = useQuery('listTenantInvoices', {}, { enabled: canOnboardOrBill(role) });
  const staffQuery = useQuery('listPlatformStaff', {}, { enabled: isSuperAdmin(role) });
  const emailLogsQuery = useQuery('listEmailLogs', {}, { enabled: activeTab === 'email' });

  // Platform Mutations
  const [logout] = useMutation('logout', { silent: true });
  const [setStatus] = useMutation('setTenantStatus');
  const [deleteTenant, { pending: deletingTenant }] = useMutation('deleteTenant', { silent: true });
  const [setPlan] = useMutation('setTenantPlan');
  const [reviewKyc] = useMutation('reviewTenantKyc');
  const [setLeadStatus] = useMutation('setLeadStatus');
  const [createStaff, { pending: creatingStaff }] = useMutation('createPlatformStaff', { silent: true });
  const [deleteStaff] = useMutation('deletePlatformStaff');
  const [recordSubscription, { pending: recordingSub }] = useMutation('recordManualSubscription', { silent: true });
  const [createTenant, { pending: onboardingTenant }] = useMutation('createTenant', { silent: true });
  const [lookupOrder, { pending: searchingOrders }] = useMutation('lookupGlobalOrder', { silent: true });
  const [sendTestEmail, { pending: sendingTestEmail }] = useMutation('sendTestEmail', { silent: true });

  // Email Test state
  const [testRecipient, setTestRecipient] = useState(session?.email || 'superadmin@bamietech.ng');
  const [testEmailResult, setTestEmailResult] = useState(null);

  // State modals & filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [planFilter, setPlanFilter] = useState('all');
  const [planModalTenant, setPlanModalTenant] = useState(null);
  const [detailRow, setDetailRow] = useState(null);
  const [deleteModalTenant, setDeleteModalTenant] = useState(null);
  const [deleteConfirmSlug, setDeleteConfirmSlug] = useState('');
  const [selectedCycle, setSelectedCycle] = useState('monthly');
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [subModalTenant, setSubModalTenant] = useState(null);
  const [subForm, setSubForm] = useState({ plan: 'growth', cycle: 'monthly', amount: 15000, reference: '', paymentMethod: 'bank_transfer', note: '' });
  const [addStaffModal, setAddStaffModal] = useState(false);
  const [staffForm, setStaffForm] = useState({ name: '', email: '', password: '', role: 'support_agent' });
  const [staffError, setStaffError] = useState('');

  // Global order search state
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [searchedOrders, setSearchedOrders] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);

  // Onboard form state
  const [onboardForm, setOnboardForm] = useState({
    name: '',
    city: '',
    phone: '',
    ownerName: '',
    email: '',
    password: '',
    plan: 'free',
    cycle: 'monthly',
    paymentMethod: 'bank_transfer',
    amountPaid: 0,
    reference: '',
    note: '',
  });
  const [onboardSuccess, setOnboardSuccess] = useState(null);
  const [onboardError, setOnboardError] = useState('');

  const rows = useMemo(() => stats.data?.rows ?? [], [stats.data]);

  // Financial Metrics
  const totalOrders = useMemo(() => rows.reduce((s, r) => s + r.totalOrders, 0), [rows]);
  const sales30d = useMemo(() => rows.reduce((s, r) => s + r.sales30d, 0), [rows]);

  const mrr = useMemo(() => {
    return rows.reduce((sum, r) => {
      if (r.tenant.status === 'suspended') return sum;
      const p = r.tenant.plan || 'free';
      return sum + (p === 'enterprise' ? 35000 : p === 'growth' ? 15000 : 0);
    }, 0);
  }, [rows]);

  const planCounts = useMemo(() => {
    const counts = { free: 0, growth: 0, enterprise: 0 };
    for (const r of rows) {
      const p = r.tenant.plan || 'free';
      counts[p] = (counts[p] || 0) + 1;
    }
    return counts;
  }, [rows]);

  // Filtered rows for Restaurant Directory
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      const t = r.tenant;
      const matchesSearch = !q || t.name.toLowerCase().includes(q) || t.city.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'suspended' ? t.status === 'suspended' : t.status === 'active');
      const matchesPlan = planFilter === 'all' || (t.plan || 'free') === planFilter;
      return matchesSearch && matchesStatus && matchesPlan;
    });
  }, [rows, search, statusFilter, planFilter]);

  const toggleStatus = async (row) => {
    const suspend = row.tenant.status === 'active';
    const yes = await confirm({
      title: `${suspend ? 'Suspend' : 'Reactivate'} ${row.tenant.name}?`,
      body: suspend
        ? 'Its online storefront will stop taking orders immediately. Staff can still access their console to finish open orders.'
        : 'Its storefront will be open to customers again.',
      confirmLabel: suspend ? 'Suspend' : 'Reactivate',
      danger: suspend,
    });
    if (!yes) return;
    const result = await setStatus({ tenantId: row.tenant.id, status: suspend ? 'suspended' : 'active' });
    if (result.ok) {
      toast.success(suspend ? 'Restaurant suspended.' : 'Restaurant reactivated.');
      stats.refetch();
    }
  };

  const handleReviewKyc = async (tenant, nextStatus) => {
    const approve = nextStatus === 'verified';
    const yes = await confirm({
      title: `${approve ? 'Approve' : 'Reject'} KYC for ${tenant.name}?`,
      body: approve
        ? `Confirm NIN (${tenant.kyc?.ninMasked || 'submitted'}) belongs to ${tenant.kyc?.ownerName || 'this business owner'} and allow live orders.`
        : 'The restaurant will not be able to accept live orders until new NIN documentation is submitted.',
      confirmLabel: approve ? 'Approve KYC' : 'Reject KYC',
      danger: !approve,
    });
    if (!yes) return;
    const res = await reviewKyc({ tenantId: tenant.id, status: nextStatus });
    if (res.ok) {
      toast.success(approve ? 'KYC approved.' : 'KYC rejected.');
      stats.refetch();
    }
  };

  const handleChangePlan = async (tenantId, newPlan, cycle) => {
    const result = await setPlan({ tenantId, plan: newPlan, cycle });
    if (result.ok) {
      toast.success(`Plan updated to ${newPlan.toUpperCase()}.`);
      setPlanModalTenant(null);
      stats.refetch();
    } else {
      toast.error(result.error || 'Failed to update plan.');
    }
  };

  const handleRecordSubscription = async (e) => {
    e.preventDefault();
    if (!subModalTenant) return;
    const res = await recordSubscription({
      tenantId: subModalTenant.id,
      plan: subForm.plan,
      cycle: subForm.cycle,
      amount: subForm.amount,
      reference: subForm.reference,
      paymentMethod: subForm.paymentMethod,
      note: subForm.note,
    });
    if (res.ok) {
      toast.success(`Subscription recorded! Renewed until ${new Date(res.renewsAt).toLocaleDateString()}.`);
      setSubModalTenant(null);
      stats.refetch();
      if (invoicesQuery.refetch) invoicesQuery.refetch();
    } else {
      toast.error(res.error || 'Failed to record subscription.');
    }
  };

  const handleOrderSearch = async (e) => {
    e.preventDefault();
    if (!orderSearchQuery.trim()) return;
    const res = await lookupOrder({ query: orderSearchQuery.trim() });
    if (res.ok) {
      setSearchedOrders(res.orders || []);
      setHasSearched(true);
    } else {
      toast.error(res.error || 'Search failed.');
    }
  };

  const handleAddStaff = async (e) => {
    e.preventDefault();
    setStaffError('');
    const res = await createStaff(staffForm);
    if (res.ok) {
      toast.success(`Team member ${res.staff.name} added!`);
      setAddStaffModal(false);
      setStaffForm({ name: '', email: '', password: '', role: 'support_agent' });
      if (staffQuery.refetch) staffQuery.refetch();
    } else {
      setStaffError(res.error || 'Failed to create team member.');
    }
  };

  const handleDeleteStaff = async (member) => {
    const yes = await confirm({
      title: `Revoke platform access for ${member.name}?`,
      body: 'This will immediately revoke their ability to sign into the BAMIETECH platform admin.',
      confirmLabel: 'Revoke Access',
      danger: true,
    });
    if (!yes) return;
    const res = await deleteStaff({ staffId: member.id });
    if (res.ok) {
      toast.success('Access revoked.');
      if (staffQuery.refetch) staffQuery.refetch();
    } else {
      toast.error(res.error || 'Failed to delete staff member.');
    }
  };

  const handleOnboardSubmit = async (e) => {
    e.preventDefault();
    setOnboardError('');
    const res = await createTenant(onboardForm);
    if (res.ok) {
      setOnboardSuccess({
        ...res.tenant,
        ownerEmail: onboardForm.email,
        tempPassword: onboardForm.password,
        phone: onboardForm.phone,
      });
      stats.refetch();
      toast.success(`${res.tenant.name} successfully onboarded!`);
    } else {
      setOnboardError(res.error || 'Onboarding failed.');
    }
  };

  const signOut = async () => {
    await logout();
    navigate('/admin');
  };

  // Nav items based on role
  const navItems = [
    { icon: ShieldCheck, label: 'Overview & Network', onClick: () => setActiveTab('overview'), active: activeTab === 'overview' },
    ...(canOnboardOrBill(role) ? [
      { icon: Plus, label: 'Onboard Restaurant', onClick: () => setActiveTab('onboard'), active: activeTab === 'onboard' },
      { icon: CreditCard, label: 'Billing Ledger', onClick: () => setActiveTab('billing'), active: activeTab === 'billing' },
    ] : []),
    { icon: Search, label: 'Order Lookup', onClick: () => setActiveTab('support'), active: activeTab === 'support' },
    ...(isSuperAdmin(role) ? [
      { icon: Users, label: 'BAMIETECH Team', onClick: () => setActiveTab('team'), active: activeTab === 'team' },
    ] : []),
    { icon: Mail, label: 'Email & Diagnostics', onClick: () => setActiveTab('email'), active: activeTab === 'email' },
    { icon: LayoutGrid, label: 'Marketing Site', to: '/' },
  ];

  return (
    <AppShell
      title="BAMIETECH Platform Administration"
      profile={{
        name: session?.name || 'Administrator',
        subtitle: PLATFORM_ROLE_LABELS[role] || 'Platform Staff',
      }}
      nav={navItems}
      navSecondary={[{ icon: LogOut, label: 'Sign out', onClick: signOut }]}
    >
      {/* Role Badge Banner */}
      <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <span className="chip chip-brand" style={{ fontSize: '0.8rem', padding: '4px 10px' }}>
            {PLATFORM_ROLE_LABELS[role] || 'Internal Staff'}
          </span>
          <span className="tiny muted" style={{ marginLeft: 10 }}>
            Session active as <b>{session?.email}</b>
          </span>
        </div>
      </div>

      {/* ── VIEW 1: OVERVIEW & RESTAURANT NETWORK ───────────────────────────── */}
      {activeTab === 'overview' && (
        <div style={{ display: 'grid', gap: 20 }}>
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
                <small>Platform SaaS MRR</small>
                <b style={{ color: '#15803d' }}>{formatNaira(mrr)}/mo</b>
                <span className="tiny">ARR: {formatNaira(mrr * 12)}</span>
              </div>

              <div className="stat">
                <small>Platform 30d GMV</small>
                <b style={{ color: '#2563eb' }}>{formatNaira(sales30d)}</b>
                <span className="tiny">{totalOrders} lifetime customer orders</span>
              </div>

              <div className="stat">
                <small>Inbound Leads</small>
                <b>{leads.data?.leads.length ?? 0}</b>
                <span className="tiny" style={{ color: 'var(--brand-strong)' }}>
                  {leads.data?.leads.filter((l) => l.status === 'new').length ?? 0} uncontacted
                </span>
              </div>
            </div>
          )}

          {/* Subscription Tier Distribution */}
          <section className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
            <div>
              <b style={{ fontSize: '1rem', display: 'block' }}>Commercial Tier Adoption</b>
              <span className="tiny muted">Distribution of live restaurants across pricing tiers.</span>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <span className="chip" style={{ backgroundColor: '#f1f5f9', color: '#334155', padding: '6px 14px', fontSize: '0.85rem' }}>
                <b>{planCounts.free || 0}</b> Free Pilot (25 Order Cap)
              </span>
              <span className="chip" style={{ backgroundColor: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', padding: '6px 14px', fontSize: '0.85rem' }}>
                <b>{planCounts.growth || 0}</b> Growth (₦15k/mo)
              </span>
              <span className="chip" style={{ backgroundColor: '#faf5ff', color: '#7e22ce', border: '1px solid #e9d5ff', padding: '6px 14px', fontSize: '0.85rem' }}>
                <b>{planCounts.enterprise || 0}</b> Enterprise (₦35k/mo)
              </span>
            </div>
          </section>

          {/* Restaurants Directory with Search & Filters */}
          <section className="card" style={{ display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Restaurant Network</h2>
                <span className="tiny muted">{filteredRows.length} of {rows.length} restaurants match</span>
              </div>

              {canOnboardOrBill(role) && (
                <button className="btn btn-primary btn-sm" onClick={() => setQuickCreateOpen(true)}>
                  <Plus size={15} /> Create restaurant
                </button>
              )}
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
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line)', fontSize: '0.86rem' }}
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>

              <select
                aria-label="Filter by plan"
                value={planFilter}
                onChange={(e) => setPlanFilter(e.target.value)}
                style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line)', fontSize: '0.86rem' }}
              >
                <option value="all">All plans</option>
                <option value="free">Free Pilot</option>
                <option value="growth">Growth</option>
                <option value="enterprise">Enterprise</option>
              </select>
            </div>

            {/* Table */}
            {stats.loading ? (
              <Skeleton height={200} radius={12} />
            ) : stats.error ? (
              <ErrorState error={stats.error} onRetry={stats.refetch} />
            ) : filteredRows.length === 0 ? (
              <div className="card empty">
                <b>No restaurants match your filters.</b>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--line)', textAlign: 'left', color: 'var(--muted)' }}>
                      <th style={{ padding: '10px' }}>Restaurant</th>
                      <th style={{ padding: '10px' }}>Plan</th>
                      <th style={{ padding: '10px' }}>Status</th>
                      <th style={{ padding: '10px' }}>Orders</th>
                      <th style={{ padding: '10px' }}>30d Volume</th>
                      <th style={{ padding: '10px' }}>Renewal Due</th>
                      <th style={{ padding: '10px', textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((r) => {
                      const t = r.tenant;
                      const isSuspended = t.status === 'suspended';
                      const currentPlan = PLANS.find((p) => p.id === t.plan) || PLANS[0];

                      return (
                        <tr key={t.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '12px 10px' }}>
                            <button
                              type="button"
                              onClick={() => setDetailRow(r)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 10,
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                textAlign: 'left',
                                cursor: 'pointer',
                                color: 'inherit',
                              }}
                              title={`View full details for ${t.name}`}
                            >
                              <div
                                style={{
                                  width: 34,
                                  height: 34,
                                  borderRadius: 8,
                                  background: t.brandColor || '#f97316',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  color: brandTokens(t.brandColor).ink,
                                  fontWeight: 700,
                                  fontSize: '0.82rem',
                                  flexShrink: 0,
                                }}
                              >
                                {t.name.slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <b style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>{t.name}</b>
                                <span className="tiny muted" style={{ display: 'block' }}>
                                  {t.city} · /{t.slug}
                                </span>
                              </div>
                            </button>
                          </td>

                          <td style={{ padding: '10px' }}>
                            <span
                              className="chip"
                              style={{
                                backgroundColor: currentPlan.id === 'enterprise' ? '#faf5ff' : currentPlan.id === 'growth' ? '#eff6ff' : '#f8fafc',
                                color: currentPlan.id === 'enterprise' ? '#7e22ce' : currentPlan.id === 'growth' ? '#1d4ed8' : '#475569',
                                border: `1px solid ${currentPlan.id === 'enterprise' ? '#d8b4fe' : currentPlan.id === 'growth' ? '#93c5fd' : '#e2e8f0'}`,
                                fontWeight: 600,
                              }}
                            >
                              {currentPlan.name}
                            </span>
                          </td>

                          <td style={{ padding: '10px' }}>
                            <div style={{ display: 'grid', gap: 4, justifyItems: 'start' }}>
                              <span className={`chip ${isSuspended ? 'chip-err' : t.acceptingOrders ? 'chip-ok' : ''}`}>
                                {isSuspended ? 'Suspended' : t.acceptingOrders ? 'Live' : 'Not live yet'}
                              </span>
                              <span className={`chip ${t.kycStatus === 'verified' ? 'chip-ok' : t.kycStatus === 'pending_review' ? 'chip-warn' : ''}`} style={{ fontSize: '0.72rem' }}>
                                KYC: {t.kycStatus || 'unverified'}
                              </span>
                            </div>
                          </td>

                          <td style={{ padding: '10px' }}>
                            <b>{r.totalOrders}</b>
                            {currentPlan.orderCap !== Infinity && (
                              <span className="tiny muted" style={{ display: 'block' }}>
                                limit: {currentPlan.orderCap}
                              </span>
                            )}
                          </td>

                          <td style={{ padding: '10px' }}>
                            <b>{formatNaira(r.sales30d)}</b>
                            <span className="tiny muted" style={{ display: 'block' }}>
                              {r.liveOrders} live now
                            </span>
                          </td>

                          <td style={{ padding: '10px' }} className="tiny muted">
                            {t.subscriptionRenewsAt ? new Date(t.subscriptionRenewsAt).toLocaleDateString() : 'N/A'}
                          </td>

                          <td style={{ padding: '10px', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                              <button
                                type="button"
                                className="btn btn-outline btn-xs"
                                onClick={() => setDetailRow(r)}
                                title={`View full details for ${t.name}`}
                              >
                                <Eye size={13} /> Details
                              </button>

                              <a
                                href={`/${t.slug}`}
                                target="_blank"
                                rel="noreferrer"
                                className="btn btn-outline btn-xs"
                                title="Open public storefront"
                              >
                                <ExternalLink size={13} /> Store
                              </a>

                              {canOnboardOrBill(role) && t.kycStatus === 'pending_review' && (
                                <>
                                  <button
                                    className="btn btn-primary btn-xs"
                                    onClick={() => handleReviewKyc(t, 'verified')}
                                    title="Approve owner NIN verification"
                                  >
                                    Approve KYC
                                  </button>
                                  <button
                                    className="btn btn-outline btn-xs"
                                    onClick={() => handleReviewKyc(t, 'rejected')}
                                    style={{ color: '#dc2626' }}
                                  >
                                    Reject
                                  </button>
                                </>
                              )}

                              {canOnboardOrBill(role) && (
                                <button
                                  className="btn btn-outline btn-xs"
                                  onClick={() => {
                                    setPlanModalTenant(t);
                                    setSelectedCycle('monthly');
                                  }}
                                >
                                  Plan
                                </button>
                              )}

                              {canOnboardOrBill(role) && (
                                <button
                                  className={`btn btn-xs ${isSuspended ? 'btn-primary' : 'btn-outline'}`}
                                  onClick={() => toggleStatus(r)}
                                  style={isSuspended ? {} : { color: '#dc2626' }}
                                >
                                  {isSuspended ? 'Reactivate' : 'Suspend'}
                                </button>
                              )}
                              {isSuperAdmin(role) && (
                                <button
                                  type="button"
                                  className="btn btn-xs btn-danger"
                                  title={`Permanently delete ${t.name}`}
                                  onClick={() => {
                                    setDeleteModalTenant(t);
                                    setDeleteConfirmSlug('');
                                  }}
                                >
                                  <Trash2 size={12} /> Delete
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Inbound Leads Table */}
          <section className="card" style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ fontSize: '1.1rem', margin: 0 }}>Inbound Demo Requests & Leads</h2>
                <span className="tiny muted">Restaurants that submitted requests on the public marketing landing page.</span>
              </div>
            </div>

            {leads.loading ? (
              <Skeleton height={120} radius={12} />
            ) : (leads.data?.leads.length ?? 0) === 0 ? (
              <p className="tiny muted">No inbound leads recorded yet.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left', color: 'var(--muted)' }}>
                      <th style={{ padding: '8px 10px' }}>Restaurant & City</th>
                      <th style={{ padding: '8px 10px' }}>Contact Person</th>
                      <th style={{ padding: '8px 10px' }}>WhatsApp Number</th>
                      <th style={{ padding: '8px 10px' }}>Received</th>
                      <th style={{ padding: '8px 10px' }}>Status</th>
                      <th style={{ padding: '8px 10px' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leads.data.leads.map((l) => (
                      <tr key={l.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '10px' }}>
                          <b>{l.restaurant}</b>
                          <span className="tiny muted" style={{ display: 'block' }}>{l.city}</span>
                        </td>
                        <td style={{ padding: '10px' }}>{l.name}</td>
                        <td style={{ padding: '10px' }}>
                          <a
                            href={`https://wa.me/${l.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Hello ${l.name}, this is BAMIETECH regarding your roder demo request for ${l.restaurant}!`)}`}
                            target="_blank"
                            rel="noreferrer"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#16a34a', fontWeight: 600 }}
                          >
                            <MessageCircle size={14} /> {l.phone}
                          </a>
                        </td>
                        <td style={{ padding: '10px' }} className="tiny muted">{timeAgo(l.created_at || l.at)}</td>
                        <td style={{ padding: '10px' }}>
                          <span className={`chip ${l.status === 'won' ? 'chip-ok' : l.status === 'new' ? 'chip-brand' : ''}`}>
                            {l.status}
                          </span>
                        </td>
                        <td style={{ padding: '10px' }}>
                          {canOnboardOrBill(role) && (
                            <select
                              aria-label={`Status for ${l.restaurant}`}
                              value={l.status}
                              onChange={(e) => setLeadStatus({ leadId: l.id, status: e.target.value }).then(() => leads.refetch())}
                              style={{ padding: '4px 8px', borderRadius: 6, fontSize: '0.78rem' }}
                            >
                              {LEAD_STATUSES.map((st) => (
                                <option key={st} value={st}>{st}</option>
                              ))}
                            </select>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ── VIEW 2: ONBOARD NEW RESTAURANT ─────────────────────────────────── */}
      {activeTab === 'onboard' && canOnboardOrBill(role) && (
        <section className="card" style={{ maxWidth: 680, margin: '0 auto', display: 'grid', gap: 20 }}>
          <div>
            <h2 style={{ fontSize: '1.25rem', margin: 0 }}>Onboard New Restaurant</h2>
            <p className="tiny muted" style={{ marginTop: 4 }}>
              Register a restaurant on their behalf, configure their plan, and record offline bank transfer or cash payments.
            </p>
          </div>

          {onboardSuccess ? (
            <div
              style={{
                background: '#f0fdf4',
                border: '1px solid #bbf7d0',
                borderRadius: 'var(--r-md)',
                padding: '24px 20px',
                display: 'grid',
                gap: 16,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#16a34a' }}>
                <ShieldCheck size={26} />
                <h3 style={{ margin: 0, fontSize: '1.15rem' }}>{onboardSuccess.name} is Ready!</h3>
              </div>
              <p className="tiny muted" style={{ margin: 0 }}>
                The restaurant console and online storefront have been provisioned. Share the credentials below with the restaurant owner.
              </p>

              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, padding: 14, fontSize: '0.88rem', display: 'grid', gap: 6 }}>
                <div><b>Storefront URL:</b> <a href={`/${onboardSuccess.slug}`} target="_blank" rel="noreferrer">roder.com.ng/{onboardSuccess.slug}</a></div>
                <div><b>Staff Login:</b> <a href={`/${onboardSuccess.slug}/staff`} target="_blank" rel="noreferrer">roder.com.ng/{onboardSuccess.slug}/staff</a></div>
                <div><b>Owner Email:</b> {onboardSuccess.ownerEmail}</div>
                <div><b>Temporary Password:</b> <code style={{ background: '#f1f5f9', padding: '2px 6px', borderRadius: 4 }}>{onboardSuccess.tempPassword}</code></div>
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <a
                  href={`https://wa.me/${onboardSuccess.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Hello! Your restaurant ${onboardSuccess.name} is now live on roder by BAMIETECH.\n\nYour Store Link: https://roder.com.ng/${onboardSuccess.slug}\nYour Staff Login: https://roder.com.ng/${onboardSuccess.slug}/staff\nLogin Email: ${onboardSuccess.ownerEmail}\nTemporary Password: ${onboardSuccess.tempPassword}\n\nSign in to review your menu and accept orders!`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary btn-sm"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <MessageCircle size={15} /> Send WhatsApp Welcome Message
                </a>
                <button
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setOnboardSuccess(null);
                    setOnboardForm({
                      name: '', city: '', phone: '', ownerName: '', email: '', password: '',
                      plan: 'free', cycle: 'monthly', paymentMethod: 'bank_transfer', amountPaid: 0, reference: '', note: ''
                    });
                  }}
                >
                  Onboard Another Restaurant
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleOnboardSubmit} style={{ display: 'grid', gap: 16 }}>
              <div className="row-wrap">
                <label className="field" style={{ flex: 1 }}>
                  <span>Restaurant Name</span>
                  <input
                    className="input"
                    value={onboardForm.name}
                    onChange={(e) => setOnboardForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Afnah Restaurant"
                    required
                  />
                </label>
                <label className="field" style={{ flex: 1 }}>
                  <span>City</span>
                  <input
                    className="input"
                    value={onboardForm.city}
                    onChange={(e) => setOnboardForm((f) => ({ ...f, city: e.target.value }))}
                    placeholder="e.g. Dutse"
                    required
                  />
                </label>
              </div>

              <label className="field">
                <span>Restaurant WhatsApp Phone</span>
                <input
                  className="input"
                  type="tel"
                  value={onboardForm.phone}
                  onChange={(e) => setOnboardForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="+234 803 …"
                  required
                />
              </label>

              <div className="row-wrap">
                <label className="field" style={{ flex: 1 }}>
                  <span>Owner Full Name</span>
                  <input
                    className="input"
                    value={onboardForm.ownerName}
                    onChange={(e) => setOnboardForm((f) => ({ ...f, ownerName: e.target.value }))}
                    placeholder="e.g. Babangida Lawal"
                    required
                  />
                </label>
                <label className="field" style={{ flex: 1 }}>
                  <span>Owner Email Address</span>
                  <input
                    className="input"
                    type="email"
                    value={onboardForm.email}
                    onChange={(e) => setOnboardForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="owner@restaurant.ng"
                    required
                  />
                </label>
              </div>

              <label className="field">
                <span>Temporary Password (8+ characters)</span>
                <input
                  className="input"
                  value={onboardForm.password}
                  onChange={(e) => setOnboardForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="Set initial password"
                  required
                  minLength={8}
                />
              </label>

              {/* Plan and Billing Selection */}
              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 16 }}>
                <b style={{ fontSize: '0.92rem', display: 'block', marginBottom: 10 }}>Assigned Plan & Term</b>
                <div className="row-wrap">
                  <label className="field" style={{ flex: 1 }}>
                    <span>Subscription Plan</span>
                    <select
                      className="input"
                      value={onboardForm.plan}
                      onChange={(e) => {
                        const newPlan = e.target.value;
                        const price = getPlanPrice(newPlan, onboardForm.cycle);
                        setOnboardForm((f) => ({ ...f, plan: newPlan, amountPaid: price }));
                      }}
                    >
                      {PLANS.map((p) => (
                        <option key={p.id} value={p.id}>{p.name} ({p.badge})</option>
                      ))}
                    </select>
                  </label>

                  <label className="field" style={{ flex: 1 }}>
                    <span>Billing Frequency</span>
                    <select
                      className="input"
                      value={onboardForm.cycle}
                      onChange={(e) => {
                        const newCycle = e.target.value;
                        const price = getPlanPrice(onboardForm.plan, newCycle);
                        setOnboardForm((f) => ({ ...f, cycle: newCycle, amountPaid: price }));
                      }}
                    >
                      {BILLING_CYCLES.map((c) => (
                        <option key={c.id} value={c.id}>{c.label} {c.tag ? `(${c.tag})` : ''}</option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {/* Offline Payment Recording */}
              {onboardForm.plan !== 'free' && (
                <div style={{ background: '#f8fafc', padding: 14, borderRadius: 8, border: '1px solid var(--line)', display: 'grid', gap: 12 }}>
                  <b style={{ fontSize: '0.88rem' }}>Record Upfront Payment</b>
                  <div className="row-wrap">
                    <label className="field" style={{ flex: 1 }}>
                      <span>Payment Method</span>
                      <select
                        className="input"
                        value={onboardForm.paymentMethod}
                        onChange={(e) => setOnboardForm((f) => ({ ...f, paymentMethod: e.target.value }))}
                      >
                        <option value="bank_transfer">Direct Bank Transfer to BAMIETECH</option>
                        <option value="cash">Cash Paid to Field Agent</option>
                        <option value="paystack">Online Paystack</option>
                      </select>
                    </label>

                    <label className="field" style={{ flex: 1 }}>
                      <span>Amount Received (₦)</span>
                      <input
                        className="input"
                        type="number"
                        value={onboardForm.amountPaid}
                        onChange={(e) => setOnboardForm((f) => ({ ...f, amountPaid: Number(e.target.value) }))}
                      />
                    </label>
                  </div>

                  <label className="field">
                    <span>Bank Transfer Ref / Receipt Note</span>
                    <input
                      className="input"
                      value={onboardForm.reference}
                      onChange={(e) => setOnboardForm((f) => ({ ...f, reference: e.target.value }))}
                      placeholder="e.g. STANBIC-TRF-992144"
                    />
                  </label>
                </div>
              )}

              {onboardError && <p className="error-text" role="alert">{onboardError}</p>}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 10 }}>
                <button type="button" className="btn btn-light" onClick={() => setActiveTab('overview')}>
                  Cancel
                </button>
                <button className="btn btn-primary" disabled={onboardingTenant}>
                  {onboardingTenant ? 'Provisioning Restaurant…' : 'Complete Onboarding'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* ── VIEW 3: SUBSCRIPTION & BILLING LEDGER ──────────────────────────── */}
      {activeTab === 'billing' && canOnboardOrBill(role) && (
        <section className="card" style={{ display: 'grid', gap: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h2 style={{ fontSize: '1.2rem', margin: 0 }}>Subscription & Billing Ledger</h2>
              <span className="tiny muted">Track payments, manual bank transfers, and upcoming renewals across all restaurants.</span>
            </div>
          </div>

          {invoicesQuery.loading ? (
            <Skeleton height={180} radius={12} />
          ) : (invoicesQuery.data?.invoices.length ?? 0) === 0 ? (
            <div className="card empty">
              <b>No invoice records found in the ledger.</b>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--line)', textAlign: 'left', color: 'var(--muted)' }}>
                    <th style={{ padding: '10px' }}>Restaurant</th>
                    <th style={{ padding: '10px' }}>Plan & Term</th>
                    <th style={{ padding: '10px' }}>Amount</th>
                    <th style={{ padding: '10px' }}>Method</th>
                    <th style={{ padding: '10px' }}>Reference</th>
                    <th style={{ padding: '10px' }}>Recorded By</th>
                    <th style={{ padding: '10px' }}>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {invoicesQuery.data.invoices.map((inv) => (
                    <tr key={inv.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '12px 10px' }}>
                        <b>{inv.tenantName}</b>
                        <span className="tiny muted" style={{ display: 'block' }}>{inv.tenantSlug}</span>
                      </td>
                      <td style={{ padding: '10px' }}>
                        <span className="chip chip-brand" style={{ fontSize: '0.76rem' }}>
                          {inv.plan.toUpperCase()} ({inv.cycle || 'monthly'})
                        </span>
                      </td>
                      <td style={{ padding: '10px', fontWeight: 700, color: '#16a34a' }}>
                        {formatNaira(inv.amount)}
                      </td>
                      <td style={{ padding: '10px' }} className="tiny">
                        {inv.paymentMethod === 'bank_transfer' ? 'Bank Transfer' : inv.paymentMethod === 'cash' ? 'Cash' : 'Paystack'}
                      </td>
                      <td style={{ padding: '10px' }} className="tiny muted">
                        <code>{inv.reference}</code>
                      </td>
                      <td style={{ padding: '10px' }} className="tiny muted">{inv.recordedBy || 'System'}</td>
                      <td style={{ padding: '10px' }} className="tiny muted">{new Date(inv.createdAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ── VIEW 4: GLOBAL ORDER LOOKUP & SUPPORT ──────────────────────────── */}
      {activeTab === 'support' && (
        <section className="card" style={{ display: 'grid', gap: 20 }}>
          <div>
            <h2 style={{ fontSize: '1.25rem', margin: 0 }}>Global Order Lookup & Customer Dispute Support</h2>
            <p className="tiny muted" style={{ marginTop: 4 }}>
              Instantly look up any order across Nigeria by Order ID (#ORD-1042), Order Token, or Customer Phone Number (e.g. 0814 550 2211).
            </p>
          </div>

          <form onSubmit={handleOrderSearch} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <label className="searchbar" style={{ flex: '1 1 320px', height: 42 }}>
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                placeholder="Enter Order Number (#ORD-...), token, or customer phone…"
                value={orderSearchQuery}
                onChange={(e) => setOrderSearchQuery(e.target.value)}
                required
              />
            </label>
            <button className="btn btn-primary" disabled={searchingOrders}>
              {searchingOrders ? 'Searching…' : 'Look Up Order'}
            </button>
          </form>

          {searchedOrders.length > 0 ? (
            <div style={{ display: 'grid', gap: 16 }}>
              <span className="tiny muted">Found {searchedOrders.length} matching order(s):</span>
              {searchedOrders.map((o) => (
                <article
                  key={o.id}
                  style={{
                    background: '#fff',
                    border: '1px solid var(--line)',
                    borderRadius: 'var(--r-md)',
                    padding: 16,
                    display: 'grid',
                    gap: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <h3 style={{ margin: 0, fontSize: '1.15rem' }}>Order #{o.id}</h3>
                        <span className="chip chip-brand" style={{ fontSize: '0.74rem' }}>{o.status}</span>
                        <span className={`chip ${o.paymentStatus === 'paid' ? 'chip-ok' : 'chip-err'}`} style={{ fontSize: '0.74rem' }}>
                          {o.paymentStatus === 'paid' ? 'Paid' : 'Unpaid (COD)'}
                        </span>
                      </div>
                      <span className="tiny muted" style={{ display: 'block', marginTop: 4 }}>
                        Placed {timeAgo(o.createdAt)} · Type: {o.orderType}
                      </span>
                    </div>

                    <div style={{ textAlign: 'right' }}>
                      <span style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--ink)' }}>{formatNaira(o.total)}</span>
                      <a
                        href={`/order/${o.token}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-outline btn-xs"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 10 }}
                      >
                        <ExternalLink size={12} /> Live Tracker
                      </a>
                    </div>
                  </div>

                  {/* Customer and Restaurant Info side-by-side */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, background: '#f8fafc', padding: 12, borderRadius: 8, fontSize: '0.86rem' }}>
                    <div>
                      <b style={{ display: 'block', marginBottom: 4 }}>Customer Details</b>
                      <div>Name: {o.customer?.name}</div>
                      <div>
                        Phone:{' '}
                        <a href={`tel:${o.customer?.phone}`} style={{ fontWeight: 600 }}>{o.customer?.phone}</a>
                      </div>
                      {o.address && <div>Address: {o.address} {o.landmark ? `(${o.landmark})` : ''}</div>}
                    </div>

                    <div>
                      <b style={{ display: 'block', marginBottom: 4 }}>Restaurant Kitchen</b>
                      <div>Name: {o.tenant?.name || 'Unknown'}</div>
                      <div style={{ display: 'flex', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
                        {o.tenant?.phone && (
                          <a href={`tel:${o.tenant.phone}`} className="btn btn-outline btn-xs" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                            <Phone size={12} /> Call Kitchen ({o.tenant.phone})
                          </a>
                        )}
                        {o.tenant?.whatsapp && (
                          <a
                            href={`https://wa.me/${o.tenant.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(`Hello, this is BAMIETECH Support regarding Order #${o.id} for ${o.customer?.name}.`)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="btn btn-outline btn-xs"
                            style={{ display: 'inline-flex', gap: 4, alignItems: 'center', color: '#16a34a' }}
                          >
                            <MessageCircle size={12} /> WhatsApp Kitchen
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Order items preview */}
                  <div>
                    <b style={{ fontSize: '0.86rem', display: 'block', marginBottom: 6 }}>Ordered Items:</b>
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.84rem' }}>
                      {o.items?.map((it) => (
                        <li key={it.id || it.name}>
                          {it.qty}x {it.name} — {formatNaira(it.unitPrice * it.qty)}
                          {it.modifiers?.length > 0 && <span className="tiny muted"> ({it.modifiers.join(', ')})</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              ))}
            </div>
          ) : hasSearched ? (
            <div className="card empty">
              <b>No orders found matching “{orderSearchQuery}”.</b>
              <span className="tiny muted">Check the order ID or customer phone number format.</span>
            </div>
          ) : null}
        </section>
      )}

      {/* ── VIEW 5: BAMIETECH TEAM & SECURITY (SUPERADMIN ONLY) ───────────── */}
      {activeTab === 'team' && isSuperAdmin(role) && (
        <section className="card" style={{ display: 'grid', gap: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h2 style={{ fontSize: '1.25rem', margin: 0 }}>BAMIETECH Team & Security Access</h2>
              <span className="tiny muted">Manage internal platform employees, assigned roles, and permission boundaries.</span>
            </div>

            <button className="btn btn-primary btn-sm" onClick={() => setAddStaffModal(true)}>
              <Plus size={15} /> Add Team Member
            </button>
          </div>

          {staffQuery.loading ? (
            <Skeleton height={140} radius={12} />
          ) : (staffQuery.data?.staff.length ?? 0) === 0 ? (
            <p className="tiny muted">No platform team members found.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--line)', textAlign: 'left', color: 'var(--muted)' }}>
                    <th style={{ padding: '10px' }}>Staff Name</th>
                    <th style={{ padding: '10px' }}>Work Email</th>
                    <th style={{ padding: '10px' }}>Assigned Platform Role</th>
                    <th style={{ padding: '10px', textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {staffQuery.data.staff.map((m) => {
                    const isSelf = m.id === session?.id || m.email === session?.email;
                    return (
                      <tr key={m.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '12px 10px' }}>
                          <b>{m.name}</b>
                          {isSelf && <span className="chip chip-ok" style={{ marginLeft: 6, fontSize: '0.7rem' }}>You</span>}
                        </td>
                        <td style={{ padding: '10px' }}>{m.email}</td>
                        <td style={{ padding: '10px' }}>
                          <span className="chip chip-brand" style={{ fontSize: '0.78rem' }}>
                            {PLATFORM_ROLE_LABELS[m.role] || m.role}
                          </span>
                        </td>
                        <td style={{ padding: '10px', textAlign: 'right' }}>
                          {!isSelf && (
                            <button
                              className="btn btn-outline btn-xs"
                              style={{ color: '#dc2626' }}
                              onClick={() => handleDeleteStaff(m)}
                              title="Revoke platform access"
                            >
                              <Trash2 size={13} /> Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ── VIEW 6: EMAIL & COMMUNICATIONS ───────────── */}
      {activeTab === 'email' && (
        <section className="card" style={{ display: 'grid', gap: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h2 style={{ fontSize: '1.25rem', margin: 0 }}>Email Infrastructure & Diagnostics</h2>
              <span className="tiny muted">Verify transactional email deliverability and inspect outgoing communication logs.</span>
            </div>
            <button className="btn btn-outline btn-sm" onClick={() => emailLogsQuery.refetch()} disabled={emailLogsQuery.loading}>
              <RefreshCw size={14} className={emailLogsQuery.loading ? 'spin' : ''} /> Refresh Outbox
            </button>
          </div>

          {/* Diagnostics & Test Dispatcher Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
            {/* Gateway Info */}
            <div className="card card-cream" style={{ padding: 18, margin: 0, boxShadow: 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <CheckCircle2 size={18} style={{ color: 'var(--ok)' }} />
                <b style={{ fontSize: '0.95rem' }}>SMTP Gateway Configuration</b>
              </div>
              <div style={{ display: 'grid', gap: 6, fontSize: '0.84rem' }}>
                <div><b>Provider:</b> Brevo / Universal SMTP Engine</div>
                <div><b>From Header:</b> notifications@roder.com.ng</div>
                <div><b>Active Automated Triggers:</b></div>
                <ul style={{ margin: '4px 0 0 16px', padding: 0, color: 'var(--ink-2)' }}>
                  <li>Instant Welcome Email on restaurant registration</li>
                  <li>Secure 1-hour Password Reset link delivery</li>
                  <li>Diagnostic delivery test pings</li>
                </ul>
              </div>
            </div>

            {/* Test Email Dispatcher */}
            <div className="card" style={{ padding: 18, margin: 0, border: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <Send size={16} style={{ color: 'var(--brand-strong)' }} />
                <b style={{ fontSize: '0.95rem' }}>Send Diagnostic Test Email</b>
              </div>
              <p className="tiny muted" style={{ marginBottom: 12 }}>
                Send a real test message to any email address to test deliverability without affecting restaurants.
              </p>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setTestEmailResult(null);
                  const res = await sendTestEmail({ recipient: testRecipient.trim() });
                  if (res.ok) {
                    setTestEmailResult({ ok: true, message: `Test email dispatched to ${testRecipient.trim()}. Check inbox/spam!` });
                    emailLogsQuery.refetch();
                  } else {
                    setTestEmailResult({ ok: false, error: res.error || 'Failed to dispatch test email.' });
                  }
                }}
                style={{ display: 'grid', gap: 10 }}
              >
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    type="email"
                    placeholder="Enter email address..."
                    value={testRecipient}
                    onChange={(e) => setTestRecipient(e.target.value)}
                    required
                    style={{ flex: 1, fontSize: '0.88rem' }}
                  />
                  <button className="btn btn-primary btn-sm" disabled={sendingTestEmail}>
                    {sendingTestEmail ? 'Sending…' : 'Send Test'}
                  </button>
                </div>

                {testEmailResult && (
                  <div
                    style={{
                      padding: '8px 12px',
                      borderRadius: 8,
                      fontSize: '0.82rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      background: testEmailResult.ok ? '#ecfdf5' : '#fef2f2',
                      color: testEmailResult.ok ? '#065f46' : '#991b1b',
                      border: `1px solid ${testEmailResult.ok ? '#a7f3d0' : '#fecaca'}`,
                    }}
                  >
                    {testEmailResult.ok ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                    <span>{testEmailResult.ok ? testEmailResult.message : testEmailResult.error}</span>
                  </div>
                )}
              </form>
            </div>
          </div>

          {/* Outbox Log Table */}
          <div>
            <h3 style={{ fontSize: '1.05rem', marginBottom: 12 }}>Recent Dispatch Outbox</h3>
            {emailLogsQuery.loading ? (
              <Skeleton height={140} radius={12} />
            ) : (emailLogsQuery.data?.logs?.length ?? 0) === 0 ? (
              <div className="card empty" style={{ padding: 24 }}>
                <Mail size={32} style={{ opacity: 0.3, margin: '0 auto 8px' }} />
                <p className="tiny muted">No email dispatches recorded yet. Use the test tool above to send your first message.</p>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--line)', textAlign: 'left', color: 'var(--muted)' }}>
                      <th style={{ padding: '10px' }}>Recipient</th>
                      <th style={{ padding: '10px' }}>Subject</th>
                      <th style={{ padding: '10px' }}>Template</th>
                      <th style={{ padding: '10px' }}>Status</th>
                      <th style={{ padding: '10px', textAlign: 'right' }}>Dispatched</th>
                    </tr>
                  </thead>
                  <tbody>
                    {emailLogsQuery.data.logs.map((l) => (
                      <tr key={l.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '10px' }}><b>{l.recipient}</b></td>
                        <td style={{ padding: '10px', color: 'var(--ink)' }}>{l.subject}</td>
                        <td style={{ padding: '10px' }}>
                          <span
                            className="chip"
                            style={{
                              fontSize: '0.74rem',
                              background: l.template === 'welcome' ? '#dcfce7' : l.template === 'password_reset' ? '#f3e8ff' : '#e0f2fe',
                              color: l.template === 'welcome' ? '#166534' : l.template === 'password_reset' ? '#6b21a8' : '#075985',
                            }}
                          >
                            {l.template}
                          </span>
                        </td>
                        <td style={{ padding: '10px' }}>
                          <span
                            className="chip"
                            style={{
                              fontSize: '0.74rem',
                              background: l.status === 'sent' ? '#ecfdf5' : l.status === 'logged' ? '#fffbeb' : '#fef2f2',
                              color: l.status === 'sent' ? '#065f46' : l.status === 'logged' ? '#92400e' : '#991b1b',
                            }}
                            title={l.error || ''}
                          >
                            {l.status === 'sent' ? '✓ Delivered' : l.status === 'logged' ? 'Dev Logged' : 'Failed'}
                          </span>
                        </td>
                        <td style={{ padding: '10px', textAlign: 'right', color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                          {timeAgo(l.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* ── MODALS ───────────────────────────────────────────────────────── */}

      {/* Quick Create Restaurant Modal (Backward & Dialog Compatible) */}
      {quickCreateOpen && (
        <Modal label="Create restaurant" onClose={() => setQuickCreateOpen(false)} width={520}>
          <QuickCreateForm
            onClose={() => setQuickCreateOpen(false)}
            onDone={(name) => {
              setQuickCreateOpen(false);
              toast.success(`${name} was created successfully.`);
              stats.refetch();
            }}
          />
        </Modal>
      )}

      {/* Add Staff Member Modal */}
      {addStaffModal && (
        <Modal label="Add BAMIETECH Team Member" onClose={() => setAddStaffModal(false)} width={480}>
          <form className="sheet-body" onSubmit={handleAddStaff} style={{ display: 'grid', gap: 16 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Add BAMIETECH Team Member</h2>
              <p className="tiny muted" style={{ marginTop: 4 }}>
                Create an internal administrative account. They will sign in via /admin.
              </p>
            </div>

            <label className="field">
              <span>Full Name</span>
              <input
                className="input"
                value={staffForm.name}
                onChange={(e) => setStaffForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Chioma Adebayo"
                required
              />
            </label>

            <label className="field">
              <span>Work Email</span>
              <input
                className="input"
                type="email"
                value={staffForm.email}
                onChange={(e) => setStaffForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="staff@bamietech.ng"
                required
              />
            </label>

            <label className="field">
              <span>Temporary Password (8+ characters)</span>
              <input
                className="input"
                value={staffForm.password}
                onChange={(e) => setStaffForm((f) => ({ ...f, password: e.target.value }))}
                required
                minLength={8}
              />
            </label>

            <label className="field">
              <span>Assigned Role</span>
              <select
                className="input"
                value={staffForm.role}
                onChange={(e) => setStaffForm((f) => ({ ...f, role: e.target.value }))}
              >
                <option value={PLATFORM_ROLES.SUPPORT_AGENT}>Customer Care & Support Agent</option>
                <option value={PLATFORM_ROLES.OPERATIONS_ONBOARDING}>Operations & Onboarding Specialist</option>
                <option value={PLATFORM_ROLES.SUPER_ADMIN}>Superadmin (Full Root)</option>
              </select>
            </label>

            {staffError && <p className="error-text" role="alert">{staffError}</p>}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
              <button type="button" className="btn btn-light" onClick={() => setAddStaffModal(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={creatingStaff}>
                {creatingStaff ? 'Creating…' : 'Create Team Account'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Change Plan Modal */}
      {planModalTenant && (
        <Modal label="Change Subscription Plan" onClose={() => setPlanModalTenant(null)} width={500}>
          <div className="sheet-body" style={{ display: 'grid', gap: 16 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Change Plan for {planModalTenant.name}</h2>
              <p className="tiny muted" style={{ marginTop: 4 }}>
                Select a tier and billing cycle to immediately update this restaurant’s commercial entitlement.
              </p>
            </div>

            {/* Cycle Selector */}
            <div style={{ display: 'flex', gap: 8, background: '#f1f5f9', padding: 4, borderRadius: 999 }}>
              {BILLING_CYCLES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCycle(c.id)}
                  style={{
                    flex: 1,
                    padding: '6px 12px',
                    borderRadius: 999,
                    border: 0,
                    background: selectedCycle === c.id ? '#fff' : 'transparent',
                    fontWeight: selectedCycle === c.id ? 700 : 500,
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                    boxShadow: selectedCycle === c.id ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              {PLANS.map((p) => {
                const isSelected = (planModalTenant.plan || 'free') === p.id;
                const price = getPlanPrice(p.id, selectedCycle);

                return (
                  <div
                    key={p.id}
                    onClick={() => handleChangePlan(planModalTenant.id, p.id, selectedCycle)}
                    style={{
                      border: isSelected ? '2px solid var(--brand)' : '1px solid var(--line)',
                      borderRadius: 10,
                      padding: 14,
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      backgroundColor: isSelected ? 'rgba(249, 115, 22, 0.05)' : '#fff',
                    }}
                  >
                    <div>
                      <b style={{ fontSize: '1.05rem' }}>{p.name}</b>
                      <span className="tiny muted" style={{ display: 'block' }}>
                        {p.id === 'free' ? 'First 25 orders 100% free (1 staff login)' : `${formatNaira(price)} / ${selectedCycle === 'yearly' ? 'year' : selectedCycle === 'half_yearly' ? '6 months' : 'month'}`}
                      </span>
                    </div>
                    {isSelected && <span className="chip chip-ok" style={{ fontSize: '0.75rem' }}>Current</span>}
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
              <button className="btn btn-light" onClick={() => setPlanModalTenant(null)}>Close</button>
            </div>
          </div>
        </Modal>
      )}

      {/* Restaurant Detail Modal */}
      {detailRow && (
        <RestaurantDetailModal
          row={detailRow}
          role={role}
          onClose={() => setDetailRow(null)}
          onOpenConsole={(slug) => {
            setDetailRow(null);
            navigate(`/staff/${slug}/orders`);
          }}
          onChangePlan={(t) => {
            setDetailRow(null);
            setPlanModalTenant(t);
            setSelectedCycle('monthly');
          }}
          onRecordPayment={(t) => {
            setDetailRow(null);
            setSubModalTenant(t);
            const plan = t.plan === 'enterprise' ? 'enterprise' : 'growth';
            setSubForm({ plan, cycle: 'monthly', amount: getPlanPrice(plan, 'monthly'), reference: '', paymentMethod: 'bank_transfer', note: '' });
          }}
          onToggleStatus={async (r) => {
            await toggleStatus(r);
            setDetailRow(null);
          }}
          onReviewKyc={async (t, nextStatus) => {
            await handleReviewKyc(t, nextStatus);
            setDetailRow(null);
          }}
          onDelete={(t) => {
            setDetailRow(null);
            setDeleteModalTenant(t);
            setDeleteConfirmSlug('');
          }}
        />
      )}

      {/* Record Manual Bank Transfer Modal */}
      {subModalTenant && (
        <Modal label="Record Bank Transfer" onClose={() => setSubModalTenant(null)} width={480}>
          <form className="sheet-body" onSubmit={handleRecordSubscription} style={{ display: 'grid', gap: 16 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Record Payment for {subModalTenant.name}</h2>
              <p className="tiny muted" style={{ marginTop: 4 }}>
                Confirm offline bank transfer or cash received and extend their subscription.
              </p>
            </div>

            <div className="row-wrap">
              <label className="field" style={{ flex: 1 }}>
                <span>Plan</span>
                <select
                  className="input"
                  value={subForm.plan}
                  onChange={(e) => {
                    const newPlan = e.target.value;
                    setSubForm((f) => ({ ...f, plan: newPlan, amount: getPlanPrice(newPlan, f.cycle) }));
                  }}
                >
                  <option value="growth">Growth</option>
                  <option value="enterprise">Enterprise</option>
                </select>
              </label>

              <label className="field" style={{ flex: 1 }}>
                <span>Cycle</span>
                <select
                  className="input"
                  value={subForm.cycle}
                  onChange={(e) => {
                    const newCycle = e.target.value;
                    setSubForm((f) => ({ ...f, cycle: newCycle, amount: getPlanPrice(f.plan, newCycle) }));
                  }}
                >
                  <option value="monthly">Monthly</option>
                  <option value="half_yearly">6 Months (Save 15%)</option>
                  <option value="yearly">1 Year (Save 25%)</option>
                </select>
              </label>
            </div>

            <label className="field">
              <span>Amount Received (₦)</span>
              <input
                className="input"
                type="number"
                value={subForm.amount}
                onChange={(e) => setSubForm((f) => ({ ...f, amount: Number(e.target.value) }))}
                required
              />
            </label>

            <label className="field">
              <span>Bank Transfer Reference / Deposit Code</span>
              <input
                className="input"
                value={subForm.reference}
                onChange={(e) => setSubForm((f) => ({ ...f, reference: e.target.value }))}
                placeholder="e.g. STANBIC-TRF-09921"
                required
              />
            </label>

            <label className="field">
              <span>Internal Notes</span>
              <input
                className="input"
                value={subForm.note}
                onChange={(e) => setSubForm((f) => ({ ...f, note: e.target.value }))}
                placeholder="e.g. Paid to MD account on 9 Nov"
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
              <button type="button" className="btn btn-light" onClick={() => setSubModalTenant(null)}>Cancel</button>
              <button className="btn btn-primary" disabled={recordingSub}>
                {recordingSub ? 'Recording…' : 'Record & Renew Subscription'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleteModalTenant && (
        <Modal
          label={`Delete ${deleteModalTenant.name}`}
          onClose={() => { setDeleteModalTenant(null); setDeleteConfirmSlug(''); }}
          width={460}
        >
          <form
            className="sheet-body"
            onSubmit={async (e) => {
              e.preventDefault();
              if (deleteConfirmSlug.trim().toLowerCase() !== deleteModalTenant.slug.toLowerCase()) return;
              const res = await deleteTenant({ tenantId: deleteModalTenant.id });
              if (res.ok) {
                toast.success(`${deleteModalTenant.name} permanently deleted.`);
                setDeleteModalTenant(null);
                setDeleteConfirmSlug('');
                stats.refetch();
              } else {
                toast.error(res.error || 'Could not delete restaurant.');
              }
            }}
          >
            <h2 style={{ color: '#b91c1c' }}>Permanently delete {deleteModalTenant.name}?</h2>
            <p className="muted" style={{ fontSize: '0.88rem' }}>
              This cannot be undone. It permanently deletes the restaurant, its menu, orders, riders, staff accounts, KYC record, and invoices, and frees up <code>/{deleteModalTenant.slug}</code>.
            </p>
            <label className="field">
              <span>Type <code>{deleteModalTenant.slug}</code> to confirm</span>
              <input
                className="input"
                data-autofocus
                placeholder={deleteModalTenant.slug}
                value={deleteConfirmSlug}
                onChange={(e) => setDeleteConfirmSlug(e.target.value)}
                autoComplete="off"
              />
            </label>
            <div className="row-wrap" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
              <button type="button" className="btn btn-light" onClick={() => { setDeleteModalTenant(null); setDeleteConfirmSlug(''); }}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-danger-solid"
                disabled={deletingTenant || deleteConfirmSlug.trim().toLowerCase() !== deleteModalTenant.slug.toLowerCase()}
              >
                {deletingTenant ? 'Deleting…' : 'Permanently delete'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}

function QuickCreateForm({ onClose, onDone }) {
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
    <form className="sheet-body" onSubmit={submit}>
      <h2>Create a restaurant</h2>
      <p className="muted tiny">It starts closed to customers. Give the owner their email and the password you set.</p>
      <div className="row-wrap">
        <label className="field" style={{ flex: 1 }}>
          <span>Restaurant name</span>
          <input className="input" data-autofocus value={form.restaurantName} onChange={set('restaurantName')} required />
        </label>
        <label className="field" style={{ flex: 1 }}>
          <span>City</span>
          <input className="input" value={form.city} onChange={set('city')} required />
        </label>
      </div>
      <label className="field">
        <span>Restaurant phone</span>
        <input className="input" type="tel" value={form.phone} onChange={set('phone')} required />
      </label>
      <div className="row-wrap">
        <label className="field" style={{ flex: 1 }}>
          <span>Owner name</span>
          <input className="input" value={form.ownerName} onChange={set('ownerName')} required />
        </label>
        <label className="field" style={{ flex: 1 }}>
          <span>Owner email</span>
          <input className="input" type="email" value={form.email} onChange={set('email')} required />
        </label>
      </div>
      <label className="field">
        <span>Temporary password (8+ characters)</span>
        <input className="input" value={form.password} onChange={set('password')} required minLength={8} />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={pending}>{pending ? 'Creating…' : 'Create restaurant'}</button>
      </div>
    </form>
  );
}

function RestaurantDetailModal({
  row,
  role,
  onClose,
  onOpenConsole,
  onChangePlan,
  onRecordPayment,
  onToggleStatus,
  onReviewKyc,
  onDelete,
}) {
  const baseTenant = row.tenant;
  const adminQuery = useQuery('getTenantAdmin', { tenantId: baseTenant.id });
  const teamQuery = useQuery('listTeam', { tenantId: baseTenant.id });

  const t = adminQuery.data?.tenant || baseTenant;
  const staffList = teamQuery.data?.staff || [];
  const isSuspended = t.status === 'suspended';
  const currentPlan = PLANS.find((p) => p.id === (t.plan || 'free')) || PLANS[0];
  const deliveryModeLabel =
    t.deliveryMode === 'pay_rider'
      ? 'Pay rider on arrival'
      : t.deliveryMode === 'free'
        ? 'Free delivery'
        : `Zones (${(t.zones || []).length || 'flat fee'})`;

  return (
    <Modal label={`${t.name} details`} onClose={onClose} width={720}>
      <button type="button" className="icon-btn close-btn" onClick={onClose} aria-label="Close">
        <X size={18} />
      </button>

      <div className="sheet-body" style={{ display: 'grid', gap: 18 }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', paddingRight: 36 }}>
          {t.logo ? (
            <img
              src={t.logo}
              alt={t.name}
              style={{ width: 52, height: 52, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--line)' }}
            />
          ) : (
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: 12,
                background: t.brandColor || '#f97316',
                color: brandTokens(t.brandColor).ink,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '1.1rem',
              }}
            >
              {t.name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div style={{ flex: 1, minWidth: 180 }}>
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>{t.name}</h2>
            <p className="tiny muted" style={{ margin: '3px 0 0' }}>
              {t.city} · <code>/{t.slug}</code>{t.code ? ` · Code: ${t.code}` : ''}
            </p>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              <span className={`chip ${isSuspended ? 'chip-err' : t.acceptingOrders ? 'chip-ok' : ''}`}>
                {isSuspended ? 'Suspended' : t.acceptingOrders ? 'Live & Accepting Orders' : 'Not live yet'}
              </span>
              <span className="chip chip-brand">{currentPlan.name}</span>
              <span className={`chip ${t.kycStatus === 'verified' ? 'chip-ok' : t.kycStatus === 'pending_review' ? 'chip-warn' : ''}`}>
                KYC: {t.kycStatus || 'unverified'}
              </span>
            </div>
          </div>
        </div>

        {/* Metrics Strip */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
          <div className="card card-cream" style={{ padding: 12, boxShadow: 'none' }}>
            <small className="tiny muted">Total Orders</small>
            <div style={{ fontSize: '1.15rem', fontWeight: 700, marginTop: 2 }}>{row.totalOrders}</div>
            {currentPlan.orderCap !== Infinity && <span className="tiny muted">cap: {currentPlan.orderCap}</span>}
          </div>
          <div className="card card-cream" style={{ padding: 12, boxShadow: 'none' }}>
            <small className="tiny muted">30d Sales Volume</small>
            <div style={{ fontSize: '1.15rem', fontWeight: 700, marginTop: 2 }}>{formatNaira(row.sales30d)}</div>
            <span className="tiny muted">{row.liveOrders} live right now</span>
          </div>
          <div className="card card-cream" style={{ padding: 12, boxShadow: 'none' }}>
            <small className="tiny muted">Menu &amp; Team</small>
            <div style={{ fontSize: '1.15rem', fontWeight: 700, marginTop: 2 }}>{row.menuItems} dishes</div>
            <span className="tiny muted">{row.staff} staff · {(t.riders || []).length} riders</span>
          </div>
          <div className="card card-cream" style={{ padding: 12, boxShadow: 'none' }}>
            <small className="tiny muted">Last Order</small>
            <div style={{ fontSize: '0.95rem', fontWeight: 700, marginTop: 4 }}>
              {row.lastOrderAt ? timeAgo(row.lastOrderAt) : 'No orders yet'}
            </div>
            <span className="tiny muted">
              Renews: {baseTenant.subscriptionRenewsAt ? new Date(baseTenant.subscriptionRenewsAt).toLocaleDateString() : 'N/A'}
            </span>
          </div>
        </div>

        {adminQuery.loading ? (
          <Skeleton height={160} radius={12} />
        ) : (
          <>
            {/* Contact & Storefront */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
              <div className="card" style={{ padding: 14, boxShadow: 'none', border: '1px solid var(--line)', display: 'grid', gap: 8 }}>
                <b style={{ fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <MapPin size={15} /> Contact &amp; Location
                </b>
                <div className="tiny" style={{ display: 'grid', gap: 6 }}>
                  <div><span className="muted">Address:</span> {t.address || 'Not set'}</div>
                  <div>
                    <span className="muted">Phone:</span>{' '}
                    {t.phone ? <a href={`tel:${t.phone.replace(/\s/g, '')}`} style={{ textDecoration: 'underline' }}>{t.phone}</a> : 'Not set'}
                  </div>
                  <div>
                    <span className="muted">WhatsApp:</span>{' '}
                    {t.whatsapp ? (
                      <a href={`https://wa.me/${waNumber(t.whatsapp)}`} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', color: '#15803d' }}>
                        {t.whatsapp} (Open chat)
                      </a>
                    ) : 'Not set'}
                  </div>
                  {t.customDomain && <div><span className="muted">Custom Domain:</span> <code>{t.customDomain}</code></div>}
                  {(t.instagram || t.tiktok) && (
                    <div>
                      <span className="muted">Socials:</span> {[t.instagram && `IG: ${t.instagram}`, t.tiktok && `TikTok: ${t.tiktok}`].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
              </div>

              {/* Payments & Delivery */}
              <div className="card" style={{ padding: 14, boxShadow: 'none', border: '1px solid var(--line)', display: 'grid', gap: 8 }}>
                <b style={{ fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CreditCard size={15} /> Bank, Delivery &amp; Safety
                </b>
                <div className="tiny" style={{ display: 'grid', gap: 6 }}>
                  <div>
                    <span className="muted">Bank:</span>{' '}
                    {t.bank?.accountNumber
                      ? `${t.bank.bankName} · ${t.bank.accountNumber} (${t.bank.accountName})`
                      : 'Not configured'}
                  </div>
                  <div><span className="muted">Delivery Mode:</span> {deliveryModeLabel}</div>
                  <div>
                    <span className="muted">VAT / Min Order / COD Cap:</span>{' '}
                    {((t.vatRate || 0) * 100).toFixed(1)}% · {formatNaira(t.minOrder || 0)} · {t.codCap ? formatNaira(t.codCap) : 'No cap'}
                  </div>
                  <div>
                    <span className="muted">Order Controls:</span>{' '}
                    {[
                      t.waitForTransferBeforeRing ? 'Wait for transfer before bell' : 'Ring immediately',
                      t.requireDeliveryOtp ? '4-digit PIN required' : 'PIN optional',
                      t.paystackTransferEnabled ? 'Paystack auto-verify ON' : null,
                    ].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>
            </div>

            {/* KYC Verification */}
            {t.kyc && (
              <div className="card" style={{ padding: 14, boxShadow: 'none', border: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div className="tiny" style={{ display: 'grid', gap: 4 }}>
                  <b style={{ fontSize: '0.9rem' }}>Identity &amp; KYC</b>
                  <div>
                    <span className="muted">Owner:</span> {t.kyc.ownerName || '—'} · <span className="muted">NIN:</span> {t.kyc.ninMasked || '—'}
                    {t.kyc.cacNumber ? ` · CAC: ${t.kyc.cacNumber}` : ''}
                  </div>
                </div>
                {canOnboardOrBill(role) && t.kycStatus === 'pending_review' && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn btn-primary btn-xs" onClick={() => onReviewKyc(t, 'verified')}>Approve KYC</button>
                    <button type="button" className="btn btn-outline btn-xs" style={{ color: '#dc2626' }} onClick={() => onReviewKyc(t, 'rejected')}>Reject</button>
                  </div>
                )}
              </div>
            )}

            {/* Staff Accounts */}
            <div className="card" style={{ padding: 14, boxShadow: 'none', border: '1px solid var(--line)', display: 'grid', gap: 8 }}>
              <b style={{ fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Users size={15} /> Staff Accounts ({staffList.length})
              </b>
              {teamQuery.loading ? (
                <Skeleton height={44} radius={8} />
              ) : staffList.length === 0 ? (
                <p className="tiny muted" style={{ margin: 0 }}>No staff accounts found.</p>
              ) : (
                <div style={{ display: 'grid', gap: 6 }}>
                  {staffList.map((s) => (
                    <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: '0.82rem', padding: '6px 8px', background: '#f8fafc', borderRadius: 8 }}>
                      <div>
                        <b>{s.name}</b> <span className="muted">({s.email})</span>
                      </div>
                      <span className="chip" style={{ fontSize: '0.72rem', textTransform: 'capitalize' }}>
                        {s.role}{s.active ? '' : ' · inactive'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Opening Hours */}
            <div className="card" style={{ padding: 14, boxShadow: 'none', border: '1px solid var(--line)', display: 'grid', gap: 8 }}>
              <b style={{ fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={15} /> Opening Hours
              </b>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 6, fontSize: '0.8rem' }}>
                {DAYS.map((d) => {
                  const w = t.hours?.[d] || { open: '09:00', close: '22:00', closed: false };
                  return (
                    <div key={d} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 8px', borderRadius: 6, background: '#f8fafc' }}>
                      <span className="muted">{DAY_LABELS[d].slice(0, 3)}</span>
                      <b>{w.closed ? 'Closed' : `${formatClock(w.open)} – ${formatClock(w.close)}`}</b>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Footer Quick Actions */}
      <div className="sheet-foot" style={{ flexWrap: 'wrap', gap: 8 }}>
        <a href={`/${t.slug}`} target="_blank" rel="noreferrer" className="btn btn-outline btn-sm">
          <ExternalLink size={14} /> Storefront
        </a>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenConsole(t.slug)}>
          <Store size={14} /> Open Console
        </button>
        {canOnboardOrBill(role) && (
          <>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => onChangePlan(t)}>Change Plan</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => onRecordPayment(t)}>Record Payment</button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={isSuspended ? {} : { color: '#dc2626' }}
              onClick={() => onToggleStatus(row)}
            >
              {isSuspended ? 'Reactivate' : 'Suspend'}
            </button>
          </>
        )}
        {isSuperAdmin(role) && (
          <button type="button" className="btn btn-danger btn-sm" onClick={() => onDelete(t)}>
            <Trash2 size={14} /> Delete
          </button>
        )}
      </div>
    </Modal>
  );
}
