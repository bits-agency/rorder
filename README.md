# 🍽️ Rorder — Restaurant Operating System & Direct Food Ordering Platform

[![CI Verification](https://img.shields.io/badge/build-passing-brightgreen.svg)]()
[![Tests](https://img.shields.io/badge/tests-85%2F85%20passed-success.svg)]()
[![Playwright E2E](https://img.shields.io/badge/e2e-Chrome%20Passed-blue.svg)]()
[![License](https://img.shields.io/badge/license-MIT-purple.svg)]()

> **Direct, commission-free online food ordering, kitchen display system (KDS), rider dispatch, and daily cash reconciliation built specifically for restaurants in Nigeria and emerging markets.**

---

## 🌟 Overview

**Rorder** is a multi-tenant food ordering and restaurant SaaS platform. It replaces expensive aggregator commissions (15%–30%) with a fast, direct-to-consumer ordering experience that restaurants own end-to-end.

Each restaurant receives:
- 🌐 **Custom Brand Landing Page & Subdomain** (e.g. `order.afnahkitchen.com` or `afnah.rorder.ng`)
- 🛒 **Customer Storefront & 1-Click WhatsApp Order Forwarder**
- 💳 **Paystack Card/Apple Pay/USSD + Bank Transfer & COD Checkout**
- 🍳 **Wall-Mounted Fullscreen Kitchen Display System (KDS)** with Screen Wake Lock API
- 🛵 **Lightweight Mobile Rider Console** with 1-click GPS directions and phone dialing
- 💰 **End-of-Day Rider Cash Audit & Remittance Reconciliation**
- 📊 **Financial Sales Reports & CSV Accounting Exports**
- 🏢 **Multi-Tenant Superadmin Platform Dashboard** tracking MRR, ARR, and Inbound Leads

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    subgraph Customers["Customer Touchpoints"]
        IG["Instagram / TikTok / Bio Links"] --> Storefront["Restaurant Storefront (/r/:slug)"]
        Storefront --> Cart["Cart & 1-Click WhatsApp Forwarder"]
        Cart --> Checkout["Checkout (Paystack / Transfer / COD)"]
        Checkout --> Tracker["Live Order Tracker (/order/:token)"]
    end

    subgraph Operations["Restaurant Operations"]
        KDS["Kitchen Display System (/kds)"]
        Rider["Rider Dispatch Mobile Web (/rider/:token)"]
        Recon["Rider Cash Reconciliation (/riders)"]
        Reports["Sales Reports & CSV Export (/reports)"]
    end

    subgraph Backend["Core Platform & Data Layer"]
        API["Node.js HTTP Dispatcher (/api/*)"]
        SSE["Realtime Events Stream (/events)"]
        DB[("Node 24 Native SQLite (WAL Mode)")]
        Paystack["Paystack Payment Webhook"]
        Termii["Termii SMS Gateway"]
        Cloudinary["Cloudinary CDN Storage"]
    end

    subgraph Admin["Platform Governance"]
        Superadmin["Platform Superadmin (/platform)"]
    end

    Checkout --> API
    API --> DB
    API --> SSE
    SSE --> KDS
    SSE --> Tracker
    Paystack --> API
    Termii --> API
    Cloudinary --> API
    Superadmin --> API
```

---

## 🚀 Key Features

### 1. Multi-Tenant Custom Domains & Subdomains
- Hostname auto-detection automatically routes subdomains (`afnah.rorder.ng` or `afnah.localhost`) to the restaurant's branded landing page at `/` without requiring the `/r/:slug` prefix.
- Supports custom domains (e.g., `order.afnahkitchen.com`) via Cloudflare CNAME.

### 2. Rich Brand Identity & Landing Page
- Panoramic hero cover banner + circular logo avatar.
- Restaurant background story & culinary craft section.
- 1-click social channels: **Instagram**, **TikTok**, **WhatsApp**, and **Google Maps Directions**.

### 3. Nigerian Payment Infrastructure
- **Paystack Inline & Webhooks**: Supports Nigerian Debit/Credit cards, Apple Pay, and USSD with cryptographic HMAC-SHA512 webhook signature verification.
- **Direct Bank Transfer**: Displays real-time bank account details with sender name matching.
- **Cash on Delivery (COD)**: Configurable cap with automated OTP verification via Termii SMS gateway.
- **1-Click WhatsApp Cart Forwarder**: Instantly formats cart line items, modifiers, address, and total into a structured WhatsApp message.

### 4. Kitchen Display System (KDS)
- Mounted tablet display running at `/staff/:slug/kds`.
- **Screen Wake Lock API**: Prevents tablet screens from dimming during busy service.
- **Urgency Color Coding**: Blue (0–10m), Amber (10–20m), Red (20m+ overdue).
- Interactive line-item plating checklist with audio chimes.

### 5. Rider Dispatch & Cash Reconciliation
- Dispatches magic delivery links to riders over WhatsApp (`/rider/:token`) requiring zero mobile app installation.
- 1-click Google Maps GPS navigation and customer direct dialing.
- **Shift Remittance Command Center**: Tracks cash collected by each rider, compares against remittance handovers, and generates cryptographically auditable reconciliation logs.

### 6. Superadmin SaaS Command Center
- Live MRR & ARR calculation.
- Subscription tier management (Free Pilot, Growth at ₦15k/mo, Pro at ₦30k/mo).
- Inbound leads CRM with 1-click WhatsApp onboarding outreach.

---

## 🛠️ Tech Stack

- **Frontend**: React 19, React Router 7, Vite 8, Lucide Icons, Plus Jakarta Sans
- **Backend**: Node 24, Native `node:sqlite` in WAL mode, Server-Sent Events (SSE)
- **Payments**: Paystack API & Webhooks
- **SMS Gateway**: Termii API with local number normalization
- **Media**: Cloudinary REST API with automatic WebP compression & local disk fallback
- **Testing**: Vitest, Playwright (Chrome Headless), Axe Core (WCAG 2.1 AA Accessibility)
- **Linter**: Oxlint

---

## 📦 Directory Structure

```text
├── e2e/                     # Playwright End-to-End browser test suite
├── server/
│   ├── db.js                # SQLite WAL schema, tables, indices & migrations
│   ├── handlers.js          # Business logic handlers for all 52 platform actions
│   ├── index.js             # HTTP API server, SSE router & upload endpoint
│   ├── realtime.js          # Server-Sent Events (SSE) pub/sub hub
│   ├── paystack.js          # Paystack verification & webhook HMAC validation
│   ├── sms.js               # Termii SMS gateway adapter & dev simulator
│   ├── cloudinary.js        # Cloudinary CDN image upload adapter
│   └── seed.js              # Database seeder with realistic test data
├── src/
│   ├── api/                 # Universal client API with real/mock fallback
│   ├── components/          # Reusable UI widgets, Modals, KDS cards
│   ├── pages/               # Route components (Storefront, Console, Tracker)
│   │   ├── console/         # Kitchen Board, Menu, Reports, Riders, Settings
│   │   ├── PlatformDashboard.jsx # Superadmin SaaS command center
│   │   └── Storefront.jsx   # Customer storefront & brand landing page
│   └── utils/               # Pricing, hours, formatters, domain helpers
└── vite.config.js           # Vite development and proxy configuration
```

---

## 🚦 Getting Started

### Prerequisites
- Node.js 22+ (Node 24 recommended)
- npm or pnpm

### 1. Installation
```bash
git clone https://github.com/your-username/rorder.git
cd rorder
npm install
```

### 2. Environment Configuration
Create a `.env` file in the root directory:
```env
PORT=3001
VITE_DEMO_MODE=true
PAYSTACK_SECRET_KEY=sk_test_your_paystack_key
TERMII_API_KEY=your_termii_api_key
TERMII_SENDER_ID=RORDER
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

### 3. Development Server
Start the frontend and backend concurrently:
```bash
# Terminal 1: Backend API (Port 3001)
npm run server

# Terminal 2: Vite Dev Server (Port 5173)
npm run dev
```

Visit `http://localhost:5173` to explore the app.

---

## 🧪 Testing & Verification

Run the entire verification suite (Linter + Vitest + Vite Build):
```bash
npm run check
```

Run Playwright End-to-End Browser Tests:
```bash
npm run test:e2e
```

---

## 🚢 Deployment

### Render / Railway (Recommended)
1. Create a **Web Service** pointing to your repository.
2. Build Command: `npm run build`
3. Start Command: `node server/index.js`
4. Attach a **Persistent Disk** mounted at `/data` (to persist the SQLite database).
5. Set environment variables (`NODE_ENV=production`, `PAYSTACK_SECRET_KEY`, etc.).

### Cloudflare Wildcard Domains
1. Point your domain (e.g. `rorder.ng`) to Cloudflare.
2. Add a Wildcard `CNAME` record:
   - `*` $\rightarrow$ `your-app.onrender.com`
3. Cloudflare automatically issues wildcard SSL certificates for every tenant subdomain (`tenant.rorder.ng`).

---

## 📄 License
MIT License. Built for independent restaurants and modern food brands.
