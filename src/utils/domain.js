export function detectTenantHost(hostname = typeof window !== 'undefined' ? window.location?.hostname : '', platformHostsEnv = import.meta.env?.VITE_PLATFORM_HOST) {
  if (!hostname || hostname === 'localhost' || hostname === '127.0.0.1') return null;

  const extraHosts = String(platformHostsEnv || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (extraHosts.includes(hostname.toLowerCase())) return null;

  // Platform staging & cloud hosting domains (Render, Firebase, Vercel, Netlify)
  const isPlatformHosting =
    hostname.endsWith('.onrender.com') ||
    hostname.endsWith('.web.app') ||
    hostname.endsWith('.firebaseapp.com') ||
    hostname.endsWith('.vercel.app') ||
    hostname.endsWith('.netlify.app');

  if (isPlatformHosting) {
    // Only treat as tenant if there is an explicit restaurant subdomain prefix, e.g. afnah.rorder.onrender.com
    const parts = hostname.split('.');
    if (parts.length > 3 && !['www', 'app', 'api', 'admin'].includes(parts[0])) {
      return parts[0];
    }
    return null;
  }

  const localMatch = hostname.match(/^([a-z0-9-]+)\.localhost$/i);
  if (localMatch && !['www', 'app', 'api', 'admin'].includes(localMatch[1])) {
    return localMatch[1];
  }
  const rorderMatch = hostname.match(/^([a-z0-9-]+)\.rorder\.(ng|shop|app|com|io)$/i);
  if (rorderMatch && !['www', 'app', 'api', 'admin'].includes(rorderMatch[1])) {
    return rorderMatch[1];
  }
  if (
    !hostname.endsWith('rorder.ng') &&
    !hostname.endsWith('rorder.shop') &&
    !hostname.endsWith('rorder.com') &&
    !hostname.endsWith('rorder.app') &&
    !hostname.includes('localhost')
  ) {
    return hostname;
  }
  return null;
}

