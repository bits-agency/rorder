import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, MapPin, Menu, MessageCircle, X } from 'lucide-react';
import { LOCATIONS, getLocationBySlug } from '../data/locations';
import { SITE } from '../data/site';
import { useDocumentMeta } from '../utils/hooks';
import NotFound from './NotFound';
import './landing.css';

const YEAR = new Date().getFullYear();

export default function LocationPage() {
  const { city } = useParams();
  const loc = getLocationBySlug(city);
  const [menuOpen, setMenuOpen] = useState(false);

  useDocumentMeta(
    loc ? loc.title : 'Location not found · roder',
    undefined,
    '/rorder-logo.png',
    loc ? { description: loc.description, canonical: `https://roder.com.ng/locations/${loc.slug}` } : undefined,
  );

  if (!loc) return <NotFound />;

  const otherCities = LOCATIONS.filter((l) => l.slug !== loc.slug);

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
            <Link to="/about">About</Link>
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
            <Link to="/about" onClick={() => setMenuOpen(false)}>About</Link>
            <Link to="/restaurants" onClick={() => setMenuOpen(false)}>Restaurants</Link>
            <Link to="/staff/login" onClick={() => setMenuOpen(false)}>Sign in</Link>
            <Link to="/signup" className="btn btn-primary btn-block" onClick={() => setMenuOpen(false)}>Start free pilot</Link>
          </nav>
        )}
      </header>

      <main id="main" tabIndex={-1}>
        <section className="mk-hero">
          <div className="mk-wrap" style={{ maxWidth: 880 }}>
            <nav aria-label="Breadcrumb" className="tiny muted" style={{ marginBottom: 10 }}>
              <Link to="/" style={{ textDecoration: 'underline' }}>Roder Home</Link> / <span>{loc.city}, {loc.state}</span>
            </nav>
            <span className="mk-eyebrow">Online Ordering for Restaurants in {loc.city}</span>
            <h1>{loc.headline}</h1>
            <p className="mk-lead" style={{ maxWidth: '62ch' }}>{loc.intro}</p>
            <div className="mk-cta-row">
              <Link to="/signup" className="btn btn-primary">Start 25 Free Orders in {loc.city}</Link>
              <a
                className="btn btn-outline"
                href={`https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent(`Hello Roder, I run a restaurant in ${loc.city} and want to start my Free Pilot.`)}`}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircle size={16} /> Book a {loc.city} Demo
              </a>
            </div>
            <div className="mk-trust">
              <span><Check size={16} /> 0% commission forever</span>
              <span><Check size={16} /> Cash &amp; direct bank transfer</span>
              <span><Check size={16} /> First 25 orders 100% free</span>
            </div>
          </div>
        </section>

        <section className="mk-section alt">
          <div className="mk-wrap" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
            <div className="mk-card">
              <h2 style={{ fontSize: '1.3rem', marginBottom: 12 }}>Why {loc.city} restaurants switch to Roder</h2>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 12 }}>
                {loc.highlights.map((item) => (
                  <li key={item} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: '0.94rem', color: 'var(--ink-2)' }}>
                    <Check size={17} style={{ color: 'var(--ok)', flex: 'none', marginTop: 3 }} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mk-card">
              <h2 style={{ fontSize: '1.3rem', marginBottom: 12 }}>{loc.city} areas &amp; neighbourhoods supported</h2>
              <p className="tiny muted" style={{ marginBottom: 12 }}>
                Set custom delivery fees per neighbourhood or enable Pay Bikeman on Arrival across {loc.state}:
              </p>
              <div className="row-wrap" style={{ gap: 8 }}>
                {loc.areas.map((area) => (
                  <span key={area} className="chip"><MapPin size={12} /> {area}</span>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="mk-section">
          <div className="mk-wrap">
            <div className="mk-center">
              <span className="mk-eyebrow">{loc.city} Restaurant FAQ</span>
              <h2>Common questions from {loc.city} restaurant owners</h2>
            </div>
            <div className="mk-faq">
              {loc.faqs.map((faq) => (
                <details key={faq.q} open>
                  <summary>{faq.q}</summary>
                  <p>{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="mk-section alt">
          <div className="mk-wrap" style={{ maxWidth: 920 }}>
            <h2 style={{ fontSize: '1.35rem', marginBottom: 14 }}>Also serving restaurants across Nigeria</h2>
            <div className="row-wrap" style={{ gap: 10 }}>
              {otherCities.map((other) => (
                <Link key={other.slug} to={`/locations/${other.slug}`} className="btn btn-outline btn-sm">
                  Restaurants in {other.city}
                </Link>
              ))}
              <Link to="/about" className="btn btn-light btn-sm">About Roder</Link>
              <Link to="/pricing" className="btn btn-light btn-sm">View Pricing</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="mk-footer">
        <div className="mk-wrap">
          <span className="tiny muted">© {YEAR} roder by BAMIETECH IT SOLUTIONS. All rights reserved.</span>
          <Link to="/">Home</Link>
          <Link to="/about">About</Link>
          <Link to="/pricing">Pricing</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
        </div>
      </footer>
    </div>
  );
}
