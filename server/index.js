import { createServer } from 'node:http';
import { existsSync, mkdirSync, createReadStream, readFileSync, statSync } from 'node:fs';
import { join, extname, sep, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { seedDatabase, ensureSuperAdmin } from './seed.js';
import { realtime } from './realtime.js';
import { notifyTenantNewOrder, remindUnacceptedOrders } from './push.js';
import * as handlers from './handlers.js';
import { verifyPaystackWebhook } from './paystack.js';
import { getUploadsDir, uploadImage } from './cloudinary.js';
import { db, withTransaction } from './db.js';
import { buildSeoHead, buildSitemapXml, buildTenantManifest, injectSeoIntoHtml, injectTenantPwaMeta, resolveSpaStatus } from './seo.js';
import { isValidTenantSlug } from '../src/utils/slugs.js';
import { detectTenantHost } from '../src/utils/domain.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const distDir = resolve(__dirname, '..', 'dist');
const uploadsDir = getUploadsDir();
if (!existsSync(uploadsDir)) {
  try {
    mkdirSync(uploadsDir, { recursive: true });
  } catch {
    // Host bind-mount may restrict mkdir; Cloudinary handles uploads in production
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function serveFile(res, filePath, contentType, isImmutable = false) {
  try {
    const stat = statSync(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': isImmutable ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate',
    });
    createReadStream(filePath).pipe(res);
    return true;
  } catch {
    return false;
  }
}

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0;
    const chunks = [];
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > maxBytes) {
        aborted = true;
        rejectBody(Object.assign(new Error('Payload too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!aborted) resolveBody(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (!aborted) rejectBody(err);
    });
  });
}

async function isOriginAllowed(origin, reqHost) {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;

    if (reqHost && parsed.host.toLowerCase() === reqHost.toLowerCase()) return true;

    const configured = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (configured.includes(parsed.origin.toLowerCase())) return true;

    const host = parsed.hostname.toLowerCase();
    const isDevLocal = process.env.NODE_ENV !== 'production' && (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.localhost')
    );
    if (
      isDevLocal ||
      host === 'roder.com.ng' || host.endsWith('.roder.com.ng') ||
      (process.env.RENDER_EXTERNAL_HOSTNAME && host === process.env.RENDER_EXTERNAL_HOSTNAME.toLowerCase())
    ) {
      return true;
    }

    const customMatch = await db.prepare("SELECT id FROM tenants WHERE lower(custom_domain) = ? AND status = 'active' LIMIT 1").get(host);
    return !!customMatch;
  } catch {
    return false;
  }
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://js.paystack.co; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https: blob:; connect-src 'self' https://api.paystack.co; frame-src https://checkout.paystack.com https://standard.paystack.co; base-uri 'self'; frame-ancestors 'none'"
  );
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

export async function bootDatabase() {
  if (process.env.NODE_ENV !== 'production' || process.env.SEED_DEMO === 'true') {
    await seedDatabase();
  }
  await ensureSuperAdmin();
}

const PORT = Number(process.env.PORT || 3001);

function parseCookies(req) {
  const list = {};
  const rc = req.headers.cookie;
  if (rc) {
    rc.split(';').forEach((cookie) => {
      const idx = cookie.indexOf('=');
      if (idx > 0) {
        const k = cookie.slice(0, idx).trim();
        const v = cookie.slice(idx + 1);
        try {
          list[k] = decodeURIComponent(v);
        } catch {
          list[k] = v;
        }
      }
    });
  }
  return list;
}

const rateLimitMap = new Map();
const MAX_RATE_LIMIT_ENTRIES = 10000;
function checkRateLimit(ip, limit = 120, windowMs = 60000) {
  const now = Date.now();
  let record = rateLimitMap.get(ip);
  if (!record || record.reset < now) {
    if (rateLimitMap.size >= MAX_RATE_LIMIT_ENTRIES) {
      const oldestKey = rateLimitMap.keys().next().value;
      if (oldestKey !== undefined) rateLimitMap.delete(oldestKey);
    }
    record = { count: 0, reset: now + windowMs };
    rateLimitMap.set(ip, record);
  }
  record.count += 1;
  return record.count <= limit;
}

export function createAppServer() {
  return createServer(async (req, res) => {
    applySecurityHeaders(res);

    const trustProxy = ['true', '1'].includes(String(process.env.TRUST_PROXY || '').toLowerCase()) || process.env.NODE_ENV === 'production';
    const trustCloudflare = ['true', '1'].includes(String(process.env.TRUST_CLOUDFLARE || '').toLowerCase());
    const cfIp = trustCloudflare && typeof req.headers['cf-connecting-ip'] === 'string' ? req.headers['cf-connecting-ip'].trim() : '';
    const realIp = typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'].trim() : '';
    const forwardedParts = typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    const clientIp = (trustProxy ? (cfIp || realIp || forwardedParts.at(-1)) : null)
      || req.socket.remoteAddress
      || '127.0.0.1';

    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');
    const originAllowed = origin ? await isOriginAllowed(origin, req.headers.host) : false;
    if (origin && originAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

    if (req.method === 'OPTIONS') {
      res.writeHead(origin && !originAllowed ? 403 : 204);
      res.end();
      return;
    }

    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      res.writeHead(400).end('Bad Request');
      return;
    }

    // Permanent 301 canonical redirect from www.roder.com.ng -> https://roder.com.ng
    const reqHostLower = String(req.headers.host || '').split(':')[0].toLowerCase();
    if ((req.method === 'GET' || req.method === 'HEAD') && reqHostLower === 'www.roder.com.ng' && url.pathname !== '/health') {
      const target = `https://roder.com.ng${url.pathname}${url.search}`;
      res.writeHead(301, { Location: target, 'Cache-Control': 'public, max-age=86400' });
      res.end();
      return;
    }

    // Permanent 301 redirect from legacy /r/:slug/* and /restaurant/:slug/* -> /:slug/*
    if (req.method === 'GET' || req.method === 'HEAD') {
      const legacyMatch = url.pathname.match(/^\/(?:r|restaurant)\/([^/]+)(\/.*)?$/i);
      if (legacyMatch) {
        const legacySlug = legacyMatch[1].toLowerCase();
        if (isValidTenantSlug(legacySlug)) {
          const rest = legacyMatch[2] || '';
          res.writeHead(301, {
            Location: `/${encodeURIComponent(legacySlug)}${rest}${url.search}`,
            'Cache-Control': 'public, max-age=86400',
          });
          res.end();
          return;
        }
      }
    }

    // Dynamic XML Sitemap: GET /sitemap.xml or /api/sitemap
    if ((url.pathname === '/sitemap.xml' || url.pathname === '/api/sitemap') && (req.method === 'GET' || req.method === 'HEAD')) {
      const xml = await buildSitemapXml(db);
      res.writeHead(200, {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(req.method === 'HEAD' ? '' : xml);
      return;
    }
    const cookies = parseCookies(req);
    const authHeader = req.headers.authorization;
    const sessionToken = (authHeader && authHeader.startsWith('Bearer '))
      ? authHeader.slice(7)
      : cookies.rorder_session;

    const actor = await handlers.getActorFromSession(sessionToken);

    // Realtime Events stream: /events
    if (url.pathname === '/events') {
      const tenantId = url.searchParams.get('tenantId');
      const orderToken = url.searchParams.get('orderToken');
      const deliveryToken = url.searchParams.get('deliveryToken');

      const channels = [];
      if (tenantId) {
        const isAllowed = actor && (handlers.isPlatformActor(actor) || actor.tenantId === tenantId);
        if (!isAllowed) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, code: 'FORBIDDEN', error: 'Access denied to tenant realtime stream.' }));
          return;
        }
        channels.push(`tenant:${tenantId}`);
      }
      if (orderToken) channels.push(`order:${orderToken}`);
      if (deliveryToken) channels.push(`delivery:${deliveryToken}`);

      if (channels.length === 0) {
        if (handlers.isPlatformActor(actor)) {
          channels.push('*');
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, code: 'VALIDATION', error: 'Must subscribe to a specific order, delivery, or tenant channel.' }));
          return;
        }
      }

      realtime.subscribe(req, res, channels, clientIp);
      return;
    }

    // File upload: POST /api/upload
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      if (!actor) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'UNAUTHORIZED', error: 'Must be logged in to upload assets.' }));
        return;
      }
      const uploadAllowedRoles = ['owner', 'manager', 'platform_admin', 'super_admin', 'operations_onboarding', 'support_agent'];
      if (!uploadAllowedRoles.includes(actor.role)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'FORBIDDEN', error: 'You are not allowed to upload assets.' }));
        return;
      }
      const uploadRl = await handlers.hitRateLimit('upload', actor.tenantId || actor.id, 30, 3600_000);
      if (uploadRl.limited) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'RATE_LIMITED', error: 'Hourly upload limit reached. Please try again later.' }));
        return;
      }
      try {
        const body = await readBody(req, 5 * 1024 * 1024);
        const { dataUrl, folder } = JSON.parse(body);
        if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid image format.' }));
          return;
        }
        const scopedFolder = actor.tenantId ? `${actor.tenantId}_${folder || 'assets'}` : (folder || 'rorder');
        const uploadRes = await uploadImage(dataUrl, { folder: scopedFolder });
        if (!uploadRes.ok) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: uploadRes.error || 'Upload failed.' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, url: uploadRes.url }));
      } catch (err) {
        const status = err.statusCode || 500;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    // Customer payment receipt screenshot upload: POST /api/upload-receipt
    // Authenticated by the unguessable orderToken of an active unpaid transfer order.
    if (url.pathname === '/api/upload-receipt' && req.method === 'POST') {
      const receiptRl = await handlers.hitRateLimit('receipt_upload', clientIp, 15, 10 * 60_000);
      if (receiptRl.limited) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'RATE_LIMITED', error: 'Too many uploads. Please wait a few minutes.' }));
        return;
      }
      try {
        const body = await readBody(req, 5 * 1024 * 1024);
        const { orderToken, dataUrl } = JSON.parse(body);
        if (!orderToken || typeof orderToken !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Missing order reference.' }));
          return;
        }
        if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Please choose a valid image screenshot.' }));
          return;
        }
        const orderRow = await db.prepare('SELECT id, tenant_id, status, payment_method, payment_status FROM orders WHERE token = ?').get(orderToken);
        if (!orderRow || orderRow.payment_method !== 'transfer' || orderRow.payment_status === 'paid' || ['delivered', 'collected', 'cancelled', 'expired'].includes(orderRow.status)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Receipt upload is not available for this order.' }));
          return;
        }
        const uploadRes = await uploadImage(dataUrl, { folder: `${orderRow.tenant_id}_receipts` });
        if (!uploadRes.ok) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: uploadRes.error || 'Could not upload receipt.' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, url: uploadRes.url }));
      } catch (err) {
        const status = err.statusCode || 500;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    // Paystack Webhook: POST /api/paystack/webhook
    if (url.pathname === '/api/paystack/webhook' && req.method === 'POST') {
      try {
        const raw = await readBody(req, 512 * 1024);
        const signature = req.headers['x-paystack-signature'];
        const payload = JSON.parse(raw);
        const tenantCode = payload.data?.metadata?.tenantCode;
        const tenant = tenantCode ? await db.prepare('SELECT * FROM tenants WHERE code = ?').get(tenantCode) : null;
        const secret = tenant?.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY;

        if (!secret) {
          res.writeHead(503).end('Webhook secret not configured');
          return;
        }

        if (!signature || !verifyPaystackWebhook(raw, signature, secret)) {
          res.writeHead(401).end('Invalid signature');
          return;
        }

        if (payload.event === 'charge.success') {
          const orderToken = payload.data?.metadata?.orderToken;
          const ref = payload.data?.reference ? String(payload.data.reference).slice(0, 120) : null;
          if (orderToken) {
            const updatedOrder = await withTransaction(async () => {
              const o = await db.prepare('SELECT * FROM orders WHERE token = ?').get(orderToken);
              if (!o || o.payment_status === 'paid') return null;
              if (ref) {
                const usedBy = await db.prepare('SELECT id FROM orders WHERE payment_reference = ? AND id != ?').get(ref, o.id);
                if (usedBy) return null;
              }
              const paidKobo = Number(payload.data.amount || 0);
              const expectedKobo = Math.round(Number(o.total) * 100);
              const currency = String(payload.data.currency || 'NGN').toUpperCase();
              if (currency !== 'NGN' || paidKobo < expectedKobo) return null;

              const now = Date.now();
              const promoted = o.status === 'awaiting_payment' || o.status === 'expired';
              const nextStatus = promoted ? 'placed' : o.status;
              const info = await db.prepare(
                "UPDATE orders SET payment_status = 'paid', status = ?, created_at = ?, payment_reference = COALESCE(?, payment_reference) WHERE id = ? AND payment_status != 'paid'"
              ).run(nextStatus, promoted ? now : o.created_at, ref, o.id);
              if (info.changes === 0) return null;

              if (promoted) {
                const placedNote = o.status === 'expired'
                  ? 'Order reopened after late Paystack payment verification'
                  : 'Order placed';
                await db.prepare("INSERT INTO order_events (order_id, kind, status, note, by, at) VALUES (?, 'status', 'placed', ?, 'paystack', ?)").run(o.id, placedNote, now);
              }
              await db.prepare("INSERT INTO order_events (order_id, kind, status, note, by, at) VALUES (?, 'event', ?, 'Payment verified via Paystack', 'paystack', ?)").run(o.id, nextStatus, now);
              return { order: o, promoted };
            });
            if (updatedOrder) {
              const { order: o, promoted } = updatedOrder;
              realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
              realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
              if (promoted) {
                const full = await handlers.getOrderByToken(o.token);
                if (full?.ok && full.order) {
                  notifyTenantNewOrder(o.tenant_id, full.order).catch(() => {});
                }
              }
            }
          }
        }
        res.writeHead(200).end('OK');
      } catch (err) {
        res.writeHead(err.statusCode || 400).end(err.message);
      }
      return;
    }

    // General API dispatcher: POST /api/:endpoint
    if (url.pathname.startsWith('/api/') && req.method === 'POST') {
      // Generous per-staff rate limit (600/min) so logged-in restaurant staff never get blocked on shared shop Wi-Fi;
      // 180/min per IP for unauthenticated API calls (strict per-action DB limits still guard login/signup/orders/OTP).
      const rlKey = actor ? `staff:${actor.id || actor.staffId}` : `ip:${clientIp}`;
      const rlLimit = actor ? 600 : 180;
      if (!checkRateLimit(rlKey, rlLimit, 60000)) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'RATE_LIMITED', error: 'Too many requests. Please pause a moment and try again.' }));
        return;
      }

      const action = url.pathname.slice(5);
      let raw = '';
      try {
        raw = await readBody(req, 1024 * 1024);
      } catch (err) {
        res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'VALIDATION', error: err.message }));
        return;
      }

      let args = {};
      try {
        if (raw.trim()) {
          const ct = String(req.headers['content-type'] || '').toLowerCase();
          if (ct && !ct.includes('application/json')) {
            res.writeHead(415, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, code: 'VALIDATION', error: 'Content-Type must be application/json.' }));
            return;
          }
          args = JSON.parse(raw);
        }
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'VALIDATION', error: 'Invalid JSON body.' }));
        return;
      }

      try {
        const isSecureReq = req.socket?.encrypted || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
        const idempotencyKey = req.headers['idempotency-key'] ? String(req.headers['idempotency-key']).slice(0, 128) : null;
        let result;

        if (action === 'getTenantBySlug') result = handlers.getTenantBySlug(args.slug);
        else if (action === 'listPublicTenants') result = handlers.listPublicTenants();
        else if (action === 'getTenantAdmin') result = handlers.getTenantAdmin(actor, args);
        else if (action === 'updateTenant') result = handlers.updateTenant(actor, args);
        else if (action === 'getMenu') result = handlers.getMenu(args.tenantId);
        else if (action === 'getMenuAdmin') result = handlers.getMenuAdmin(actor, args);
        else if (action === 'listStockMovements') result = handlers.listStockMovements(actor, args);
        else if (action === 'saveMenuItem') result = handlers.saveMenuItem(actor, args);
        else if (action === 'updateMenuItem') result = handlers.updateMenuItem(actor, args);
        else if (action === 'deleteMenuItem') result = handlers.deleteMenuItem(actor, args);
        else if (action === 'moveMenuItem') result = handlers.moveMenuItem(actor, args);
        else if (action === 'saveCategory') result = handlers.saveCategory(actor, args);
        else if (action === 'deleteCategory') result = handlers.deleteCategory(actor, args);
        else if (action === 'placeOrder') result = handlers.placeOrder({ ...args, idempotencyKey, clientIp });
        else if (action === 'recordWalkInSale') result = handlers.recordWalkInSale(actor, { ...args, idempotencyKey: args.idempotencyKey || idempotencyKey });
        else if (action === 'getOrderByToken') result = handlers.getOrderByToken(args.token);
        else if (action === 'getOrdersByTokens') result = handlers.getOrdersByTokens(args.tokens);
        else if (action === 'lookupOrder') result = handlers.lookupOrder({ ...args, clientIp });
        else if (action === 'cancelByCustomer') result = handlers.cancelByCustomer(args.token);
        else if (action === 'confirmDeliveryByCustomer') result = handlers.confirmDeliveryByCustomer(args.token);
        else if (action === 'markTransferSent') result = handlers.markTransferSent(args);
        else if (action === 'initializePayment') result = handlers.initializePayment(args);
        else if (action === 'verifyPayment') result = handlers.verifyPayment(args);
        else if (action === 'listOrders') result = handlers.listOrders(actor, args);
        else if (action === 'transition') result = handlers.transition(actor, args);
        else if (action === 'resolveTransfer') result = handlers.resolveTransfer(actor, args);
        else if (action === 'expireStaleOrders') {
          result = handlers.isPlatformActor(actor)
            ? handlers.expireStaleOrders()
            : { ok: false, code: 'FORBIDDEN', error: 'Platform admin only.' };
        }
        else if (action === 'getRiderJob') result = handlers.getRiderJob(args.token);
        else if (action === 'riderAction') result = handlers.riderAction(args);
        else if (action === 'login') {
          result = await handlers.login({ ...args, clientIp });
          if (result.ok && result.session?.token) {
            const cookieFlags = `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${isSecureReq ? '; Secure' : ''}`;
            res.setHeader('Set-Cookie', `rorder_session=${encodeURIComponent(result.session.token)}; ${cookieFlags}`);
          }
        }
        else if (action === 'logout') {
          result = await handlers.logout(actor, sessionToken);
          res.setHeader('Set-Cookie', 'rorder_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
        }
        else if (action === 'getSession') result = handlers.getSession(actor);
        else if (action === 'updateAccountCredentials') result = handlers.updateAccountCredentials(actor, { ...args, currentSessionToken: sessionToken });
        else if (action === 'getPushConfig') result = handlers.getPushConfig(actor);
        else if (action === 'subscribePush') result = handlers.subscribePush(actor, { ...args, userAgent: req.headers['user-agent'] || '' });
        else if (action === 'unsubscribePush') result = handlers.unsubscribePush(actor, args);
        else if (action === 'sendTestPush') result = handlers.sendTestPush(actor, args);
        else if (action === 'listTeam') result = handlers.listTeam(actor, args);
        else if (action === 'inviteStaff') result = handlers.inviteStaff(actor, args);
        else if (action === 'updateStaff') result = handlers.updateStaff(actor, args);
        else if (action === 'deleteStaff') result = handlers.deleteStaff(actor, args);
        else if (action === 'listRiders') result = handlers.listRiders(actor, args);
        else if (action === 'saveRider') result = handlers.saveRider(actor, args);
        else if (action === 'deleteRider') result = handlers.deleteRider(actor, args);
        else if (action === 'addRider') result = handlers.addRider(actor, args);
        else if (action === 'setRiderActive') result = handlers.setRiderActive(actor, args);
        else if (action === 'setStaffRole') result = handlers.setStaffRole(actor, args);
        else if (action === 'setStaffActive') result = handlers.setStaffActive(actor, args);
        else if (action === 'resetStaffPassword') result = handlers.resetStaffPassword(actor, args);
        else if (action === 'addCategory') result = handlers.addCategory(actor, args);
        else if (action === 'renameCategory') result = handlers.renameCategory(actor, args);
        else if (action === 'moveCategory') result = handlers.moveCategory(actor, args);
        else if (action === 'getRiderReconciliation') result = handlers.getRiderReconciliation(actor, args);
        else if (action === 'remitRiderCash') result = handlers.remitRiderCash(actor, args);
        else if (action === 'getBillingInfo') result = handlers.getBillingInfo(actor, args);
        else if (action === 'subscribePlan') result = await handlers.subscribePlan(actor, args);
        else if (action === 'setTenantPlan') result = handlers.setTenantPlan(actor, args);
        else if (action === 'requestPasswordReset') result = handlers.requestPasswordReset(args);
        else if (action === 'resetPassword') result = handlers.resetPassword(args);
        else if (action === 'signupTenant') {
          result = await handlers.signupTenant(actor, { ...args, clientIp });
          if (result.ok && result.session?.token) {
            const cookieFlags = `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${isSecureReq ? '; Secure' : ''}`;
            res.setHeader('Set-Cookie', `rorder_session=${encodeURIComponent(result.session.token)}; ${cookieFlags}`);
          }
        }
        else if (action === 'getReport') result = handlers.getReport(actor, args);
        else if (action === 'listTenantStats') result = handlers.listTenantStats(actor);
        else if (action === 'listLeads') result = handlers.listLeads(actor);
        else if (action === 'submitLead') result = handlers.submitLead({ ...args, clientIp });
        else if (action === 'setLeadStatus') result = handlers.setLeadStatus(actor, args);
        else if (action === 'setTenantStatus') result = handlers.setTenantStatus(actor, args);
        else if (action === 'deleteTenant') result = handlers.deleteTenant(actor, args);
        else if (action === 'createTenant') result = handlers.createTenant(actor, args);
        else if (action === 'listPlatformStaff') result = handlers.listPlatformStaff(actor);
        else if (action === 'createPlatformStaff') result = handlers.createPlatformStaff(actor, args);
        else if (action === 'deletePlatformStaff') result = handlers.deletePlatformStaff(actor, args);
        else if (action === 'lookupGlobalOrder') result = handlers.lookupGlobalOrder(actor, args);
        else if (action === 'recordManualSubscription') result = handlers.recordManualSubscription(actor, args);
        else if (action === 'listTenantInvoices') result = handlers.listTenantInvoices(actor, args);
        else if (action === 'sendTestEmail') result = handlers.sendTestEmail(actor, args);
        else if (action === 'listEmailLogs') result = handlers.listEmailLogs(actor, args);
        else if (action === 'submitOwnerKyc') result = handlers.submitOwnerKyc(actor, args);
        else if (action === 'reviewTenantKyc') result = handlers.reviewTenantKyc(actor, args);
        else if (action === 'checkPhone') result = handlers.checkPhone(args);
        else if (action === 'isPhoneVerified') {
          if (!args?.tenantId || !args?.phone) {
            result = { ok: false, code: 'VALIDATION', error: 'tenantId and phone are required.' };
          } else {
            result = { ok: true, verified: await handlers.isPhoneVerified(args.tenantId, args.phone) };
          }
        }
        else if (action === 'requestOtp') result = handlers.requestOtp(args);
        else if (action === 'verifyOtp') result = handlers.verifyOtp(args);
        else {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND', error: `Endpoint ${action} not found.` }));
          return;
        }

        result = await result;
        const statusCode = result.ok ? 200
          : result.code === 'UNAUTHORIZED' ? 401
          : result.code === 'FORBIDDEN' ? 403
          : result.code === 'NOT_FOUND' ? 404
          : result.code === 'RATE_LIMITED' ? 429
          : result.code === 'CONFLICT' ? 409
          : 400;
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        console.error(`Error in /api/${action}:`, err?.message || err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'SERVER_ERROR', error: 'Internal server error.' }));
      }
      return;
    }

    // Dynamic per-restaurant Web App Manifest so customers install the restaurant itself (not Roder)
    if (req.method === 'GET' && url.pathname.startsWith('/api/manifest/') && url.pathname.endsWith('.webmanifest')) {
      const slugRaw = decodeURIComponent(url.pathname.slice('/api/manifest/'.length, -'.webmanifest'.length)).toLowerCase();
      if (!isValidTenantSlug(slugRaw)) {
        res.writeHead(404).end('Not found');
        return;
      }
      try {
        const tenant = await db.prepare("SELECT slug, name, city, tagline, brand_color, logo FROM tenants WHERE lower(slug) = ? AND status = 'active' LIMIT 1").get(slugRaw);
        if (!tenant) {
          res.writeHead(404).end('Not found');
          return;
        }
        const manifest = buildTenantManifest(tenant);
        res.writeHead(200, {
          'Content-Type': 'application/manifest+json; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
        });
        res.end(JSON.stringify(manifest));
      } catch {
        res.writeHead(500).end('Error');
      }
      return;
    }

    // Serve uploaded images safely from UPLOADS_DIR
    if (url.pathname.startsWith('/uploads/') && req.method === 'GET') {
      try {
        const rel = decodeURIComponent(url.pathname.slice('/uploads/'.length));
        const candidatePath = resolve(uploadsDir, rel);
        if (candidatePath.startsWith(uploadsDir + sep) && existsSync(candidatePath) && statSync(candidatePath).isFile()) {
          const ext = extname(candidatePath).toLowerCase();
          const mime = MIME_TYPES[ext];
          if (mime && mime.startsWith('image/')) {
            serveFile(res, candidatePath, mime, true);
            return;
          }
        }
      } catch {
        // invalid URI component
      }
      res.writeHead(404).end('Not found');
      return;
    }

    // Health check: /health verifies PostgreSQL readiness
    if (url.pathname === '/health') {
      try {
        await db.prepare('SELECT 1 as ok').get();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'healthy', timestamp: Date.now() }));
      } catch {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'unhealthy', timestamp: Date.now() }));
      }
      return;
    }

    // Serve static files from dist/ (React Single Page App with SSR SEO meta & JSON-LD injection)
    if (existsSync(distDir)) {
      try {
        const rawPath = decodeURIComponent(url.pathname);
        if (rawPath !== '/' && rawPath !== '/index.html') {
          const candidatePath = resolve(distDir, rawPath.replace(/^\//, ''));

          if ((candidatePath === distDir || candidatePath.startsWith(distDir + sep)) && existsSync(candidatePath) && statSync(candidatePath).isFile()) {
            const ext = extname(candidatePath).toLowerCase();
            const mime = MIME_TYPES[ext] || 'application/octet-stream';
            const isImmutable = candidatePath.includes(`${sep}assets${sep}`);
            serveFile(res, candidatePath, mime, isImmutable);
            return;
          }
        }
      } catch {
        // fallback to SPA index
      }

      const indexPath = join(distDir, 'index.html');
      if (existsSync(indexPath)) {
        try {
          const isTenantHost = !!detectTenantHost(reqHostLower, process.env.VITE_PLATFORM_HOST);
          const statusCode = await resolveSpaStatus({ pathname: url.pathname, isTenantHost, db });
          const rawHtml = readFileSync(indexPath, 'utf8');
          const seoHead = await buildSeoHead({ pathname: url.pathname, db, statusCode });
          let rendered = injectSeoIntoHtml(rawHtml, seoHead);
          // Inject restaurant-specific PWA manifest, icon, and title on storefront routes so Add to Home Screen installs the restaurant directly
          const firstSeg = url.pathname.replace(/^\/+/, '').split('/')[0].toLowerCase();
          const secondSeg = (url.pathname.replace(/^\/+/, '').split('/')[1] || '').toLowerCase();
          if (firstSeg && secondSeg !== 'staff' && isValidTenantSlug(firstSeg)) {
            const pwaTenant = await db.prepare("SELECT slug, name, city, tagline, brand_color, logo FROM tenants WHERE lower(slug) = ? AND status = 'active' LIMIT 1").get(firstSeg);
            if (pwaTenant) {
              rendered = injectTenantPwaMeta(rendered, pwaTenant);
            }
          }
          res.writeHead(statusCode, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=0, must-revalidate',
          });
          res.end(req.method === 'HEAD' ? '' : rendered);
          return;
        } catch {
          serveFile(res, indexPath, 'text/html; charset=utf-8', false);
          return;
        }
      }
    }

    res.writeHead(404).end('Not found');
  });
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  await bootDatabase();
  const server = createAppServer();

  const sweepTimer = setInterval(async () => {
    try {
      await handlers.expireStaleOrders();
      await remindUnacceptedOrders();
      await handlers.cleanupExpiredRecords?.();
      await handlers.processSubscriptionExpiries?.();
    } catch (err) {
      console.error('Error sweeping stale orders:', err);
    }
  }, 15000);

  const rlTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of rateLimitMap.entries()) {
      if (v.reset < now) rateLimitMap.delete(k);
    }
  }, 120000);

  const shutdown = (signal) => {
    console.log(`[Server] Received ${signal}, shutting down cleanly...`);
    clearInterval(sweepTimer);
    clearInterval(rlTimer);
    realtime.closeAll();
    server.close(async () => {
      try {
        await db.close();
      } catch {
        // already closed
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  server.listen(PORT, () => {
    console.log(`> rorder backend server running on http://localhost:${PORT}`);
  });
}
