# Rorder Codebase Technical Due-Diligence Assessment

**Assessment Date:** 2026-12-07 (Re-assessed at commit `25bab89`)  
**Target Revision:** `25bab89` (branch `webwiz` / `origin/main`)  
**Mode:** Read-only code, config, and test inspection  

---

## 1. Executive Summary

**Overall Health:** **Near Pilot-Ready with Targeted High/Critical Remediations Needed (3.6 / 5.0).**  
Commit `25bab89` resolved the majority of the original launch blockers—fixing the password-reset token leak, removing hardcoded `super_admin` credentials from `AdminLogin.jsx` and `seed.js`, blocking `inviteStaff`/`updateStaff` privilege escalation and `saveMenuItem`/`saveRider` cross-tenant IDORs, hardening Paystack webhook signatures, adding parameterized SSE subscriptions, adding `Dockerfile`/`render.yaml` with `DATA_DIR`/`UPLOADS_DIR`, and adding HTTP security integration tests (`server/security.http.test.js`).

**Verdict:** **Conditional Go for Pilot once the remaining 5 high-priority items below are fixed** (especially Paystack reference replay, unpaid card orders reaching the kitchen, `server/routes/*` dead-code duplication, session token hashing, and `.onrender.com` CORS wildcard).

**Top 5 Things That Matter Most Now:**

1. **Paystack Reference Replay & Unpaid Card Orders (`SEC-01`, `BE-01`):** `verifyPayment` does not bind a Paystack `reference` to a single order (`payment_transactions` / unique `payment_reference` or metadata check), allowing one small payment reference to mark other orders paid; additionally, `placeOrder` creates card orders directly in `status = 'placed'` (ringing the kitchen before payment) instead of `awaiting_payment`.
2. **Duplicate, Unwired `server/routes/*` & Latent `ReferenceError` (`ARCH-01`):** `25bab89` created 10 modular files under `server/routes/*.js` (2,793 lines) while leaving all 2,770 lines duplicated inside `server/handlers.js`; `server/index.js` and all tests still use `server/handlers.js`, and `server/routes/platform.js:79` throws `ReferenceError: phoneDigits is not defined` if wired.
3. **CORS Wildcard, Unhashed Session Tokens, & Missing CSP (`SEC-02`, `SEC-03`):** `isOriginAllowed()` trusts any `*.onrender.com` origin with credentials (`server/index.js:95`), raw session tokens are stored unhashed in `sessions.token` (`server/routes/auth.js:27`), `reviewTenantKyc` allows `support_agent` to approve/reject KYC (`server/routes/tenants.js:426`), and `applySecurityHeaders` lacks `Content-Security-Policy`.
4. **Business-Rule & Data-Integrity Gaps (`BE-02`, `DB-01`):** `inviteStaff` does not enforce plan `staffCap` (`src/data/plans.js`), `remitRiderCash` does not verify `d.status = 'delivered' AND o.payment_method = 'cash'`, `resolveTransfer` lacks status/method preconditions and a transaction, and `getReport` still loads up to 366 days of `SELECT * FROM orders` rows into JS memory.
5. **Local Verification & Residual Test Gaps (`QA-01`):** Workspace `node_modules` lacks `.bin` executables (`oxlint`, `vitest`, `vite` failed locally), and `server/security.http.test.js` does not yet test Paystack replay, `awaiting_payment` card flow, `remitRiderCash`, `/api/upload` → `/uploads/*`, or authenticated SSE `/events`.

---

## 2. Scorecard

| Role | Score (1–5) | Justification |
| --- | ---: | --- |
| **1. Principal Engineer / Software Architect** | 3.5 | Strong contract alignment achieved across `src/api/server/` and `server/`, hurt by leaving `server/routes/*` unwired alongside a 2,770-line `handlers.js` duplicate. |
| **2. Senior Backend Engineer** | 3.5 | Solid `placeOrder` validation, `checkAction()` enforcement, and Paystack integration, with remaining gaps in `verifyPayment` replay protection, `awaiting_payment`, and `remitRiderCash`/`resolveTransfer` guards. |
| **3. Senior Frontend Engineer** | 4.0 | Clean lazy-loaded React 19 UI, parameterized SSE (`subscribeRealtimeChannel`), real `BillingPage`, fixed `KdsPage`/`KitchenBoard`/`SettingsPage` contracts, and WCAG 2.1 AA focus/a11y discipline. |
| **4. Senior Database Engineer / DBA** | 3.5 | Versioned `schema_migrations`, WAL + `BEGIN IMMEDIATE`, `DB_PATH`/`DATA_DIR`, atomic `order_seq`, batch loaders, and 180-day PII anonymization; needs unique payment references and SQL aggregation in `getReport`. |
| **5. Application Security Engineer** | 3.0 | Major leak/escalation/IDOR/webhook bugs fixed, but still needs Paystack reference replay protection, hashed `sessions.token`, tighter CORS (remove `.onrender.com` wildcard), `reviewTenantKyc` role restriction, and CSP. |
| **6. DevOps / SRE / Platform Engineer** | 4.0 | Multi-stage `Dockerfile`, `render.yaml` with `/data` persistent disk, `SIGTERM`/`SIGINT` WAL checkpoint shutdown, DB-backed `/health`, and `/uploads/` static serving; missing `Content-Security-Policy` header in `server/index.js`. |
| **7. QA / Test Lead** | 3.5 | New `server/security.http.test.js` tests real HTTP endpoints, cookies, HMAC, and RBAC; `e2e/` updated for `VITE_USE_MOCK=true` and `RiderPage` PIN flow, though local `node_modules` is broken and payment-replay/SSE/upload tests are missing. |
| **8. Tech Lead / Engineering Manager** | 3.5 | Much cleaner separation of concerns, unified `src/data/plans.js`, and strong docs, tempered by duplicate `server/handlers.js` vs `server/routes/*` and 1,500+ line `PlatformDashboard.jsx`. |
| **Overall Score** | **3.6** | **Strong foundation; fix the remaining High/Critical payment, CORS, session-hashing, and route-deduplication items before live customer traffic.** |

---

## 3. Architecture Overview

Rorder is a single-repository full-stack JavaScript (ESM) SaaS platform for restaurants in Nigeria:

- **Frontend (`src/`):** React 19 + React Router 7 + Vite 8 SPA. Lazy-loads customer storefronts (`Storefront.jsx`, `Tracker.jsx`, `OrderLookup.jsx`), mobile rider portal (`RiderPage.jsx` with optional 4-digit delivery handshake PIN), multi-role restaurant console (`src/pages/console/*` including fullscreen `KdsPage.jsx`), marketing/signup pages (`Landing.jsx`, `PricingPage.jsx`, `Signup.jsx`), and internal admin console (`PlatformDashboard.jsx`).
- **Dual API Layer (`src/api/client.js`, `src/api/db.js`, `src/api/server/`):** `src/api/client.js` uses a `Proxy` (`api`) and dynamic imports so mock code/seed credentials are excluded from `VITE_DEMO_MODE=false` production builds, while `VITE_USE_MOCK=true` supports offline/Playwright E2E tests. `subscribeRealtimeChannel` opens parameterized SSE connections (`/events?tenantId=...` / `orderToken=...` / `deliveryToken=...`).
- **Backend (`server/`):** Native Node 24 HTTP server (`server/index.js`) with body-size limits, `TRUST_PROXY`-aware rate limiting, security headers, `/api/:action` RPC dispatcher, `/api/upload`, `/api/paystack/webhook`, `/events` SSE hub (`server/realtime.js`), `/uploads/*`, `/health`, and `dist/` SPA serving.
- **Database (`server/db.js`):** Node.js `node:sqlite` (`DatabaseSync`) in WAL mode, configurable via `DATA_DIR` / `DB_PATH`, with versioned `schema_migrations`, `idempotency_keys`, `rate_limits`, `tenant_kyc`, and `order_seq` counters.
- **External Integrations:** Paystack (`server/paystack.js`), Termii SMS (`server/sms.js`), Cloudinary (`server/cloudinary.js`), Resend / Nodemailer SMTP (`server/email.js`), and Dojah NIN KYC (`server/kyc.js`).

---

## 4. Remaining Findings (Post-`25bab89`)

### Security & Payments

#### SEC-01 — Paystack Payment Reference Replay in `verifyPayment` & Webhook

- **Severity:** Critical
- **Location:** [server/routes/orders.js:499-531](server/routes/orders.js#L499-L531), [server/handlers.js:1313-1345](server/handlers.js#L1313-L1345), [server/index.js:282-298](server/index.js#L282-L298)
- **What's wrong and why it matters:** `verifyPayment({ orderToken, reference })` verifies a Paystack transaction against `amountKobo >= o.total * 100`, **without checking** that `verification.metadata?.orderToken === o.token` or recording `reference` as consumed in a unique column/table. An attacker can pay one cheap order (or obtain any valid Paystack `reference` of amount $\ge$ target order) and replay that `reference` against another order to mark it `'paid'`.
- **Recommended fix:** Add a `payment_reference TEXT UNIQUE` (or `payment_transactions` table) on `orders`, require `verification.metadata?.orderToken === o.token` when metadata is present, and reject already-used references (`CONFLICT`). Do the same in `/api/paystack/webhook`.
- **Effort:** S

#### SEC-02 — Permissive CORS Allowlist (`.onrender.com` & `.localhost` Wildcards), Uncaught URL Parse, & Missing CSP

- **Severity:** High
- **Location:** [server/index.js:88-115](server/index.js#L88-L115), [server/index.js:189](server/index.js#L189)
- **What's wrong and why it matters:** `isOriginAllowed()` trusts **any** `*.onrender.com` subdomain (`host.endsWith('.onrender.com')` at line 95) with `Access-Control-Allow-Credentials: true`, allowing third-party apps hosted on Render to issue credentialed cross-origin API calls. Additionally, `new URL(req.url, ...)` at line 189 is outside `try/catch` (malformed URLs/Host headers throw before error handling), and `applySecurityHeaders()` omits `Content-Security-Policy` (present only in `public/_headers`).
- **Recommended fix:** Remove `host.endsWith('.onrender.com')` (use `process.env.RENDER_EXTERNAL_HOSTNAME` and `ALLOWED_ORIGINS` instead), wrap URL parsing in `try/catch` returning HTTP 400, and emit `Content-Security-Policy` in `applySecurityHeaders()`.
- **Effort:** S

#### SEC-03 — Raw Session Tokens Stored Unhashed in SQLite

- **Severity:** High
- **Location:** [server/routes/auth.js:23-29](server/routes/auth.js#L23-L29), [server/routes/utils.js:72-83](server/routes/utils.js#L72-L83), [server/routes/billing.js:149-151](server/routes/billing.js#L149-L151)
- **What's wrong and why it matters:** Unlike `password_resets` and `phone_verifications` (which store SHA-256 hashes), `sessions.token` stores raw 30-day session tokens in cleartext. Any leaked SQLite file or backup immediately grants full authenticated access to all active staff and `super_admin` sessions.
- **Recommended fix:** Store `hashToken(token)` in `sessions.token`, query `WHERE sess.token = ?` with `hashToken(token)` in `getActorFromSession` and `logout`, and clear existing sessions in a migration.
- **Effort:** S

#### SEC-04 — Over-Privileged `reviewTenantKyc`, Plaintext Tenant Paystack Keys, & Missing Global `lookupOrder` Rate Limit

- **Severity:** Medium
- **Location:** [server/routes/tenants.js:425-426](server/routes/tenants.js#L425-L426), [server/routes/orders.js:249-251](server/routes/orders.js#L249-L251), [server/db.js:72-73](server/db.js#L72-L73)
- **What's wrong and why it matters:**
  - `reviewTenantKyc` checks only `isPlatformActor(actor)`, allowing read-only `support_agent` accounts to approve or reject restaurant KYC (UI `PlatformDashboard.jsx` should also restrict KYC review buttons to `canOnboardOrBill(role)`).
  - `lookupOrder` rate-limits by `${tenantId}:${clientIp}` only; `docs/API.md:59` requires an additional per-tenant bucket to prevent distributed enumeration of `code + last4`.
  - `tenants.paystack_secret_key` is stored plaintext in SQLite and has no encrypted update/UI path yet.
- **Recommended fix:** Require `canBillRole(actor.role)` in `reviewTenantKyc`; add a per-tenant `lookupOrder` rate limit; add AES-256-GCM encryption for `paystack_secret_key` when exposed to `SettingsPage`.
- **Effort:** M

---

### Backend & Architecture

#### BE-01 — Card Orders Enter Kitchen as `placed` Before Payment Completes

- **Severity:** High
- **Location:** [server/routes/orders.js:176](server/routes/orders.js#L176), [server/routes/orders.js:520-526](server/routes/orders.js#L520-L526), [server/index.js:291](server/index.js#L291), [src/pages/Tracker.jsx:215](src/pages/Tracker.jsx#L215)
- **What's wrong and why it matters:** `placeOrder` creates `paymentMethod === 'card'` orders with `status = 'placed'` and `payment_status = 'unpaid'`. Abandoned Paystack checkouts immediately trigger the kitchen KDS alarm, consume free-tier order quota, and expire after 10 minutes instead of remaining in `awaiting_payment` until verified via `verifyPayment` or `/api/paystack/webhook` (as specified in `docs/SPEC.md:65` and `docs/API.md:178`).
- **Recommended fix:** Create `card` orders in `status = 'awaiting_payment'` (excluded from KDS/kitchen board and `expireStaleOrders` 10-min kitchen timer), transition `awaiting_payment` → `placed` (updating `created_at` or `placed_at`) on `verifyPayment` / `charge.success` webhook, and add `awaiting_payment` UI state in `Tracker.jsx` and `src/utils/orders.js`.
- **Effort:** M

#### ARCH-01 — Dead/Duplicate `server/routes/*` Modules & Uncaught `ReferenceError` in `routes/platform.js`

- **Severity:** High
- **Location:** [server/handlers.js](server/handlers.js) (2,770 lines), [server/routes/](server/routes/), [server/routes/platform.js:79](server/routes/platform.js#L79), [server/index.js:7](server/index.js#L7)
- **What's wrong and why it matters:** `25bab89` created 10 domain modules in `server/routes/` (2,793 lines) but left the full 2,770-line implementation in `server/handlers.js` and kept `server/index.js` and all `server/*.test.js` importing `server/handlers.js`. `server/routes/platform.js:79` already drifted and references `phoneDigits` without importing it.
- **Recommended fix:** Import `phoneDigits` in `server/routes/platform.js`, fix any minor export differences (`isPhoneVerified` validation in `server/index.js:417`), replace `server/handlers.js` body with clean barrel re-exports from `./routes/*.js`, and verify all unit & HTTP tests pass against the single modular source of truth.
- **Effort:** S

#### BE-02 — Missing Plan Staff-Cap Enforcement, `remitRiderCash` / `resolveTransfer` Guards, & `getRiderJob` Null Check

- **Severity:** Medium
- **Location:** [server/routes/team.js:15-40](server/routes/team.js#L15-L40), [server/routes/reports.js:196-209](server/routes/reports.js#L196-L209), [server/routes/orders.js:415-440](server/routes/orders.js#L415-L440), [server/routes/orders.js:561](server/routes/orders.js#L561)
- **What's wrong and why it matters:**
  - `inviteStaff` never checks `isStaffLimitReached(planId, activeStaffCount)` from [src/data/plans.js](src/data/plans.js#L125-L129), despite `BillingPage.jsx:48` advertising plan staff caps.
  - `remitRiderCash` does not require `d.status = 'delivered' AND o.payment_method = 'cash'` in its `SELECT`/`UPDATE`, allowing non-cash or undelivered orders to be remitted.
  - `resolveTransfer` is not wrapped in `withTransaction()` and does not check `o.payment_method === 'transfer' && o.payment_status !== 'paid'`.
  - `getRiderJob` crashes with `TypeError` if `o` is missing (`o.tenant_id`).
- **Recommended fix:** Enforce `isStaffLimitReached` in `inviteStaff`; restrict `remitRiderCash` to delivered cash orders; wrap `resolveTransfer` in `withTransaction` with preconditions; guard `if (!o)` in `getRiderJob`.
- **Effort:** S

---

### Database & Performance

#### DB-01 — Full-Row Scans in `getReport` & Missing `UNIQUE` Constraint on `tenant_invoices.reference`

- **Severity:** Medium
- **Location:** [server/routes/reports.js:18-39](server/routes/reports.js#L18-L39), [server/db.js:282-291](server/db.js#L282-L291)
- **What's wrong and why it matters:** `getReport` runs `SELECT * FROM orders` for up to 366 days into JS memory on every report load instead of SQL `GROUP BY` aggregates, which will block the synchronous `node:sqlite` event loop as tenants scale. Additionally, `tenant_invoices.reference` lacks a `UNIQUE` index to guarantee idempotency under concurrent `subscribePlan` requests.
- **Recommended fix:** Aggregate daily totals, payment splits, and hourly counts in SQL in `server/routes/reports.js`, and add a `CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_reference ON tenant_invoices(reference)` migration in `server/db.js`.
- **Effort:** M

---

### Frontend & QA

#### FE-01 — Minor UI/Mock Parity Gaps (`KitchenBoard` vs `Tracker` vs `TeamPage`)

- **Severity:** Low
- **Location:** [src/pages/PlatformDashboard.jsx](src/pages/PlatformDashboard.jsx), [src/pages/console/TeamPage.jsx](src/pages/console/TeamPage.jsx), [src/api/server/tenants.js](src/api/server/tenants.js)
- **What's wrong and why it matters:** `PlatformDashboard.jsx` (1,580+ lines) remains a monolithic file and needs KYC action buttons gated by `canOnboardOrBill(role)`. `TeamPage.jsx` does not surface a plan-upgrade prompt when `staffCap` is reached. Mock `src/api/server/` still differs slightly on `super_admin` / `reviewTenantKyc` role checks.
- **Recommended fix:** Gate KYC actions in `PlatformDashboard.jsx`, surface `staffCap` cleanly in `TeamPage.jsx`, and keep `src/api/server/` aligned.
- **Effort:** S

#### QA-01 — Broken Local `node_modules` & Untested Payment/SSE/Upload Paths

- **Severity:** High
- **Location:** [server/security.http.test.js](server/security.http.test.js), `node_modules/`
- **What's wrong and why it matters:** Local `node_modules` lacks `.bin` binaries (`oxlint`, `vitest`, `vite`), preventing local test execution in this workspace without a fresh `npm ci`. In `server/security.http.test.js`, critical flows—Paystack reference replay, `awaiting_payment` card checkout, `subscribePlan` verification, `remitRiderCash` validation, `/api/upload` → `/uploads/*`, and authenticated SSE `/events`—lack assertions.
- **Recommended fix:** Run `npm ci` in a networked environment, and expand `server/security.http.test.js` to cover all newly hardened paths.
- **Effort:** M

---

## 5. What's Done Well (Updated for `25bab89`)

- **Real HTTP Security Integration Tests:** [server/security.http.test.js](server/security.http.test.js) exercises the real HTTP server (`createAppServer()`), cookies, HMAC-SHA512 webhook verification, CORS headers, OTP lockout, 4-digit delivery handshake PIN, and 180-day NDPA PII anonymization.
- **Atomic SQLite Migrations & Sequences:** [server/db.js](server/db.js) now uses versioned `schema_migrations`, `DB_PATH`/`DATA_DIR` support, `idempotency_keys`, `rate_limits`, and atomic `UPDATE ... RETURNING order_seq`.
- **Clean Deployment & Lifecycle Hygiene:** [Dockerfile](Dockerfile), [render.yaml](render.yaml), `/health` DB ping, and `SIGTERM`/`SIGINT` graceful shutdown with WAL checkpointing are now in place.
- **XSS-Safe Email Templates & Upload Validation:** [server/email.js](server/email.js) escapes all HTML interpolations and verifies TLS; [server/cloudinary.js](server/cloudinary.js) sanitizes filenames and enforces PNG/JPG/WEBP magic-format checks.
- **Frontend A11y, Resilience & Bundle Isolation:** `src/api/client.js` dynamically loads mock data only when needed, omits `localStorage` session tokens on same-origin production, and [e2e/a11y.spec.js](e2e/a11y.spec.js) enforces WCAG 2.1 AA across screens.

---

## 6. Unverified / Needs Human Confirmation

- **CI / Test Suite Execution:** Local `npm run lint`, `npm test`, `npm run build`, and `npm run test:e2e` could not execute in this sandbox because `node_modules/.bin` is absent and `registry.npmjs.org` is unreachable (`ETIMEDOUT`). Execution on CI or a fresh `npm ci` environment is required.
- **Production Environment Secrets & Rotation:** Confirm `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD`, `KYC_SECRET_KEY`, `PAYSTACK_SECRET_KEY`, `ALLOWED_ORIGINS`, and `AUTO_VERIFY_KYC=false` are configured in Render, and confirm the legacy `'Akidah22#'` password from earlier commits has been rotated.
- **Legal & VAT Readiness:** `src/data/site.js:9` still marks `legalReviewed: false`.
