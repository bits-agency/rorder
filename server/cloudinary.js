import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function getUploadsDir() {
  return process.env.UPLOADS_DIR
    ? path.resolve(process.env.UPLOADS_DIR)
    : path.resolve(process.cwd(), 'public', 'uploads');
}

function sanitizeToken(val, fallback) {
  const clean = String(val || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return clean || fallback;
}

// Cloudinary Image Storage Adapter with Local Filesystem Fallback
export async function uploadImage(dataUriOrBuffer, { folder = 'rorder', publicId } = {}) {
  const safeFolder = sanitizeToken(folder, 'rorder');
  const safePublicId = publicId ? sanitizeToken(publicId, '') : undefined;

  if (typeof dataUriOrBuffer !== 'string' || !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(dataUriOrBuffer)) {
    return { ok: false, error: 'Unsupported image format. Use PNG, JPG, or WEBP.' };
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (cloudName && apiKey && apiSecret) {
    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const paramsToSign = {
        folder: safeFolder,
        timestamp,
        ...(safePublicId ? { public_id: safePublicId } : {}),
      };

      const sortedKeys = Object.keys(paramsToSign).sort();
      const stringToSign = sortedKeys.map((k) => `${k}=${paramsToSign[k]}`).join('&') + apiSecret;
      const signature = crypto.createHash('sha1').update(stringToSign).digest('hex');

      const formData = new URLSearchParams();
      formData.append('file', dataUriOrBuffer);
      formData.append('api_key', apiKey);
      formData.append('timestamp', String(timestamp));
      formData.append('signature', signature);
      formData.append('folder', safeFolder);
      if (safePublicId) formData.append('public_id', safePublicId);

      const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.secure_url) {
        return { ok: true, url: data.secure_url, publicId: data.public_id };
      }
      console.warn('[Cloudinary Upload Warning]', data?.error?.message || 'Upload failed');
      return { ok: false, error: data.error?.message || 'Cloudinary upload failed' };
    } catch (err) {
      console.error('[Cloudinary Upload Error]', err.message);
      return { ok: false, error: err.message };
    }
  }

  // Fallback: store safely inside UPLOADS_DIR using constrained filename & extension
  try {
    const uploadsDir = getUploadsDir();
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const match = dataUriOrBuffer.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return { ok: false, error: 'Malformed base64 image payload.' };
    }

    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const idPart = safePublicId || crypto.randomUUID().slice(0, 8);
    const filename = path.basename(`${safeFolder}-${idPart}-${Date.now()}.${ext}`);
    const filePath = path.join(uploadsDir, filename);
    fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'));
    return { ok: true, url: `/uploads/${filename}`, local: true };
  } catch (err) {
    console.warn('[Local Upload Fallback Warning]', err.message);
    return { ok: false, error: 'Failed to store uploaded image.' };
  }
}

