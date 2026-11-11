import { createServer } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDatabase } from './seed.js';
import { realtime } from './realtime.js';
import * as handlers from './handlers.js';
import { verifyPaystackWebhook } from './paystack.js';
import { uploadImage } from './cloudinary.js';
import { db } from './db.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const uploadsDir = join(__dirname, '..', 'public', 'uploads');
if (!existsSync(uploadsDir)) {
  mkdirSync(uploadsDir, { recursive: true });
}

// Ensure database is populated with starting data
seedDatabase();

// Sweep stale orders every 15s
setInterval(() => {
  try {
    handlers.expireStaleOrders();
  } catch (err) {
    console.error('Error sweeping stale orders:', err);
  }
}, 15000);

const PORT = Number(process.env.PORT || 3001);

function parseCookies(req) {
  const list = {};
  const rc = req.headers.cookie;
  if (rc) {
    rc.split(';').forEach((cookie) => {
      const parts = cookie.split('=');
      list[parts.shift().trim()] = decodeURI(parts.join('='));
    });
  }
  return list;
}

const server = createServer(async (req, res) => {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');
  res.setHeader('Access-Control-Allow-Credentials', 'true');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const cookies = parseCookies(req);
  const authHeader = req.headers.authorization;
  const sessionToken = (authHeader && authHeader.startsWith('Bearer '))
    ? authHeader.slice(7)
    : cookies.rorder_session;

  const actor = handlers.getActorFromSession(sessionToken);

  // Realtime Events stream: /events
  if (url.pathname === '/events') {
    const tenantId = url.searchParams.get('tenantId');
    const orderToken = url.searchParams.get('orderToken');
    const deliveryToken = url.searchParams.get('deliveryToken');

    const channels = [];
    if (tenantId) channels.push(`tenant:${tenantId}`);
    if (orderToken) channels.push(`order:${orderToken}`);
    if (deliveryToken) channels.push(`delivery:${deliveryToken}`);
    if (channels.length === 0) channels.push('*');

    realtime.subscribe(req, res, channels);
    return;
  }

  // File upload: POST /api/upload
  if (url.pathname === '/api/upload' && req.method === 'POST') {
    try {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const { dataUrl, folder } = JSON.parse(body);
          if (!dataUrl || !dataUrl.startsWith('data:image/')) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid image format.' }));
            return;
          }
          const uploadRes = await uploadImage(dataUrl, { folder: folder || 'rorder' });
          if (!uploadRes.ok) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: uploadRes.error || 'Upload failed.' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, url: uploadRes.url }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      });
      return;
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
      return;
    }
  }

  // Paystack Webhook: POST /api/paystack/webhook
  if (url.pathname === '/api/paystack/webhook' && req.method === 'POST') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      try {
        const signature = req.headers['x-paystack-signature'];
        const payload = JSON.parse(raw);
        const tenantCode = payload.data?.metadata?.tenantCode;
        const tenant = tenantCode ? db.prepare('SELECT * FROM tenants WHERE code = ?').get(tenantCode) : null;
        const secret = tenant?.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY || 'test_secret';

        if (signature && !verifyPaystackWebhook(raw, signature, secret)) {
          res.writeHead(401).end('Invalid signature');
          return;
        }

        if (payload.event === 'charge.success') {
          const orderToken = payload.data.metadata?.orderToken;
          if (orderToken) {
            const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(orderToken);
            if (o) {
              db.prepare("UPDATE orders SET payment_status = 'paid', status = 'placed' WHERE id = ?").run(o.id);
              db.prepare("INSERT INTO order_events (order_id, kind, status, note, by, at) VALUES (?, 'event', ?, 'Card payment verified via Paystack', 'paystack', ?)").run(o.id, o.status, Date.now());
              realtime.publish(`tenant:${o.tenant_id}`, { event: 'orders.changed', tenantId: o.tenant_id });
              realtime.publish(`order:${o.token}`, { event: 'order.changed', orderId: o.id, token: o.token });
            }
          }
        }
        res.writeHead(200).end('OK');
      } catch (err) {
        res.writeHead(500).end(err.message);
      }
    });
    return;
  }

  // General API dispatcher: POST /api/:endpoint
  if (url.pathname.startsWith('/api/') && req.method === 'POST') {
    const action = url.pathname.slice(5);
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      let args = {};
      try {
        if (raw.trim()) args = JSON.parse(raw);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'VALIDATION', error: 'Invalid JSON body.' }));
        return;
      }

      try {
        let result;
        // Check if handler exists
        if (action === 'getTenantBySlug') result = handlers.getTenantBySlug(args.slug);
        else if (action === 'listPublicTenants') result = handlers.listPublicTenants();
        else if (action === 'getTenantAdmin') result = handlers.getTenantAdmin(actor, args);
        else if (action === 'updateTenant') result = handlers.updateTenant(actor, args);
        else if (action === 'getMenu') result = handlers.getMenu(args.tenantId);
        else if (action === 'getMenuAdmin') result = handlers.getMenuAdmin(actor, args);
        else if (action === 'saveMenuItem') result = handlers.saveMenuItem(actor, args);
        else if (action === 'updateMenuItem') result = handlers.updateMenuItem(actor, args);
        else if (action === 'deleteMenuItem') result = handlers.deleteMenuItem(actor, args);
        else if (action === 'moveMenuItem') result = handlers.moveMenuItem(actor, args);
        else if (action === 'saveCategory') result = handlers.saveCategory(actor, args);
        else if (action === 'deleteCategory') result = handlers.deleteCategory(actor, args);
        else if (action === 'placeOrder') result = handlers.placeOrder(args);
        else if (action === 'getOrderByToken') result = handlers.getOrderByToken(args.token);
        else if (action === 'getOrdersByTokens') result = handlers.getOrdersByTokens(args.tokens);
        else if (action === 'lookupOrder') result = handlers.lookupOrder(args);
        else if (action === 'cancelByCustomer') result = handlers.cancelByCustomer(args.token);
        else if (action === 'markTransferSent') result = handlers.markTransferSent(args);
        else if (action === 'listOrders') result = handlers.listOrders(actor, args);
        else if (action === 'transition') result = handlers.transition(actor, args);
        else if (action === 'resolveTransfer') result = handlers.resolveTransfer(actor, args);
        else if (action === 'expireStaleOrders') result = handlers.expireStaleOrders();
        else if (action === 'getRiderJob') result = handlers.getRiderJob(args.token);
        else if (action === 'riderAction') result = handlers.riderAction(args);
        else if (action === 'login') {
          result = handlers.login(args);
          if (result.ok && result.session?.token) {
            res.setHeader('Set-Cookie', `rorder_session=${result.session.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
          }
        }
        else if (action === 'logout') {
          result = handlers.logout(actor, sessionToken);
          res.setHeader('Set-Cookie', 'rorder_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
        }
        else if (action === 'getSession') result = handlers.getSession(actor);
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
        else if (action === 'subscribePlan') result = handlers.subscribePlan(actor, args);
        else if (action === 'setTenantPlan') result = handlers.setTenantPlan(actor, args);
        else if (action === 'requestPasswordReset') result = handlers.requestPasswordReset(args);
        else if (action === 'resetPassword') result = handlers.resetPassword(args);
        else if (action === 'signupTenant') {
          result = handlers.signupTenant(actor, args);
          if (result.ok && result.session?.token) {
            res.setHeader('Set-Cookie', `rorder_session=${result.session.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
          }
        }
        else if (action === 'getReport') result = handlers.getReport(actor, args);
        else if (action === 'listTenantStats') result = handlers.listTenantStats(actor);
        else if (action === 'listLeads') result = handlers.listLeads(actor);
        else if (action === 'submitLead') result = handlers.submitLead(args);
        else if (action === 'setLeadStatus') result = handlers.setLeadStatus(actor, args);
        else if (action === 'setTenantStatus') result = handlers.setTenantStatus(actor, args);
        else if (action === 'createTenant') result = handlers.createTenant(actor, args);
        else if (action === 'listPlatformStaff') result = handlers.listPlatformStaff(actor);
        else if (action === 'createPlatformStaff') result = handlers.createPlatformStaff(actor, args);
        else if (action === 'deletePlatformStaff') result = handlers.deletePlatformStaff(actor, args);
        else if (action === 'lookupGlobalOrder') result = handlers.lookupGlobalOrder(actor, args);
        else if (action === 'recordManualSubscription') result = handlers.recordManualSubscription(actor, args);
        else if (action === 'listTenantInvoices') result = handlers.listTenantInvoices(actor, args);
        else if (action === 'sendTestEmail') result = handlers.sendTestEmail(actor, args);
        else if (action === 'listEmailLogs') result = handlers.listEmailLogs(actor, args);
        else if (action === 'checkPhone') result = handlers.checkPhone(args);
        else if (action === 'isPhoneVerified') result = { ok: true, verified: handlers.isPhoneVerified(args.tenantId, args.phone) };
        else if (action === 'requestOtp') result = handlers.requestOtp(args);
        else if (action === 'verifyOtp') result = handlers.verifyOtp(args);
        else {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND', error: `Endpoint ${action} not found.` }));
          return;
        }

        result = await result;
        const statusCode = result.ok ? 200 : result.code === 'UNAUTHORIZED' ? 401 : result.code === 'FORBIDDEN' ? 403 : result.code === 'NOT_FOUND' ? 404 : 400;
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        console.error(`Error in /api/${action}:`, err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'SERVER_ERROR', error: 'Internal server error.' }));
      }
    });
    return;
  }

  // Health check: /health
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'healthy', timestamp: Date.now() }));
    return;
  }

  res.writeHead(404).end('Not found');
});

server.listen(PORT, () => {
  console.log(`> rorder backend server running on http://localhost:${PORT}`);
});

