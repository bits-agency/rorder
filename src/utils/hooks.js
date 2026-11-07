import { useEffect, useState } from 'react';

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

// Sets the browser tab title (and optionally the mobile browser bar colour) for a page.
export function useDocumentMeta(title, themeColor) {
  useEffect(() => {
    const previous = document.title;
    if (title) document.title = title;
    const meta = document.querySelector('meta[name="theme-color"]');
    const previousColor = meta?.getAttribute('content');
    if (themeColor && meta) meta.setAttribute('content', themeColor);
    return () => {
      document.title = previous;
      if (meta && previousColor) meta.setAttribute('content', previousColor);
    };
  }, [title, themeColor]);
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

// Keeps private pages (console, order tracking, rider links) out of search engines.
export function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex,nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}
