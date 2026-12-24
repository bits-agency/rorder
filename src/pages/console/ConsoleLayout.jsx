import { useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { Bike, ChartColumn, ClipboardList, CreditCard, ExternalLink, LogOut, Settings, ShieldCheck, UsersRound, UtensilsCrossed } from 'lucide-react';
import AppShell from '../../components/AppShell';
import { useFeedback } from '../../components/feedback';
import { subscribeRealtimeChannel } from '../../api/db';
import { useMutation, useQuery, useSession } from '../../api/react';
import { disableBackgroundPush } from '../../utils/push';
import { isPlatformStaff } from '../../data/platformRoles';
import { sounds } from '../../utils/audio';
import { useDocumentMeta, useNoIndex } from '../../utils/hooks';

const TITLES = { orders: 'Orders', menu: 'Menu', history: 'Order history', reports: 'Reports', riders: 'Riders', team: 'Team', settings: 'Settings', billing: 'Plan and billing' };
const ROLE_LABELS = { owner: 'Owner', manager: 'Manager', kitchen: 'Kitchen', platform_admin: 'Platform admin', super_admin: 'Superadmin', operations_onboarding: 'Onboarding', support_agent: 'Support' };
const REALERT_MS = 8000;

// Frame for every restaurant-console page. It also owns the new-order alert so staff keep
// hearing it on the Menu or Settings pages, not only on the board.
export default function ConsoleLayout() {
  const { tenant } = useOutletContext();
  const session = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { toast } = useFeedback();
  const [logout] = useMutation('logout', { silent: true });
  const [soundOn, setSoundOn] = useState(() => {
    // Default to true unless explicitly turned off
    try {
      return localStorage.getItem('rorder.sound') !== 'off';
    } catch {
      return true;
    }
  });

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    try {
      localStorage.setItem('rorder.sound', next ? 'on' : 'off');
    } catch {}
    if (next) {
      sounds.init();
      sounds.playKitchenAlert();
    }
  };
  useDocumentMeta(`${tenant.name} · Console`, tenant.brandColor, tenant.logo);
  useNoIndex();

  useEffect(() => subscribeRealtimeChannel({ tenantId: tenant.id }), [tenant.id]);

  const ordersQuery = useQuery('listOrders', { tenantId: tenant.id });
  const orders = ordersQuery.data?.orders ?? [];

  const base = `/staff/${tenant.slug}`;
  const isManager = session.role !== 'kitchen';
  const isOwner = session.role === 'owner' || isPlatformStaff(session.role);
  const newCount = orders.filter((o) => o.status === 'placed').length;

  useEffect(() => {
    if (!soundOn || newCount === 0) return undefined;
    sounds.init();
    sounds.playKitchenAlert();
    const id = setInterval(() => {
      sounds.init();
      sounds.playKitchenAlert();
    }, REALERT_MS);
    return () => clearInterval(id);
  }, [soundOn, newCount]);

  const section = pathname.split('/')[3];

  const signOut = async () => {
    await disableBackgroundPush().catch(() => {});
    await logout();
    window.location.assign('/staff/login');
  };

  const handleBellClick = () => {
    if (section !== 'orders') {
      navigate(`${base}/orders`);
      return;
    }
    const newCol = document.querySelector('[aria-label="New"]');
    newCol?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (newCount > 0) {
      toast.info(`${newCount} new order${newCount === 1 ? '' : 's'} waiting to be accepted.`);
    } else {
      toast.info('All caught up — no new orders waiting.');
    }
  };

  return (
    <AppShell
      tenant={tenant}
      title={TITLES[section] ?? 'Console'}
      backTo={section && section !== 'orders' ? `${base}/orders` : undefined}
      bell={{ count: newCount, onClick: handleBellClick }}
      profile={{ name: session.name, subtitle: ROLE_LABELS[session.role] }}
      nav={[
        { to: `${base}/orders`, icon: ClipboardList, label: 'Orders', badge: newCount > 0 },
        { to: `${base}/menu`, icon: UtensilsCrossed, label: 'Menu' },
        ...(isManager ? [{ to: `${base}/reports`, icon: ChartColumn, label: 'Reports' }, { to: `${base}/settings`, icon: Settings, label: 'Settings' }] : []),
      ]}
      navSecondary={[
        ...(isManager ? [{ to: `${base}/riders`, icon: Bike, label: 'Riders' }] : []),
        ...(isOwner ? [{ to: `${base}/team`, icon: UsersRound, label: 'Team' }, { to: `${base}/billing`, icon: CreditCard, label: 'Plan and billing' }] : []),
        { to: `/${tenant.slug}`, icon: ExternalLink, label: 'View storefront' },
        ...(isPlatformStaff(session.role) ? [{ to: '/platform', icon: ShieldCheck, label: 'Platform' }] : []),
        { icon: LogOut, label: 'Sign out', onClick: signOut },
      ]}
    >
      {tenant.status === 'suspended' && (
        <div className="banner banner-bad" role="alert">This restaurant is suspended, so customers cannot order. Contact roder support to reactivate it.</div>
      )}
      <Outlet context={{ tenant, orders, ordersLoading: ordersQuery.loading, ordersError: ordersQuery.error, refetchOrders: ordersQuery.refetch, soundOn, setSoundOn: toggleSound }} />
    </AppShell>
  );
}
