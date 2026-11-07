import { MANAGERS, STAFF_ROLES, authorize, fail, isInt, isStr, ok, uid } from './util';

// Customers only ever receive items that are not hidden.
export function getMenu(db, _actor, { tenantId }) {
  return [db, ok({ items: db.menu.filter((m) => m.tenantId === tenantId && !m.isHidden) })];
}

export function getMenuAdmin(db, actor, { tenantId }) {
  const denied = authorize(actor, tenantId);
  if (denied) return [db, denied];
  return [db, ok({ items: db.menu.filter((m) => m.tenantId === tenantId) })];
}

const isImage = (v) => typeof v === 'string' && (v.startsWith('data:image/') || v.startsWith('https://'));

function validateItem(tenant, item) {
  if (!isStr(item.name, 2, 80)) return ['name', 'Name must be 2 to 80 characters.'];
  if ((item.description ?? '').length > 300) return ['description', 'Description must be 300 characters or fewer.'];
  if (!tenant.categories.some((c) => c.id === item.categoryId)) return ['categoryId', 'Choose a category.'];
  if (!isInt(item.price, 1, 1000000)) return ['price', 'Enter a price in whole naira, above 0.'];
  if (!isImage(item.image)) return ['image', 'Add a photo so customers can see the dish.'];
  if (!Array.isArray(item.modifierGroups) || item.modifierGroups.length > 10) return ['modifierGroups', 'An item can have up to 10 option groups.'];
  for (const g of item.modifierGroups) {
    if (!isStr(g.name, 1, 60)) return ['modifierGroups', 'Every option group needs a name.'];
    if (!Array.isArray(g.options) || g.options.length === 0) return ['modifierGroups', `“${g.name}” needs at least one choice.`];
    const seen = new Set();
    for (const o of g.options) {
      if (!isStr(o.name, 1, 60)) return ['modifierGroups', `Every choice in “${g.name}” needs a name.`];
      if (!isInt(o.price, 0, 1000000)) return ['modifierGroups', `Choice “${o.name}” needs a price of 0 or more.`];
      if (seen.has(o.name.trim().toLowerCase())) return ['modifierGroups', `“${o.name}” appears twice in “${g.name}”.`];
      seen.add(o.name.trim().toLowerCase());
    }
  }
  return null;
}

export function saveMenuItem(db, actor, { tenantId, item }) {
  const denied = authorize(actor, tenantId, MANAGERS);
  if (denied) return [db, denied];
  const tenant = db.tenants.find((t) => t.id === tenantId);
  const existing = item.id ? db.menu.find((m) => m.id === item.id) : null;
  if (item.id && (!existing || existing.tenantId !== tenantId)) return [db, fail('NOT_FOUND', 'Item not found.')];
  const problem = validateItem(tenant, item);
  if (problem) return [db, fail('VALIDATION', problem[1], problem[0])];

  const clean = {
    ...(existing ?? { isAvailable: true, isHidden: false, isFeatured: false, tags: [] }),
    id: existing ? existing.id : `${tenantId}:${uid()}`,
    tenantId,
    name: item.name.trim(),
    description: (item.description ?? '').trim(),
    categoryId: item.categoryId,
    price: item.price,
    prepTime: (item.prepTime ?? '').trim() || '15 min',
    image: item.image,
    isFeatured: !!item.isFeatured,
    modifierGroups: item.modifierGroups.map((g, i) => ({
      id: g.id || `g${i}-${uid()}`,
      name: g.name.trim(),
      required: !!g.required,
      options: g.options.map((o) => ({ name: o.name.trim(), price: o.price })),
    })),
  };
  return [{ ...db, menu: existing ? db.menu.map((m) => (m.id === clean.id ? clean : m)) : [...db.menu, clean] }, ok({ item: clean })];
}

export function deleteMenuItem(db, actor, { itemId }) {
  const item = db.menu.find((m) => m.id === itemId);
  if (!item) return [db, fail('NOT_FOUND', 'Item not found.')];
  const denied = authorize(actor, item.tenantId, MANAGERS);
  if (denied) return [db, denied];
  // Orders keep their own copy of name and price, so deleting is safe for history.
  return [{ ...db, menu: db.menu.filter((m) => m.id !== itemId) }, ok()];
}

// Quick toggles from the menu table. Kitchen staff may only change availability.
export function updateMenuItem(db, actor, { itemId, patch }) {
  const item = db.menu.find((m) => m.id === itemId);
  if (!item) return [db, fail('NOT_FOUND', 'Item not found.')];
  const denied = authorize(actor, item.tenantId, STAFF_ROLES);
  if (denied) return [db, denied];
  const keys = Object.keys(patch);
  const allowed = actor.role === 'kitchen' ? ['isAvailable'] : ['isAvailable', 'isHidden', 'isFeatured'];
  if (keys.some((k) => !allowed.includes(k))) {
    return [db, fail('FORBIDDEN', actor.role === 'kitchen' ? 'Kitchen staff can only change availability.' : 'That change is not allowed.')];
  }
  if (keys.some((k) => typeof patch[k] !== 'boolean')) return [db, fail('VALIDATION', 'Invalid value.')];
  return [{ ...db, menu: db.menu.map((m) => (m.id === itemId ? { ...m, ...patch } : m)) }, ok()];
}

// Items are shown in menu-array order within their category.
export function moveMenuItem(db, actor, { itemId, direction }) {
  const item = db.menu.find((m) => m.id === itemId);
  if (!item) return [db, fail('NOT_FOUND', 'Item not found.')];
  const denied = authorize(actor, item.tenantId, MANAGERS);
  if (denied) return [db, denied];
  const peers = db.menu.filter((m) => m.tenantId === item.tenantId && m.categoryId === item.categoryId);
  const i = peers.findIndex((m) => m.id === itemId);
  const swap = peers[i + (direction === 'up' ? -1 : 1)];
  if (!swap) return [db, ok()];
  const menu = db.menu.map((m) => {
    if (m.id === item.id) return swap;
    if (m.id === swap.id) return item;
    return m;
  });
  return [{ ...db, menu }, ok()];
}
