import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Menu, MessageCircle, X } from 'lucide-react';
import { BILLING_CYCLES, PLANS, calculateSavings, getPlanPrice } from '../data/plans';
import { SITE } from '../data/site';
import { formatNaira } from '../utils/pricing';
import { useDocumentMeta } from '../utils/hooks';
import './landing.css';

const YEAR = new Date().getFullYear();

const PRICING_FAQS = [
  {
    q: 'Do you really take 0% commission on orders?',
    a: 'Yes, 100% zero commission. Unlike delivery aggregators who take 20% to 30% from every plate of food, rorder charges a flat subscription. Every Naira your customers pay belongs entirely to your restaurant.',
  },
  {
    q: 'What happens when my 25 free orders end on the Free Pilot?',
    a: 'Your kitchen data, menu, and link are never deleted. When you hit 25 orders, your online checkout simply pauses with a polite message directing customers to call or WhatsApp your restaurant directly. You can upgrade to Growth with one click via Paystack to unlock unlimited orders immediately.',
  },
  {
    q: 'How does the 6-month and yearly billing discount work?',
    a: 'Paying upfront for 6 months gives you an immediate 15% discount. Choosing the 1-year annual plan saves you 25% (giving you 3 whole months completely free) and protects your restaurant from any future subscription price increases.',
  },
  {
    q: 'Do I need special kitchen hardware or printers to use rorder?',
    a: 'No special hardware is required. rorder runs in any web browser on any standard Android tablet, iPad, kitchen laptop, or smartphone. If you already have a thermal POS receipt printer, rorder supports direct 80mm ticket printing in 1 click.',
  },
  {
    q: 'Can my customers pay by cash and bank transfer?',
    a: 'Yes. Customers can pay Cash on Delivery or transfer money directly into your own restaurant’s bank account. On the Growth and Enterprise plans, you can also connect your Paystack account to accept instant online debit card payments.',
  },
  {
    q: 'How does custom subdomain and custom domain work?',
    a: 'On the Free Pilot, your link is rorder.shop/r/your-restaurant. On the Growth plan, you get your own branded subdomain (yourname.rorder.shop). On the Enterprise plan, we help you link your completely custom domain (orders.yourrestaurant.com) with an automated free SSL certificate.',
  },
];

export default function PricingPage() {
  const [cycle, setCycle] = useState('monthly'); // 'monthly' | 'half_yearly' | 'yearly'
  const [menuOpen, setMenuOpen] = useState(false);
  useDocumentMeta('Pricing & Plans (0% Commission) · rorder by BAMIETECH', undefined, '/rorder-logo.png');

  const waLink = (text) => `https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent(text)}`;

  return (
    <div className="mk">
      <a href="#main" className="skip-link">Skip to content</a>

      {/* Navigation Header */}
      <header className="mk-nav">
        <div className="mk-wrap mk-nav-inner">
          <Link to="/" className="mk-logo" aria-label="rorder home" style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <img src="/rorder-logo.png" alt="rorder" style={{ height: 34, width: 'auto', borderRadius: 8, objectFit: 'contain' }} />
          </Link>
          <nav className="mk-links" aria-label="Sections">
            <Link to="/#how">How it works</Link>
            <Link to="/#features">Features</Link>
            <Link to="/pricing" style={{ fontWeight: 700, color: 'var(--brand-strong)' }}>Pricing</Link>
            <a href="#faq">FAQ</a>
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
            <Link to="/#how" onClick={() => setMenuOpen(false)}>How it works</Link>
            <Link to="/#features" onClick={() => setMenuOpen(false)}>Features</Link>
            <Link to="/pricing" onClick={() => setMenuOpen(false)} style={{ color: 'var(--brand-strong)', fontWeight: 700 }}>Pricing</Link>
            <a href="#faq" onClick={() => setMenuOpen(false)}>FAQ</a>
            <Link to="/staff/login" onClick={() => setMenuOpen(false)}>Sign in</Link>
            <Link to="/signup" className="btn btn-primary btn-block" onClick={() => setMenuOpen(false)}>Start free pilot</Link>
          </nav>
        )}
      </header>

      <main id="main" tabIndex={-1}>
        {/* Hero Section */}
        <section className="mk-hero" style={{ paddingBottom: 20 }}>
          <div className="mk-wrap mk-center" style={{ maxWidth: 840 }}>
            <span className="mk-eyebrow">Fair, Transparent Pricing</span>
            <h1 style={{ fontSize: 'clamp(2.1rem, 4vw, 3.2rem)', lineHeight: 1.15 }}>
              Zero commission on orders.<br />
              <em>Keep 100% of your food sales.</em>
            </h1>
            <p className="mk-lead" style={{ marginTop: 12 }}>
              Stop losing 25% of your food revenue to delivery apps. Start free with 25 pilot orders, then choose a flat monthly, 6-month, or yearly plan that fits your kitchen.
            </p>

            {/* Cycle Switcher Tabs */}
            <div
              style={{
                display: 'inline-flex',
                background: '#f1f5f9',
                padding: 4,
                borderRadius: 999,
                margin: '28px auto 0 auto',
                border: '1px solid var(--line)',
                gap: 4,
                flexWrap: 'wrap',
                justifyContent: 'center',
              }}
              role="tablist"
              aria-label="Billing frequency"
            >
              {BILLING_CYCLES.map((c) => {
                const active = cycle === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setCycle(c.id)}
                    style={{
                      padding: '8px 18px',
                      borderRadius: 999,
                      border: 0,
                      background: active ? 'var(--ink)' : 'transparent',
                      color: active ? '#fff' : 'var(--ink-2)',
                      fontWeight: 600,
                      fontSize: '0.86rem',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <span>{c.label}</span>
                    {c.tag && (
                      <span
                        style={{
                          background: active ? 'var(--brand)' : 'var(--brand-soft)',
                          color: active ? 'var(--brand-ink)' : 'var(--brand-deep)',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          padding: '1px 6px',
                          borderRadius: 999,
                        }}
                      >
                        {c.tag}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Pricing Cards Grid */}
        <section className="mk-section" style={{ paddingTop: 10 }}>
          <div className="mk-wrap">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
                gap: 24,
                alignItems: 'stretch',
              }}
            >
              {PLANS.map((plan) => {
                const price = getPlanPrice(plan.id, cycle);
                const savings = calculateSavings(plan.id, cycle);
                const isGrowth = plan.id === 'growth';

                return (
                  <article
                    key={plan.id}
                    style={{
                      background: '#fff',
                      border: isGrowth ? '2px solid var(--brand)' : '1px solid var(--line)',
                      borderRadius: 'var(--r-lg)',
                      padding: '30px 24px',
                      display: 'flex',
                      flexDirection: 'column',
                      boxShadow: isGrowth ? '0 10px 25px -5px rgba(249, 115, 22, 0.15)' : 'var(--shadow-sm)',
                      position: 'relative',
                    }}
                  >
                    {isGrowth && (
                      <div
                        style={{
                          position: 'absolute',
                          top: -13,
                          left: '50%',
                          transform: 'translateX(-50%)',
                          background: 'var(--brand)',
                          color: 'var(--brand-ink)',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          padding: '3px 12px',
                          borderRadius: 999,
                          letterSpacing: '0.04em',
                          textTransform: 'uppercase',
                        }}
                      >
                        Most Popular for Restaurants
                      </div>
                    )}

                    <div style={{ marginBottom: 16 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <h3 style={{ fontSize: '1.4rem', margin: 0 }}>{plan.name}</h3>
                        <span className={`chip ${isGrowth ? 'chip-brand' : ''}`} style={{ fontSize: '0.76rem' }}>
                          {plan.badge}
                        </span>
                      </div>
                      <p className="muted" style={{ fontSize: '0.86rem', marginTop: 6, minHeight: 40 }}>
                        {plan.tagline}
                      </p>
                    </div>

                    {/* Price Block */}
                    <div style={{ paddingBottom: 16, borderBottom: '1px solid var(--line)', marginBottom: 20 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                        <span style={{ fontSize: '2.3rem', fontWeight: 800, color: 'var(--ink)' }}>
                          {price === 0 ? 'Free' : formatNaira(price)}
                        </span>
                        {price > 0 && (
                          <span className="muted" style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                            {cycle === 'monthly' ? '/ month' : cycle === 'half_yearly' ? '/ 6 months' : '/ year'}
                          </span>
                        )}
                      </div>

                      {savings > 0 && (
                        <p style={{ margin: '6px 0 0 0', fontSize: '0.8rem', color: 'var(--green-700, #15803d)', fontWeight: 600 }}>
                          ✓ Save {formatNaira(savings)} with {cycle === 'half_yearly' ? '6-month' : 'annual'} billing
                        </p>
                      )}
                    </div>

                    {/* Key Specs */}
                    <div style={{ display: 'grid', gap: 6, marginBottom: 20, fontSize: '0.85rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span className="muted">Order limit:</span>
                        <b>{plan.orderCap === Infinity ? 'Unlimited orders' : `${plan.orderCap} orders total`}</b>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span className="muted">Staff access:</span>
                        <b>{plan.staffCap === Infinity ? 'Unlimited staff' : `${plan.staffCap} user login`}</b>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span className="muted">Web link:</span>
                        <code style={{ fontSize: '0.78rem' }}>{plan.domainType}</code>
                      </div>
                    </div>

                    {/* Features list */}
                    <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 24px 0', display: 'grid', gap: 10, flex: 1 }}>
                      {plan.features.map((f, i) => (
                        <li
                          key={i}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            fontSize: '0.86rem',
                            color: f.included ? 'var(--ink)' : '#94a3b8',
                            textDecoration: f.included ? 'none' : 'line-through',
                          }}
                        >
                          {f.included ? (
                            <Check size={16} style={{ color: 'var(--green-600, #16a34a)', flexShrink: 0 }} />
                          ) : (
                            <X size={15} style={{ color: '#cbd5e1', flexShrink: 0 }} />
                          )}
                          <span>{f.text}</span>
                        </li>
                      ))}
                    </ul>

                    {/* Action Button */}
                    <Link
                      to={`/signup?plan=${plan.id}${plan.id !== 'free' ? `&cycle=${cycle}` : ''}`}
                      className={`btn btn-block ${isGrowth ? 'btn-primary' : 'btn-outline'}`}
                      style={{ padding: '12px', fontSize: '0.92rem', textAlign: 'center' }}
                    >
                      {plan.id === 'free'
                        ? 'Start 25 Free Orders'
                        : plan.id === 'growth'
                        ? 'Choose Growth Plan'
                        : 'Choose Enterprise Plan'}
                    </Link>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Full Feature Comparison Table */}
        <section className="mk-section alt">
          <div className="mk-wrap">
            <div className="mk-center" style={{ maxWidth: 680, marginBottom: 30 }}>
              <span className="mk-eyebrow">Detailed Matrix</span>
              <h2>Compare plan features side-by-side</h2>
              <p className="mk-lead">Every plan includes 0% commission on food sales and our loud kitchen display system.</p>
            </div>

            <div style={{ overflowX: 'auto', background: '#fff', borderRadius: 'var(--r-lg)', border: '1px solid var(--line)', padding: '12px 18px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: 620 }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--line)' }}>
                    <th style={{ padding: '16px 12px', width: '40%' }}>Core Capabilities</th>
                    <th style={{ padding: '16px 12px', textAlign: 'center' }}>Free Pilot</th>
                    <th style={{ padding: '16px 12px', textAlign: 'center', color: 'var(--brand-strong)' }}>Growth</th>
                    <th style={{ padding: '16px 12px', textAlign: 'center' }}>Enterprise</th>
                  </tr>
                </thead>
                <tbody style={{ fontSize: '0.88rem' }}>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '12px' }}>Order Volume</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>25 orders total</td>
                    <td style={{ padding: '12px', textAlign: 'center', fontWeight: 600 }}>Unlimited</td>
                    <td style={{ padding: '12px', textAlign: 'center', fontWeight: 600 }}>Unlimited</td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '12px' }}>Platform Commission</td>
                    <td style={{ padding: '12px', textAlign: 'center', color: '#16a34a', fontWeight: 700 }}>0%</td>
                    <td style={{ padding: '12px', textAlign: 'center', color: '#16a34a', fontWeight: 700 }}>0%</td>
                    <td style={{ padding: '12px', textAlign: 'center', color: '#16a34a', fontWeight: 700 }}>0%</td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '12px' }}>Staff Accounts</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>1 (Owner only)</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>Up to 3 staff</td>
                    <td style={{ padding: '12px', textAlign: 'center', fontWeight: 600 }}>Unlimited</td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '12px' }}>Kitchen Display Screen (KDS)</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>✓</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>✓</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>Multi-station</td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '12px' }}>Web URL Type</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>Shared link</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>Subdomain</td>
                    <td style={{ padding: '12px', textAlign: 'center', fontWeight: 600 }}>Custom Domain</td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '12px' }}>Payments Supported</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>Cash & Transfer</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>Card, Cash, Transfer</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>Card, Cash, Transfer</td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '12px' }}>Rider Cash Reconciliation</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>—</td>
                    <td style={{ padding: '12px', textAlign: 'center', color: '#16a34a' }}>✓</td>
                    <td style={{ padding: '12px', textAlign: 'center', color: '#16a34a' }}>✓</td>
                  </tr>
                  <tr>
                    <td style={{ padding: '12px' }}>Customer Support</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>Standard Email</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>WhatsApp Support</td>
                    <td style={{ padding: '12px', textAlign: 'center', fontWeight: 600 }}>VIP Priority Line</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Pricing FAQs */}
        <section id="faq" className="mk-section">
          <div className="mk-wrap mk-center" style={{ maxWidth: 760 }}>
            <span className="mk-eyebrow">Frequently Asked</span>
            <h2>Billing & Subscription Questions</h2>
            <div className="mk-faq" style={{ textAlign: 'left', marginTop: 24 }}>
              {PRICING_FAQS.map((faq, i) => (
                <details key={i}>
                  <summary style={{ fontWeight: 600 }}>{faq.q}</summary>
                  <p className="muted" style={{ marginTop: 8, lineHeight: 1.6 }}>{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Call to action band */}
        <section className="mk-section" style={{ paddingTop: 0 }}>
          <div className="mk-wrap">
            <div className="mk-cta-band">
              <div>
                <h2>Ready to start your 25 free orders?</h2>
                <p className="mk-lead">Set up your restaurant menu in 5 minutes. No credit card required to begin.</p>
                <div style={{ display: 'flex', gap: 12, marginTop: 20, flexWrap: 'wrap' }}>
                  <Link to="/signup" className="btn btn-light">Start your free pilot</Link>
                  {SITE.whatsapp && (
                    <a className="btn btn-outline" style={{ borderColor: 'rgba(255,255,255,0.4)', color: '#fff' }} href={waLink('Hello, I have a question about rorder pricing.')} target="_blank" rel="noreferrer">
                      <MessageCircle size={16} /> Chat with sales on WhatsApp
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* SEO Rich Footer */}
      <footer className="mk-footer">
        <div className="mk-wrap">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 32, paddingBottom: 32, borderBottom: '1px solid var(--line)' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <img src="/rorder-logo.png" alt="rorder" style={{ height: 32, width: 'auto', borderRadius: 8, objectFit: 'contain' }} />
              </div>
              <p className="tiny muted" style={{ lineHeight: 1.6 }}>
                Food ordering and kitchen operating system for restaurants in Nigeria. Keep your profits, brand, and customers.
              </p>
              <span className="tiny" style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>
                by BAMIETECH IT SOLUTIONS
              </span>
            </div>

            <div>
              <b style={{ color: 'var(--ink)', fontSize: '0.88rem', display: 'block', marginBottom: 12 }}>Product & Plans</b>
              <div style={{ display: 'grid', gap: 8, fontSize: '0.82rem' }}>
                <Link to="/pricing">Pricing & Plans</Link>
                <Link to="/#features">Kitchen Display (KDS)</Link>
                <Link to="/#how">Rider WhatsApp Links</Link>
                <Link to="/signup">Start Free Pilot</Link>
              </div>
            </div>

            <div>
              <b style={{ color: 'var(--ink)', fontSize: '0.88rem', display: 'block', marginBottom: 12 }}>Solutions & Architecture</b>
              <div style={{ display: 'grid', gap: 8, fontSize: '0.82rem' }}>
                <Link to="/#features">Custom Subdomains & SSL</Link>
                <Link to="/#features">Thermal Receipt Printing</Link>
                <Link to="/pricing">0% Commission Model</Link>
                <Link to="/#how">Direct WhatsApp Integration</Link>
              </div>
            </div>

            <div>
              <b style={{ color: 'var(--ink)', fontSize: '0.88rem', display: 'block', marginBottom: 12 }}>Company & Trust</b>
              <div style={{ display: 'grid', gap: 8, fontSize: '0.82rem' }}>
                <Link to="/privacy">Privacy Notice (NDPR)</Link>
                <Link to="/terms">Terms of Service</Link>
                <Link to="/admin">Platform Admin</Link>
                {SITE.whatsapp && (
                  <a href={waLink('Hello rorder support')} target="_blank" rel="noreferrer">
                    WhatsApp Support
                  </a>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 20, flexWrap: 'wrap', gap: 12 }}>
            <span className="tiny muted">© {YEAR} rorder by BAMIETECH IT SOLUTIONS. All rights reserved.</span>
            <span className="tiny muted">0% Commission · Built for Nigerian food businesses</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
