import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  BellOff, BellRing, Bike, Check, CircleCheck, Clock, Menu, MessageCircle, Palette, PauseCircle,
  Pencil, Timer, UserRoundCheck, Wallet, X,
} from 'lucide-react';
import { useMutation, useSession } from '../api/react';
import { isPlatformStaff } from '../data/platformRoles';
import { isStandalonePwa, useDocumentMeta } from '../utils/hooks';
import { DEMO_MODE } from '../config';
import { SITE } from '../data/site';
import boardImg from '../assets/marketing/board.jpg';
import menuImg from '../assets/marketing/menu.jpg';
import storefrontImg from '../assets/marketing/storefront.jpg';
import storefrontPhone from '../assets/marketing/storefront-phone.jpg';
import trackerPhone from '../assets/marketing/tracker-phone.jpg';
import riderPhone from '../assets/marketing/rider-phone.jpg';
import { PHONE_PATTERN, formatNaira } from '../utils/pricing';
import { BILLING_CYCLES, PLANS, calculateSavings, getPlanPrice } from '../data/plans';
import './landing.css';

const YEAR = new Date().getFullYear();

const waLink = (text) => `https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent(text)}`;

const PAINS = [
  { icon: MessageCircle, title: 'Orders buried in chats', body: 'Orders arrive as voice notes and screenshots, and someone has to copy them down and add them up.', fix: 'Every order arrives structured, priced and itemised.' },
  { icon: BellOff, title: 'Missed orders in a busy kitchen', body: 'A phone buzzing in a pocket does not stop the grill. A missed order is a lost customer.', fix: 'A loud alert repeats until someone accepts.' },
  { icon: Clock, title: '“Where is my food?”', body: 'Staff spend the evening answering the same question on WhatsApp and the phone.', fix: 'Customers track their order live from one link.' },
];

const STEPS = [
  { title: 'Share your link', body: 'Your menu, prices, hours and delivery fee live on your own page. Put it in your WhatsApp status and Instagram bio.' },
  { title: 'Your kitchen gets the order', body: 'It appears on the kitchen screen with a sound alert. Accept within 10 minutes or it expires, so nobody waits forever.' },
  { title: 'Send it with your rider', body: 'Pick a rider and send them a link on WhatsApp. They tap Delivered and cash is marked collected. No app for them.' },
  { title: 'Customer follows along', body: 'They see each step, can call the rider, and pay by cash or bank transfer.' },
];

const FEATURES = [
  { icon: BellRing, title: 'Kitchen board', body: 'New, Preparing, Ready and Out for delivery in one screen, with sound alerts.' },
  { icon: Timer, title: 'Accept timer', body: 'Unanswered orders expire on their own and the customer is told, not ignored.' },
  { icon: Bike, title: 'Rider links', body: 'Your own riders get a one-delivery link with address, call button and cash to collect.' },
  { icon: Wallet, title: 'Cash and bank transfer', body: 'Customers pay how they already do. You confirm transfers with one tap.' },
  { icon: PauseCircle, title: 'Pause and hours', body: 'Close the kitchen in one tap when you are overwhelmed or out of gas.' },
  { icon: Pencil, title: 'You control the menu', body: 'Change prices, photos and sold-out items yourself, in seconds.' },
  { icon: Palette, title: 'Your brand, your customers', body: 'Your colour, your link, your customers. We never show other restaurants on your page.' },
  { icon: UserRoundCheck, title: 'Owner, manager, kitchen', body: 'Each role sees only what it needs. Kitchen staff cannot change prices.' },
];

const FAQ = [
  ['Do my customers need to install an app?', 'No. They open your link in their phone browser, order, and track the order from the same link.'],
  ['How do customers pay?', 'Cash on delivery or pickup, or bank transfer to your account (you confirm it in the console). Card payment with Paystack is planned and will go straight to your own Paystack account, never through ours.'],
  ['Who delivers the food?', 'Your own riders. roder does not dispatch riders. We give you the tools to hand a delivery to one and follow it.'],
  ['Do you take a commission?', 'No. roder is a flat monthly subscription with no per-order charge.'],
  ['Do I keep my customers?', 'Yes. The page, the brand and the customer phone numbers are yours.'],
  ['What if the internet drops in my kitchen?', 'The screen shows a clear offline warning so nobody thinks an action saved when it did not. Reload when you are back online to see anything you missed.'],
  ['Is it live?', 'We are onboarding our first restaurants now. Book a demo and we will set up your menu with you.'],
];

export default function Landing() {
  const session = useSession();
  const standalone = isStandalonePwa();
  const [cycle, setCycle] = useState('monthly');
  const [menuOpen, setMenuOpen] = useState(false);
  useDocumentMeta('roder: online ordering for restaurants in Nigeria', undefined, '/rorder-logo.png');
  useEffect(() => {
    document.querySelector('meta[name="description"]')?.setAttribute('content', 'Give your restaurant its own ordering link, a loud kitchen screen and rider links. Cash and bank transfer, no commission on orders.');
  }, []);

  // When launched as an installed mobile PWA on '/', skip the marketing landing page:
  // signed-in staff go straight to their dashboard; signed-out users see a clean app welcome screen.
  if (standalone) {
    if (session) {
      const dest = isPlatformStaff(session.role) || session.role === 'platform_admin'
        ? '/platform'
        : `/staff/${session.tenantSlug}/orders`;
      return <Navigate to={dest} replace />;
    }
    return (
      <div className="center-page" style={{ minHeight: '100dvh', padding: 20 }}>
        <div className="auth-card" style={{ maxWidth: 420, textAlign: 'center', gap: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <img src="/rorder-logo.png" alt="roder" style={{ height: 54, width: 'auto', borderRadius: 12, objectFit: 'contain' }} />
          </div>
          <div>
            <h1 style={{ fontSize: '1.45rem', margin: 0 }}>Welcome to roder</h1>
            <p className="muted" style={{ marginTop: 6, fontSize: '0.9rem' }}>
              Manage live kitchen orders, walk-in POS sales, food stock, and rider dispatch — 0% commission.
            </p>
          </div>
          <div className="card card-cream" style={{ padding: 14, boxShadow: 'none', textAlign: 'left', display: 'grid', gap: 8, fontSize: '0.84rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <BellRing size={16} color="var(--brand-strong)" style={{ flexShrink: 0 }} />
              <span>Instant kitchen &amp; phone alerts for every new order</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Wallet size={16} color="var(--brand-strong)" style={{ flexShrink: 0 }} />
              <span>Direct bank transfer, cash &amp; walk-in counter POS</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Bike size={16} color="var(--brand-strong)" style={{ flexShrink: 0 }} />
              <span>1-tap WhatsApp &amp; SMS dispatch to your own riders</span>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            <Link to="/staff/login" className="btn btn-primary btn-block">Sign in to my restaurant</Link>
            <Link to="/signup" className="btn btn-outline btn-block">Create a new restaurant (Free Pilot)</Link>
          </div>
          <p className="tiny muted" style={{ margin: 0 }}>
            <Link to="/admin" className="muted" style={{ textDecoration: 'underline' }}>Platform Administrator</Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mk">
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="mk-nav">
        <div className="mk-wrap mk-nav-inner">
          <Link to="/" className="mk-logo" aria-label="roder home" style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <img src="/rorder-logo.png" alt="roder" style={{ height: 34, width: 'auto', borderRadius: 8, objectFit: 'contain' }} />
          </Link>
          <nav className="mk-links" aria-label="Sections">
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <Link to="/pricing">Pricing</Link>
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
            <a href="#how" onClick={() => setMenuOpen(false)}>How it works</a>
            <a href="#features" onClick={() => setMenuOpen(false)}>Features</a>
            <Link to="/pricing" onClick={() => setMenuOpen(false)}>Pricing</Link>
            <a href="#faq" onClick={() => setMenuOpen(false)}>FAQ</a>
            <Link to="/staff/login" onClick={() => setMenuOpen(false)}>Sign in</Link>
            <Link to="/signup" className="btn btn-primary btn-block" onClick={() => setMenuOpen(false)}>Start free pilot</Link>
          </nav>
        )}
      </header>

      <main id="main" tabIndex={-1}>
        <section className="mk-hero">
          <div className="mk-wrap mk-hero-grid">
            <div>
              <span className="mk-eyebrow">Online ordering for restaurants in Nigeria</span>
              <h1>Stop losing orders <em>in WhatsApp chats.</em></h1>
              <p className="mk-lead">
                roder gives your restaurant its own ordering link, a loud kitchen screen and a simple page for your riders.
                Customers order and track live. You keep your customers and your money.
              </p>
              <div className="mk-cta-row">
                <Link to="/signup" className="btn btn-primary">Start your free pilot</Link>
                {DEMO_MODE ? <Link to="/afnah-dutse" className="btn btn-outline">Try the live demo</Link> : <a href="#demo" className="btn btn-outline">Book a demo</a>}
              </div>
              <div className="mk-trust">
                <span><Check size={16} /> No commission per order</span>
                <span><Check size={16} /> Cash and bank transfer</span>
                <span><Check size={16} /> No app for riders or customers</span>
              </div>
            </div>
            <div className="mk-visual">
              <div className="mk-browser">
                <div className="mk-browser-bar" aria-hidden="true"><i /><i /><i /></div>
                <img src={boardImg} width="1440" height="900" alt="The roder kitchen board showing new, preparing, ready and out-for-delivery orders" />
              </div>
              <div className="mk-phone">
                <img src={trackerPhone} width="585" height="1170" alt="A customer's phone showing live order tracking" />
              </div>
            </div>
          </div>
        </section>

        <section className="mk-section" aria-labelledby="pain-h">
          <div className="mk-wrap mk-center">
            <span className="mk-eyebrow">The problem</span>
            <h2 id="pain-h">Taking orders over chat does not scale</h2>
            <div className="mk-pains" style={{ textAlign: 'left' }}>
              {PAINS.map(({ icon: Icon, title, body, fix }) => (
                <article key={title} className="mk-card">
                  <span className="mk-icon"><Icon size={22} /></span>
                  <h3>{title}</h3>
                  <p>{body}</p>
                  <p className="fix">{fix}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="how" className="mk-section alt" aria-labelledby="how-h">
          <div className="mk-wrap mk-center">
            <span className="mk-eyebrow">How it works</span>
            <h2 id="how-h">From order to doorstep in four steps</h2>
            <div className="mk-steps" style={{ textAlign: 'left' }}>
              {STEPS.map((s) => (
                <article key={s.title} className="mk-step"><h3>{s.title}</h3><p>{s.body}</p></article>
              ))}
            </div>
          </div>
        </section>

        <section id="features" className="mk-section" aria-labelledby="feat-h">
          <div className="mk-wrap mk-center">
            <span className="mk-eyebrow">Features</span>
            <h2 id="feat-h">Built for how restaurants here really work</h2>
            <p className="mk-lead">Cash, bank transfers, your own riders and a kitchen that never stops. Nothing that needs a developer on your side.</p>
            <div className="mk-features" style={{ textAlign: 'left' }}>
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <article key={title} className="mk-card">
                  <span className="mk-icon"><Icon size={20} /></span>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mk-section alt" aria-label="Product screens">
          <div className="mk-wrap">
            <div className="mk-show">
              <div className="mk-show-text">
                <span className="mk-eyebrow">Your kitchen</span>
                <h3>One screen your whole kitchen can read</h3>
                <ul>
                  <li><CircleCheck size={18} /> Orders move left to right: New, Preparing, Ready, Out for delivery.</li>
                  <li><CircleCheck size={18} /> Big buttons for tablets, and a clear warning if the connection drops.</li>
                  <li><CircleCheck size={18} /> Decline with a reason, and the customer sees why.</li>
                </ul>
              </div>
              <div>
                <div className="mk-browser"><div className="mk-browser-bar" aria-hidden="true"><i /><i /><i /></div>
                  <img src={boardImg} width="1440" height="900" loading="lazy" alt="Kitchen board with order cards in four columns" /></div>
              </div>
            </div>

            <div className="mk-show flip">
              <div>
                <div className="mk-browser"><div className="mk-browser-bar" aria-hidden="true"><i /><i /><i /></div>
                  <img src={storefrontImg} width="1440" height="900" loading="lazy" alt="A restaurant's ordering page with menu categories and a cart" /></div>
              </div>
              <div className="mk-show-text">
                <span className="mk-eyebrow">Your customers</span>
                <h3>A branded ordering page on any phone</h3>
                <ul>
                  <li><CircleCheck size={18} /> Your name, your colour, your menu and prices.</li>
                  <li><CircleCheck size={18} /> Closed or paused? The page says so instead of taking orders you cannot serve.</li>
                  <li><CircleCheck size={18} /> Customers pay by cash or bank transfer and track the order live.</li>
                </ul>
              </div>
            </div>

            <div className="mk-show">
              <div className="mk-show-text">
                <span className="mk-eyebrow">Your riders</span>
                <h3>No app. Just a link on WhatsApp.</h3>
                <ul>
                  <li><CircleCheck size={18} /> Address, landmark and a tap-to-call button for the customer.</li>
                  <li><CircleCheck size={18} /> Shows exactly how much cash to collect, or that the order is already paid.</li>
                  <li><CircleCheck size={18} /> The link stops working once the delivery is closed.</li>
                </ul>
              </div>
              <div className="mk-phones">
                <div className="mk-phone"><img src={riderPhone} width="585" height="1170" loading="lazy" alt="Rider's phone showing the delivery address and cash to collect" /></div>
                <div className="mk-phone"><img src={storefrontPhone} width="585" height="1170" loading="lazy" alt="Customer's phone showing a restaurant's menu" /></div>
              </div>
            </div>

            <div className="mk-show flip">
              <div>
                <div className="mk-browser"><div className="mk-browser-bar" aria-hidden="true"><i /><i /><i /></div>
                  <img src={menuImg} width="1440" height="900" loading="lazy" alt="Menu manager with prices and stock toggles" /></div>
              </div>
              <div className="mk-show-text">
                <span className="mk-eyebrow">Your menu</span>
                <h3>Change a price in ten seconds</h3>
                <ul>
                  <li><CircleCheck size={18} /> Add dishes with photos, categories and extras like sides or sizes.</li>
                  <li><CircleCheck size={18} /> Mark an item sold out the moment you run out.</li>
                  <li><CircleCheck size={18} /> Price changes apply to new orders only. Past orders stay correct.</li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {DEMO_MODE && (
        <section id="try" className="mk-section" aria-labelledby="try-h">
          <div className="mk-wrap mk-center">
            <span className="mk-eyebrow">Try it yourself</span>
            <h2 id="try-h">Poke around a demo restaurant</h2>
            <p className="mk-lead">Everything below uses made-up data. Place an order as a customer, then accept it in the kitchen in another tab.</p>
            <div className="mk-demos" style={{ textAlign: 'left' }}>
              <article className="mk-card mk-demo">
                <h3 style={{ margin: 0 }}>1. Order as a customer</h3>
                <p>Browse the menu, add dishes and place an order.</p>
                <Link to="/afnah-dutse" className="btn btn-outline btn-sm" style={{ justifySelf: 'start' }}>Open the storefront</Link>
              </article>
              <article className="mk-card mk-demo">
                <h3 style={{ margin: 0 }}>2. Run the kitchen</h3>
                <p>Sign in as kitchen staff with <code>kitchen@afnah.ng</code> and <code>afnah-kitchen</code>, or as the owner with <code>owner@afnah.ng</code> and <code>afnah-demo</code>.</p>
                <Link to="/staff/login" className="btn btn-outline btn-sm" style={{ justifySelf: 'start' }}>Open the console</Link>
              </article>
              <article className="mk-card mk-demo">
                <h3 style={{ margin: 0 }}>3. See the rider link</h3>
                <p>This is the page a rider opens from WhatsApp for one delivery.</p>
                <Link to="/rider/demo-rider-afn-1041" className="btn btn-outline btn-sm" style={{ justifySelf: 'start' }}>Open a rider link</Link>
              </article>
            </div>
          </div>
        </section>
        )}

        <section id="pricing" className="mk-section alt" aria-labelledby="price-h">
          <div className="mk-wrap mk-center">
            <span className="mk-eyebrow">Fair, Simple Pricing</span>
            <h2 id="price-h">One flat fee. 0% commission on food.</h2>
            <p className="mk-lead">Start free with 25 pilot orders. Upgrade when you grow. Nothing is ever deducted from your food sales.</p>

            {/* Cycle Switcher Tabs */}
            <div
              style={{
                display: 'inline-flex',
                background: '#f1f5f9',
                padding: 4,
                borderRadius: 999,
                margin: '24px auto 32px auto',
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

            {/* 3 Tier Cards */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
                gap: 20,
                textAlign: 'left',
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
                      padding: '24px 20px',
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
                          top: -12,
                          left: '50%',
                          transform: 'translateX(-50%)',
                          background: 'var(--brand)',
                          color: 'var(--brand-ink)',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          padding: '2px 10px',
                          borderRadius: 999,
                          letterSpacing: '0.04em',
                          textTransform: 'uppercase',
                        }}
                      >
                        Most Popular
                      </div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <h3 style={{ fontSize: '1.25rem', margin: 0 }}>{plan.name}</h3>
                      <span className={`chip ${isGrowth ? 'chip-brand' : ''}`} style={{ fontSize: '0.74rem' }}>
                        {plan.badge}
                      </span>
                    </div>
                    <p className="muted" style={{ fontSize: '0.84rem', margin: '4px 0 14px 0', minHeight: 36 }}>
                      {plan.tagline}
                    </p>

                    <div style={{ paddingBottom: 14, borderBottom: '1px solid var(--line)', marginBottom: 16 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                        <span style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--ink)' }}>
                          {price === 0 ? 'Free' : formatNaira(price)}
                        </span>
                        {price > 0 && (
                          <span className="muted" style={{ fontSize: '0.82rem' }}>
                            {cycle === 'monthly' ? '/ mo' : cycle === 'half_yearly' ? '/ 6 mos' : '/ yr'}
                          </span>
                        )}
                      </div>
                      {savings > 0 && (
                        <p style={{ margin: '4px 0 0 0', fontSize: '0.76rem', color: 'var(--green-700, #15803d)', fontWeight: 600 }}>
                          ✓ Save {formatNaira(savings)}
                        </p>
                      )}
                    </div>

                    <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 20px 0', display: 'grid', gap: 8, fontSize: '0.84rem', flex: 1 }}>
                      {plan.features.slice(0, 7).map((f, i) => (
                        <li key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Check size={15} style={{ color: 'var(--green-600, #16a34a)', flexShrink: 0 }} />
                          <span>{f.text}</span>
                        </li>
                      ))}
                    </ul>

                    <Link
                      to={`/signup?plan=${plan.id}${plan.id !== 'free' ? `&cycle=${cycle}` : ''}`}
                      className={`btn btn-block ${isGrowth ? 'btn-primary' : 'btn-outline'}`}
                      style={{ padding: '10px', fontSize: '0.88rem', textAlign: 'center' }}
                    >
                      {plan.id === 'free' ? 'Start 25 Free Orders' : `Get ${plan.name}`}
                    </Link>
                  </article>
                );
              })}
            </div>

            <div style={{ marginTop: 24 }}>
              <Link to="/pricing" style={{ color: 'var(--brand-strong)', fontWeight: 600, fontSize: '0.92rem' }}>
                View full plan comparison & FAQs →
              </Link>
            </div>
          </div>
        </section>

        <section id="faq" className="mk-section" aria-labelledby="faq-h">
          <div className="mk-wrap mk-center">
            <span className="mk-eyebrow">Questions</span>
            <h2 id="faq-h">Things restaurant owners ask</h2>
            <div className="mk-faq" style={{ textAlign: 'left' }}>
              {FAQ.map(([q, a]) => (
                <details key={q}><summary>{q}</summary><p>{a}</p></details>
              ))}
            </div>
          </div>
        </section>

        <section id="demo" className="mk-section" style={{ paddingTop: 0 }} aria-labelledby="demo-h">
          <div className="mk-wrap">
            <div className="mk-cta-band">
              <div>
                <h2 id="demo-h">See it with your own menu</h2>
                <p className="mk-lead">Tell us about your restaurant and we will walk you through roder and set up your menu with you.</p>
                {SITE.whatsapp && (
                  <a className="btn btn-light" style={{ marginTop: 22 }} href={waLink('Hello, I would like a demo of roder for my restaurant.')} target="_blank" rel="noreferrer">
                    <MessageCircle size={16} /> Chat on WhatsApp
                  </a>
                )}
              </div>
              <LeadForm />
            </div>
          </div>
        </section>
      </main>

      {/* SEO Rich Multi-Column Footer */}
      <footer className="mk-footer">
        <div className="mk-wrap">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 32, paddingBottom: 32, borderBottom: '1px solid var(--line)' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <img src="/rorder-logo.png" alt="roder" style={{ height: 32, width: 'auto', borderRadius: 8, objectFit: 'contain' }} />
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
                <a href="#features">Kitchen Display (KDS)</a>
                <a href="#how">Rider WhatsApp Links</a>
                <Link to="/signup">Start Free Pilot</Link>
              </div>
            </div>

            <div>
              <b style={{ color: 'var(--ink)', fontSize: '0.88rem', display: 'block', marginBottom: 12 }}>Cities in Nigeria</b>
              <div style={{ display: 'grid', gap: 8, fontSize: '0.82rem' }}>
                <Link to="/locations/lagos">Restaurants in Lagos</Link>
                <Link to="/locations/abuja">Restaurants in Abuja</Link>
                <Link to="/locations/kano">Restaurants in Kano</Link>
                <Link to="/locations/port-harcourt">Restaurants in Port Harcourt</Link>
                <Link to="/locations/ibadan">Restaurants in Ibadan</Link>
                <Link to="/locations/dutse">Restaurants in Dutse</Link>
              </div>
            </div>

            <div>
              <b style={{ color: 'var(--ink)', fontSize: '0.88rem', display: 'block', marginBottom: 12 }}>Company &amp; Trust</b>
              <div style={{ display: 'grid', gap: 8, fontSize: '0.82rem' }}>
                <Link to="/about">About Roder</Link>
                <Link to="/privacy">Privacy Notice (NDPR)</Link>
                <Link to="/terms">Terms of Service</Link>
                <Link to="/admin">Platform Admin</Link>
                {SITE.whatsapp && (
                  <a href={waLink('Hello roder support')} target="_blank" rel="noreferrer">
                    WhatsApp Support
                  </a>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 20, flexWrap: 'wrap', gap: 12 }}>
            <span className="tiny muted">© {YEAR} roder by BAMIETECH IT SOLUTIONS. All rights reserved.</span>
            <span className="tiny muted">0% Commission · Built for Nigerian food businesses</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

function LeadForm() {
  const [form, setForm] = useState({ name: '', restaurant: '', phone: '', city: '' });
  const [errors, setErrors] = useState({});
  const [sent, setSent] = useState(false);
  const [submitLead, { pending }] = useMutation('submitLead', { silent: true });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    if (form.name.trim().length < 2) next.name = 'Enter your name.';
    if (form.restaurant.trim().length < 2) next.restaurant = 'Enter your restaurant’s name.';
    if (!PHONE_PATTERN.test(form.phone.trim())) next.phone = 'Enter a valid WhatsApp number.';
    if (form.city.trim().length < 2) next.city = 'Enter your city.';
    setErrors(next);
    if (Object.keys(next).length) return;
    const result = await submitLead(form);
    if (result.ok) setSent(true);
    else setErrors(result.field ? { [result.field]: result.error } : { form: result.error });
  };

  if (sent) {
    return (
      <div className="mk-form" role="status">
        <span className="mk-icon"><CircleCheck size={22} /></span>
        <h3>Thanks, {form.name.split(' ')[0]}</h3>
        <p className="muted">We have your details for {form.restaurant}. We will message you on WhatsApp to arrange the demo.</p>
      </div>
    );
  }

  const field = (key, label, props = {}) => (
    <label className="field">
      <span>{label}</span>
      <input className="input" value={form[key]} onChange={set(key)} aria-invalid={!!errors[key]} {...props} />
      {errors[key] && <span className="error-text">{errors[key]}</span>}
    </label>
  );

  return (
    <form className="mk-form" onSubmit={submit} noValidate>
      {field('name', 'Your name', { autoComplete: 'name' })}
      {field('restaurant', 'Restaurant name', { autoComplete: 'organization' })}
      {field('phone', 'WhatsApp number', { type: 'tel', autoComplete: 'tel', placeholder: '+234…' })}
      {field('city', 'City', { autoComplete: 'address-level2', placeholder: 'e.g. Dutse' })}
      {errors.form && <p className="error-text" role="alert">{errors.form}</p>}
      <button className="btn btn-primary btn-block" disabled={pending}>{pending ? 'Sending…' : 'Request a demo'}</button>
    </form>
  );
}
