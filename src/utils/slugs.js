// Single source of truth for restaurant slugs so root-level storefront URLs
// (https://roder.com.ng/<slug>) can never collide with platform routes, static files,
// API endpoints, or future marketing pages.

export const RESERVED_SLUGS = new Set([
  // Active platform & system routes
  'admin', 'about', 'locations', 'location', 'pricing', 'signup', 'privacy', 'terms',
  'restaurants', 'restaurant', 'r', 'o', 'staff', 'rider', 'riders', 'platform',
  'api', 'events', 'health', 'uploads', 'assets', 'static',
  'sitemap', 'robots', 'llms', 'manifest', 'favicon',

  // Auth, console & ordering keywords
  'login', 'logout', 'register', 'signin', 'signout', 'auth', 'oauth',
  'account', 'accounts', 'billing', 'checkout', 'dashboard', 'console', 'portal',
  'settings', 'profile', 'kds', 'kitchen', 'order', 'orders', 'track', 'tracking',
  'menu', 'menus', 'store', 'stores', 'shop', 'shops', 'cart', 'pay', 'payment', 'payments',

  // Marketing, brand & future top-level pages
  'blog', 'news', 'press', 'help', 'support', 'contact', 'faq', 'faqs',
  'careers', 'jobs', 'team', 'company', 'legal', 'security', 'status', 'docs',
  'developers', 'partners', 'partner', 'affiliate', 'affiliates', 'demo', 'demos',
  'download', 'downloads', 'app', 'apps', 'mobile', 'pwa', 'qr', 'search',
  'explore', 'discover', 'cities', 'city', 'nigeria', 'lagos', 'abuja', 'kano',
  'ibadan', 'dutse', 'port-harcourt',

  // Infrastructure, brand & unsafe words
  'www', 'mail', 'ftp', 'smtp', 'cdn', 'img', 'images', 'media', 'public', 'private',
  'internal', 'system', 'root', 'null', 'undefined', 'true', 'false',
  'new', 'edit', 'delete', 'create', 'update', 'index', 'home',
  'roder', 'rorder', 'bamietech', 'paystack', 'webhook', 'webhooks',
  'wp-admin', 'wp-login', 'well-known',
]);

// Strictly lowercase alphanumeric + internal single hyphens, 2-40 chars.
// Disallows dots, slashes, path traversal, leading/trailing hyphens, and file extensions.
export const VALID_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export function slugifyName(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export function isReservedSlug(slug) {
  if (!slug || typeof slug !== 'string') return true;
  const clean = slug.trim().toLowerCase();
  if (!clean) return true;
  // Anything with a dot or slash (e.g. favicon.ico, .env, wp-login.php) is never a tenant slug
  if (clean.includes('.') || clean.includes('/') || clean.includes('\\')) return true;
  return RESERVED_SLUGS.has(clean);
}

export function isValidTenantSlug(slug) {
  if (!slug || typeof slug !== 'string') return false;
  const clean = slug.trim().toLowerCase();
  if (!VALID_SLUG_RE.test(clean)) return false;
  return !isReservedSlug(clean);
}

// Converts a restaurant name into a safe preview slug (never returns a reserved route).
export function previewTenantSlug(name) {
  const base = slugifyName(name);
  if (!base || base.length < 2) return '';
  if (isReservedSlug(base)) {
    const suffixed = `${base.slice(0, 32)}-kitchen`;
    return suffixed;
  }
  return base;
}

// Guarantees a valid, non-reserved, unique slug using the provided `isTaken(slug)` check.
export function resolveUniqueSlug(rawName, isTaken, randomSuffixFn = null) {
  let base = slugifyName(rawName);
  if (!base || base.length < 2) {
    base = 'restaurant';
  }
  if (isReservedSlug(base)) {
    base = `${base.slice(0, 32)}-kitchen`;
  }

  let candidate = base;
  let counter = 2;
  while (!isValidTenantSlug(candidate) || isTaken(candidate)) {
    const suffix = randomSuffixFn && counter > 4 ? randomSuffixFn() : String(counter);
    const maxBase = Math.max(2, 40 - suffix.length - 1);
    candidate = `${base.slice(0, maxBase).replace(/-+$/g, '')}-${suffix}`;
    counter += 1;
    if (counter > 50) {
      throw new Error('Could not generate a unique restaurant slug.');
    }
  }
  return candidate;
}
