import { useEffect, useState } from 'react';

const DEFAULT_FAVICON = '/rorder-logo.png';

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true,
  );
}

export function updateFavicon(iconUrl) {
  if (typeof document === 'undefined') return;
  const href = iconUrl || DEFAULT_FAVICON;
  let link = document.querySelector("link[rel~='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href = href;

  let appleLink = document.querySelector("link[rel='apple-touch-icon']");
  if (!appleLink) {
    appleLink = document.createElement('link');
    appleLink.rel = 'apple-touch-icon';
    document.head.appendChild(appleLink);
  }
  appleLink.href = href;
}

// Re-renders every `ms` so countdowns and "x min ago" labels stay current.
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

// Sets the browser tab title, theme colour, favicon, canonical link, manifest, and meta description.
export function useDocumentMeta(title, themeColor, favicon, seo = {}) {
  const { description, canonical, manifestUrl, appTitle } = seo || {};
  useEffect(() => {
    const previous = document.title;
    if (title) document.title = title;

    const meta = document.querySelector('meta[name="theme-color"]');
    const previousColor = meta?.getAttribute('content');
    if (themeColor && meta) meta.setAttribute('content', themeColor);

    const descMeta = document.querySelector('meta[name="description"]');
    const previousDesc = descMeta?.getAttribute('content');
    if (description && descMeta) descMeta.setAttribute('content', description);

    const appTitleMeta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    const previousAppTitle = appTitleMeta?.getAttribute('content');
    if (appTitle && appTitleMeta) appTitleMeta.setAttribute('content', appTitle);

    let manifestLink = document.querySelector('link[rel="manifest"]');
    const previousManifest = manifestLink?.getAttribute('href');
    if (manifestUrl) {
      if (!manifestLink) {
        manifestLink = document.createElement('link');
        manifestLink.rel = 'manifest';
        document.head.appendChild(manifestLink);
      }
      manifestLink.href = manifestUrl;
    }

    let canonicalLink = document.querySelector('link[rel="canonical"]');
    const previousCanonical = canonicalLink?.getAttribute('href');
    if (canonical) {
      if (!canonicalLink) {
        canonicalLink = document.createElement('link');
        canonicalLink.rel = 'canonical';
        document.head.appendChild(canonicalLink);
      }
      canonicalLink.href = canonical;
    }

    const iconLink = document.querySelector("link[rel~='icon']");
    const previousIcon = iconLink?.getAttribute('href') || DEFAULT_FAVICON;

    updateFavicon(favicon || DEFAULT_FAVICON);

    return () => {
      document.title = previous;
      if (meta && previousColor) meta.setAttribute('content', previousColor);
      if (descMeta && previousDesc) descMeta.setAttribute('content', previousDesc);
      if (appTitleMeta && previousAppTitle) appTitleMeta.setAttribute('content', previousAppTitle);
      if (manifestLink && previousManifest) manifestLink.href = previousManifest;
      if (canonicalLink && previousCanonical) canonicalLink.href = previousCanonical;
      updateFavicon(previousIcon);
    };
  }, [title, themeColor, favicon, description, canonical, manifestUrl, appTitle]);
}

// localStorage-backed state for things that belong to this device (cart, saved details).
export function useLocalState(key, fallback) {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // storage unavailable
    }
  }, [key, value]);
  return [value, setValue];
}

// Injects <meta name="robots" content="noindex" /> on pages search engines should never crawl.
export function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);
}
