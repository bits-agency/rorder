import { useEffect, useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import Modal from './Modal';
import { brandTokens } from '../utils/color';

function isRunningStandalone() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true
  );
}

function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

// Restaurant-branded PWA install banner: installs THIS restaurant's own app
// (name, logo, and direct start URL) onto the customer's home screen.
export default function InstallAppBanner({ tenant }) {
  const storageKey = `roder.install.dismissed.${tenant.id}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === '1';
    } catch {
      return false;
    }
  });
  const [standalone, setStandalone] = useState(isRunningStandalone);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showGuide, setShowGuide] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    const onInstalled = () => {
      setStandalone(true);
      setDeferredPrompt(null);
      setShowGuide(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (standalone || dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(storageKey, '1');
    } catch {
      // ignore storage errors
    }
  };

  const handleInstall = async () => {
    if (deferredPrompt) {
      setInstalling(true);
      try {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          setStandalone(true);
        }
        setDeferredPrompt(null);
      } catch {
        setShowGuide(true);
      } finally {
        setInstalling(false);
      }
      return;
    }
    setShowGuide(true);
  };

  const ios = isIosDevice();

  return (
    <>
      <section
        className="card"
        aria-label={`Install ${tenant.name} app`}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '12px 14px',
          background: 'color-mix(in srgb, var(--brand) 9%, #ffffff)',
          border: '1px solid color-mix(in srgb, var(--brand) 28%, #ffffff)',
          boxShadow: 'none',
          flexWrap: 'wrap',
        }}
      >
        {tenant.logo ? (
          <img
            src={tenant.logo}
            alt=""
            style={{ width: 42, height: 42, borderRadius: 10, objectFit: 'cover', flexShrink: 0, border: '1px solid var(--line)' }}
          />
        ) : (
          <div
            aria-hidden="true"
            style={{
              width: 42,
              height: 42,
              borderRadius: 10,
              background: tenant.brandColor || '#f97316',
              color: brandTokens(tenant.brandColor).ink,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: '0.95rem',
              flexShrink: 0,
            }}
          >
            {tenant.name.slice(0, 2).toUpperCase()}
          </div>
        )}

        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <b style={{ fontSize: '0.92rem', display: 'block', lineHeight: 1.25, color: 'var(--ink)' }}>
            Install {tenant.name} app
          </b>
          <span className="tiny" style={{ display: 'block', marginTop: 2, color: 'var(--brand-deep)' }}>
            Add {tenant.name} to your phone home screen for 1-tap ordering.
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleInstall}
            disabled={installing}
          >
            <Download size={14} /> {installing ? 'Installing…' : 'Install app'}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={dismiss}
            aria-label="Dismiss install banner"
            style={{ width: 32, height: 32 }}
          >
            <X size={15} />
          </button>
        </div>
      </section>

      {showGuide && (
        <Modal label={`Install ${tenant.name}`} onClose={() => setShowGuide(false)} width={420}>
          <button type="button" className="icon-btn close-btn" onClick={() => setShowGuide(false)} aria-label="Close">
            <X size={18} />
          </button>
          <div className="sheet-body" style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingRight: 30 }}>
              {tenant.logo ? (
                <img src={tenant.logo} alt="" style={{ width: 46, height: 46, borderRadius: 12, objectFit: 'cover' }} />
              ) : (
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: 12,
                    background: tenant.brandColor || '#f97316',
                    color: brandTokens(tenant.brandColor).ink,
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Smartphone size={22} />
                </div>
              )}
              <div>
                <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Install {tenant.name}</h2>
                <p className="tiny muted" style={{ margin: '2px 0 0' }}>
                  Opens directly to {tenant.name}&apos;s menu — no App Store needed.
                </p>
              </div>
            </div>

            {ios ? (
              <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 10, fontSize: '0.9rem', lineHeight: 1.5 }}>
                <li>
                  Tap the <b>Share</b> button <Share size={14} style={{ verticalAlign: -2 }} /> at the bottom of Safari.
                </li>
                <li>
                  Scroll down and tap <b>Add to Home Screen</b>.
                </li>
                <li>
                  Tap <b>Add</b> in the top-right corner — <b>{tenant.name}</b> will appear on your home screen like a normal app.
                </li>
              </ol>
            ) : (
              <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 10, fontSize: '0.9rem', lineHeight: 1.5 }}>
                <li>
                  Tap the browser menu button (<b>⋮</b>) in the top-right corner of Chrome.
                </li>
                <li>
                  Tap <b>Install app</b> or <b>Add to Home screen</b>.
                </li>
                <li>
                  Tap <b>Install</b> — <b>{tenant.name}</b> will appear on your phone with its own icon.
                </li>
              </ol>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowGuide(false)}>
                Got it
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
