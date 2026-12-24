import { randomBytes } from 'node:crypto';
import { db, withTransaction } from '../db.js';
import { realtime } from '../realtime.js';
import { authorize, fail, isTenantInt, isTenantStr, ok } from './utils.js';

export async function getMenu(tenantId) {
  const items = await db.prepare(`
    SELECT * FROM items
    WHERE tenant_id = ? AND is_available = 1 AND is_hidden = 0
    ORDER BY sort ASC
  `).all(tenantId);

  return ok({
    items: await formatMenuItemsBatch(items),
  });
}

export async function getMenuAdmin(actor, { tenantId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const items = await db.prepare(`SELECT * FROM items WHERE tenant_id = ? ORDER BY sort ASC`).all(tenantId);
  return ok({
    items: await formatMenuItemsBatch(items),
  });
}

async function formatMenuItemsBatch(items) {
  if (!items || items.length === 0) return [];
  const itemIds = items.map((m) => m.id);
  const itemPlaceholders = itemIds.map(() => '?').join(',');
  const groups = await db.prepare(`SELECT * FROM modifier_groups WHERE item_id IN (${itemPlaceholders}) ORDER BY sort ASC`).all(...itemIds);

  const optionsByGroup = new Map();
  if (groups.length > 0) {
    const groupIds = groups.map((g) => g.id);
    const groupPlaceholders = groupIds.map(() => '?').join(',');
    const options = await db.prepare(`SELECT * FROM modifier_options WHERE group_id IN (${groupPlaceholders}) ORDER BY sort ASC`).all(...groupIds);

    const linkedIds = [...new Set(options.map((o) => o.linked_item_id).filter(Boolean))];
    const linkedById = new Map();
    if (linkedIds.length > 0) {
      const lp = linkedIds.map(() => '?').join(',');
      const linkedRows = await db.prepare(`SELECT id, name, stock_qty, is_available FROM items WHERE id IN (${lp})`).all(...linkedIds);
      for (const lr of linkedRows) linkedById.set(lr.id, lr);
    }

    for (const o of options) {
      const linked = o.linked_item_id ? linkedById.get(o.linked_item_id) : null;
      const linkedStock = linked && linked.stock_qty !== null && linked.stock_qty !== undefined ? Number(linked.stock_qty) : null;
      const soldOut = linked ? (!linked.is_available || (linkedStock !== null && linkedStock <= 0)) : false;
      const list = optionsByGroup.get(o.group_id) || [];
      list.push({
        name: o.name,
        price: o.price,
        linkedItemId: o.linked_item_id || null,
        linkedItemName: linked?.name || null,
        stockQty: linkedStock,
        soldOut,
      });
      optionsByGroup.set(o.group_id, list);
    }
  }

  const groupsByItem = new Map();
  for (const g of groups) {
    const list = groupsByItem.get(g.item_id) || [];
    list.push({
      id: g.id,
      name: g.name,
      required: !!g.required,
      options: optionsByGroup.get(g.id) || [],
    });
    groupsByItem.set(g.item_id, list);
  }

  return items.map((m) => ({
    id: m.id,
    tenantId: m.tenant_id,
    categoryId: m.category_id,
    name: m.name,
    description: m.description,
    price: m.price,
    prepTime: m.prep_time,
    prepType: m.prep_type || 'ready_to_serve',
    image: m.image,
    tags: JSON.parse(m.tags || '[]'),
    isAvailable: !!m.is_available,
    isHidden: !!m.is_hidden,
    isFeatured: !!m.is_featured,
    stockQty: m.stock_qty === null || m.stock_qty === undefined ? null : Number(m.stock_qty),
    modifierGroups: groupsByItem.get(m.id) || [],
  }));
}

async function formatMenuItem(m) {
  return (await formatMenuItemsBatch(m ? [m] : []))[0];
}

export async function saveMenuItem(actor, { tenantId, item }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!item || typeof item !== 'object') return fail('VALIDATION', 'Invalid item payload.');
  if (!isTenantStr(item.name, 2, 120)) return fail('VALIDATION', 'Dish name must be 2 to 120 characters.', 'name');
  if (!isTenantInt(item.price, 0, 10_000_000)) return fail('VALIDATION', 'Price must be a whole number in Naira.', 'price');

  const cat = await db.prepare('SELECT id FROM categories WHERE id = ? AND tenant_id = ?').get(item.categoryId, tenantId);
  if (!cat) return fail('VALIDATION', 'Choose a valid category for this restaurant.', 'categoryId');

  const prepType = item.prepType === 'made_to_order' ? 'made_to_order' : 'ready_to_serve';
  let stockQty = null;
  if (item.stockQty !== undefined && item.stockQty !== null && item.stockQty !== '') {
    const parsedStock = Number(item.stockQty);
    if (!Number.isInteger(parsedStock) || parsedStock < 0 || parsedStock > 100000) {
      return fail('VALIDATION', 'Stock quantity must be a whole number (0 or more), or leave blank for unlimited.', 'stockQty');
    }
    stockQty = parsedStock;
  }

  const saved = await withTransaction(async () => {
    const id = item.id || `m-${randomBytes(6).toString('hex')}`;
    let prevStock = null;
    if (item.id) {
      const existing = await db.prepare('SELECT id, tenant_id, is_available, stock_qty FROM items WHERE id = ?').get(id);
      if (existing && existing.tenant_id !== tenantId) {
        return fail('NOT_FOUND', 'Menu item not found.');
      }
      if (existing) {
        prevStock = existing.stock_qty === null || existing.stock_qty === undefined ? null : Number(existing.stock_qty);
        const nextAvail = stockQty === 0 ? 0 : (stockQty !== null && stockQty > 0 ? 1 : existing.is_available);
        await db.prepare(`
          UPDATE items
          SET category_id = ?, name = ?, description = ?, price = ?, prep_time = ?, prep_type = ?, image = ?, is_featured = ?, stock_qty = ?, is_available = ?
          WHERE id = ? AND tenant_id = ?
        `).run(item.categoryId, item.name.trim(), item.description || '', item.price, item.prepTime || '15 min', prepType, item.image || '', item.isFeatured ? 1 : 0, stockQty, nextAvail, id, tenantId);
      } else {
        const maxSort = (await db.prepare('SELECT MAX(sort) AS "maxSort" FROM items WHERE tenant_id = ?').get(tenantId))?.maxSort || 0;
        const initAvail = stockQty === 0 ? 0 : 1;
        await db.prepare(`
          INSERT INTO items (id, tenant_id, category_id, name, description, price, prep_time, prep_type, image, tags, is_available, is_hidden, is_featured, stock_qty, sort)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        `).run(id, tenantId, item.categoryId, item.name.trim(), item.description || '', item.price, item.prepTime || '15 min', prepType, item.image || '', JSON.stringify([]), initAvail, item.isFeatured ? 1 : 0, stockQty, maxSort + 1);
      }
    } else {
      const maxSort = (await db.prepare('SELECT MAX(sort) AS "maxSort" FROM items WHERE tenant_id = ?').get(tenantId))?.maxSort || 0;
      const initAvail = stockQty === 0 ? 0 : 1;
      await db.prepare(`
        INSERT INTO items (id, tenant_id, category_id, name, description, price, prep_time, prep_type, image, tags, is_available, is_hidden, is_featured, stock_qty, sort)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `).run(id, tenantId, item.categoryId, item.name.trim(), item.description || '', item.price, item.prepTime || '15 min', prepType, item.image || '', JSON.stringify([]), initAvail, item.isFeatured ? 1 : 0, stockQty, maxSort + 1);
    }

    if (stockQty !== null && stockQty !== prevStock) {
      const delta = prevStock === null ? stockQty : stockQty - prevStock;
      const reason = prevStock === null ? 'stock_initialized' : delta > 0 ? 'manual_restock' : 'manual_adjust';
      await db.prepare(`
        INSERT INTO stock_movements (id, tenant_id, item_id, order_id, delta, balance_after, reason, by_actor, created_at)
        VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)
      `).run(`sm-${randomBytes(6).toString('hex')}`, tenantId, id, delta, stockQty, reason, actor.name || actor.email || 'staff', Date.now());
    }

    // Replace modifier groups
    await db.prepare('DELETE FROM modifier_groups WHERE item_id = ?').run(id);
    if (item.modifierGroups && Array.isArray(item.modifierGroups)) {
      for (let gi = 0; gi < item.modifierGroups.length; gi++) {
        const g = item.modifierGroups[gi];
        const gid = `${id}_${randomBytes(3).toString('hex')}`;
        await db.prepare('INSERT INTO modifier_groups (id, item_id, name, required, sort) VALUES (?, ?, ?, ?, ?)').run(
          gid, id, String(g.name || 'Option').trim(), g.required ? 1 : 0, gi
        );
        if (g.options && Array.isArray(g.options)) {
          for (let oi = 0; oi < g.options.length; oi++) {
            const o = g.options[oi];
            let linkedItemId = null;
            if (o.linkedItemId && o.linkedItemId !== id) {
              const linked = await db.prepare('SELECT id FROM items WHERE id = ? AND tenant_id = ?').get(String(o.linkedItemId), tenantId);
              if (linked) linkedItemId = linked.id;
            }
            await db.prepare('INSERT INTO modifier_options (id, group_id, name, price, linked_item_id, sort) VALUES (?, ?, ?, ?, ?, ?)').run(
              `${gid}_${oi}`, gid, String(o.name || '').trim(), Math.max(0, Math.round(Number(o.price) || 0)), linkedItemId, oi
            );
          }
        }
      }
    }

    return ok({ item: await formatMenuItem(await db.prepare('SELECT * FROM items WHERE id = ? AND tenant_id = ?').get(id, tenantId)) });
  });

  if (!saved.ok) return saved;
  realtime.publish(`tenant:${tenantId}`, { event: 'menu.changed', tenantId });
  return saved;
}

export async function updateMenuItem(actor, { itemId, patch }) {
  if (!actor) return fail('UNAUTHORIZED', 'Please sign in.');
  if (!patch || typeof patch !== 'object') return fail('VALIDATION', 'Invalid item update.');
  const item = await db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!item) return fail('NOT_FOUND', 'Item not found.');

  // Kitchen accounts may toggle isAvailable and adjust stockQty
  const patchKeys = Object.keys(patch);
  const kitchenAllowed = patchKeys.length > 0 && patchKeys.every((k) => k === 'isAvailable' || k === 'stockQty');
  const roles = actor.role === 'kitchen' && kitchenAllowed
    ? ['kitchen', 'manager', 'owner', 'platform_admin']
    : ['manager', 'owner', 'platform_admin'];

  const denied = authorize(actor, item.tenant_id, roles);
  if (denied) return denied;

  if ('stockQty' in patch) {
    if (patch.stockQty === null || patch.stockQty === '') {
      await db.prepare('UPDATE items SET stock_qty = NULL WHERE id = ?').run(itemId);
    } else {
      const nextStock = Number(patch.stockQty);
      if (!Number.isInteger(nextStock) || nextStock < 0 || nextStock > 100000) {
        return fail('VALIDATION', 'Stock quantity must be a whole number from 0 to 100,000.');
      }
      const prevStock = item.stock_qty === null || item.stock_qty === undefined ? null : Number(item.stock_qty);
      const nextAvail = nextStock === 0 ? 0 : 1;
      await withTransaction(async () => {
        await db.prepare('UPDATE items SET stock_qty = ?, is_available = ? WHERE id = ?').run(nextStock, nextAvail, itemId);
        const delta = prevStock === null ? nextStock : nextStock - prevStock;
        if (delta !== 0 || prevStock === null) {
          const reason = prevStock === null ? 'stock_initialized' : delta > 0 ? 'manual_restock' : 'manual_adjust';
          await db.prepare(`
            INSERT INTO stock_movements (id, tenant_id, item_id, order_id, delta, balance_after, reason, by_actor, created_at)
            VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)
          `).run(`sm-${randomBytes(6).toString('hex')}`, item.tenant_id, itemId, delta, nextStock, reason, actor.name || actor.email || 'staff', Date.now());
        }
      });
    }
  }
  if ('isAvailable' in patch) {
    await db.prepare('UPDATE items SET is_available = ? WHERE id = ?').run(patch.isAvailable ? 1 : 0, itemId);
  }
  if ('isHidden' in patch) {
    await db.prepare('UPDATE items SET is_hidden = ? WHERE id = ?').run(patch.isHidden ? 1 : 0, itemId);
  }

  realtime.publish(`tenant:${item.tenant_id}`, { event: 'menu.changed', tenantId: item.tenant_id });
  return ok();
}

export async function deleteMenuItem(actor, { itemId }) {
  const item = await db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!item) return fail('NOT_FOUND', 'Item not found.');

  const denied = authorize(actor, item.tenant_id, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  await db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
  realtime.publish(`tenant:${item.tenant_id}`, { event: 'menu.changed', tenantId: item.tenant_id });
  return ok();
}

export async function moveMenuItem(actor, { itemId, direction }) {
  const item = await db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!item) return fail('NOT_FOUND', 'Item not found.');

  const denied = authorize(actor, item.tenant_id, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const sameCategory = await db.prepare('SELECT id, sort FROM items WHERE tenant_id = ? AND category_id = ? ORDER BY sort ASC').all(item.tenant_id, item.category_id);
  const idx = sameCategory.findIndex((i) => i.id === itemId);
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;

  if (targetIdx >= 0 && targetIdx < sameCategory.length) {
    const other = sameCategory[targetIdx];
    await db.prepare('UPDATE items SET sort = ? WHERE id = ?').run(other.sort, item.id);
    await db.prepare('UPDATE items SET sort = ? WHERE id = ?').run(item.sort, other.id);
    realtime.publish(`tenant:${item.tenant_id}`, { event: 'menu.changed', tenantId: item.tenant_id });
  }

  return ok();
}

export async function saveCategory(actor, { tenantId, category }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const id = category.id || `c-${randomBytes(4).toString('hex')}`;
  const maxSort = (await db.prepare('SELECT MAX(sort) AS "maxSort" FROM categories WHERE tenant_id = ?').get(tenantId))?.maxSort || 0;

  await db.prepare(`
    INSERT INTO categories (id, tenant_id, name, sort)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(tenant_id, id) DO UPDATE SET name = excluded.name
  `).run(id, tenantId, category.name, maxSort + 1);

  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export async function addCategory(actor, { tenantId, name }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!name || name.trim().length < 2) return fail('VALIDATION', 'Category name must be at least 2 characters.', 'name');

  const exists = await db.prepare('SELECT id FROM categories WHERE tenant_id = ? AND lower(name) = lower(?)').get(tenantId, name.trim());
  if (exists) return fail('VALIDATION', 'That category already exists.', 'name');

  const maxSort = (await db.prepare('SELECT MAX(sort) AS "maxSort" FROM categories WHERE tenant_id = ?').get(tenantId))?.maxSort || 0;
  const id = `c-${randomBytes(4).toString('hex')}`;

  await db.prepare('INSERT INTO categories (id, tenant_id, name, sort) VALUES (?, ?, ?, ?)').run(id, tenantId, name.trim(), maxSort + 1);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok({ category: { id, name: name.trim() } });
}

export async function renameCategory(actor, { tenantId, categoryId, name }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;
  if (!name || name.trim().length < 2) return fail('VALIDATION', 'Category name must be at least 2 characters.', 'name');

  const dup = await db.prepare('SELECT id FROM categories WHERE tenant_id = ? AND lower(name) = lower(?) AND id != ?').get(tenantId, name.trim(), categoryId);
  if (dup) return fail('VALIDATION', 'That category already exists.', 'name');

  await db.prepare('UPDATE categories SET name = ? WHERE id = ? AND tenant_id = ?').run(name.trim(), categoryId, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export async function deleteCategory(actor, { tenantId, categoryId }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const inUse = await db.prepare('SELECT id FROM items WHERE tenant_id = ? AND category_id = ? LIMIT 1').get(tenantId, categoryId);
  if (inUse) return fail('CONFLICT', 'Move or delete the items in this category first.');

  await db.prepare('DELETE FROM categories WHERE id = ? AND tenant_id = ?').run(categoryId, tenantId);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export async function moveCategory(actor, { tenantId, categoryId, direction }) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'platform_admin']);
  if (denied) return denied;

  const cats = await db.prepare('SELECT id, sort FROM categories WHERE tenant_id = ? ORDER BY sort ASC, id ASC').all(tenantId);
  const idx = cats.findIndex((c) => c.id === categoryId);
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || targetIdx < 0 || targetIdx >= cats.length) return ok();

  const current = cats[idx];
  const other = cats[targetIdx];
  await db.prepare('UPDATE categories SET sort = ? WHERE tenant_id = ? AND id = ?').run(other.sort || targetIdx, tenantId, current.id);
  await db.prepare('UPDATE categories SET sort = ? WHERE tenant_id = ? AND id = ?').run(current.sort || idx, tenantId, other.id);
  realtime.publish(`tenant:${tenantId}`, { event: 'tenant.changed', tenantId });
  return ok();
}

export async function listStockMovements(actor, { tenantId, limit = 60 } = {}) {
  const denied = authorize(actor, tenantId, ['owner', 'manager', 'kitchen', 'platform_admin']);
  if (denied) return denied;

  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 60));
  const rows = await db.prepare(`
    SELECT m.id, m.item_id AS "itemId", i.name AS "itemName", m.order_id AS "orderId",
           m.delta, m.balance_after AS "balanceAfter", m.reason, m.by_actor AS "byActor", m.created_at AS "createdAt"
    FROM stock_movements m
    LEFT JOIN items i ON i.id = m.item_id
    WHERE m.tenant_id = ?
    ORDER BY m.created_at DESC
    LIMIT ?
  `).all(tenantId, safeLimit);

  return ok({ movements: rows });
}

