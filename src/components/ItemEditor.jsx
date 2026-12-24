import { useRef, useState } from 'react';
import { ImagePlus, Plus, Trash2, X } from 'lucide-react';
import Modal from './Modal';
import { useFeedback } from './feedback';
import { uploadResizedImage } from '../utils/image';

const blank = (categoryId) => ({
  name: '', description: '', categoryId, price: '', stockQty: '', prepTime: '5-10 min',
  prepType: 'ready_to_serve', image: '', isFeatured: false, modifierGroups: []
});

// Create or edit a menu item, including option groups. `onSave` returns a server result; field
// errors from the server are shown next to the field that caused them.
export default function ItemEditor({ item, categories, allItems = [], onCreateCategory, onSave, onDelete, onClose }) {
  const { confirm } = useFeedback();
  const [draft, setDraft] = useState(() =>
    item
      ? {
          ...item,
          prepType: item.prepType || 'ready_to_serve',
          price: String(item.price),
          stockQty: item.stockQty === null || item.stockQty === undefined ? '' : String(item.stockQty),
          modifierGroups: item.modifierGroups.map((g) => ({
            ...g,
            options: g.options.map((o) => ({ ...o, price: String(o.price), linkedItemId: o.linkedItemId || '' })),
          })),
        }
      : blank(categories[0]?.id ?? ''),
  );
  const linkableItems = allItems.filter((m) => !item || m.id !== item.id);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [catSaving, setCatSaving] = useState(false);
  const fileRef = useRef(null);

  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));

  const pickPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const image = await uploadResizedImage(file);
      setDraft((d) => ({ ...d, image }));
      setErrors((x) => ({ ...x, image: undefined }));
    } catch (err) {
      setErrors((x) => ({ ...x, image: err.message }));
    } finally {
      setBusy(false);
    }
  };

  const updateGroup = (gi, patch) => setDraft((d) => ({ ...d, modifierGroups: d.modifierGroups.map((g, i) => (i === gi ? { ...g, ...patch } : g)) }));
  const updateOption = (gi, oi, patch) => updateGroup(gi, { options: draft.modifierGroups[gi].options.map((o, i) => (i === oi ? { ...o, ...patch } : o)) });

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    const result = await onSave({
      ...draft,
      price: draft.price === '' ? NaN : Number(draft.price),
      stockQty: draft.stockQty === '' || draft.stockQty === null || draft.stockQty === undefined ? null : Number(draft.stockQty),
      modifierGroups: draft.modifierGroups.map((g) => ({
        ...g,
        options: g.options.map((o) => ({
          ...o,
          price: o.price === '' || o.price == null ? 0 : Number(o.price),
          linkedItemId: o.linkedItemId || null,
        })),
      })),
    });
    setSaving(false);
    if (!result.ok) setErrors({ [result.field ?? 'form']: result.error });
  };

  const remove = async () => {
    const yes = await confirm({ title: `Delete “${item.name}”?`, body: 'It disappears from the menu. Past orders keep their own copy and are not affected.', confirmLabel: 'Delete item', danger: true });
    if (yes) onDelete(item);
  };

  const fieldError = (k) => errors[k] && <span className="error-text" role="alert">{errors[k]}</span>;

  return (
    <Modal label={item ? `Edit ${item.name}` : 'Add menu item'} onClose={onClose} width={680}>
      <form onSubmit={submit} noValidate>
        <button type="button" className="icon-btn close-btn" onClick={onClose} aria-label="Close" style={{ zIndex: 2 }}><X size={18} /></button>
        <div className="sheet-body">
          <h2>{item ? 'Edit item' : 'Add menu item'}</h2>

          <div className="form-split">
            <div style={{ flex: 'none' }}>
              <button type="button" className="photo-drop" onClick={() => fileRef.current?.click()} aria-label="Choose a photo">
                {draft.image ? <img src={draft.image} alt="" /> : <span><ImagePlus size={24} /><br />{busy ? 'Processing…' : 'Add photo'}</span>}
              </button>
              {fieldError('image')}
            </div>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickPhoto} data-testid="photo-input" />
            <div style={{ display: 'grid', gap: 12, flex: 1, minWidth: 0, width: '100%' }}>
              <label className="field"><span>Name</span><input className="input" value={draft.name} onChange={set('name')} maxLength={80} aria-invalid={!!errors.name} data-autofocus />{fieldError('name')}</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
                <label className="field"><span>Price (₦)</span>
                  <input className="input" type="number" min="1" step="1" inputMode="numeric" value={draft.price} onChange={set('price')} aria-invalid={!!errors.price} />{fieldError('price')}</label>
                <label className="field"><span>Daily stock <small className="muted">(optional)</small></span>
                  <input className="input" type="number" min="0" step="1" inputMode="numeric" placeholder="Unlimited" value={draft.stockQty} onChange={set('stockQty')} aria-invalid={!!errors.stockQty} />{fieldError('stockQty')}</label>
                <label className="field"><span>Prep time</span>
                  <input className="input" value={draft.prepTime} onChange={set('prepTime')} placeholder={draft.prepType === 'made_to_order' ? '30 min' : '5-10 min'} /></label>
              </div>

              {/* Kitchen Prep Mode (Pre-cooked vs Fresh Grill) */}
              <div className="field">
                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Kitchen Preparation Mode</span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${draft.prepType === 'ready_to_serve' ? 'btn-primary' : 'btn-outline'}`}
                    style={{ justifyContent: 'center', fontSize: '0.76rem', padding: '7px 8px', whiteSpace: 'normal', lineHeight: 1.2, textAlign: 'center' }}
                    onClick={() => setDraft((d) => ({ ...d, prepType: 'ready_to_serve', prepTime: d.prepTime || '5-10 min' }))}
                  >
                    ⚡ Ready (Pre-cooked)
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${draft.prepType === 'made_to_order' ? 'btn-primary' : 'btn-outline'}`}
                    style={{ justifyContent: 'center', fontSize: '0.76rem', padding: '7px 8px', whiteSpace: 'normal', lineHeight: 1.2, textAlign: 'center' }}
                    onClick={() => setDraft((d) => ({ ...d, prepType: 'made_to_order', prepTime: d.prepTime === '5-10 min' ? '30 min' : d.prepTime }))}
                  >
                    🔥 Made to order (Fresh)
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="field">
            <div className="row" style={{ alignItems: 'center' }}>
              <span>Category</span>
              {onCreateCategory && !addingCat && (
                <button type="button" className="link-btn tiny" onClick={() => { setAddingCat(true); setErrors((e) => ({ ...e, categoryId: undefined })); }}>
                  + New category
                </button>
              )}
            </div>
            <select className="select" aria-label="Category" value={draft.categoryId} onChange={set('categoryId')} aria-invalid={!!errors.categoryId}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {addingCat && (
              <div className="row-wrap" style={{ flexWrap: 'nowrap', marginTop: 4 }}>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 0 }}
                  placeholder="e.g. Chicken, Grills, Swallow, Shawarma"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  maxLength={40}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={catSaving || newCatName.trim().length < 2}
                  onClick={async () => {
                    setCatSaving(true);
                    const res = await onCreateCategory(newCatName.trim());
                    setCatSaving(false);
                    if (res?.ok) {
                      const createdId = res.category?.id || res.tenant?.categories?.slice(-1)?.[0]?.id;
                      if (createdId) setDraft((d) => ({ ...d, categoryId: createdId }));
                      setNewCatName('');
                      setAddingCat(false);
                    } else if (res?.error) {
                      setErrors((e) => ({ ...e, categoryId: res.error }));
                    }
                  }}
                >
                  {catSaving ? 'Adding…' : 'Add'}
                </button>
                <button type="button" className="btn btn-light btn-sm" onClick={() => { setAddingCat(false); setNewCatName(''); }}>Cancel</button>
              </div>
            )}
            {fieldError('categoryId')}
          </div>
          <label className="field"><span>Description ({draft.description.length}/300)</span>
            <textarea className="textarea" maxLength={300} value={draft.description} onChange={set('description')} />{fieldError('description')}</label>
          <label className="row" style={{ cursor: 'pointer' }}>
            <span><b>Show under “Popular right now”</b><br /><span className="tiny">Featured dishes appear at the top of your storefront.</span></span>
            <input type="checkbox" checked={draft.isFeatured} onChange={(e) => setDraft((d) => ({ ...d, isFeatured: e.target.checked }))} style={{ width: 22, height: 22 }} />
          </label>

          <div style={{ display: 'grid', gap: 12 }}>
            <div className="row">
              <div>
                <b>Varieties, Proteins &amp; Add-ons</b>
                <div className="tiny">Let customers pick combos that add to the item price (e.g. Base: Jollof ₦1,000 → Beef +₦500 = ₦1,500, Chicken +₦1,500 = ₦2,500).</div>
              </div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setDraft((d) => ({ ...d, modifierGroups: [...d.modifierGroups, { id: '', name: '', required: false, options: [{ name: '', price: '' }] }] }))}>
                <Plus size={14} /> Add group
              </button>
            </div>
            {draft.modifierGroups.map((g, gi) => {
              const basePrice = Number(draft.price) || 0;
              return (
                <div key={gi} className="card card-cream" style={{ boxShadow: 'none', padding: 14, display: 'grid', gap: 10 }}>
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <input className="input" style={{ flex: '1 1 160px', minWidth: 0 }} aria-label="Group name" placeholder="Group name, e.g. Pick a protein" value={g.name} onChange={(e) => updateGroup(gi, { name: e.target.value })} />
                    <label className="row-wrap" style={{ flexWrap: 'nowrap', whiteSpace: 'nowrap', fontSize: '0.8rem' }} title="Checked: customer must pick 1 option. Unchecked: customer can add multiple extras.">
                      <input type="checkbox" checked={g.required} onChange={(e) => updateGroup(gi, { required: e.target.checked })} /> Required{g.required ? ' (pick 1)' : ''}
                    </label>
                    <button type="button" className="icon-btn" aria-label="Remove group" onClick={() => setDraft((d) => ({ ...d, modifierGroups: d.modifierGroups.filter((_, i) => i !== gi) }))}><Trash2 size={16} /></button>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.75rem', color: 'var(--ink-soft)', fontWeight: 600, paddingInline: 2 }}>
                    <span style={{ flex: 1 }}>Option / Variety name</span>
                    <span style={{ width: 122, flex: 'none' }}>Extra price (+₦)</span>
                    <span style={{ width: 32, flex: 'none' }} />
                  </div>
                  {g.options.map((o, oi) => {
                    const extra = Number(o.price) || 0;
                    return (
                      <div key={oi} style={{ display: 'grid', gap: 4 }}>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <input className="input" style={{ flex: 1, minWidth: 0 }} aria-label="Choice name" placeholder="e.g. Beef, Chicken, Plantain" value={o.name} onChange={(e) => updateOption(gi, oi, { name: e.target.value })} />
                          <div style={{ position: 'relative', width: 122, flex: 'none' }}>
                            <span aria-hidden="true" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', fontSize: '0.85rem', fontWeight: 700, color: 'var(--brand-strong)', pointerEvents: 'none' }}>+₦</span>
                            <input
                              className="input"
                              style={{ width: '100%', paddingLeft: 32 }}
                              type="number"
                              min="0"
                              step="1"
                              inputMode="numeric"
                              aria-label="Extra price"
                              placeholder="0"
                              value={o.price}
                              onChange={(e) => updateOption(gi, oi, { price: e.target.value })}
                            />
                          </div>
                          <button type="button" className="icon-btn" aria-label="Remove choice" onClick={() => updateGroup(gi, { options: g.options.filter((_, i) => i !== oi) })}><X size={16} /></button>
                        </div>
                        {linkableItems.length > 0 && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 2 }}>
                            <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>Shared stock:</span>
                            <select
                              className="select"
                              aria-label="Linked inventory item"
                              style={{ height: 32, fontSize: '0.78rem', padding: '0 8px', flex: 1 }}
                              value={o.linkedItemId || ''}
                              onChange={(e) => updateOption(gi, oi, { linkedItemId: e.target.value })}
                            >
                              <option value="">None (not linked to another item)</option>
                              {linkableItems.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}{m.stockQty !== null && m.stockQty !== undefined ? ` (${m.stockQty} left)` : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {basePrice > 0 && extra > 0 && (
                          <div className="tiny" style={{ color: 'var(--brand-strong)', paddingLeft: 4 }}>
                            Customer pays ₦{(basePrice + extra).toLocaleString('en-NG')} (₦{basePrice.toLocaleString('en-NG')} base + ₦{extra.toLocaleString('en-NG')})
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <button type="button" className="btn btn-light btn-sm" style={{ justifySelf: 'start' }} onClick={() => updateGroup(gi, { options: [...g.options, { name: '', price: '' }] })}><Plus size={14} /> Add choice</button>
                </div>
              );
            })}
            {fieldError('modifierGroups')}
          </div>

          {errors.form && <p className="error-text" role="alert">{errors.form}</p>}
        </div>
        <div className="sheet-foot">
          {item && <button type="button" className="btn btn-danger" onClick={remove}><Trash2 size={15} /> Delete</button>}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || saving}>{saving ? 'Saving…' : item ? 'Save changes' : 'Add item'}</button>
        </div>
      </form>
    </Modal>
  );
}
