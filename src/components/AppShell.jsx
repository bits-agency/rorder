import { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ArrowLeft, Bell, ChevronRight, MoreHorizontal, Search, X } from 'lucide-react';
import Modal from './Modal';
import { themeStyle } from '../utils/color';

// Shared chrome for every screen: logo, title, search, bell, profile, floating sidebar
// on desktop, and a sleek fixed footer navigation bar on mobile screens.
export default function AppShell({
  tenant,
  title,
  backTo,
  nav = [],
  navSecondary = [],
  search,
  bell,
  profile,
  rail,
  children,
}) {
  const navigate = useNavigate();
  const themed = tenant ? themeStyle(tenant.brandColor) : undefined;
  const [showMore, setShowMore] = useState(false);

  // Propagate the active restaurant's brand CSS tokens to :root so portaled modals,
  // dialogs, and buttons rendered inside document.body inherit the restaurant's exact colour.
  useEffect(() => {
    if (!tenant?.brandColor || typeof document === 'undefined') return undefined;
    const root = document.documentElement.style;
    const tokens = themeStyle(tenant.brandColor);
    const entries = Object.entries(tokens);
    const prev = entries.map(([k]) => [k, root.getPropertyValue(k)]);
    for (const [k, v] of entries) root.setProperty(k, v);
    return () => {
      for (const [k, old] of prev) {
        if (old) root.setProperty(k, old);
        else root.removeProperty(k);
      }
    };
  }, [tenant?.brandColor]);
  const mobilePrimary = nav.length > 4 ? nav.slice(0, 4) : nav;
  const mobileMoreItems = [...(nav.length > 4 ? nav.slice(4) : []), ...navSecondary];

  return (
    <div className={`frame${rail ? ' has-rail' : ''}`} style={themed}>
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="topbar">
        <div className="topbar-brand-row">
          {backTo && (
            <button
              type="button"
              className="icon-btn mobile-back-btn"
              onClick={() => (backTo === -1 ? navigate(-1) : navigate(backTo))}
              aria-label="Go back"
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <div className="logo">
            <span className="logo-mark" aria-hidden="true" style={{ overflow: 'hidden' }}>
              {tenant?.logo ? (
                <img src={tenant.logo} alt="" className="logo-img" />
              ) : (
                <img src="/rorder-logo.png" alt="roder" className="logo-img" style={{ objectFit: 'contain' }} />
              )}
            </span>
            <span className="logo-text">
              {tenant ? tenant.name : 'roder'}
              <small>{tenant ? tenant.city : 'Food ordering platform'}</small>
            </span>
          </div>
          <div className="mobile-header-actions">
            {bell && (
              <button className="icon-btn" onClick={bell.onClick} aria-label={bell.count > 0 ? `Notifications, ${bell.count} new` : 'Notifications'}>
                <Bell size={18} />
                {bell.count > 0 && <span className="dot">{bell.count}</span>}
              </button>
            )}
            {profile && (
              <span className="avatar" aria-hidden="true">{profile.name.slice(0, 1).toUpperCase()}</span>
            )}
          </div>
        </div>

        <div className="topbar-pill">
          <h1>{title}</h1>
          {search && (
            <label className="searchbar">
              <Search size={17} aria-hidden="true" />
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
            <button className="icon-btn desktop-only-action" onClick={bell.onClick} aria-label={bell.count > 0 ? `Notifications, ${bell.count} new` : 'Notifications'} style={search ? undefined : { marginLeft: 'auto' }}>
              <Bell size={19} />
              {bell.count > 0 && <span className="dot">{bell.count}</span>}
            </button>
          )}
          {profile && (
            <div className="profile desktop-only-action" style={!search && !bell ? { marginLeft: 'auto' } : undefined}>
              <span className="avatar">{profile.name.slice(0, 1).toUpperCase()}</span>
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
        {mobilePrimary.map(({ to, onClick, icon: Icon, label, end, badge, active }) =>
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

        {mobileMoreItems.length > 0 && (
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
        <Modal label="More navigation options" onClose={() => setShowMore(false)} width={380} className="more-sheet">
          <div className="more-sheet-head">
            <h2>More</h2>
            <button type="button" className="icon-btn" onClick={() => setShowMore(false)} aria-label="Close menu">
              <X size={18} />
            </button>
          </div>
          <div className="more-sheet-list">
            {mobileMoreItems.map(({ to, onClick, icon: Icon, label, badge }) =>
              to ? (
                <NavLink
                  key={label}
                  to={to}
                  onClick={() => setShowMore(false)}
                  className={({ isActive }) => `more-sheet-item${isActive ? ' active' : ''}`}
                >
                  <span className="more-sheet-icon"><Icon size={18} /></span>
                  <span className="more-sheet-label">{label}</span>
                  {badge && <span className="dot" />}
                  <ChevronRight size={16} className="more-sheet-chevron" aria-hidden="true" />
                </NavLink>
              ) : (
                <button
                  key={label}
                  type="button"
                  onClick={() => { setShowMore(false); onClick?.(); }}
                  className={`more-sheet-item${label === 'Sign out' ? ' danger' : ''}`}
                >
                  <span className="more-sheet-icon"><Icon size={18} /></span>
                  <span className="more-sheet-label">{label}</span>
                  {badge && <span className="dot" />}
                  <ChevronRight size={16} className="more-sheet-chevron" aria-hidden="true" />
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
