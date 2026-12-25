import { API_BASE_URL } from '../config';
import { getDb } from '../api/db';

const MAX_INPUT_BYTES = 8 * 1024 * 1024;

// Downscales a chosen photo in the browser before it is stored or uploaded.
export async function fileToResizedDataUrl(file, maxSide = 800, quality = 0.8) {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file (JPG or PNG).');
  if (file.size > MAX_INPUT_BYTES) throw new Error('That photo is larger than 8 MB. Choose a smaller one.');

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('That image could not be read. Try another one.');
  });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', quality);
}

// Uploads the resized image to the backend storage when available, falling back to data URL.
export async function uploadResizedImage(file, maxSide = 800, quality = 0.8) {
  const dataUrl = await fileToResizedDataUrl(file, maxSide, quality);
  if (typeof window !== 'undefined' && import.meta.env.VITE_USE_MOCK !== 'true') {
    try {
      const token = getDb()?.session?.token;
      const res = await fetch(`${API_BASE_URL}/api/upload`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ dataUrl }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.ok && json.url) return json.url;
      }
    } catch {
      // Backend not running, use dataUrl
    }
  }
  return dataUrl;
}

// Uploads a customer bank-transfer receipt screenshot tied to an active unpaid orderToken.
export async function uploadOrderReceipt(file, orderToken) {
  const dataUrl = await fileToResizedDataUrl(file, 1000, 0.82);
  if (typeof window !== 'undefined' && import.meta.env.VITE_USE_MOCK !== 'true') {
    const res = await fetch(`${API_BASE_URL}/api/upload-receipt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderToken, dataUrl }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok || !json.url) {
      throw new Error(json.error || 'Could not upload payment screenshot.');
    }
    return json.url;
  }
  return dataUrl;
}
