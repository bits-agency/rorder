import { NavLink } from 'react-router-dom';
import { Bell, Search, UtensilsCrossed, X } from 'lucide-react';
import { themeStyle } from '../utils/color';

// Shared chrome for every screen: logo, title, search, bell, profile, floating sidebar
// and an optional right rail. A tenant passes its brand colour, which re-themes the
// whole subtree through the --brand CSS variable.

export default function AppShell({
  tenant,
  title,
  nav = [],
  navSecondary = [],
  search,
  bell,
  profile,
  rail,
  children,
}) {
  const themed = tenant ? themeStyle(tenant.brandColor) : undefined;

  return (
    <div className={`frame${rail ? ' has-rail' : ''}`} style={themed}>
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="topbar">
        <div className="logo">
          <span className="logo-mark" aria-hidden="true">
            {tenant?.logo ? <img src={tenant.logo} alt="" className="logo-img" /> : <UtensilsCrossed size={22} />}
          </span>
          <span>
            {tenant ? tenant.name : 'rorder'}
            <small>{tenant ? tenant.city : 'Food ordering platform'}</small>
          </span>
        </div>

        <div className="topbar-pill">
          <h1>{title}</h1>
          {search && (
            <label className="searchbar">
              <Search size={18} aria-hidden="true" />
              <input
                type="search"
                aria-label={search.placeholder}
                placeholder={search.placeholder}
                value={search.value}
                onChange={(e) => search.onChange(e.target.value)}
              />

              {search.value ? (
                <button
                  type="button"
                  onClick={() => search.onChange('')}
                  aria-label="Clear search"
                  style={{ background: 'none', border: 0, padding: '0 4px', cursor: 'pointer', display: 'grid', placeItems: 'center', color: 'var(--ink-2)' }}
                >
                  <X size={15} />
                </button>
              ) : null}

            </label>
          )}
          {bell && (
            <button className="icon-btn" onClick={bell.onClick} aria-label={bell.count > 0 ? `Notifications, ${bell.count} new` : 'Notifications'} style={search ? undefined : { marginLeft: 'auto' }}>
              <Bell size={19} />
              {bell.count > 0 && <span className="dot">{bell.count}</span>}
            </button>
          )}
          {profile && (
            <div className="profile" style={!search && !bell ? { marginLeft: 'auto' } : undefined}>
              <span className="avatar">{profile.name.slice(0, 1)}</span>
              <div>
                <b>{profile.name}</b>
                <small>{profile.subtitle}</small>
              </div>
            </div>
          )}
        </div>
      </header>

      <aside className="sidebar">
        <NavGroup items={nav} />
        {navSecondary.length > 0 && <NavGroup items={navSecondary} />}
      </aside>

      <main id="main" tabIndex={-1} className="main">{children}</main>
      {rail && <aside className="rail">{rail}</aside>}
    </div>
  );
}

function NavGroup({ items }) {
  return (
    <nav className="nav-group">
      {items.map(({ to, onClick, icon: Icon, label, end, badge, active }) =>
        to ? (
          <NavLink key={label} to={to} end={end} title={label} aria-label={label}
            className={({ isActive }) => `nav-btn${isActive ? ' active' : ''}`}>
            <Icon size={21} />
            {badge && <span className="dot" />}
          </NavLink>
        ) : (
          <button key={label} onClick={onClick} title={label} aria-label={label}
            className={`nav-btn${active ? ' active' : ''}`}>
            <Icon size={21} />
            {badge && <span className="dot" />}
          </button>
        ),
      )}
    </nav>
  );
}
