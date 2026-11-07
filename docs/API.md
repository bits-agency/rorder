# rorder API contract

The front end already talks to a mock server through `src/api/client.js`. Every endpoint below is
implemented there as a pure function in `src/api/server/*.js` (with unit tests), so the mock is the
**executable reference**: port each function to the real backend and keep its tests green.
To switch over, replace `call()` in `src/api/client.js` with a `fetch` to these endpoints.

## Conventions

- **Transport:** JSON over HTTPS. `POST /api/<endpointName>` with the arguments as the body is the
  simplest mapping (REST routes are fine if the names and payloads stay the same).
- **Result shape:** every call returns `{ ok: true, ...data }` or
  `{ ok: false, code, error, field? }`. `error` is a human sentence safe to show; `field` names the
  input at fault so the UI can mark it. HTTP status may mirror `code` (401, 403, 404, 409, 422, 429, 5xx),
  but the UI reads the JSON.
- **Auth:** staff use an HTTP-only, `SameSite=Lax`, `Secure` session cookie (or short-lived JWT in
  a cookie). Customers and riders have **no account**: their authority is an unguessable token in the
  URL (order token, delivery token). Tokens must be 122+ random bits (UUID v4 or better).
- **Actor derivation:** the server re-reads the staff row on every request. A deactivated staff member or
  a changed role takes effect on the next call. Never trust a role sent by the browser.
- **Tenant scope:** every row carries `tenant_id`. A staff member may only read or write rows of their
  own tenant; `platform_admin` may read or write any. Enforce in the database (row-level security)
  *and* in the handler.
- **Time:** store UTC. Opening hours, "today" and report days use **Africa/Lagos (UTC+1, no DST)**.
- **Money:** whole naira in the mock; **store integer kobo in the real database** and convert at the edge.
  Prices, VAT and delivery fees are always computed on the server from stored values.
- **Idempotency:** `placeOrder` must accept an `Idempotency-Key` header (the browser should send one per
  checkout attempt) so a retry after a dropped connection returns the same order instead of a duplicate.
- **Realtime:** the UI refetches whenever data changes. Provide a channel (WebSocket or SSE):
  - per tenant, for staff: `orders.changed`, `menu.changed`, `tenant.changed`, `team.changed`;
  - per order token, for the tracker: `order.changed`;
  - per delivery token, for the rider page: `delivery.changed`.
  Events carry only ids; the client refetches. Polling every 10 s is an acceptable fallback.

## Error codes

| code | meaning | typical status |
|---|---|---|
| `UNAUTHORIZED` | not signed in | 401 |
| `FORBIDDEN` | wrong role or wrong tenant | 403 |
| `NOT_FOUND` | no such record, or token invalid | 404 |
| `VALIDATION` | bad input (`field` set) | 422 |
| `CONFLICT` | state does not allow it (already accepted, duplicate email, last owner…) | 409 |
| `CLOSED` | restaurant closed, paused or suspended | 409 |
| `UNAVAILABLE` | item sold out, hidden, or option not offered | 409 |
| `MIN_ORDER` / `COD_LIMIT` / `BLOCKED` | ordering rules | 409 |
| `OTP_REQUIRED` | phone must be verified first | 409 |
| `INVALID_CODE` / `EXPIRED` | OTP wrong or expired | 422 |
| `RATE_LIMITED` | too many attempts | 429 |
| `INVALID_CREDENTIALS` | login failed | 401 |
| `SERVER_ERROR` | unexpected failure (client-generated for exceptions) | 5xx |
| `NETWORK` | client-side only: request never arrived | n/a |

## Rate limits (enforce server-side, per key)

| action | limit | key |
|---|---|---|
| `login` | 5 per 10 min | email |
| `lookupOrder` | 10 per 10 min | tenant (also add IP) |
| `requestOtp` | 1 per 30 s, 10 per day | tenant + phone (also IP) |
| `verifyOtp` | 5 attempts per code, code valid 10 min | tenant + phone |
| `submitLead` | 3 per hour (silently dropped beyond) | phone (also IP) |
| `placeOrder` | max 5 open orders per phone per tenant | tenant + phone |

## Public endpoints (no sign-in)

| endpoint | args | returns | notes |
|---|---|---|---|
| `getTenantBySlug` | `{ slug }` | `{ tenant }` | **Public view only**: never bank details, riders, blocked numbers, billing dates. Adds `bankTransferEnabled`. |
| `listPublicTenants` | none | `{ tenants }` | Active tenants only. Demo/directory use. |
| `getMenu` | `{ tenantId }` | `{ items }` | Hidden items are excluded. |
| `placeOrder` | `{ tenantId, draft }` | `{ order }` | See below. |
| `getOrderByToken` | `{ token }` | `{ order }` | Includes `payTo` (bank details) only while a transfer is still owed. |
| `getOrdersByTokens` | `{ tokens[≤20] }` | `{ orders }` (summaries) | For "My orders" on a phone. |
| `lookupOrder` | `{ tenantId, code, last4 }` | `{ token }` | Code plus last 4 phone digits. Rate limited. |
| `cancelByCustomer` | `{ token }` | `{}` | Only while status is `placed`. |
| `markTransferSent` | `{ token }` | `{}` | transfer orders, payment `unpaid` only. |
| `checkPhone` | `{ tenantId, phone }` | `{ verified }` | |
| `requestOtp` | `{ tenantId, phone }` | `{ resendInSec }` | Sends SMS/WhatsApp. **Never return the code** (the mock returns `demoCode` for demos only). |
| `verifyOtp` | `{ tenantId, phone, code }` | `{ verified }` | Marks the phone verified for 30 days at that tenant. |
| `getRiderJob` | `{ token }` | `{ job }` | Deliberately partial: address, landmark, note, customer name and phone, item count, cash to collect, rider name, status. No prices, items or other orders. |
| `riderAction` | `{ token, action }` | `{}` | `picked_up`, `delivered`, `unreachable`. Token dies when the order closes. |
| `submitLead` | `{ name, restaurant, phone, city }` | `{}` | Marketing form. |
| `signupTenant` | owner and restaurant fields | `{ tenant, session }` | New tenants start with `acceptingOrders = false`. |

### `placeOrder` draft and rules

```json
{
  "tenantId": "t-…",
  "draft": {
    "lines": [{ "itemId": "…", "qty": 2, "modifiers": ["Medium", "Fries"], "note": "no salt" }],
    "orderType": "delivery",
    "customer": { "name": "Ada", "phone": "+234 801 234 5678" },
    "address": "12 Test Street", "landmark": "", "zoneId": "z-…",
    "paymentMethod": "cash"
  }
}
```

The server must, in this order: confirm the tenant is open (`openStatus`); validate shape; refuse blocked
phones (generic message); require address and, if the tenant has zones, a valid `zoneId` for delivery;
resolve each line from the stored menu (reject unavailable/hidden/foreign items; map option **names** to
stored prices; enforce required groups); enforce minimum order; compute totals (`subtotal`, `vat`,
`deliveryFee` from the zone or flat fee, `total`); for `cash` enforce the cash limit and require a verified
phone; for `transfer` require the tenant's bank details; cap open orders per phone; create the order with
status `placed`, a fresh token and a per-tenant sequential code (`AFN-1042`). The browser's prices are never used.

## Staff endpoints (session required)

Roles: `owner`, `manager`, `kitchen`, `platform_admin`. "Managers" below means owner, manager and platform admin.

| endpoint | who | args | returns |
|---|---|---|---|
| `login` / `logout` | any | `{ email, password }` | `{ session }` |
| `getTenantAdmin` | staff of tenant | `{ tenantId }` | `{ tenant }` (full record) |
| `updateTenant` | managers | `{ tenantId, patch }` | `{}` — whitelist and validate each field (see `FIELDS` in `src/api/server/tenants.js`); ignore everything else |
| `addRider`, `setRiderActive` | managers | | `{ rider }` / `{}` |
| `addCategory`, `renameCategory`, `deleteCategory`, `moveCategory` | managers | | `{}` (delete refused while items exist) |
| `getMenuAdmin` | staff | `{ tenantId }` | `{ items }` incl. hidden |
| `saveMenuItem` | managers | `{ tenantId, item }` | `{ item }` (create without `id`) |
| `deleteMenuItem`, `moveMenuItem` | managers | | `{}` |
| `updateMenuItem` | staff (kitchen: `isAvailable` only) | `{ itemId, patch }` | `{}` |
| `listOrders` | staff | `{ tenantId }` | `{ orders }` newest first. **Paginate in the real API** (`limit`, `before`); the history page already pages client-side. |
| `transition` | see lifecycle | `{ orderId, action, ctx }` | `{}` |
| `resolveTransfer` | managers | `{ orderId, received }` | `{}` |
| `getReport` | managers | `{ tenantId, from, to }` (Lagos dates, ≤ 366 days) | totals, `byDay`, `topItems`, `payments`, `busiestHours` — compute with SQL aggregates |
| `listTeam` | owners | `{ tenantId }` | `{ team }` (never passwords) |
| `inviteStaff` | owners | `{ tenantId, name, email, role }` | `{ member }` — real backend **emails an invitation link**; the mock returns a temp password |
| `setStaffRole`, `setStaffActive`, `resetStaffPassword` | owners | | `{}` — cannot change self; keep at least one active owner |

### Order lifecycle (`transition`)

```
placed ──accept──► preparing ──ready──► ready ──dispatch──► out_for_delivery ──deliver──► delivered
   │                  │                   └──collect (pickup)──► collected
   ├─decline──► cancelled     cancel (managers, reason required) from any non-final state
   ├─cancelByCustomer──► cancelled
   └─(not accepted within acceptWindowMin)──► expired   (scheduled job)
```

| action | from | to | roles | extra |
|---|---|---|---|---|
| `accept` | placed | preparing | all staff | |
| `ready` | preparing | ready | all staff | |
| `dispatch` | ready (delivery) | out_for_delivery | managers | needs an active `ctx.riderId`; creates the delivery token |
| `collect` | ready (pickup) | collected | all staff | cash marked paid |
| `deliver` | out_for_delivery | delivered | managers, rider | cash marked paid |
| `decline` | placed | cancelled | all staff | reason required |
| `cancel` | placed…out_for_delivery | cancelled | managers | reason required |
| `expire` | placed | expired | system | scheduled |

The authoritative table is `ACTIONS` in `src/utils/orders.js`; the transition handler must reject anything
not in it, and must be **atomic** (compare-and-set on the current status) so two simultaneous taps apply once.
Every transition appends an immutable event `{ status, at, note, by, kind }`.

## Background jobs

- **Expire stale orders:** every ~15 s, orders in `placed` older than the tenant's `acceptWindowMin` become `expired`.
- **Cleanup:** delete expired OTPs; purge delivery tokens when their order closes.
- **Later (with card payments):** reconcile Paystack webhooks; refund on cancel/expiry of paid orders.

## Data the customer receives vs staff receives

| data | anonymous | token holder | staff |
|---|---|---|---|
| Menu (non-hidden), hours, zones, fees | yes | yes | yes |
| Bank details | no | only on their own unpaid transfer order | yes |
| Order contents, totals, rider name and phone | no | their own order | their tenant's |
| Customer phone and address | no | their own | their tenant's |
| Rider job | no | no | (delivery token holder: partial job) |
| Staff list, riders, blocked numbers, billing | no | no | owners/managers as listed |

## Open payment integration (not built yet)

Card payments go through the **restaurant's own Paystack account** (keys stored encrypted per tenant).
Add a `PaymentProvider` interface (`initialize(order)`, `verify(reference)`, `refund(payment)`), create card
orders as `awaiting_payment`, and move them to `placed` only on a verified webhook. The `payment.method`
value `card` and statuses `failed` and `refunded` already exist in the UI.
