import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const defaultDataDir = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : join(__dirname, '..', 'data');
const dbPath = process.env.DB_PATH ? resolve(process.env.DB_PATH) : join(defaultDataDir, 'rorder.sqlite');
const dbDir = dirname(dbPath);
if (!existsSync(dbDir)) {
  mkdirSync(dbDir, { recursive: true });
}

export const db = new DatabaseSync(dbPath);

// Set busy timeout immediately so concurrent connections wait for locks to clear
db.exec('PRAGMA busy_timeout = 5000;');

/**
 * Execute a callback within an ACID immediate transaction.
 * SQLite WAL mode allows concurrent readers while BEGIN IMMEDIATE acquires an exclusive write lock.
 * If any error is thrown, the transaction is automatically rolled back.
 */
export function withTransaction(fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // rollback could fail if transaction was aborted by SQLite
    }
    throw err;
  }
}

// Enable WAL mode and foreign keys for high concurrent performance and data integrity
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS tenants (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    tagline TEXT,
    cuisines TEXT, -- JSON array
    brand_color TEXT NOT NULL DEFAULT '#f97316',
    logo TEXT,
    hero_image TEXT,
    hero_headline TEXT,
    address TEXT NOT NULL,
    phone TEXT NOT NULL,
    whatsapp TEXT,
    accepting_orders INTEGER NOT NULL DEFAULT 1,
    closed_on TEXT,
    accept_window_min INTEGER NOT NULL DEFAULT 10,
    delivery_fee INTEGER NOT NULL DEFAULT 0,
    vat_rate REAL NOT NULL DEFAULT 0.075,
    min_order INTEGER NOT NULL DEFAULT 0,
    eta_delivery INTEGER NOT NULL DEFAULT 35,
    eta_pickup INTEGER NOT NULL DEFAULT 15,
    cod_cap INTEGER NOT NULL DEFAULT 100000,
    delivery_mode TEXT NOT NULL DEFAULT 'zones',
    status TEXT NOT NULL DEFAULT 'active',
    trial_ends_at TEXT,
    paystack_public_key TEXT,
    paystack_secret_key TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tenant_hours (
    tenant_id TEXT NOT NULL,
    dow TEXT NOT NULL,
    open TEXT NOT NULL,
    close TEXT NOT NULL,
    closed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, dow),
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS delivery_zones (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    fee INTEGER NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tenant_bank (
    tenant_id TEXT PRIMARY KEY,
    bank_name TEXT NOT NULL,
    account_name TEXT NOT NULL,
    account_number TEXT NOT NULL,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS blocked_phones (
    tenant_id TEXT NOT NULL,
    phone TEXT NOT NULL,
    PRIMARY KEY (tenant_id, phone),
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS staff (
    id TEXT PRIMARY KEY,
    tenant_id TEXT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS riders (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    category_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    price INTEGER NOT NULL,
    prep_time TEXT,
    prep_type TEXT NOT NULL DEFAULT 'ready_to_serve',
    image TEXT,
    tags TEXT, -- JSON array
    is_available INTEGER NOT NULL DEFAULT 1,
    is_hidden INTEGER NOT NULL DEFAULT 0,
    is_featured INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS modifier_groups (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    name TEXT NOT NULL,
    required INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS modifier_options (
    id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    name TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (group_id, id),
    FOREIGN KEY (group_id) REFERENCES modifier_groups(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    token TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL,
    order_type TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    address TEXT,
    landmark TEXT,
    zone_id TEXT,
    zone_name TEXT,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL,
    payment_note TEXT,
    eta_minutes INTEGER NOT NULL,
    subtotal INTEGER NOT NULL,
    vat INTEGER NOT NULL,
    delivery_fee INTEGER NOT NULL,
    total INTEGER NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    item_id TEXT,
    name TEXT NOT NULL,
    qty INTEGER NOT NULL,
    unit_price INTEGER NOT NULL,
    modifiers TEXT, -- JSON array
    note TEXT,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS order_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT NOT NULL,
    by TEXT NOT NULL,
    at INTEGER NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS deliveries (
    order_id TEXT PRIMARY KEY,
    token TEXT UNIQUE NOT NULL,
    rider_id TEXT NOT NULL,
    rider_name TEXT NOT NULL,
    rider_phone TEXT NOT NULL,
    status TEXT NOT NULL,
    flag TEXT,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS phone_verifications (
    tenant_id TEXT NOT NULL,
    phone TEXT NOT NULL,
    code TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    verified_until INTEGER,
    PRIMARY KEY (tenant_id, phone)
  );

  CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    restaurant TEXT NOT NULL,
    phone TEXT NOT NULL,
    city TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    staff_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_items_tenant ON items(tenant_id, category_id);
  CREATE INDEX IF NOT EXISTS idx_staff_tenant ON staff(tenant_id);

  CREATE TABLE IF NOT EXISTS rider_reconciliations (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    rider_id TEXT NOT NULL,
    rider_name TEXT NOT NULL,
    amount INTEGER NOT NULL,
    order_ids TEXT NOT NULL,
    remitted_at INTEGER NOT NULL,
    remitted_by TEXT NOT NULL,
    note TEXT,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tenant_invoices (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    plan TEXT NOT NULL,
    amount INTEGER NOT NULL,
    reference TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    token TEXT PRIMARY KEY,
    staff_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS email_logs (
    id TEXT PRIMARY KEY,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    template TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tenant_kyc (
    tenant_id TEXT PRIMARY KEY,
    nin_hash TEXT NOT NULL,
    nin_masked TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    cac_number TEXT,
    date_of_birth TEXT,
    status TEXT NOT NULL DEFAULT 'unverified',
    provider TEXT NOT NULL DEFAULT 'manual_review',
    verified_at INTEGER,
    verified_by TEXT,
    rejection_reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_tenant_kyc_nin_hash ON tenant_kyc(nin_hash);

  CREATE TABLE IF NOT EXISTS idempotency_keys (
    tenant_id TEXT NOT NULL,
    key TEXT NOT NULL,
    order_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, key)
  );

  CREATE TABLE IF NOT EXISTS rate_limits (
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    reset_at INTEGER NOT NULL,
    PRIMARY KEY (scope, key)
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_deliveries_rider ON deliveries(rider_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`);

function hasColumn(table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some((c) => c.name === column);
}

function addColumnIfMissing(table, column, definition) {
  if (!hasColumn(table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const MIGRATIONS = [
  {
    id: 1,
    name: 'deliveries_cash_remittance_and_tenant_profile_columns',
    up: () => {
      addColumnIfMissing('deliveries', 'cash_remitted', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing('deliveries', 'cash_remitted_at', 'INTEGER');
      addColumnIfMissing('deliveries', 'cash_remitted_by', 'TEXT');
      addColumnIfMissing('tenants', 'instagram', 'TEXT');
      addColumnIfMissing('tenants', 'tiktok', 'TEXT');
      addColumnIfMissing('tenants', 'story', 'TEXT');
      addColumnIfMissing('tenants', 'google_maps_url', 'TEXT');
      addColumnIfMissing('tenants', 'custom_domain', 'TEXT');
      addColumnIfMissing('tenants', 'plan', "TEXT NOT NULL DEFAULT 'free'");
      addColumnIfMissing('tenants', 'subscription_status', "TEXT NOT NULL DEFAULT 'active'");
      addColumnIfMissing('tenants', 'subscription_renews_at', 'TEXT');
      addColumnIfMissing('items', 'prep_type', "TEXT NOT NULL DEFAULT 'ready_to_serve'");
      addColumnIfMissing('tenants', 'delivery_mode', "TEXT NOT NULL DEFAULT 'zones'");
      addColumnIfMissing('orders', 'delivery_mode', "TEXT NOT NULL DEFAULT 'zones'");
      addColumnIfMissing('tenant_invoices', 'cycle', 'TEXT');
      addColumnIfMissing('tenant_invoices', 'payment_method', 'TEXT');
      addColumnIfMissing('tenant_invoices', 'recorded_by', 'TEXT');
      addColumnIfMissing('tenant_invoices', 'note', 'TEXT');
      addColumnIfMissing('tenants', 'kyc_status', "TEXT NOT NULL DEFAULT 'unverified'");
    },
  },
  {
    id: 2,
    name: 'order_seq_and_otp_daily_limits',
    up: () => {
      addColumnIfMissing('tenants', 'order_seq', 'INTEGER NOT NULL DEFAULT 1000');
      addColumnIfMissing('phone_verifications', 'daily_count', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing('phone_verifications', 'daily_reset_at', 'INTEGER NOT NULL DEFAULT 0');
      // Backfill order_seq based on existing highest numeric suffix or order count
      const tenants = db.prepare('SELECT id FROM tenants').all();
      for (const t of tenants) {
        const rows = db.prepare('SELECT id FROM orders WHERE tenant_id = ?').all(t.id);
        let maxSeq = 1000;
        for (const r of rows) {
          const num = Number(String(r.id).split('-').pop()) || 0;
          if (num > maxSeq) maxSeq = num;
        }
        db.prepare('UPDATE tenants SET order_seq = ? WHERE id = ? AND order_seq < ?').run(maxSeq, t.id, maxSeq);
      }
    },
  },
  {
    id: 3,
    name: 'delivery_pin_and_virtual_transfer',
    up: () => {
      addColumnIfMissing('orders', 'delivery_otp', 'TEXT');
      addColumnIfMissing('tenants', 'require_delivery_otp', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing('tenants', 'paystack_transfer_enabled', 'INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    id: 4,
    name: 'payment_reference_and_invoice_uniqueness',
    up: () => {
      addColumnIfMissing('orders', 'payment_reference', 'TEXT');
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_payment_ref ON orders(payment_reference) WHERE payment_reference IS NOT NULL;');
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_reference ON tenant_invoices(reference);');
    },
  },
  {
    id: 5,
    name: 'subscription_expiry_reminder_tracking',
    up: () => {
      addColumnIfMissing('tenants', 'expiry_reminded_at', 'INTEGER');
    },
  },
];

for (const m of MIGRATIONS) {
  const already = db.prepare('SELECT id FROM schema_migrations WHERE id = ?').get(m.id);
  if (!already) {
    withTransaction(() => {
      m.up();
      db.prepare('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, Date.now());
    });
  }
}


