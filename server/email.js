import nodemailer from 'nodemailer';
import { db } from './db.js';

// Configuration from environment variables with sensible defaults
const RESEND_API_KEY = process.env.RESEND_API_KEY || (process.env.SMTP_PASS?.startsWith('re_') ? process.env.SMTP_PASS : '');

const SMTP_CONFIG = {
  host: process.env.SMTP_HOST || (RESEND_API_KEY ? 'smtp.resend.com' : ''),
  port: Number(process.env.SMTP_PORT) || 465,
  secure: process.env.SMTP_SECURE === 'true' || Number(process.env.SMTP_PORT) === 465 || !!RESEND_API_KEY,
  auth: process.env.SMTP_USER || RESEND_API_KEY ? {
    user: process.env.SMTP_USER || 'resend',
    pass: process.env.SMTP_PASS || RESEND_API_KEY,
  } : null,
};

const FROM_ADDRESS = process.env.EMAIL_FROM || (RESEND_API_KEY ? 'roder <onboarding@resend.dev>' : 'roder by BAMIETECH <notifications@roder.com.ng>');

// Cache transporter or null
let transporter = null;
if (SMTP_CONFIG.host && SMTP_CONFIG.auth?.user) {
  try {
    transporter = nodemailer.createTransport({
      host: SMTP_CONFIG.host,
      port: SMTP_CONFIG.port,
      secure: SMTP_CONFIG.secure,
      auth: SMTP_CONFIG.auth,
    });
  } catch (err) {
    console.error('[Email] Failed to initialize SMTP transporter:', err);
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Log email dispatch in PostgreSQL database
 */
async function logEmail({ recipient, subject, template, status, error = null }) {
  try {
    const id = `em-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await db.prepare(`
      INSERT INTO email_logs (id, recipient, subject, template, status, error, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, recipient, subject, template, status, error, Date.now());
    return id;
  } catch (err) {
    console.error('[Email] Failed to log email to database:', err);
    return null;
  }
}

/**
 * Core send helper
 */
export async function sendEmail({ to, subject, html, text, template = 'general' }) {
  if (!to) throw new Error('Recipient email is required.');

  // 1. Direct Resend HTTP API (Fastest and resilient to SMTP port blocks)
  if (RESEND_API_KEY) {
    try {
      const from = FROM_ADDRESS;
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: Array.isArray(to) ? to : [to],
          subject,
          html,
          text: text || subject,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || `Resend error: ${res.statusText || res.status}`);
      }

      const logId = await logEmail({
        recipient: to,
        subject,
        template,
        status: 'sent',
      });
      return { ok: true, status: 'sent', messageId: data.id, logId };
    } catch (err) {
      const errMsg = err.message || String(err);
      const logId = await logEmail({
        recipient: to,
        subject,
        template,
        status: 'failed',
        error: errMsg,
      });
      console.error(`[Resend Error] Failed sending to ${to}:`, errMsg);
      return { ok: false, status: 'failed', error: errMsg, logId };
    }
  }

  // 2. If no Resend API key and no SMTP configured, log in dev mode and record in database
  if (!transporter) {
    const logId = await logEmail({
      recipient: to,
      subject,
      template,
      status: 'logged',
      error: 'Email provider not configured in environment (logged to dev outbox)',
    });
    console.log(`[Email DEV OUTBOX] [${template}] to: ${to} | subject: "${subject}" | logId: ${logId}`);
    return { ok: true, status: 'logged', logId, note: 'Email provider not configured; saved to system log.' };
  }

  try {
    const info = await transporter.sendMail({
      from: FROM_ADDRESS,
      to,
      subject,
      text: text || subject,
      html,
    });
    const logId = await logEmail({
      recipient: to,
      subject,
      template,
      status: 'sent',
    });
    return { ok: true, status: 'sent', messageId: info.messageId, logId };
  } catch (err) {
    const errMsg = err.message || String(err);
    const logId = await logEmail({
      recipient: to,
      subject,
      template,
      status: 'failed',
      error: errMsg,
    });
    console.error(`[Email Error] Failed sending to ${to}:`, errMsg);
    return { ok: false, status: 'failed', error: errMsg, logId };
  }
}

const SUPPORT_PHONE = process.env.SUPPORT_PHONE || '+234 913 644 7931';
const SUPPORT_WHATSAPP = process.env.SUPPORT_WHATSAPP || '2349136447931';

/**
 * HTML Email Shell Wrapper
 */
function emailShell(contentHtml) {
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #faf9f6; margin: 0; padding: 24px; color: #1c1917; }
    .container { max-width: 580px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e7e5e4; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.03); }
    .header { background: #1c1917; padding: 28px 32px; text-align: center; }
    .brand { color: #f97316; font-size: 22px; font-weight: 800; letter-spacing: -0.5px; text-decoration: none; }
    .content { padding: 32px; font-size: 15px; line-height: 1.6; color: #44403c; }
    .btn { display: inline-block; background-color: #f97316; color: #ffffff !important; font-weight: 700; font-size: 15px; padding: 12px 28px; border-radius: 999px; text-decoration: none; margin: 20px 0; }
    .card { background: #fff7ed; border: 1px solid #fed7aa; border-radius: 12px; padding: 18px 20px; margin: 20px 0; }
    .card b { color: #c2410c; }
    .step-list { margin: 16px 0; padding-left: 20px; }
    .step-list li { margin-bottom: 10px; }
    .footer { padding: 24px 32px; background: #f5f5f4; font-size: 12px; color: #78716c; text-align: center; border-top: 1px solid #e7e5e4; }
    .footer a { color: #78716c; text-decoration: underline; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <a href="${escapeHtml(APP_BASE_URL)}" class="brand">roder <span style="color:#ffffff;font-size:14px;font-weight:400;margin-left:6px;">by BAMIETECH</span></a>
    </div>
    <div class="content">
      ${contentHtml}
    </div>
    <div class="footer">
      <p>roder SaaS by BAMIETECH · Built for restaurants across Nigeria</p>
      <p>Need support? WhatsApp our operations team at <a href="https://wa.me/${escapeHtml(SUPPORT_WHATSAPP)}">${escapeHtml(SUPPORT_PHONE)}</a></p>
    </div>
  </div>
</body>
</html>
  `.trim();
}

const APP_BASE_URL = (process.env.APP_BASE_URL || 'https://roder.com.ng').replace(/\/+$/, '');

/**
 * 1. Welcome Email
 */
export async function sendWelcomeEmail({ to, ownerName, restaurantName, slug, tempPassword }) {
  const safeSlug = encodeURIComponent(String(slug || ''));
  const storeUrl = `${APP_BASE_URL}/${safeSlug}`;
  const loginUrl = `${APP_BASE_URL}/staff/login`;

  const html = emailShell(`
    <h2 style="color:#1c1917;margin-top:0;">Welcome to roder, ${escapeHtml(ownerName || 'Partner')}! 🎉</h2>
    <p>Your restaurant <b>${escapeHtml(restaurantName)}</b> is successfully registered. You now have your own direct ordering storefront and a real-time kitchen console.</p>

    <div class="card">
      <div style="margin-bottom:8px;"><b>Store Link:</b> <a href="${escapeHtml(storeUrl)}">${escapeHtml(storeUrl)}</a></div>
      <div style="margin-bottom:8px;"><b>Staff Portal:</b> <a href="${escapeHtml(loginUrl)}">${escapeHtml(loginUrl)}</a></div>
      <div style="margin-bottom:8px;"><b>Login Email:</b> ${escapeHtml(to)}</div>
      ${tempPassword ? `<div><b>Temporary Password:</b> <code style="background:#fff;padding:2px 6px;border-radius:4px;border:1px solid #fed7aa;">${escapeHtml(tempPassword)}</code></div>` : ''}
    </div>

    <div style="text-align:center;">
      <a href="${escapeHtml(loginUrl)}" class="btn">Open Your Staff Console</a>
    </div>

    <h3 style="color:#1c1917;margin-bottom:8px;">3 Steps to Start Taking Orders:</h3>
    <ol class="step-list">
      <li><b>Add your Bank Details:</b> Go to <i>Settings</i> and enter your Nigerian bank account number so customers can transfer money directly to you with 0% fee.</li>
      <li><b>Set your Delivery Zones:</b> Specify the areas in your city you deliver to and their fees.</li>
      <li><b>Add your Menu Items:</b> Upload your dishes and set prices in ₦.</li>
    </ol>
    <p>Your account starts with the <b>Free Pilot (first 25 orders 100% free)</b>. Enjoy taking orders without WhatsApp chaos!</p>
  `);

  return sendEmail({
    to,
    subject: `Welcome to roder — ${restaurantName} is live!`,
    html,
    text: `Welcome to roder! Your restaurant ${restaurantName} is registered. Store link: ${storeUrl}. Sign in at ${loginUrl}.`,
    template: 'welcome',
  });
}

/**
 * 2. Password Reset Email
 */
export async function sendPasswordResetEmail({ to, name, resetLink }) {
  const safeLink = escapeHtml(resetLink);
  const html = emailShell(`
    <h2 style="color:#1c1917;margin-top:0;">Password Reset Request</h2>
    <p>Hi ${escapeHtml(name || 'there')},</p>
    <p>We received a request to reset the password for your roder staff account (<b>${escapeHtml(to)}</b>).</p>

    <div style="text-align:center;margin:28px 0;">
      <a href="${safeLink}" class="btn">Reset My Password</a>
    </div>

    <p style="font-size:13px;color:#78716c;">This link is secure and valid for <b>1 hour</b>. If you did not make this request, you can safely ignore this email.</p>
    <p style="font-size:12px;color:#a8a29e;word-break:break-all;">Direct link: <a href="${safeLink}">${safeLink}</a></p>
  `);

  return sendEmail({
    to,
    subject: `Reset your roder password`,
    html,
    text: `Reset your roder password by visiting: ${resetLink}. Valid for 1 hour.`,
    template: 'password_reset',
  });
}

/**
 * 3. Diagnostic Test Email
 */
export async function sendTestEmail({ to }) {
  const nowStr = new Date().toLocaleString('en-GB', { timeZone: 'Africa/Lagos' });
  const html = emailShell(`
    <h2 style="color:#1c1917;margin-top:0;">SMTP Delivery Test: Success! ✅</h2>
    <p>This is a diagnostic test email dispatched from your <b>roder by BAMIETECH</b> platform administration system.</p>

    <div class="card">
      <div style="margin-bottom:6px;"><b>Recipient:</b> ${escapeHtml(to)}</div>
      <div style="margin-bottom:6px;"><b>Timestamp (WAT):</b> ${escapeHtml(nowStr)}</div>
      <div style="margin-bottom:6px;"><b>SMTP Host:</b> ${escapeHtml(SMTP_CONFIG.host || 'Resend HTTPS / Local Outbox')}</div>
      <div><b>Status:</b> All systems operational</div>
    </div>

    <p>Your transactional email infrastructure is properly configured to deliver welcome emails, password resets, and critical alerts to restaurant partners.</p>
  `);

  return sendEmail({
    to,
    subject: `roder SMTP Test — Delivery Verified (${nowStr})`,
    html,
    text: `roder SMTP Test: Outgoing transactional email is operating normally at ${nowStr}.`,
    template: 'test',
  });
}

/**
 * 4. Subscription Expiry Reminder Email
 */
export async function sendSubscriptionExpiryEmail({ to, ownerName, restaurantName, slug, planName, renewsAt, daysLeft }) {
  const safeSlug = encodeURIComponent(String(slug || ''));
  const billingUrl = `${APP_BASE_URL}/staff/${safeSlug}/billing`;
  const renewDate = renewsAt
    ? new Date(renewsAt).toLocaleDateString('en-NG', { dateStyle: 'long', timeZone: 'Africa/Lagos' })
    : 'soon';
  const urgency = daysLeft <= 0 ? 'has expired' : `expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;

  const html = emailShell(`
    <h2 style="color:#1c1917;margin-top:0;">Subscription Renewal Reminder</h2>
    <p>Hi ${escapeHtml(ownerName || 'Partner')},</p>
    <p>Your <b>${escapeHtml(planName)}</b> subscription for <b>${escapeHtml(restaurantName)}</b> ${escapeHtml(urgency)} (<b>${escapeHtml(renewDate)}</b>).</p>
    <div class="card">
      <div><b>Restaurant:</b> ${escapeHtml(restaurantName)}</div>
      <div><b>Plan:</b> ${escapeHtml(planName)}</div>
      <div><b>Renewal date:</b> ${escapeHtml(renewDate)}</div>
    </div>
    <div style="text-align:center;">
      <a href="${escapeHtml(billingUrl)}" class="btn">Renew Subscription</a>
    </div>
    <p style="font-size:13px;color:#78716c;">Renew promptly so your kitchen console, unlimited orders, and team logins continue uninterrupted.</p>
  `);

  return sendEmail({
    to,
    subject: `Action required: ${restaurantName} roder subscription ${urgency}`,
    html,
    text: `Hi ${ownerName || 'Partner'}, your ${planName} subscription for ${restaurantName} ${urgency} (${renewDate}). Renew at ${billingUrl}.`,
    template: 'subscription_expiry',
  });
}

/**
 * 5. Instant New Order Alert Email (backup alert when kitchen staff phone is locked or on WhatsApp)
 */
export async function sendNewOrderAlertEmail({ to, restaurantName, slug, order }) {
  const safeSlug = encodeURIComponent(String(slug || ''));
  const ordersUrl = `${APP_BASE_URL}/staff/${safeSlug}/orders`;
  const orderCode = order.id || order.code || 'Order';
  const totalFormatted = `₦${Math.round(Number(order.total) || 0).toLocaleString('en-NG')}`;
  const orderLines = Array.isArray(order.lines) ? order.lines : Array.isArray(order.items) ? order.items : [];
  const itemsList = orderLines.length > 0
    ? orderLines.map((l) => `${l.qty}× ${l.name}`).join(', ')
    : 'New order items';
  const paymentLabel =
    order.paymentMethod === 'transfer'
      ? (order.paymentStatus === 'paid' ? 'Bank Transfer (Paid)' : 'Bank Transfer (Sent)')
      : order.paymentMethod === 'card'
        ? 'Card (Paid)'
        : 'Cash on Delivery';
  const typeLabel = (order.orderType || order.type) === 'pickup' ? 'Pickup' : 'Delivery';

  const html = emailShell(`
    <h2 style="color:#1c1917;margin-top:0;">🔔 New Order: ${escapeHtml(orderCode)}</h2>
    <p>A new ${escapeHtml(typeLabel.toLowerCase())} order just arrived at <b>${escapeHtml(restaurantName)}</b>.</p>
    <div class="card">
      <div><b>Order:</b> ${escapeHtml(orderCode)} (${escapeHtml(typeLabel)})</div>
      <div><b>Customer:</b> ${escapeHtml(order.customer?.name || 'Customer')} · ${escapeHtml(order.customer?.phone || '')}</div>
      <div><b>Items:</b> ${escapeHtml(itemsList)}</div>
      <div><b>Total:</b> ${escapeHtml(totalFormatted)} · ${escapeHtml(paymentLabel)}</div>
    </div>
    <div style="text-align:center;">
      <a href="${escapeHtml(ordersUrl)}" class="btn">Open Kitchen Board &amp; Accept</a>
    </div>
    <p style="font-size:12px;color:#78716c;">You can turn off new-order email alerts anytime in Settings → Delivery &amp; order checks.</p>
  `);

  return sendEmail({
    to,
    subject: `🔔 New Order ${orderCode} (${totalFormatted}) — ${restaurantName}`,
    html,
    text: `New Order ${orderCode} at ${restaurantName}: ${itemsList}. Total: ${totalFormatted} (${paymentLabel}). Customer: ${order.customer?.name || ''} ${order.customer?.phone || ''}. Accept now: ${ordersUrl}`,
    template: 'new_order_alert',
  });
}

/**
 * Retrieve recent email logs for superadmin inspection
 */
export async function listEmailLogs(limit = 50) {
  try {
    return await db.prepare(`
      SELECT id, recipient, subject, template, status, error, created_at AS "createdAt"
      FROM email_logs
      ORDER BY created_at DESC
      LIMIT ?
    `).all(limit);
  } catch (err) {
    console.error('[Email] Failed to fetch email logs:', err);
    return [];
  }
}

