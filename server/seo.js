import { LOCATIONS, getLocationBySlug } from '../src/data/locations.js';
import { PLANS } from '../src/data/plans.js';
import { isValidTenantSlug } from '../src/utils/slugs.js';

function getBaseUrl() {
  return (process.env.APP_BASE_URL || 'https://roder.com.ng').replace(/\/+$/, '');
}

function escapeAttr(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export function optimizeOgImage(rawUrl, baseUrl = getBaseUrl()) {
  const fallback = `${baseUrl}/og-image.jpg`;
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  if (trimmed.includes('res.cloudinary.com') && trimmed.includes('/image/upload/')) {
    return trimmed.replace(
      '/image/upload/',
      '/image/upload/c_fill,w_1200,h_630,g_auto,q_auto:good,f_jpg/'
    );
  }
  if (trimmed.startsWith('https://')) return trimmed;
  return fallback;
}

function getSocialProfiles() {
  return String(process.env.SOCIAL_PROFILES || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('https://'));
}

function buildOrgEntity(baseUrl) {
  const sameAs = getSocialProfiles();
  return {
    '@type': 'Organization',
    '@id': `${baseUrl}/#organization`,
    name: 'Roder',
    alternateName: ['roder', 'Rorder', 'Roder Nigeria', 'Roder by BAMIETECH', 'roder.com.ng'],
    url: `${baseUrl}/`,
    logo: {
      '@type': 'ImageObject',
      url: `${baseUrl}/icon-512.png`,
      width: 512,
      height: 512,
    },
    image: `${baseUrl}/og-image.jpg`,
    description: 'Direct online food ordering, loud Kitchen Display Screen (KDS), and 1-tap WhatsApp rider dispatch platform for restaurants in Nigeria with 0% commission.',
    foundingLocation: { '@type': 'Country', name: 'Nigeria' },
    contactPoint: [
      {
        '@type': 'ContactPoint',
        telephone: '+234-913-644-7931',
        contactType: 'customer support',
        areaServed: 'NG',
        availableLanguage: ['en'],
      },
    ],
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}

function buildHomeGraph(baseUrl) {
  const org = buildOrgEntity(baseUrl);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      org,
      {
        '@type': 'WebSite',
        '@id': `${baseUrl}/#website`,
        url: `${baseUrl}/`,
        name: 'Roder',
        alternateName: ['roder.com.ng', 'Rorder'],
        publisher: { '@id': `${baseUrl}/#organization` },
        inLanguage: 'en-NG',
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${baseUrl}/#software`,
        name: 'Roder Restaurant Ordering & KDS',
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web, Android, iOS',
        url: `${baseUrl}/`,
        provider: { '@id': `${baseUrl}/#organization` },
        offers: {
          '@type': 'AggregateOffer',
          priceCurrency: 'NGN',
          lowPrice: '0',
          highPrice: '35000',
          offerCount: String(PLANS.length),
        },
      },
      {
        '@type': 'Service',
        '@id': `${baseUrl}/#service`,
        name: 'Direct Online Food Ordering System for Restaurants in Nigeria',
        provider: { '@id': `${baseUrl}/#organization` },
        serviceType: 'Restaurant Online Ordering & Kitchen Management Software',
        areaServed: [
          { '@type': 'Country', name: 'Nigeria' },
          ...LOCATIONS.map((l) => ({ '@type': 'City', name: l.city })),
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: 'Does Roder charge commission on restaurant food orders?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'No. Roder charges 0% commission forever. Restaurants keep 100% of their food sales and start with 25 free pilot orders.',
            },
          },
          {
            '@type': 'Question',
            name: 'How do customers pay on Roder in Nigeria?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Customers pay Cash on Delivery/Pickup or direct Bank Transfer straight into the restaurant’s own Nigerian bank account, with optional Paystack card and instant transfer on Growth and Enterprise plans.',
            },
          },
          {
            '@type': 'Question',
            name: 'Do customers or dispatch riders need to download an app?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'No. Restaurant menus, live order tracking, Kitchen Display Screens, and 1-tap WhatsApp rider links all run directly in any phone or tablet browser.',
            },
          },
        ],
      },
    ],
  };
}

function renderHeadTags({ title, description, canonical, ogImage, ogType = 'website', noindex = false, jsonLd = null }) {
  const baseUrl = getBaseUrl();
  const safeTitle = escapeAttr(title);
  const safeDesc = escapeAttr(description);
  const safeCanonical = escapeAttr(canonical);
  const safeImg = escapeAttr(ogImage || `${baseUrl}/og-image.jpg`);
  const robotsContent = noindex
    ? 'noindex, nofollow'
    : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';

  const lines = [
    `<title>${safeTitle}</title>`,
    `<meta name="description" content="${safeDesc}" />`,
    `<meta name="robots" content="${robotsContent}" />`,
    `<link rel="canonical" href="${safeCanonical}" />`,
    `<meta property="og:type" content="${escapeAttr(ogType)}" />`,
    `<meta property="og:site_name" content="Roder" />`,
    `<meta property="og:url" content="${safeCanonical}" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDesc}" />`,
    `<meta property="og:image" content="${safeImg}" />`,
    `<meta property="og:image:secure_url" content="${safeImg}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${safeTitle}" />`,
    `<meta name="twitter:description" content="${safeDesc}" />`,
    `<meta name="twitter:image" content="${safeImg}" />`,
  ];

  if (jsonLd && !noindex) {
    lines.push(`<script type="application/ld+json">${safeJsonLd(jsonLd)}</script>`);
  }

  return lines.join('\n    ');
}

const STATIC_PLATFORM_ROUTES = new Set([
  '/', '/admin', '/about', '/pricing', '/signup', '/privacy', '/terms', '/restaurants', '/platform',
  '/staff/login', '/staff/forgot-password', '/staff/reset-password',
]);

export async function resolveSpaStatus({ pathname, isTenantHost = false, db }) {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  if (isTenantHost) {
    if (cleanPath === '/' || cleanPath === '/track' || cleanPath === '/staff' || /^\/order\/[^/]+$/.test(cleanPath)) {
      return 200;
    }
  }
  if (STATIC_PLATFORM_ROUTES.has(cleanPath)) return 200;
  if (/^\/rider\/[^/]+$/.test(cleanPath)) return 200;
  if (/^\/staff\/([a-z0-9-]+)(?:\/.*)?$/i.test(cleanPath)) {
    const slug = cleanPath.split('/')[2]?.toLowerCase();
    return isValidTenantSlug(slug) ? 200 : 404;
  }
  const locMatch = cleanPath.match(/^\/locations\/([a-z0-9-]+)$/i);
  if (locMatch) return getLocationBySlug(locMatch[1]) ? 200 : 404;

  const tenantPathMatch = cleanPath.match(/^\/([a-z0-9-]+)(?:\/(track|staff|order\/[^/]+))?$/i);
  if (tenantPathMatch) {
    const slug = tenantPathMatch[1].toLowerCase();
    if (!isValidTenantSlug(slug)) return 404;
    if (!db) return 200;
    try {
      const exists = await db.prepare('SELECT 1 FROM tenants WHERE lower(slug) = ? LIMIT 1').get(slug);
      return exists ? 200 : 404;
    } catch {
      return 200;
    }
  }
  return 404;
}

export async function buildSeoHead({ pathname, db, statusCode = 200 }) {
  const baseUrl = getBaseUrl();
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';

  // Private / admin / order tracking routes must never be indexed
  if (
    cleanPath === '/admin' ||
    cleanPath.startsWith('/platform') ||
    cleanPath.startsWith('/staff') ||
    cleanPath.startsWith('/rider') ||
    /^\/(?:(?:r|restaurant)\/)?[^/]+\/(?:order|staff|track)(?:\/|$)/i.test(cleanPath)
  ) {
    return renderHeadTags({
      title: 'Roder — Restaurant Console',
      description: 'Private restaurant and platform management console on Roder.',
      canonical: `${baseUrl}${cleanPath}`,
      noindex: true,
    });
  }

  if (statusCode === 404) {
    return renderHeadTags({
      title: 'Page Not Found — Roder (roder.com.ng)',
      description: 'The page or restaurant you requested could not be found on Roder.',
      canonical: `${baseUrl}${cleanPath}`,
      noindex: true,
    });
  }

  if (cleanPath === '/') {
    return renderHeadTags({
      title: 'Roder — Online Food Ordering & Kitchen System for Restaurants in Nigeria',
      description: 'Roder gives restaurants in Nigeria their own direct online ordering link, loud kitchen screen, and 1-tap WhatsApp rider links. Cash and bank transfer, 0% commission forever.',
      canonical: `${baseUrl}/`,
      jsonLd: buildHomeGraph(baseUrl),
    });
  }

  if (cleanPath === '/about') {
    return renderHeadTags({
      title: 'About Roder (roder.com.ng) — Built by BAMIETECH IT SOLUTIONS for Nigerian Restaurants',
      description: 'Learn about Roder (roder.com.ng), the 0%-commission direct online food ordering, kitchen display, and rider dispatch platform built by BAMIETECH IT SOLUTIONS for restaurants in Nigeria.',
      canonical: `${baseUrl}/about`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          buildOrgEntity(baseUrl),
          {
            '@type': 'AboutPage',
            '@id': `${baseUrl}/about#webpage`,
            url: `${baseUrl}/about`,
            name: 'About Roder',
            about: { '@id': `${baseUrl}/#organization` },
          },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
              { '@type': 'ListItem', position: 2, name: 'About', item: `${baseUrl}/about` },
            ],
          },
        ],
      },
    });
  }

  if (cleanPath === '/pricing') {
    return renderHeadTags({
      title: 'Pricing & Plans (0% Commission) — Roder for Restaurants in Nigeria',
      description: 'Start free with 25 pilot orders (₦0). Upgrade to Growth (₦15,000/mo) or Enterprise (₦35,000/mo) for unlimited orders with 0% commission forever on Roder.',
      canonical: `${baseUrl}/pricing`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          buildOrgEntity(baseUrl),
          {
            '@type': 'ItemList',
            name: 'Roder Pricing Plans',
            itemListElement: PLANS.map((p, idx) => ({
              '@type': 'ListItem',
              position: idx + 1,
              item: {
                '@type': 'Offer',
                name: `Roder ${p.name} Plan`,
                description: p.tagline,
                priceCurrency: 'NGN',
                price: String(p.prices.monthly),
                url: `${baseUrl}/pricing`,
              },
            })),
          },
        ],
      },
    });
  }

  if (cleanPath === '/restaurants') {
    return renderHeadTags({
      title: 'Featured Restaurants Ordering Online on Roder Nigeria',
      description: 'Browse restaurants across Nigeria taking direct online food orders for delivery and pickup with zero commission on Roder.',
      canonical: `${baseUrl}/restaurants`,
    });
  }

  if (cleanPath === '/signup') {
    return renderHeadTags({
      title: 'Start Your Restaurant Online Free (25 Free Orders) — Roder',
      description: 'Launch your restaurant’s direct online ordering link, loud kitchen board, and rider dispatch page in minutes on Roder. First 25 orders 100% free.',
      canonical: `${baseUrl}/signup`,
    });
  }

  if (cleanPath === '/privacy' || cleanPath === '/terms') {
    const label = cleanPath === '/privacy' ? 'Privacy Policy' : 'Terms of Service';
    return renderHeadTags({
      title: `${label} — Roder (roder.com.ng)`,
      description: `${label} for Roder online restaurant ordering software by BAMIETECH IT SOLUTIONS.`,
      canonical: `${baseUrl}${cleanPath}`,
    });
  }

  const locMatch = cleanPath.match(/^\/locations\/([a-z0-9-]+)$/i);
  if (locMatch) {
    const loc = getLocationBySlug(locMatch[1]);
    if (loc) {
      return renderHeadTags({
        title: loc.title,
        description: loc.description,
        canonical: `${baseUrl}/locations/${loc.slug}`,
        jsonLd: {
          '@context': 'https://schema.org',
          '@graph': [
            buildOrgEntity(baseUrl),
            {
              '@type': 'Service',
              name: `Roder Online Food Ordering for Restaurants in ${loc.city}`,
              description: loc.description,
              provider: { '@id': `${baseUrl}/#organization` },
              areaServed: { '@type': 'City', name: loc.city },
            },
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
                { '@type': 'ListItem', position: 2, name: loc.city, item: `${baseUrl}/locations/${loc.slug}` },
              ],
            },
            {
              '@type': 'FAQPage',
              mainEntity: loc.faqs.map((f) => ({
                '@type': 'Question',
                name: f.q,
                acceptedAnswer: { '@type': 'Answer', text: f.a },
              })),
            },
          ],
        },
      });
    }
  }

  const tenantMatch = cleanPath.match(/^\/(?:(?:r|restaurant)\/)?([a-z0-9-]+)$/i);
  if (tenantMatch && isValidTenantSlug(tenantMatch[1]) && db) {
    try {
      const slug = tenantMatch[1].toLowerCase();
      const t = await db.prepare("SELECT slug, name, city, tagline, address, phone, hero_image, cuisines FROM tenants WHERE lower(slug) = ? AND status = 'active' LIMIT 1").get(slug);
      if (t) {
        const canonical = `${baseUrl}/${encodeURIComponent(t.slug)}`;
        const title = `Order Online from ${t.name} (${t.city}) — Direct Menu | Roder`;
        const desc = t.tagline || `Order fresh meals directly from ${t.name} in ${t.city} for delivery or pickup on Roder.`;
        const ogImage = optimizeOgImage(t.hero_image, baseUrl);
        let cuisines = [];
        try { cuisines = JSON.parse(t.cuisines || '[]'); } catch {}
        return renderHeadTags({
          title,
          description: desc,
          canonical,
          ogImage,
          jsonLd: {
            '@context': 'https://schema.org',
            '@graph': [
              {
                '@type': 'Restaurant',
                name: t.name,
                url: canonical,
                image: ogImage,
                telephone: t.phone || undefined,
                servesCuisine: cuisines.length > 0 ? cuisines : ['Nigerian'],
                address: {
                  '@type': 'PostalAddress',
                  streetAddress: t.address || t.city,
                  addressLocality: t.city,
                  addressCountry: 'NG',
                },
              },
              {
                '@type': 'BreadcrumbList',
                itemListElement: [
                  { '@type': 'ListItem', position: 1, name: 'Roder', item: `${baseUrl}/` },
                  { '@type': 'ListItem', position: 2, name: t.name, item: canonical },
                ],
              },
            ],
          },
        });
      }
    } catch {
      // Fallback to default tags
    }
  }

  return renderHeadTags({
    title: 'Roder — Online Food Ordering for Restaurants in Nigeria',
    description: 'Order directly from restaurants in Nigeria or launch your own 0%-commission ordering link on Roder.',
    canonical: `${baseUrl}${cleanPath}`,
  });
}

export function injectSeoIntoHtml(html, seoHeadHtml) {
  return html.replace(/<!--SEO_HEAD-->[\s\S]*?<!--\/SEO_HEAD-->/, `<!--SEO_HEAD-->\n    ${seoHeadHtml}\n    <!--/SEO_HEAD-->`);
}

export function optimizePwaIcon(rawUrl, size = 192, baseUrl = getBaseUrl()) {
  const fallback = size >= 512 ? `${baseUrl}/icon-512.png` : size === 180 ? `${baseUrl}/apple-touch-icon.png` : `${baseUrl}/icon-192.png`;
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  if (trimmed.includes('res.cloudinary.com') && trimmed.includes('/image/upload/')) {
    return trimmed.replace(
      '/image/upload/',
      `/image/upload/c_fill,w_${size},h_${size},g_auto,q_auto:good,f_png/`
    );
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('/')) return trimmed;
  return fallback;
}

export function buildTenantManifest(tenant, baseUrl = getBaseUrl()) {
  const slug = encodeURIComponent(tenant.slug);
  const name = String(tenant.name || 'Restaurant').trim();
  const shortName = name.length > 18 ? `${name.slice(0, 17).trim()}…` : name;
  const themeColor = /^#[0-9a-f]{6}$/i.test(String(tenant.brand_color || tenant.brandColor || ''))
    ? String(tenant.brand_color || tenant.brandColor)
    : '#f97316';
  const rawLogo = tenant.logo || '';
  const icon192 = optimizePwaIcon(rawLogo, 192, baseUrl);
  const icon512 = optimizePwaIcon(rawLogo, 512, baseUrl);

  const icons = rawLogo
    ? [
        { src: icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      ]
    : [
        { src: `${baseUrl}/icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: `${baseUrl}/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: `${baseUrl}/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ];

  return {
    id: `/${slug}`,
    name,
    short_name: shortName,
    description: tenant.tagline || `Order directly from ${name}${tenant.city ? ` in ${tenant.city}` : ''}.`,
    start_url: `/${slug}`,
    scope: `/${slug}`,
    display: 'standalone',
    orientation: 'any',
    background_color: '#fffdfb',
    theme_color: themeColor,
    icons,
  };
}

export function injectTenantPwaMeta(html, tenant, baseUrl = getBaseUrl()) {
  if (!tenant?.slug) return html;
  const slug = encodeURIComponent(tenant.slug);
  const name = escapeAttr(tenant.name || 'Restaurant');
  const themeColor = /^#[0-9a-f]{6}$/i.test(String(tenant.brand_color || tenant.brandColor || ''))
    ? String(tenant.brand_color || tenant.brandColor)
    : '#f97316';
  const appleIcon = escapeAttr(optimizePwaIcon(tenant.logo || '', 180, baseUrl));
  const manifestHref = `/api/manifest/${slug}.webmanifest`;

  return html
    .replace(/<meta name="apple-mobile-web-app-title" content="[^"]*"\s*\/?>/, `<meta name="apple-mobile-web-app-title" content="${name}" />`)
    .replace(/<link rel="apple-touch-icon" sizes="180x180" href="[^"]*"\s*\/?>/, `<link rel="apple-touch-icon" sizes="180x180" href="${appleIcon}" />`)
    .replace(/<link rel="manifest" href="[^"]*"\s*\/?>/, `<link rel="manifest" href="${manifestHref}" />`)
    .replace(/<meta name="theme-color" content="[^"]*"\s*\/?>/, `<meta name="theme-color" content="${escapeAttr(themeColor)}" />`);
}

export async function buildSitemapXml(db) {
  const baseUrl = getBaseUrl();
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    { loc: `${baseUrl}/`, lastmod: today, changefreq: 'daily', priority: '1.0' },
    { loc: `${baseUrl}/pricing`, lastmod: today, changefreq: 'weekly', priority: '0.9' },
    { loc: `${baseUrl}/about`, lastmod: today, changefreq: 'monthly', priority: '0.8' },
    { loc: `${baseUrl}/restaurants`, lastmod: today, changefreq: 'daily', priority: '0.8' },
    { loc: `${baseUrl}/signup`, lastmod: today, changefreq: 'monthly', priority: '0.8' },
    ...LOCATIONS.map((l) => ({
      loc: `${baseUrl}/locations/${l.slug}`,
      lastmod: today,
      changefreq: 'weekly',
      priority: '0.85',
    })),
    { loc: `${baseUrl}/privacy`, lastmod: today, changefreq: 'yearly', priority: '0.3' },
    { loc: `${baseUrl}/terms`, lastmod: today, changefreq: 'yearly', priority: '0.3' },
  ];

  if (db) {
    try {
      const tenants = await db.prepare("SELECT slug, created_at FROM tenants WHERE status = 'active' ORDER BY created_at DESC").all();
      for (const t of tenants) {
        const lm = t.created_at ? new Date(t.created_at).toISOString().slice(0, 10) : today;
        urls.push({
          loc: `${baseUrl}/${encodeURIComponent(t.slug)}`,
          lastmod: lm,
          changefreq: 'daily',
          priority: '0.75',
        });
      }
    } catch {
      // Ignore DB read issues during sitemap generation
    }
  }

  const body = urls
    .map(
      (u) =>
        `  <url>\n    <loc>${escapeAttr(u.loc)}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
