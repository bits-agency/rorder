import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, MapPin, Menu, MessageCircle, ShieldCheck, Store, X } from 'lucide-react';
import { LOCATIONS } from '../data/locations';
import { SITE } from '../data/site';
import { useDocumentMeta } from '../utils/hooks';
import './landing.css';

const YEAR = new Date().getFullYear();

export default function AboutPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  useDocumentMeta(
    'About Roder (roder.com.ng) — Built by BAMIETECH IT SOLUTIONS for Nigerian Restaurants',
    undefined,
    '/rorder-logo.png',
    {
      description: 'Learn about Roder (roder.com.ng), the 0%-commission direct online food ordering, kitchen display, and rider dispatch platform built by BAMIETECH IT SOLUTIONS for restaurants in Nigeria.',
      canonical: 'https://roder.com.ng/about',
    },
  );

  return (
    <div className="mk">
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="mk-nav">
        <div className="mk-wrap mk-nav-inner">
          <Link to="/" className="mk-logo" aria-label="roder home" style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <img src="/rorder-logo.png" alt="roder" style={{ height: 34, width: 'auto', borderRadius: 8, objectFit: 'contain' }} />
          </Link>
          <nav className="mk-links" aria-label="Sections">
            <Link to="/">Home</Link>
            <Link to="/pricing">Pricing</Link>
            <Link to="/about" style={{ fontWeight: 700, color: 'var(--brand-strong)' }}>About</Link>
            <Link to="/restaurants">Restaurants</Link>
          </nav>
          <div className="mk-nav-cta">
            <Link to="/staff/login" className="mk-signin-link">Sign in</Link>
            <Link to="/signup" className="btn btn-primary btn-sm">Start free pilot</Link>
            <button
              type="button"
              className="mk-menu-btn"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav className="mk-mobile-drawer" aria-label="Mobile menu">
            <Link to="/" onClick={() => setMenuOpen(false)}>Home</Link>
            <Link to="/pricing" onClick={() => setMenuOpen(false)}>Pricing</Link>
            <Link to="/about" onClick={() => setMenuOpen(false)} style={{ color: 'var(--brand-strong)', fontWeight: 700 }}>About</Link>
            <Link to="/restaurants" onClick={() => setMenuOpen(false)}>Restaurants</Link>
            <Link to="/staff/login" onClick={() => setMenuOpen(false)}>Sign in</Link>
            <Link to="/signup" className="btn btn-primary btn-block" onClick={() => setMenuOpen(false)}>Start free pilot</Link>
          </nav>
        )}
      </header>

      <main id="main" tabIndex={-1}>
        <section className="mk-hero">
          <div className="mk-wrap" style={{ maxWidth: 880 }}>
            <span className="mk-eyebrow">About Roder · Built by BAMIETECH IT SOLUTIONS</span>
            <h1>Direct online ordering software built for <em>restaurants in Nigeria.</em></h1>
            <p className="mk-lead" style={{ maxWidth: '64ch' }}>
              Roder (<b>roder.com.ng</b>) exists so independent Nigerian restaurants, grills, bakeries, lounges, and cloud kitchens can take online delivery and pickup orders directly — without losing 20%–30% of every meal to aggregator commissions or drowning in messy WhatsApp DMs.
            </p>
            <div className="mk-cta-row">
              <Link to="/signup" className="btn btn-primary">Start 25 Free Orders</Link>
              <Link to="/pricing" className="btn btn-outline">View Transparent Pricing</Link>
            </div>
          </div>
        </section>

        <section className="mk-section alt">
          <div className="mk-wrap" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 18 }}>
            <article className="mk-card">
              <div className="mk-icon"><Store size={22} /></div>
              <h3>What Roder Is</h3>
              <p>A complete direct ordering website, loud Kitchen Display Screen (KDS), 1-tap WhatsApp rider dispatch tool, and daily sales + cash reconciliation dashboard that works on any phone or tablet browser.</p>
            </article>
            <article className="mk-card">
              <div className="mk-icon"><ShieldCheck size={22} /></div>
              <h3>What Roder Is Not</h3>
              <p>Roder is not a food marketplace or dispatch bike fleet. We never compete with your restaurant, never hold your customer bank transfers, and never charge per-order commission.</p>
            </article>
            <article className="mk-card">
              <div className="mk-icon"><Check size={22} /></div>
              <h3>Built for Nigerian Realities</h3>
              <p>Designed from day one for Cash on Delivery, direct Naira bank transfers, neighbourhood delivery-area fees, Pay-Bikeman-on-Arrival mode, 4-digit delivery confirmation PINs, and WAT reporting.</p>
            </article>
          </div>
        </section>

        <section className="mk-section">
          <div className="mk-wrap" style={{ maxWidth: 920 }}>
            <span className="mk-eyebrow">Nationwide Coverage</span>
            <h2>Serving restaurants across Nigeria</h2>
            <p className="mk-lead">Explore how restaurants in major Nigerian cities use Roder to keep 100% of their food sales:</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginTop: 24 }}>
              {LOCATIONS.map((loc) => (
                <Link key={loc.slug} to={`/locations/${loc.slug}`} className="mk-card" style={{ padding: '16px 18px', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <MapPin size={18} style={{ color: 'var(--brand-strong)', flex: 'none' }} />
                  <div>
                    <b style={{ display: 'block', fontSize: '0.96rem' }}>Restaurants in {loc.city}</b>
                    <span className="tiny muted">{loc.state}</span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section className="mk-section alt">
          <div className="mk-wrap" style={{ maxWidth: 820 }}>
            <div className="mk-card" style={{ display: 'grid', gap: 12 }}>
              <h2 style={{ fontSize: '1.45rem' }}>Company &amp; Contact Information</h2>
              <p className="muted">
                <b>Product:</b> Roder (<code>https://roder.com.ng</code>)<br />
                <b>Operator:</b> BAMIETECH IT SOLUTIONS (Nigeria)<br />
                <b>WhatsApp &amp; Phone:</b> {SITE.phone} (+234 913 644 7931)<br />
                <b>Email:</b> {SITE.email}
              </p>
              <div className="row-wrap">
                <a className="btn btn-primary btn-sm" href={`https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent('Hello BAMIETECH, I want to learn more about Roder for my restaurant.')}`} target="_blank" rel="noreferrer">
                  <MessageCircle size={15} /> Chat on WhatsApp
                </a>
                <Link to="/signup" className="btn btn-outline btn-sm">Create Free Restaurant Account</Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="mk-footer">
        <div className="mk-wrap">
          <span className="tiny muted">© {YEAR} roder by BAMIETECH IT SOLUTIONS. All rights reserved.</span>
          <Link to="/">Home</Link>
          <Link to="/pricing">Pricing</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
        </div>
      </footer>
    </div>
  );
}
