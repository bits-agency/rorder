import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { ArrowDown, ArrowUp, History, Pencil, Plus, ShoppingBag, Star, Trash2, X } from 'lucide-react';
import ItemEditor from '../../components/ItemEditor';
import Modal from '../../components/Modal';
import WalkInPosModal from '../../components/WalkInPosModal';
import { useFeedback } from '../../components/feedback';
import { Skeleton } from '../../components/PageLoader';
import { ErrorState } from '../../components/QueryState';
import { useMutation, useQuery, useSession } from '../../api/react';
import { formatNaira } from '../../utils/pricing';

export default function MenuPage() {
  const { tenant } = useOutletContext();
  const session = useSession();
  const { toast } = useFeedback();
  const query = useQuery('getMenuAdmin', { tenantId: tenant.id });
  const [editor, setEditor] = useState(null); // { item } where item is null for "new"
  const [posOpen, setPosOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [updateItem] = useMutation('updateMenuItem');
  const [saveItem] = useMutation('saveMenuItem', { silent: true });
  const [deleteItem] = useMutation('deleteMenuItem');
  const [moveItem] = useMutation('moveMenuItem');
  const [addCategory] = useMutation('addCategory', { silent: true });

  const canEdit = session.role !== 'kitchen';
  const categories = tenant.categories || [];
  const items = query.data?.items ?? [];
  // Show items grouped the way customers see them: by category, in menu order.
  const sections = [...categories, { id: '__none', name: 'Uncategorised' }]
    .map((c) => ({ ...c, items: items.filter((m) => (m.categoryId === c.id) || (c.id === '__none' && !categories.some((x) => x.id === m.categoryId))) }))
    .filter((c) => c.items.length > 0);

  const save = async (item) => {
    const result = await saveItem({ tenantId: tenant.id, item });
    if (result.ok) {
      setEditor(null);
      toast.success(item.id ? 'Item updated.' : 'Item added.');
    }
    return result;
  };

  const remove = async (item) => {
    const result = await deleteItem({ itemId: item.id });
    if (result.ok) {
      setEditor(null);
      toast.success('Item deleted.');
    }
  };

  return (
    <>
      <section className="card">
        <div className="section-head">
          <div>
            <h2>Menu and stock</h2>
            <span className="tiny">{items.filter((i) => i.isAvailable && !i.isHidden).length} of {items.length} items visible and in stock</span>
          </div>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button className="btn btn-light btn-sm" onClick={() => setLogOpen(true)}>
              <History size={15} /> Stock log
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => setPosOpen(true)} disabled={items.length === 0}>
              <ShoppingBag size={15} /> Walk-in Sale (POS)
            </button>
            {canEdit && (
              <button className="btn btn-primary btn-sm" onClick={() => setEditor({ item: null })} disabled={categories.length === 0}>
                <Plus size={15} /> Add item
              </button>
            )}
          </div>
        </div>
        {!canEdit && <p className="tiny" style={{ marginBottom: 10 }}>Kitchen accounts can mark items sold out. Everything else is managed by a manager.</p>}
        {canEdit && categories.length === 0 && <p className="banner banner-warn" style={{ marginBottom: 10 }}>Create a category below first, then add items.</p>}

        {query.loading ? (
          <div style={{ display: 'grid', gap: 10 }} aria-busy="true">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={54} radius={14} />)}</div>
        ) : query.error && !query.data ? (
          <ErrorState error={query.error} onRetry={query.refetch} />
        ) : items.length === 0 ? (
          <div className="empty"><b>No menu items yet.</b><span>Add your first dish to put it on the storefront.</span></div>
        ) : (
          sections.map((section) => (
            <div key={section.id} style={{ marginTop: 14 }}>
              <h3 style={{ fontSize: '0.95rem', marginBottom: 8 }}>{section.name}</h3>
              <div style={{ overflowX: 'auto' }}>
                <table className="table table-menu table-stack">
                  <thead><tr><th>Item</th><th>Price</th><th>Stock</th>{canEdit && <th>Visibility</th>}{canEdit && <th />}</tr></thead>
                  <tbody>
                    {section.items.map((m, index) => (
                      <tr key={m.id} style={m.isHidden ? { opacity: 0.55 } : undefined}>
                        <td>
                          <div className="row-wrap" style={{ flexWrap: 'nowrap' }}>
                            <img src={m.image} alt="" style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', flex: 'none' }} />
                            <div><b>{m.name}</b>{m.isFeatured && <Star size={12} fill="currentColor" style={{ marginLeft: 6, color: 'var(--brand)' }} aria-label="Featured" />}
                              {m.modifierGroups.length > 0 && <div className="tiny">{m.modifierGroups.length} option group{m.modifierGroups.length === 1 ? '' : 's'}</div>}</div>
                          </div>
                        </td>
                        <td data-label="Price"><b>{formatNaira(m.price)}</b></td>
                        <td data-label="Stock">
                          <div className="row-wrap" style={{ gap: 6, flexWrap: 'nowrap' }}>
                            <button className={`btn btn-sm ${m.isAvailable ? 'btn-outline' : 'btn-danger'}`} onClick={() => updateItem({ itemId: m.id, patch: { isAvailable: !m.isAvailable } })}>
                              {m.isAvailable ? 'In stock' : 'Sold out'}
                            </button>
                            {m.stockQty !== null && m.stockQty !== undefined && (
                              <span className="row-wrap" style={{ gap: 4, flexWrap: 'nowrap' }}>
                                <span
                                  className="chip"
                                  style={{
                                    fontSize: '0.75rem',
                                    background: m.stockQty <= 5 ? '#fef2f2' : '#f0fdf4',
                                    color: m.stockQty <= 5 ? '#b91c1c' : '#15803d',
                                    fontWeight: 700,
                                  }}
                                >
                                  {m.stockQty} left
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-light btn-xs"
                                  title="Add 5 to stock"
                                  onClick={() => updateItem({ itemId: m.id, patch: { stockQty: m.stockQty + 5 } })}
                                >
                                  +5
                                </button>
                              </span>
                            )}
                          </div>
                        </td>
                        {canEdit && <td data-label="Visibility"><button className="btn btn-light btn-sm" onClick={() => updateItem({ itemId: m.id, patch: { isHidden: !m.isHidden } })}>{m.isHidden ? 'Hidden' : 'Shown'}</button></td>}
                        {canEdit && (
                          <td data-label="Actions">
                            <div className="row-wrap" style={{ flexWrap: 'nowrap' }}>
                              <button className="icon-btn" disabled={index === 0} onClick={() => moveItem({ itemId: m.id, direction: 'up' })} aria-label={`Move ${m.name} up`}><ArrowUp size={15} /></button>
                              <button className="icon-btn" disabled={index === section.items.length - 1} onClick={() => moveItem({ itemId: m.id, direction: 'down' })} aria-label={`Move ${m.name} down`}><ArrowDown size={15} /></button>
                              <button className="btn btn-light btn-sm" onClick={() => setEditor({ item: m })} aria-label={`Edit ${m.name}`}><Pencil size={14} /> Edit</button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
        <p className="tiny" style={{ marginTop: 12 }}>
          Changes apply to new orders only. Storefront: <Link to={`/${tenant.slug}`} style={{ color: 'var(--brand-strong)', fontWeight: 600 }}>/{tenant.slug}</Link>
        </p>
      </section>

      {canEdit && <CategoryManager tenant={tenant} itemCount={(id) => items.filter((m) => m.categoryId === id).length} />}

      {editor && (
        <ItemEditor
          item={editor.item}
          categories={categories}
          allItems={items}
          onCreateCategory={async (name) => {
            const res = await addCategory({ tenantId: tenant.id, name });
            if (res.ok) toast.success(`Category “${name.trim()}” added.`);
            return res;
          }}
          onSave={save}
          onDelete={remove}
          onClose={() => setEditor(null)}
        />
      )}
      {posOpen && (
        <WalkInPosModal
          tenant={tenant}
          onClose={() => setPosOpen(false)}
          onRecorded={() => query.refetch()}
        />
      )}
      {logOpen && <StockLogModal tenant={tenant} onClose={() => setLogOpen(false)} />}
    </>
  );
}

function CategoryManager({ tenant, itemCount }) {
  const [add] = useMutation('addCategory', { silent: true });
  const [rename] = useMutation('renameCategory', { silent: true });
  const [remove] = useMutation('deleteCategory', { silent: true });
  const [move] = useMutation('moveCategory');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState('');
  const categories = tenant.categories || [];

  const run = async (promise) => {
    const result = await promise;
    setError(result.ok ? '' : result.error);
    return result.ok;
  };

  return (
    <section className="card" style={{ display: 'grid', gap: 12, maxWidth: 600 }}>
      <h2 style={{ fontSize: '1.15rem' }}>Categories</h2>
      {categories.map((c, i) => (
        <div key={c.id} className="row">
          {editing === c.id ? (
            <form className="row-wrap" style={{ flex: 1, flexWrap: 'nowrap' }} onSubmit={async (e) => { e.preventDefault(); if (await run(rename({ tenantId: tenant.id, categoryId: c.id, name: editName }))) setEditing(null); }}>
              <input className="input" aria-label="Category name" autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} />
              <button className="btn btn-primary btn-sm">Save</button>
              <button type="button" className="btn btn-light btn-sm" onClick={() => setEditing(null)}>Cancel</button>
            </form>
          ) : (
            <>
              <span><b>{c.name}</b> <span className="tiny">{itemCount(c.id)} item{itemCount(c.id) === 1 ? '' : 's'}</span></span>
              <span className="row-wrap" style={{ flexWrap: 'nowrap' }}>
                <button className="icon-btn" disabled={i === 0} aria-label={`Move ${c.name} up`} onClick={() => move({ tenantId: tenant.id, categoryId: c.id, direction: 'up' })}><ArrowUp size={15} /></button>
                <button className="icon-btn" disabled={i === categories.length - 1} aria-label={`Move ${c.name} down`} onClick={() => move({ tenantId: tenant.id, categoryId: c.id, direction: 'down' })}><ArrowDown size={15} /></button>
                <button className="btn btn-light btn-sm" onClick={() => { setEditing(c.id); setEditName(c.name); setError(''); }}>Rename</button>
                <button className="icon-btn" aria-label={`Delete ${c.name}`} onClick={() => run(remove({ tenantId: tenant.id, categoryId: c.id }))}><Trash2 size={15} /></button>
              </span>
            </>
          )}
        </div>
      ))}
      <form className="row-wrap" style={{ flexWrap: 'nowrap' }} onSubmit={async (e) => { e.preventDefault(); if (await run(add({ tenantId: tenant.id, name }))) setName(''); }}>
        <input className="input" style={{ flex: 1, minWidth: 0 }} aria-label="New category" placeholder="New category, e.g. Breakfast" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-outline btn-sm" style={{ flex: 'none' }}>Add</button>
      </form>
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
  );
}

const REASON_LABELS = {
  online_order: 'Online order',
  walk_in_pos: 'Walk-in POS',
  customer_cancelled: 'Customer cancelled',
  restaurant_cancelled: 'Cancelled',
  order_declined: 'Order declined',
  order_expired: 'Order expired',
  checkout_expired: 'Unpaid checkout expired',
  manual_restock: 'Manual restock',
  manual_adjust: 'Manual adjustment',
  stock_initialized: 'Stock set',
};

function StockLogModal({ tenant, onClose }) {
  const query = useQuery('listStockMovements', { tenantId: tenant.id, limit: 60 });
  const movements = query.data?.movements ?? [];

  return (
    <Modal label="Stock movement ledger" onClose={onClose} width={640}>
      <button type="button" className="icon-btn close-btn" onClick={onClose} aria-label="Close">
        <X size={18} />
      </button>
      <div className="sheet-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ paddingRight: 32 }}>
          <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Stock Movement Ledger</h2>
          <p className="tiny muted" style={{ margin: '3px 0 0' }}>
            Every online order, walk-in POS sale, cancellation restore, and manual restock is recorded atomically.
          </p>
        </div>

        {query.loading ? (
          <Skeleton height={160} radius={12} />
        ) : query.error ? (
          <ErrorState error={query.error} onRetry={query.refetch} />
        ) : movements.length === 0 ? (
          <div className="empty">
            <b>No stock movements yet.</b>
            <span>Set a daily stock count on any dish to start tracking every movement here.</span>
          </div>
        ) : (
          <div style={{ maxHeight: 380, overflowY: 'auto', display: 'grid', gap: 6 }}>
            {movements.map((m) => {
              const positive = m.delta > 0;
              return (
                <div
                  key={m.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 10,
                    border: '1px solid var(--line)',
                    fontSize: '0.84rem',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <b>{m.itemName || 'Dish'}</b>
                    <div className="tiny muted">
                      {REASON_LABELS[m.reason] || m.reason}
                      {m.orderId ? ` · ${m.orderId}` : ''} · {m.byActor} · {new Date(m.createdAt).toLocaleString('en-NG', { dateStyle: 'short', timeStyle: 'short' })}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <b style={{ color: positive ? '#15803d' : '#b91c1c' }}>
                      {positive ? `+${m.delta}` : m.delta}
                    </b>
                    <div className="tiny muted">Bal: {m.balanceAfter}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
