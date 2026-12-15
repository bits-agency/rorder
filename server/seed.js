import { db, withTransaction } from './db.js';
import { hashPassword } from './handlers.js';
import { DEMO_STAFF, MENU_ITEMS, SEED_ORDERS, TENANTS } from '../src/data/tenants.js';

export async function ensureSuperAdmin() {
  try {
    const email = String(process.env.SUPERADMIN_EMAIL || process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
    const password = String(process.env.SUPERADMIN_PASSWORD || process.env.SUPER_ADMIN_PASSWORD || '');
    const name = String(process.env.SUPERADMIN_NAME || 'BAMIETECH Superadmin').trim();

    if (!email || !password) {
      const hasAnyAdmin = await db.prepare("SELECT id FROM staff WHERE role = 'super_admin' LIMIT 1").get();
      if (!hasAnyAdmin && process.env.NODE_ENV === 'production') {
        console.warn('[Bootstrap] No super_admin account exists. Set SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD to provision one.');
      }
      return;
    }

    const existing = await db.prepare('SELECT id, role FROM staff WHERE lower(email) = ?').get(email);
    const now = Date.now();
    if (!existing) {
      await db.prepare(`
        INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
        VALUES (?, NULL, ?, ?, ?, 'super_admin', 1, ?)
      `).run('u-plat-super-admin', name, email, hashPassword(password), now);
    } else if (process.env.RESET_SUPERADMIN_ON_BOOT === 'true') {
      await db.prepare(`
        UPDATE staff SET password = ?, role = 'super_admin', active = 1 WHERE id = ?
      `).run(hashPassword(password), existing.id);
    }
  } catch (err) {
    console.error('Error ensuring superadmin:', err);
  }
}

export async function seedDatabase(force = false) {
  await withTransaction(async () => {
    if (force) {
      await db.exec(`
        DELETE FROM order_events;
        DELETE FROM order_items;
        DELETE FROM deliveries;
        DELETE FROM orders;
        DELETE FROM modifier_options;
        DELETE FROM modifier_groups;
        DELETE FROM items;
        DELETE FROM categories;
        DELETE FROM riders;
        DELETE FROM staff;
        DELETE FROM tenant_bank;
        DELETE FROM delivery_zones;
        DELETE FROM tenant_hours;
        DELETE FROM tenant_kyc;
        DELETE FROM tenants;
        DELETE FROM phone_verifications;
        DELETE FROM sessions;
        DELETE FROM rider_reconciliations;
        DELETE FROM tenant_invoices;
        DELETE FROM password_resets;
        DELETE FROM idempotency_keys;
        DELETE FROM rate_limits;
        DELETE FROM leads;
      `);
    } else {
      const count = (await db.prepare('SELECT count(*) as count FROM tenants').get()).count;
      if (count > 0) return;
    }

    console.log('Seeding PostgreSQL database with initial restaurant data...');
    await _runSeedBody();
    console.log('Database successfully seeded!');
  });
}

async function _runSeedBody() {

  const insertTenant = db.prepare(`
    INSERT INTO tenants (
      id, slug, code, name, city, tagline, cuisines, brand_color, logo, hero_image, hero_headline,
      address, phone, whatsapp, accepting_orders, closed_on, accept_window_min, delivery_fee, vat_rate,
      min_order, eta_delivery, eta_pickup, cod_cap, plan, status, trial_ends_at, created_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?
    )
  `);

  const insertHours = db.prepare(`
    INSERT INTO tenant_hours (tenant_id, dow, open, close, closed)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertZone = db.prepare(`
    INSERT INTO delivery_zones (id, tenant_id, name, fee, sort)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertBank = db.prepare(`
    INSERT INTO tenant_bank (tenant_id, bank_name, account_name, account_number)
    VALUES (?, ?, ?, ?)
  `);

  const insertRider = db.prepare(`
    INSERT INTO riders (id, tenant_id, name, phone, active)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertCategory = db.prepare(`
    INSERT INTO categories (id, tenant_id, name, sort)
    VALUES (?, ?, ?, ?)
  `);

  const insertItem = db.prepare(`
    INSERT INTO items (
      id, tenant_id, category_id, name, description, price, prep_time, image, tags, is_available, is_hidden, is_featured, sort
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertGroup = db.prepare(`
    INSERT INTO modifier_groups (id, item_id, name, required, sort)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertOption = db.prepare(`
    INSERT INTO modifier_options (id, group_id, name, price, sort)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertStaff = db.prepare(`
    INSERT INTO staff (id, tenant_id, name, email, password, role, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertOrder = db.prepare(`
    INSERT INTO orders (
      id, tenant_id, token, status, order_type, customer_name, customer_phone, address, landmark,
      zone_id, zone_name, payment_method, payment_status, payment_note, eta_minutes, subtotal, vat,
      delivery_fee, total, note, created_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?
    )
  `);

  const insertOrderItem = db.prepare(`
    INSERT INTO order_items (id, order_id, item_id, name, qty, unit_price, modifiers, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertEvent = db.prepare(`
    INSERT INTO order_events (order_id, kind, status, note, by, at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertDelivery = db.prepare(`
    INSERT INTO deliveries (order_id, token, rider_id, rider_name, rider_phone, status, flag)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const now = Date.now();

  for (const t of TENANTS) {
    await insertTenant.run(
      t.id, t.slug, t.code, t.name, t.city, t.tagline, JSON.stringify(t.cuisines || []),
      t.brandColor, t.logo || '', t.heroImage, t.heroHeadline || '', t.address, t.phone,
      t.whatsapp || '', t.acceptingOrders ? 1 : 0, t.closedOn || null, t.acceptWindowMin || 10,
      t.deliveryFee || 0, t.vatRate || 0.075, t.minOrder || 0, t.etaDelivery || 35,
      t.etaPickup || 15, t.codCap || 100000, t.plan || 'free', t.status || 'active', t.trialEndsAt || null, now
    );

    if (t.hours) {
      for (const [dow, h] of Object.entries(t.hours)) {
        await insertHours.run(t.id, dow, h.open, h.close, h.closed ? 1 : 0);
      }
    }

    if (t.zones) {
      for (let i = 0; i < t.zones.length; i++) {
        const z = t.zones[i];
        await insertZone.run(z.id, t.id, z.name, z.fee, i);
      }
    }

    // Seed pilot tenants as verified for immediate testing
    await db.prepare(`
      INSERT INTO tenant_kyc (
        tenant_id, nin_hash, nin_masked, owner_name, cac_number, status, provider, verified_at, verified_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'verified', 'system_seed', ?, 'system', ?, ?)
      ON CONFLICT(tenant_id) DO NOTHING
    `).run(
      t.id,
      `seed_hash_${t.id}`,
      '*******9012',
      t.name + ' Owner',
      'RC-1234567',
      now,
      now,
      now
    );
    await db.prepare("UPDATE tenants SET kyc_status = 'verified' WHERE id = ?").run(t.id);

    if (t.bank) {
      const bankName = t.bank.bankName || (t.id === 't-afnah' ? 'Stanbic IBTC' : 'Zenith Bank');
      const accountName = t.bank.accountName || t.name;
      const accountNumber = t.bank.accountNumber || (t.id === 't-afnah' ? '0041289321' : '1012938472');
      await insertBank.run(t.id, bankName, accountName, accountNumber);
    }

    if (t.riders) {
      for (const r of t.riders) {
        await insertRider.run(r.id, t.id, r.name, r.phone, r.active ? 1 : 0);
      }
    }

    if (t.categories) {
      for (let i = 0; i < t.categories.length; i++) {
        const c = t.categories[i];
        await insertCategory.run(c.id, t.id, c.name, i);
      }
    }
  }

  for (const m of MENU_ITEMS) {
    await insertItem.run(
      m.id, m.tenantId, m.categoryId, m.name, m.description || '', m.price, m.prepTime || '15 min',
      m.image || '', JSON.stringify(m.tags || []), m.isAvailable ? 1 : 0, m.isHidden ? 1 : 0,
      m.isFeatured ? 1 : 0, m.sort || 0
    );

    if (m.modifierGroups) {
      for (let gi = 0; gi < m.modifierGroups.length; gi++) {
        const g = m.modifierGroups[gi];
        const gid = `${m.id}_${g.id}`;
        await insertGroup.run(gid, m.id, g.name, g.required ? 1 : 0, gi);
        if (g.options) {
          for (let oi = 0; oi < g.options.length; oi++) {
            const o = g.options[oi];
            await insertOption.run(`${gid}_${oi}`, gid, o.name, o.price || 0, oi);
          }
        }
      }
    }
  }

  for (const s of DEMO_STAFF) {
    await insertStaff.run(s.id, s.tenantId, s.name, s.email, hashPassword(s.password), s.role, s.active ? 1 : 0, now);
  }

  for (const o of SEED_ORDERS) {
    await insertOrder.run(
      o.id, o.tenantId, o.token, o.status, o.orderType, o.customer.name, o.customer.phone,
      o.address || '', o.landmark || '', o.zone?.id || null, o.zone?.name || null,
      o.payment.method, o.payment.status, o.payment.note || null, o.etaMinutes || 30,
      o.subtotal, o.vat, o.deliveryFee, o.total, o.note || '', o.createdAt
    );

    if (o.items) {
      for (let i = 0; i < o.items.length; i++) {
        const item = o.items[i];
        await insertOrderItem.run(
          `${o.id}_${i}`, o.id, item.itemId || null, item.name, item.qty, item.unitPrice,
          JSON.stringify(item.modifiers || []), item.note || ''
        );
      }
    }

    if (o.history) {
      for (const h of o.history) {
        await insertEvent.run(o.id, h.kind || 'status', h.status, h.note || '', h.by || 'system', h.at || now);
      }
    }

    if (o.delivery) {
      await insertDelivery.run(
        o.id, o.delivery.token, o.delivery.riderId, o.delivery.riderName, o.delivery.riderPhone,
        o.delivery.status || 'dispatched', o.delivery.flag || null
      );
    }
  }
}
