import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Bell, MoreHorizontal, Search, X } from 'lucide-react';
import Modal from './Modal';
import { themeStyle } from '../utils/color';

// Shared chrome for every screen: logo, title, search, bell, profile, floating sidebar
// on desktop, and a sleek fixed footer navigation bar on mobile screens.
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
  const [showMore, setShowMore] = useState(false);

  return (
    <div className={`frame${rail ? ' has-rail' : ''}`} style={themed}>
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="topbar">
        <div className="logo">
          <span className="logo-mark" aria-hidden="true" style={{ overflow: 'hidden' }}>
            {tenant?.logo ? (
              <img src={tenant.logo} alt="" className="logo-img" />
            ) : (
              <img src="/rorder-logo.png" alt="rorder" className="logo-img" style={{ objectFit: 'contain' }} />
            )}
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

      {/* Desktop Sidebar */}
      <aside className="sidebar desktop-sidebar">
        <NavGroup items={nav} />
        {navSecondary.length > 0 && <NavGroup items={navSecondary} />}
      </aside>

      {/* Mobile Footer Navigation Bar */}
      <nav className="mobile-bottom-bar" aria-label="Mobile Navigation">
        {nav.map(({ to, onClick, icon: Icon, label, end, badge, active }) =>
          to ? (
            <NavLink
              key={label}
              to={to}
              end={end}
              className={({ isActive }) => `mobile-nav-tab${isActive ? ' active' : ''}`}
            >
              <div className="mobile-nav-icon-wrap">
                <Icon size={19} />
                {badge && <span className="dot" />}
              </div>
              <span className="mobile-nav-label">{label}</span>
            </NavLink>
          ) : (
            <button
              key={label}
              type="button"
              onClick={onClick}
              className={`mobile-nav-tab${active ? ' active' : ''}`}
            >
              <div className="mobile-nav-icon-wrap">
                <Icon size={19} />
                {badge && <span className="dot" />}
              </div>
              <span className="mobile-nav-label">{label}</span>
            </button>
          ),
        )}

        {navSecondary.length > 0 && (
          <button
            type="button"
            onClick={() => setShowMore(true)}
            className={`mobile-nav-tab${showMore ? ' active' : ''}`}
          >
            <div className="mobile-nav-icon-wrap">
              <MoreHorizontal size={19} />
            </div>
            <span className="mobile-nav-label">More</span>
          </button>
        )}
      </nav>

      {/* More Options Modal for Mobile */}
      {showMore && (
        <Modal label="More navigation options" onClose={() => setShowMore(false)} width={380}>
          <div style={{ display: 'grid', gap: 8, padding: 4 }}>
            <h2 style={{ fontSize: '1.05rem', marginBottom: 4 }}>Quick Navigation</h2>
            {navSecondary.map(({ to, onClick, icon: Icon, label, badge }) =>
              to ? (
                <NavLink
                  key={label}
                  to={to}
                  onClick={() => setShowMore(false)}
                  className={({ isActive }) => `btn btn-block ${isActive ? 'btn-primary' : 'btn-light'}`}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 12, padding: '11px 16px', fontSize: '0.9rem' }}
                >
                  <Icon size={18} />
                  <span style={{ flex: 1, textAlign: 'left' }}>{label}</span>
                  {badge && <span className="dot" />}
                </NavLink>
              ) : (
                <button
                  key={label}
                  type="button"
                  onClick={() => { setShowMore(false); onClick?.(); }}
                  className="btn btn-light btn-block"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 12, padding: '11px 16px', fontSize: '0.9rem', color: label === 'Sign out' ? 'var(--bad, #dc2626)' : undefined }}
                >
                  <Icon size={18} />
                  <span style={{ flex: 1, textAlign: 'left' }}>{label}</span>
                  {badge && <span className="dot" />}
                </button>
              ),
            )}
          </div>
        </Modal>
      )}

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
