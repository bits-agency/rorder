# rorder product spec (v0.1, draft for review)

## 1. Product

rorder is **SaaS for restaurants**. Each restaurant (tenant) gets its own branded ordering
site and a console to run orders. Restaurants own their customers and their delivery
riders. rorder does not dispatch riders and does not hold restaurants' money.

Decisions so far: SaaS model; restaurant-managed riders; cash and online payment both
supported; Paystack business account not ready yet; AFNAH (Dutse) is the first real
tenant; a separate marketing landing page sells the product to restaurants.

Out of scope for v1: marketplace directory, rorder-run riders, distance-based delivery
pricing, loyalty/coupons, native mobile apps, multi-branch tenants.

## 2. Surfaces

| Surface | Address | Users |
|---|---|---|
| Marketing site | `rorder.app` (`/`, `/pricing`, `/demo`, `/signup`) | Restaurant owners (prospects) |
| Storefront | `{slug}.rorder.app` (custom domain later). Dev: `/r/:slug` | Customers |
| Order tracker | `{slug}.rorder.app/o/:token` | Customers |
| Restaurant console | `app.rorder.app` | Owner, manager, kitchen |
| Rider page | `app.rorder.app/rider/:token` (no login, link per delivery) | Riders |
| Platform admin | `app.rorder.app/admin` | rorder team |

The current `/` marketplace directory goes away; `/` becomes the marketing site.

## 3. Roles and permissions

| Action | Owner | Manager | Kitchen | Rider (link) |
|---|---|---|---|---|
| See orders | yes | yes | yes | only their delivery |
| Accept / decline order | yes | yes | yes | no |
| Mark preparing / ready | yes | yes | yes | no |
| Dispatch, assign rider | yes | yes | no | no |
| Mark delivered | yes | yes | no | yes |
| Mark collected (pickup) | yes | yes | yes | no |
| Decline a new order | yes | yes | yes | no |
| Cancel after acceptance | yes | yes | no | no |
| Confirm a bank transfer / cash received | yes | yes | no | cash only |
| Edit menu, prices, stock | yes | yes | stock only | no |
| Edit settings (hours, fees, zones) | yes | yes | no | no |
| Manage staff, billing, payment keys | yes | no | no | no |

Platform admins can view any tenant for support; every such access is logged.
Customers have no account in v1: guest checkout verified by phone OTP.

## 4. Order lifecycle (enforced on the server)

```
placed ──► preparing ──► ready ──┬─► out_for_delivery ──► delivered
  │            │                └─► collected   (pickup)
  │            └── restaurant cancels (reason required, owner/manager) ──► cancelled
  ├─► cancelled  (customer cancels, or restaurant declines with a reason)
  └─► expired    (not accepted within N minutes, default 10; automatic)
```

- **Accepting an order starts preparation.** A separate "accepted" state was dropped: it
  costs a busy kitchen an extra tap and adds no information. The accept-by timer is what
  protects the customer.
- Every transition records who, when and why in an append-only event list.
- Only the roles in section 3 may perform a transition; invalid jumps are rejected.
- Pickup orders skip `out_for_delivery` and end at `collected`.
- Card orders (later) are created as `awaiting_payment` and become `placed` only when the
  Paystack webhook confirms payment, never because the browser says so.
- Item names and prices are copied into the order at placement. Later price edits never
  change existing orders.

## 5. Payments

Payment status is separate from order status: `unpaid`, `awaiting_confirmation`, `paid`,
`failed`, `refunded`.

| Method | v1 | Flow |
|---|---|---|
| Cash on delivery / pickup | yes | Paid when rider or staff marks cash received. Fraud control: first COD order from a phone needs OTP; tenant can block numbers and set a COD cap |
| Bank transfer | yes | Checkout shows the restaurant's account details; customer taps "I've paid"; staff confirms against their bank app. Very common in Nigeria and needs no gateway |
| Card / Paystack | later | Behind a `PaymentProvider` interface, built and tested in Paystack **test mode** now, switched to live when the business account is verified |

**Decided: card money goes to each restaurant's own Paystack account.** rorder never
holds restaurant funds, which avoids reconciliation, refunds and money-transmission
liability. Each tenant stores its own Paystack keys (encrypted server-side). Split
settlement through a rorder account can be revisited if needed.

Money is stored as integer kobo. VAT and delivery fee are computed on the server from
tenant settings.

## 6. Delivery (restaurant riders)

1. Staff dispatches an order and picks one of the restaurant's riders (name and phone,
   managed under Riders in the console).
2. The console shows a "Send to rider on WhatsApp" button that opens a prefilled message
   with a link to the rider page. No rider app or login.
3. The rider page (token scoped to that one delivery, expires when done) shows the
   restaurant, the address and landmark, a tap-to-call customer button, the amount to
   collect for COD, and buttons: **Picked up**, **Delivered**, **Can't reach customer**.
4. Each tap writes an order event and updates the customer's tracker.
5. The customer tracker shows rider name and a call button once dispatched.

## 7. Restaurant console (what AFNAH's staff use daily)

- **Orders (kitchen board):** columns by status, persistent loud alert for new orders
  until acted on, accept-by countdown, big tap targets, works on a cheap tablet, shows a
  clear banner when offline and re-syncs on reconnect.
- **Menu:** categories, items, photo upload, modifier groups, price edit, sold-out
  toggle, show/hide. Price changes are logged with who and when.
- **Settings:** business hours and a "pause orders" switch, delivery fee and area
  (named zones with a fee each), minimum order, VAT, bank account details for transfer,
  contact numbers, brand colour and logo.
- **Riders** and **Team** (staff accounts and roles).
- **Reports:** orders and sales by day, top items, payment method split.

## 8. Storefront rules

- Closed or paused: browsing works, checkout is disabled with the reopening time.
- Delivery address must fall in a configured zone; fee comes from the zone.
- Stock: sold-out items cannot be added; if an item sells out while in a cart, checkout
  reports it clearly instead of failing silently.
- Customer sees an order code and a private tracker link, and can look the order up by
  code plus last 4 phone digits.
- Mobile-first; designed for slow connections (responsive image sizes, loading states).

## 9. Data model (Postgres, every tenant-owned table has `tenant_id`)

`tenants`, `tenant_settings` (hours, zones, fees, bank details, accepting_orders),
`memberships` (user, tenant, role), `categories`, `items`, `modifier_groups`,
`modifier_options`, `customers` (phone), `addresses`, `orders`, `order_items`
(snapshot), `order_events` (audit), `payments`, `riders`, `deliveries`
(order, rider, token, status), `notifications`, `subscriptions` (tenant plan, later).

Isolation: row-level security on `tenant_id` using the membership table, plus server
functions for anything a customer or rider does without logging in (place order, read
order by token, rider updates by token).

## 10. Decisions and open items

Decided:
- SaaS model, restaurant-managed riders, cash + bank transfer now, card later.
- Card payments use the restaurant's own Paystack account.
- **Pricing: flat monthly subscription, no per-order fee at launch.** rorder cannot see
  cash or bank-transfer orders, so a per-order fee would be unenforceable and would push
  restaurants to take orders off-platform. A monthly fee is simple to explain and bill.
  Amounts and trial length are the owner's call; suggest a free pilot for AFNAH.

Open:
1. **AFNAH's real details.** No public listing was found, so everything in the demo data
   (name, address, phone numbers, hours, menu, prices) is placeholder and must be replaced
   from AFNAH before launch: hours, delivery areas and fees, bank account for transfers,
   riders, staff count, and how they take orders today.
2. SMS/WhatsApp: tracker link and click-to-chat first; paid SMS (e.g. Termii) later.

## 11. Delivery plan and status

1. **Spec sign-off**: done (this file).
2. **UI to spec on an async mock API shaped like the real one**: **done.** Kitchen board, menu management,
   settings (brand, weekly hours, delivery areas, bank details, safety), riders, rider page, team and roles,
   reports and history, platform admin, self-serve signup, marketing page, legal drafts. The mock enforces
   the rules in `src/api/server/` and is covered by unit and end-to-end tests.
3. **Backend in slices**: **next.** See docs/API.md (contract) and docs/BACKEND.md (build guide). Suggested
   order: auth and tenants, menu, place-order, kitchen transitions, rider links, reports, then realtime.
4. **AFNAH pilot** with cash and bank transfer. Needs AFNAH's real details first.
5. **Paystack** into each restaurant's own account once its business account is verified.
6. **Billing** (flat monthly fee) once the price is decided.
