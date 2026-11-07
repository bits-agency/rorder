import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Home, LayoutGrid, Store, Truck } from 'lucide-react';
import AppShell from '../components/AppShell';
import { Skeleton } from '../components/PageLoader';
import { ErrorState } from '../components/QueryState';
import { useQuery } from '../api/react';
import { formatNaira } from '../utils/pricing';
import { themeStyle } from '../utils/color';
import { useDocumentMeta } from '../utils/hooks';

// Demo-only directory of the restaurants on the platform. Customers reach a restaurant through
// its own link, so this page is not linked from any customer screen.
export default function Marketplace() {
  const query = useQuery('listPublicTenants');
  const [search, setSearch] = useState('');
  useDocumentMeta('Demo restaurants · rorder');

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = query.data?.tenants ?? [];
    return q ? all.filter((t) => [t.name, t.city, t.tagline, ...t.cuisines].some((s) => s.toLowerCase().includes(q))) : all;
  }, [query.data, search]);

  return (
    <AppShell
      title="Demo restaurants"
      search={{ value: search, onChange: setSearch, placeholder: 'Search restaurants…' }}
      nav={[
        { to: '/', icon: Home, label: 'rorder home', end: true },
        { to: '/restaurants', icon: LayoutGrid, label: 'Demo restaurants' },
        { to: '/staff/login', icon: Store, label: 'Restaurant login' },
      ]}
    >
      <section>
        <div className="section-head"><h2>Restaurants using rorder</h2><span className="tiny">{visible.length} available</span></div>
        {query.loading ? (
          <div className="tenant-grid">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height={260} radius={26} />)}</div>
        ) : query.error && !query.data ? (
          <ErrorState error={query.error} onRetry={query.refetch} />
        ) : visible.length === 0 ? (
          <div className="card empty"><b>No restaurants match “{search}”.</b><button className="btn btn-outline btn-sm" onClick={() => setSearch('')}>Clear search</button></div>
        ) : (
          <div className="tenant-grid">
            {visible.map((t) => (
              <Link key={t.id} to={`/r/${t.slug}`} className="tenant-card" style={themeStyle(t.brandColor)}>
                <div className="tenant-cover"><img src={t.heroImage} alt="" loading="lazy" /></div>
                <div className="tenant-info">
                  <h3>{t.name}</h3>
                  <p className="muted tiny">{t.cuisines.join(' • ')} · {t.city}</p>
                  <div className="row-wrap">
                    <span className="chip"><Clock size={12} /> {t.etaDelivery} min</span>
                    <span className="chip"><Truck size={12} /> from {formatNaira(t.zones.length ? Math.min(...t.zones.map((z) => z.fee)) : t.deliveryFee)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </AppShell>
  );
}
