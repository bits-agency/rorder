# Backend build guide

Everything the front end needs is specified in [API.md](API.md) and demonstrated by the mock in
`src/api/server/`. This guide covers the decisions and checklists for building the real thing.

## Suggested stack (not yet confirmed by the product owner)

Supabase: Postgres + Auth + Realtime + Storage + Edge Functions. It gives row-level security for tenant
isolation, a realtime channel for the order board, and file storage for photos, without running servers.
A Node/Postgres API works equally well if the contract in API.md is kept.

## Schema (Postgres)

Every tenant-owned table has `tenant_id uuid not null` with an index, and RLS enabled.

| table | key columns |
|---|---|
| `tenants` | id, slug (unique, lowercase), code (3 letters, unique), name, city, tagline, hero_headline, brand_color, logo_path, hero_path, address, phone, whatsapp, accepting_orders, closed_on date, accept_window_min, delivery_fee_kobo, vat_rate numeric, min_order_kobo, eta_delivery, eta_pickup, cod_cap_kobo, status (`active`/`suspended`), trial_ends_at, created_at |
| `tenant_hours` | tenant_id, dow 0–6, closed bool, opens time, closes time |
| `delivery_zones` | id, tenant_id, name, fee_kobo, sort |
| `tenant_bank` | tenant_id (pk), bank_name, account_name, account_number — readable by staff only |
| `blocked_phones` | tenant_id, phone_e164 |
| `staff` | id (= auth user id), tenant_id (null for platform), name, email, role, active |
| `riders` | id, tenant_id, name, phone, active |
| `categories` | id, tenant_id, name, sort |
| `items` | id, tenant_id, category_id, name, description, price_kobo, prep_time, image_path, is_available, is_hidden, is_featured, sort |
| `modifier_groups` / `modifier_options` | per item: name, required, sort / name, price_kobo, sort |
| `orders` | id, tenant_id, code (unique per tenant), token (unique, random), status, order_type, customer_name, customer_phone, address, landmark, zone_id, zone_name, payment_method, payment_status, payment_note, eta_minutes, subtotal_kobo, vat_kobo, delivery_fee_kobo, total_kobo, note, created_at |
| `order_items` | order_id, item_id (nullable), name, qty, unit_price_kobo, modifiers text[], note — a **snapshot**: later menu edits never change history |
| `order_events` | order_id, kind, status, note, by, at — append-only |
| `deliveries` | order_id, token (unique), rider_id, rider_name, rider_phone, status, flag |
| `phone_verifications` | tenant_id, phone_e164, code_hash, sent_at, attempts, verified_until |
| `leads` | id, name, restaurant, phone, city, status, created_at |
| `rate_limits` | bucket, key, count, window_start (or use Redis) |

Order codes: `code = tenant.code || '-' || next value of a per-tenant sequence` (never `count + 1`).

## Row-level security rules

- Staff read/write rows where `tenant_id = (select tenant_id from staff where id = auth.uid() and active)`.
- `platform_admin` bypasses the tenant check for support, and every such access is audit-logged.
- **Anonymous access goes through functions, not tables.** Customers and riders never `select` from `orders`
  directly: `get_order_by_token`, `place_order`, `rider_job`, `rider_action` run as `security definer`,
  look up by token, and return only the allowed columns.
- `tenant_bank`, `blocked_phones`, `staff`, `riders` are never exposed to anonymous roles.

## Port the rules, then keep the tests

For each file in `src/api/server/` write the same function against Postgres. The unit tests
(`npm test`) describe the behaviour; port them as integration tests against the real API.
Rules that must not be lost in translation:

1. **Server-side pricing** from stored data; options matched by name; required groups enforced.
2. **Atomic transitions** (`update … where status = $expected`), so double taps and two staff apply once.
3. **Opening hours in Africa/Lagos**, including overnight windows and the one-day closure.
4. **OTP before a customer's first cash order**; cash limit; block list (generic refusal message).
5. **Token-only access** for customers and riders; rider job returns no prices.
6. **Owner protection:** a tenant always keeps one active owner; staff cannot edit themselves.
7. **Whitelisted tenant fields:** a restaurant can never write `status`, `trial_ends_at`, `slug`, `code`.
8. **Never return secrets:** passwords, OTP codes, bank details to the wrong audience.

## Security checklist

- Hash passwords with Argon2id or bcrypt (cost ≥ 12); never log them. Enforce the login rate limit by email **and** IP.
- Session cookie: `HttpOnly; Secure; SameSite=Lax`; CSRF token (or SameSite + custom header) for writes.
- OTP: 6 digits, hashed at rest, 10-minute expiry, 5 attempts, resend cooldown, daily cap; deliver via an SMS
  provider (e.g. Termii) or WhatsApp Business API. Do not return the code in any response.
- Photos: accept JPEG/PNG/WebP only, re-encode server-side, cap size, strip EXIF, store in a private bucket
  served through a CDN with signed or public-read URLs for menu images only.
- Validate every input with a schema; reject unknown fields on writes.
- CSV exports (already neutralise formulas in the UI) must do the same server-side.
- Log: auth events, role changes, price changes, tenant status changes, platform-admin access. Redact phones in app logs.
- Backups with point-in-time recovery; test a restore before launch.
- Add error tracking (Sentry) and uptime monitoring; alert on order-expiry spikes and failed webhooks.

## Compliance (Nigeria)

- **NDPR / NDPA:** customer name, phone and address are personal data. Publish a privacy notice, collect only
  what is needed, support deletion requests, and set a retention period (suggest anonymising customer fields
  on orders older than 24 months).
- **Receipts:** VAT is shown per order; confirm the restaurant's VAT registration status with an accountant
  before enabling VAT lines for tenants that are not registered.

## Cut-over plan

1. Implement endpoints behind the contract; run `npm run test` unit tests ported as API tests.
2. Replace `call()` in `src/api/client.js` with `fetch`; keep `api` method names; map HTTP errors to `{ ok:false, code, error }`.
3. Replace the storage-event channel in `src/api/db.js` with the realtime subscription, bumping the same `version`.
4. Delete `src/api/server/`, `src/api/db.js`, `src/api/seed.js` and the demo data from the production build
   (`VITE_DEMO_MODE=false`), so no demo credentials ship.
5. Run `npm run test:e2e` against a staging deployment (set `baseURL`, seed a test tenant).
6. Pilot with one restaurant using cash and bank transfer; add Paystack afterwards.
