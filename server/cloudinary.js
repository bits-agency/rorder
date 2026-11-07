import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Cloudinary Image Storage Adapter with Local Filesystem Fallback
export async function uploadImage(dataUriOrBuffer, { folder = 'rorder', publicId } = {}) {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (cloudName && apiKey && apiSecret) {
    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const paramsToSign = {
        folder,
        timestamp,
        ...(publicId ? { public_id: publicId } : {}),
      };

      const sortedKeys = Object.keys(paramsToSign).sort();
      const stringToSign = sortedKeys.map((k) => `${k}=${paramsToSign[k]}`).join('&') + apiSecret;
      const signature = crypto.createHash('sha1').update(stringToSign).digest('hex');

      const formData = new URLSearchParams();
      formData.append('file', dataUriOrBuffer);
      formData.append('api_key', apiKey);
      formData.append('timestamp', String(timestamp));
      formData.append('signature', signature);
      formData.append('folder', folder);
      if (publicId) formData.append('public_id', publicId);

      const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.secure_url) {
        return { ok: true, url: data.secure_url, publicId: data.public_id };
      }
      console.warn('[Cloudinary Upload Warning]', data);
      return { ok: false, error: data.error?.message || 'Cloudinary upload failed' };
    } catch (err) {
      console.error('[Cloudinary Upload Error]', err.message);
      return { ok: false, error: err.message };
    }
  }

  // Fallback: If local base64 data URI, store in public/uploads or return safe data uri
  if (typeof dataUriOrBuffer === 'string' && dataUriOrBuffer.startsWith('data:image/')) {
    try {
      const uploadsDir = path.resolve(process.cwd(), 'public', 'uploads');
      if (!fs.existsSync(uploadsDir)) {
        fs.mkdirSync(uploadsDir, { recursive: true });
      }

      const match = dataUriOrBuffer.match(/^data:image\/(\w+);base64,(.+)$/);
      if (match) {
        const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
        const filename = `${folder}-${publicId || crypto.randomUUID().slice(0, 8)}-${Date.now()}.${ext}`;
        const filePath = path.join(uploadsDir, filename);
        fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'));
        return { ok: true, url: `/uploads/${filename}`, local: true };
      }
    } catch (err) {
      console.warn('[Local Upload Fallback Warning]', err.message);
    }
    // Return data URI directly if disk save fails
    return { ok: true, url: dataUriOrBuffer, local: true };
  }

  return { ok: true, url: dataUriOrBuffer };
}

