import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { SITE } from '../data/site';
import { useDocumentMeta } from '../utils/hooks';

// Plain-language templates. They describe what the product actually does today, but they are NOT legal
// advice: have a Nigerian lawyer review and adapt them (NDPA 2023) before launch, then set
// SITE.legalReviewed = true to remove the notice below.

const PRIVACY = [
  ['Who we are', `${SITE.name} provides ordering software to restaurants. When you order from a restaurant, that restaurant decides what happens to your order. We run the software for them.`],
  ['What we collect', 'When you order: your name, phone number, delivery address and landmark, what you ordered, and when. If you have an account (restaurant staff): your name, email and role. We also keep your order links and cart on your own device so you can track and repeat orders.'],
  ['Why', 'To take, prepare, deliver and track your order, to confirm your phone number before cash orders, to prevent fake orders, and to let the restaurant keep records and run its business.'],
  ['Who can see it', 'The restaurant you ordered from (including its staff and the rider delivering your order, who sees only what delivery needs). Our team can see it only to provide support or investigate abuse. We do not sell your data and we do not show you advertising.'],
  ['How long we keep it', 'Order records are kept for as long as the restaurant needs them for its accounts, then personal details on old orders are anonymised. Phone verification codes expire in minutes.'],
  ['Your rights', 'You can ask to see, correct or delete your personal data, and to object to how it is used. Contact the restaurant, or us, and we will help. You can also complain to the Nigeria Data Protection Commission.'],
  ['Cookies and storage', 'We use your browser storage only for things you asked for: your cart, saved delivery details and order links. We do not use advertising or tracking cookies.'],
  ['Contact', SITE.email ? `Email ${SITE.email}.` : 'Contact the restaurant you ordered from, or the rorder team through the website.'],
];

const TERMS = [
  ['The service', `${SITE.name} lets restaurants take and manage orders online. These terms cover visitors, customers, restaurants and their staff.`],
  ['Customers', 'You order from the restaurant, not from us. The restaurant sets prices, availability and delivery, and is responsible for the food and its delivery. You pay the restaurant directly, in cash or by bank transfer to its account. Give accurate details and be reachable by phone for delivery.'],
  ['Restaurants', 'You are responsible for your menu, prices, opening hours, food safety, delivery and the staff you invite. You keep your customers and your money: we do not take a commission and customer payments do not pass through us. Keep sign-in details private and tell us if you suspect misuse.'],
  ['Free pilot and fees', 'A free pilot may be offered. After it ends, the monthly fee agreed with you applies. We will tell you the price before charging anything.'],
  ['Acceptable use', 'No fake orders, attempts to break or overload the service, harassment of staff or riders, or illegal goods. We may suspend accounts that do.'],
  ['Availability and liability', 'We work to keep the service running but cannot promise it will never be interrupted. To the extent the law allows, we are not liable for lost sales or for problems between a customer and a restaurant. Nothing here limits rights you have under Nigerian law.'],
  ['Changes', 'We may update these terms. Restaurants will be told of important changes before they apply.'],
  ['Governing law', 'These terms are governed by the laws of the Federal Republic of Nigeria.'],
];

export default function Legal({ kind }) {
  const privacy = kind === 'privacy';
  const sections = privacy ? PRIVACY : TERMS;
  useDocumentMeta(`${privacy ? 'Privacy notice' : 'Terms of service'} · ${SITE.name}`);

  return (
    <div className="mk">
      <div className="mk-wrap" style={{ maxWidth: 760, padding: '40px 0 80px' }}>
        <Link to="/" className="muted tiny" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><ArrowLeft size={14} /> Back to home</Link>
        <h1 style={{ margin: '18px 0 6px' }}>{privacy ? 'Privacy notice' : 'Terms of service'}</h1>
        {!SITE.legalReviewed && (
          <p className="banner banner-warn" role="note">Draft text. It describes how the service works today but has not yet been reviewed by a lawyer.</p>
        )}
        <div style={{ display: 'grid', gap: 22, marginTop: 20 }}>
          {sections.map(([title, body]) => (
            <section key={title}>
              <h2 style={{ fontSize: '1.15rem', marginBottom: 6 }}>{title}</h2>
              <p className="muted">{body}</p>
            </section>
          ))}
        </div>
        <p className="tiny" style={{ marginTop: 28 }}>
          <Link to={privacy ? '/terms' : '/privacy'} style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>{privacy ? 'Terms of service' : 'Privacy notice'}</Link>
        </p>
      </div>
    </div>
  );
}
