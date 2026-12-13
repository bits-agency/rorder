import { Suspense, lazy } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom';
import ErrorBoundary from './components/ErrorBoundary';
import PageLoader from './components/PageLoader';
import { ErrorState } from './components/QueryState';
import { useQuery, usePersistErrors, useSession } from './api/react';
import { detectTenantHost } from './utils/domain';
import { isValidTenantSlug } from './utils/slugs';
import { isPlatformStaff } from './data/platformRoles';
import NotFound from './pages/NotFound';

// Each screen is its own chunk: a customer never downloads the console, and the marketing
// page never downloads the menu editor. Matters on mobile data.
const Landing = lazy(() => import('./pages/Landing'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const LocationPage = lazy(() => import('./pages/LocationPage'));
const PricingPage = lazy(() => import('./pages/PricingPage'));
const AdminLogin = lazy(() => import('./pages/AdminLogin'));
const RestaurantStaffLogin = lazy(() => import('./pages/RestaurantStaffLogin'));
const Signup = lazy(() => import('./pages/Signup'));
const Legal = lazy(() => import('./pages/Legal'));
const Marketplace = lazy(() => import('./pages/Marketplace'));
const Storefront = lazy(() => import('./pages/Storefront'));
const Tracker = lazy(() => import('./pages/Tracker'));
const OrderLookup = lazy(() => import('./pages/OrderLookup'));
const RiderPage = lazy(() => import('./pages/RiderPage'));
const StaffLogin = lazy(() => import('./pages/StaffLogin'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const PlatformDashboard = lazy(() => import('./pages/PlatformDashboard'));
const ConsoleLayout = lazy(() => import('./pages/console/ConsoleLayout'));
const KitchenBoard = lazy(() => import('./pages/console/KitchenBoard'));
const KdsPage = lazy(() => import('./pages/console/KdsPage'));
const MenuPage = lazy(() => import('./pages/console/MenuPage'));
const OrdersHistory = lazy(() => import('./pages/console/OrdersHistory'));
const ReportsPage = lazy(() => import('./pages/console/ReportsPage'));
const RidersPage = lazy(() => import('./pages/console/RidersPage'));
const TeamPage = lazy(() => import('./pages/console/TeamPage'));
const SettingsPage = lazy(() => import('./pages/console/SettingsPage'));
const BillingPage = lazy(() => import('./pages/console/BillingPage'));
const RequireManager = lazy(() => import('./pages/console/RequireRole').then((m) => ({ default: m.RequireManager })));
const RequireOwner = lazy(() => import('./pages/console/RequireRole').then((m) => ({ default: m.RequireOwner })));

// Resolves :slug to a restaurant once, so every customer page can rely on `tenant`.
function TenantRoute({ forcedSlug }) {
  const { slug: routeSlug } = useParams();
  const slug = forcedSlug || routeSlug;
  const valid = !!forcedSlug || isValidTenantSlug(slug);
  const query = useQuery('getTenantBySlug', { slug }, { enabled: valid });
  if (!valid) return <NotFound />;
  if (query.loading) return <PageLoader label="Loading restaurant" />;
  if (query.error?.code === 'NOT_FOUND') return <NotFound what="restaurant" />;
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />;

  const basePath = forcedSlug ? '' : `/${query.data.tenant.slug}`;

  return <Outlet context={{ tenant: query.data.tenant, basePath }} />;
}

// Client-side fallback redirect for legacy /r/:slug/* and /restaurant/:slug/* links.
function LegacyTenantRedirect() {
  const { slug, '*': splat } = useParams();
  const location = useLocation();
  if (!isValidTenantSlug(slug)) return <NotFound />;
  const cleanSlug = slug.toLowerCase();
  const suffix = splat ? `/${splat}` : '';
  return <Navigate to={`/${cleanSlug}${suffix}${location.search || ''}`} replace />;
}

// Staff may only open their own restaurant's console; platform admins may open any.
function StaffGuard() {
  const { slug } = useParams();
  const location = useLocation();
  const session = useSession();
  const pub = useQuery('getTenantBySlug', { slug });
  const authorized = !!session && !!pub.data && (isPlatformStaff(session.role) || session.tenantId === pub.data.tenant.id);
  const admin = useQuery('getTenantAdmin', { tenantId: pub.data?.tenant.id }, { enabled: authorized });

  if (!session) return <Navigate to={`/${slug}/staff`} replace state={{ from: location.pathname }} />;
  if (pub.loading) return <PageLoader label="Opening console" />;
  if (pub.error?.code === 'NOT_FOUND') return <NotFound what="restaurant" />;
  if (!pub.data) return <ErrorState error={pub.error} onRetry={pub.refetch} />;
  if (!authorized) return <Navigate to={session.tenantSlug ? `/staff/${session.tenantSlug}/orders` : `/${slug}/staff`} replace />;
  if (admin.loading) return <PageLoader label="Opening console" />;
  if (!admin.data) return <ErrorState error={admin.error} onRetry={admin.refetch} />;
  return <Outlet context={{ tenant: admin.data.tenant }} />;
}

function PlatformGuard() {
  const session = useSession();
  if (!session || !isPlatformStaff(session.role)) return <Navigate to="/admin" replace />;
  return <Outlet />;
}

export default function App() {
  usePersistErrors();
  const hostSlug = typeof window !== 'undefined' ? detectTenantHost(window.location?.hostname) : null;

  return (
    <ErrorBoundary>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          {hostSlug ? (
            <Route path="/" element={<TenantRoute forcedSlug={hostSlug} />}>
              <Route index element={<Storefront />} />
              <Route path="track" element={<OrderLookup />} />
              <Route path="order/:token" element={<Tracker />} />
              <Route path="staff" element={<RestaurantStaffLogin />} />
            </Route>
          ) : (
            <Route path="/" element={<Landing />} />
          )}
          <Route path="/admin" element={<AdminLogin />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/locations/:city" element={<LocationPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/privacy" element={<Legal kind="privacy" />} />
          <Route path="/terms" element={<Legal kind="terms" />} />
          <Route path="/restaurants" element={<Marketplace />} />
          <Route path="/r/:slug/*" element={<LegacyTenantRedirect />} />
          <Route path="/r/:slug" element={<LegacyTenantRedirect />} />
          <Route path="/restaurant/:slug/*" element={<LegacyTenantRedirect />} />
          <Route path="/restaurant/:slug" element={<LegacyTenantRedirect />} />
          <Route path="/staff/login" element={<StaffLogin />} />
          <Route path="/staff/forgot-password" element={<ForgotPassword />} />
          <Route path="/staff/reset-password" element={<ResetPassword />} />
          <Route path="/staff/:slug" element={<StaffGuard />}>
            <Route path="kds" element={<KdsPage />} />
            <Route element={<ConsoleLayout />}>
              <Route index element={<Navigate to="orders" replace />} />
              <Route path="orders" element={<KitchenBoard />} />
              <Route path="menu" element={<MenuPage />} />
              <Route path="history" element={<RequireManager><OrdersHistory /></RequireManager>} />
              <Route path="reports" element={<RequireManager><ReportsPage /></RequireManager>} />
              <Route path="riders" element={<RequireManager><RidersPage /></RequireManager>} />
              <Route path="team" element={<RequireOwner><TeamPage /></RequireOwner>} />
              <Route path="settings" element={<RequireManager><SettingsPage /></RequireManager>} />
              <Route path="billing" element={<RequireOwner><BillingPage /></RequireOwner>} />
            </Route>
          </Route>
          <Route path="/rider/:token" element={<RiderPage />} />
          <Route path="/platform" element={<PlatformGuard />}>
            <Route index element={<PlatformDashboard />} />
          </Route>
          <Route path="/:slug" element={<TenantRoute />}>
            <Route index element={<Storefront />} />
            <Route path="track" element={<OrderLookup />} />
            <Route path="order/:token" element={<Tracker />} />
            <Route path="staff" element={<RestaurantStaffLogin />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
