import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Parse PostgreSQL BIGINT (OID 20) and NUMERIC (OID 1700) as JS Numbers
// (all millisecond timestamps and Naira amounts fit safely within Number.MAX_SAFE_INTEGER).
pg.types.setTypeParser(20, (val) => (val === null ? null : Number(val)));
pg.types.setTypeParser(1700, (val) => (val === null ? null : Number(val)));

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const txStorage = new AsyncLocalStorage();

let pool = null;
let pglite = null;
let usingPgLite = false;

const databaseUrl = String(process.env.DATABASE_URL || '').trim();
if (databaseUrl) {
  pool = new pg.Pool({
    connectionString: databaseUrl,
    max: Number(process.env.PG_POOL_MAX || 20),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => {
    console.error('[Postgres Pool Error]', err?.message || err);
  });
} else {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL must be set in production (PostgreSQL 16 required).');
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const isTest = Boolean(process.env.VITEST || process.env.NODE_ENV === 'test');
  if (isTest) {
    pglite = new PGlite();
  } else {
    const dataDir = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : join(__dirname, '..', 'data');
    const pgDataDir = join(dataDir, 'pgdata');
    if (!existsSync(pgDataDir)) {
      mkdirSync(pgDataDir, { recursive: true });
    }
    pglite = new PGlite(pgDataDir);
  }
  await pglite.waitReady;
  usingPgLite = true;
}

/**
 * Convert `?` parameter placeholders to PostgreSQL `$1, $2, ...` while ignoring `?` inside single-quoted literals.
 */
function toPgParams(sql) {
  if (!sql.includes('?')) return sql;
  let out = '';
  let idx = 0;
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingle && sql[i + 1] === "'") {
        out += sql[i + 1];
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === '?' && !inSingle) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizeRow(row) {
  if (!row || typeof row !== 'object') return row;
  if (!usingPgLite) return row;
  for (const k of Object.keys(row)) {
    if (typeof row[k] === 'bigint') {
      row[k] = Number(row[k]);
    }
  }
  return row;
}

async function rawQuery(sql, params = []) {
  const pgSql = toPgParams(sql);
  const txClient = txStorage.getStore();
  if (txClient) {
    const res = await txClient.query(pgSql, params);
    return {
      rows: (res.rows || []).map(normalizeRow),
      rowCount: res.affectedRows ?? res.rowCount ?? 0,
    };
  }
  if (pool) {
    const res = await pool.query(pgSql, params);
    return { rows: res.rows || [], rowCount: res.rowCount ?? 0 };
  }
  const res = await pglite.query(pgSql, params);
  return {
    rows: (res.rows || []).map(normalizeRow),
    rowCount: res.affectedRows ?? res.rowCount ?? 0,
  };
}

export const db = {
  async query(sql, params = []) {
    return rawQuery(sql, params);
  },
  async get(sql, params = []) {
    const res = await rawQuery(sql, params);
    return res.rows[0];
  },
  async all(sql, params = []) {
    const res = await rawQuery(sql, params);
    return res.rows;
  },
  async run(sql, params = []) {
    const res = await rawQuery(sql, params);
    return { changes: res.rowCount };
  },
  async exec(sql) {
    const txClient = txStorage.getStore();
    if (txClient) {
      if (typeof txClient.exec === 'function') {
        await txClient.exec(sql);
      } else {
        await txClient.query(sql);
      }
      return;
    }
    if (pool) {
      await pool.query(sql);
      return;
    }
    await pglite.exec(sql);
  },
  prepare(sql) {
    return {
      get: (...args) => db.get(sql, args),
      all: (...args) => db.all(sql, args),
      run: (...args) => db.run(sql, args),
    };
  },
  async close() {
    if (pool) {
      await pool.end();
      pool = null;
    }
    if (pglite) {
      await pglite.close();
      pglite = null;
    }
  },
};

/**
 * Execute an async callback within an ACID PostgreSQL transaction.
 * Nested calls safely reuse the active transaction client via AsyncLocalStorage.
 */
export async function withTransaction(fn) {
  if (txStorage.getStore()) {
    return fn();
  }
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await txStorage.run(client, fn);
      if (result && typeof result === 'object' && result.ok === false) {
        await client.query('ROLLBACK');
      } else {
        await client.query('COMMIT');
      }
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // connection may already be closed
      }
      throw err;
    } finally {
      client.release();
    }
  }
  return pglite.transaction(async (tx) => {
    const result = await txStorage.run(tx, fn);
    if (result && typeof result === 'object' && result.ok === false) {
      await tx.rollback();
    }
    return result;
  });
}

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS tenants (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    tagline TEXT,
    cuisines TEXT,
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
    vat_rate DOUBLE PRECISION NOT NULL DEFAULT 0.075,
    min_order INTEGER NOT NULL DEFAULT 0,
    eta_delivery INTEGER NOT NULL DEFAULT 35,
    eta_pickup INTEGER NOT NULL DEFAULT 15,
    cod_cap INTEGER NOT NULL DEFAULT 100000,
    delivery_mode TEXT NOT NULL DEFAULT 'zones',
    status TEXT NOT NULL DEFAULT 'active',
    trial_ends_at TEXT,
    paystack_public_key TEXT,
    paystack_secret_key TEXT,
    instagram TEXT,
    tiktok TEXT,
    story TEXT,
    google_maps_url TEXT,
    custom_domain TEXT,
    plan TEXT NOT NULL DEFAULT 'free',
    subscription_status TEXT NOT NULL DEFAULT 'active',
    subscription_renews_at TEXT,
    kyc_status TEXT NOT NULL DEFAULT 'unverified',
    order_seq INTEGER NOT NULL DEFAULT 1000,
    require_delivery_otp INTEGER NOT NULL DEFAULT 0,
    paystack_transfer_enabled INTEGER NOT NULL DEFAULT 0,
    expiry_reminded_at BIGINT,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tenant_hours (
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    dow TEXT NOT NULL,
    open TEXT NOT NULL,
    close TEXT NOT NULL,
    closed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, dow)
  );

  CREATE TABLE IF NOT EXISTS delivery_zones (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    fee INTEGER NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS tenant_bank (
    tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    bank_name TEXT NOT NULL,
    account_name TEXT NOT NULL,
    account_number TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS blocked_phones (
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    phone TEXT NOT NULL,
    PRIMARY KEY (tenant_id, phone)
  );

  CREATE TABLE IF NOT EXISTS staff (
    id TEXT PRIMARY KEY,
    tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS riders (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, id)
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    category_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    price INTEGER NOT NULL,
    prep_time TEXT,
    prep_type TEXT NOT NULL DEFAULT 'ready_to_serve',
    image TEXT,
    tags TEXT,
    is_available INTEGER NOT NULL DEFAULT 1,
    is_hidden INTEGER NOT NULL DEFAULT 0,
    is_featured INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS modifier_groups (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    required INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS modifier_options (
    id TEXT NOT NULL,
    group_id TEXT NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (group_id, id)
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL,
    order_type TEXT NOT NULL,
    delivery_mode TEXT NOT NULL DEFAULT 'zones',
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    address TEXT,
    landmark TEXT,
    zone_id TEXT,
    zone_name TEXT,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL,
    payment_note TEXT,
    payment_reference TEXT,
    delivery_otp TEXT,
    eta_minutes INTEGER NOT NULL,
    subtotal INTEGER NOT NULL,
    vat INTEGER NOT NULL,
    delivery_fee INTEGER NOT NULL,
    total INTEGER NOT NULL,
    note TEXT,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    item_id TEXT,
    name TEXT NOT NULL,
    qty INTEGER NOT NULL,
    unit_price INTEGER NOT NULL,
    modifiers TEXT,
    note TEXT
  );

  CREATE TABLE IF NOT EXISTS order_events (
    id SERIAL PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT NOT NULL,
    by TEXT NOT NULL,
    at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS deliveries (
    order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    rider_id TEXT NOT NULL,
    rider_name TEXT NOT NULL,
    rider_phone TEXT NOT NULL,
    status TEXT NOT NULL,
    flag TEXT,
    cash_remitted INTEGER NOT NULL DEFAULT 0,
    cash_remitted_at BIGINT,
    cash_remitted_by TEXT
  );

  CREATE TABLE IF NOT EXISTS phone_verifications (
    tenant_id TEXT NOT NULL,
    phone TEXT NOT NULL,
    code TEXT NOT NULL,
    sent_at BIGINT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    verified_until BIGINT,
    daily_count INTEGER NOT NULL DEFAULT 0,
    daily_reset_at BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, phone)
  );

  CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    restaurant TEXT NOT NULL,
    phone TEXT NOT NULL,
    city TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rider_reconciliations (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    rider_id TEXT NOT NULL,
    rider_name TEXT NOT NULL,
    amount INTEGER NOT NULL,
    order_ids TEXT NOT NULL,
    remitted_at BIGINT NOT NULL,
    remitted_by TEXT NOT NULL,
    note TEXT
  );

  CREATE TABLE IF NOT EXISTS tenant_invoices (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    plan TEXT NOT NULL,
    cycle TEXT,
    amount INTEGER NOT NULL,
    reference TEXT NOT NULL,
    payment_method TEXT,
    status TEXT NOT NULL,
    recorded_by TEXT,
    note TEXT,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    token TEXT PRIMARY KEY,
    staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS email_logs (
    id TEXT PRIMARY KEY,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    template TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tenant_kyc (
    tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    nin_hash TEXT NOT NULL,
    nin_masked TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    cac_number TEXT,
    date_of_birth TEXT,
    status TEXT NOT NULL DEFAULT 'unverified',
    provider TEXT NOT NULL DEFAULT 'manual_review',
    verified_at BIGINT,
    verified_by TEXT,
    rejection_reason TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS idempotency_keys (
    tenant_id TEXT NOT NULL,
    key TEXT NOT NULL,
    order_id TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (tenant_id, key)
  );

  CREATE TABLE IF NOT EXISTS rate_limits (
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    reset_at BIGINT NOT NULL,
    PRIMARY KEY (scope, key)
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at BIGINT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_items_tenant ON items(tenant_id, category_id);
  CREATE INDEX IF NOT EXISTS idx_staff_tenant ON staff(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_tenant_kyc_nin_hash ON tenant_kyc(nin_hash);
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_deliveries_rider ON deliveries(rider_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_payment_ref ON orders(payment_reference) WHERE payment_reference IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_reference ON tenant_invoices(reference);
`;

const MIGRATIONS = [
  {
    id: 2,
    name: 'orders_sweep_indexes',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_orders_anonymize_pending ON orders(created_at)
        WHERE status IN ('delivered', 'collected', 'declined', 'cancelled', 'expired')
          AND customer_name != 'Anonymized Customer';
    `,
  },
  {
    id: 3,
    name: 'tenant_wait_for_transfer',
    sql: `
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS wait_for_transfer_before_ring INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 4,
    name: 'web_push_and_order_email_alerts',
    sql: `
      CREATE TABLE IF NOT EXISTS platform_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        last_used_at BIGINT
      );

      CREATE INDEX IF NOT EXISTS idx_push_subs_tenant ON push_subscriptions(tenant_id);
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS order_email_alerts INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    id: 5,
    name: 'item_stock_qty',
    sql: `
      ALTER TABLE items ADD COLUMN IF NOT EXISTS stock_qty INTEGER;
    `,
  },
  {
    id: 6,
    name: 'combo_stock_acid_ledger',
    sql: `
      ALTER TABLE modifier_options ADD COLUMN IF NOT EXISTS linked_item_id TEXT REFERENCES items(id) ON DELETE SET NULL;

      DO $$
      BEGIN
        ALTER TABLE items ADD CONSTRAINT items_stock_qty_nonneg CHECK (stock_qty IS NULL OR stock_qty >= 0);
      EXCEPTION
        WHEN duplicate_object THEN NULL;
      END $$;

      CREATE TABLE IF NOT EXISTS stock_movements (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        order_id TEXT,
        delta INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        reason TEXT NOT NULL,
        by_actor TEXT NOT NULL DEFAULT 'system',
        created_at BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_stock_movements_tenant ON stock_movements(tenant_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_order ON stock_movements(order_id);
    `,
  },
  {
    id: 7,
    name: 'transfer_proof_and_default_hold',
    sql: `
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_proof TEXT;
      ALTER TABLE tenants ALTER COLUMN wait_for_transfer_before_ring SET DEFAULT 1;
    `,
  },
];

let initPromise = null;

export function initDatabase() {
  if (!initPromise) {
    initPromise = (async () => {
      await db.exec(SCHEMA_SQL);
      await db.run(
        `INSERT INTO schema_migrations (id, name, applied_at)
         VALUES (1, 'postgres_initial_schema', $1)
         ON CONFLICT (id) DO NOTHING`,
        [Date.now()]
      );
      for (const m of MIGRATIONS) {
        const applied = await db.get('SELECT id FROM schema_migrations WHERE id = $1', [m.id]);
        if (!applied) {
          await withTransaction(async () => {
            await db.exec(m.sql);
            await db.run(
              `INSERT INTO schema_migrations (id, name, applied_at)
               VALUES ($1, $2, $3)
               ON CONFLICT (id) DO NOTHING`,
              [m.id, m.name, Date.now()]
            );
          });
        }
      }
    })();
  }
  return initPromise;
}

// Initialize schema automatically on module load so callers can query immediately.
await initDatabase();
