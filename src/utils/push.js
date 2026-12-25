import { api } from '../api/client';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function getReadyRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  let reg = await navigator.serviceWorker.getRegistration('/');
  if (!reg) {
    reg = await navigator.serviceWorker.register('/sw.js');
  } else {
    reg.update().catch(() => {});
  }
  await navigator.serviceWorker.ready;
  return reg;
}

export async function getActivePushSubscription() {
  if (!isPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function enableBackgroundPush(tenantId) {
  if (!isPushSupported()) {
    return { ok: false, error: 'Background alerts are not supported on this browser. On iPhone, tap Share → Add to Home Screen first.' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, error: 'Notification permission was blocked. Allow notifications for roder.com.ng in your browser settings.' };
  }

  const cfg = await api.getPushConfig({});
  if (!cfg.ok || !cfg.publicKey) {
    return { ok: false, error: cfg.error || 'Could not load push notification configuration.' };
  }

  const reg = await getReadyRegistration();
  if (!reg) {
    return { ok: false, error: 'Service worker could not start on this browser.' };
  }

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
    });
  }

  const json = sub.toJSON();
  const saved = await api.subscribePush({ tenantId, subscription: json });
  if (!saved.ok) {
    return { ok: false, error: saved.error || 'Could not save device alert subscription.' };
  }
  return { ok: true, subscription: sub };
}

export async function disableBackgroundPush() {
  const sub = await getActivePushSubscription();
  if (!sub) return { ok: true };
  const endpoint = sub.endpoint;
  try {
    await sub.unsubscribe();
  } catch {
    // ignore browser unsubscribe errors
  }
  await api.unsubscribePush({ endpoint }).catch(() => {});
  return { ok: true };
}
