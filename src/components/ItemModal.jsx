import { useMemo, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import Modal from './Modal';
import { formatNaira, lineUnitPrice } from '../utils/pricing';

// Required groups are single-choice (first option preselected); optional groups are multi-choice.
export default function ItemModal({ item, onClose, onAdd }) {
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [selected, setSelected] = useState(() =>
    Object.fromEntries(
      item.modifierGroups.map((g) => {
        if (!g.required) return [g.id, []];
        const firstAvail = g.options.find((o) => !o.soldOut) || g.options[0];
        return [g.id, firstAvail ? [firstAvail] : []];
      }),
    ),
  );

  const unit = useMemo(() => lineUnitPrice(item, selected), [item, selected]);
  const selectedOptions = useMemo(() => Object.values(selected).flat(), [selected]);
  const maxQty = useMemo(() => {
    const caps = [50];
    if (item.stockQty !== null && item.stockQty !== undefined) caps.push(Math.max(1, item.stockQty));
    for (const o of selectedOptions) {
      if (o?.stockQty !== null && o?.stockQty !== undefined) caps.push(Math.max(1, o.stockQty));
    }
    return Math.min(...caps);
  }, [item.stockQty, selectedOptions]);
  const effectiveQty = Math.min(qty, maxQty);
  const hasSoldOutSelection = selectedOptions.some((o) => o?.soldOut);

  const toggle = (group, option) => {
    if (option.soldOut) return;
    setSelected((prev) => {
      if (group.required) return { ...prev, [group.id]: [option] };
      const has = prev[group.id].some((o) => o.name === option.name);
      return { ...prev, [group.id]: has ? prev[group.id].filter((o) => o.name !== option.name) : [...prev[group.id], option] };
    });
  };

  return (
    <Modal label={item.name} onClose={onClose}>
      <button className="icon-btn close-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
      <img className="sheet-photo" src={item.image} alt="" />
      <div className="sheet-body">
        <div>
          <h2>{item.name}</h2>
          <p className="muted" style={{ marginTop: 6, fontSize: '0.9rem' }}>{item.description}</p>
          <div className="row-wrap" style={{ marginTop: 10 }}>
            <span className="chip chip-ok">Base price: {formatNaira(item.price)}</span>
            <span className="chip">{item.prepTime}</span>
            {item.stockQty !== null && item.stockQty !== undefined && item.stockQty <= 5 && (
              <span className="chip chip-warn">Only {item.stockQty} left</span>
            )}
            {item.tags.map((t) => <span key={t} className="chip chip-brand">{t}</span>)}
          </div>
          {unit > item.price && (
            <p className="tiny" style={{ marginTop: 8, color: 'var(--brand-strong)', fontWeight: 600 }}>
              Base {formatNaira(item.price)} + extras {formatNaira(unit - item.price)} = {formatNaira(unit)} each
            </p>
          )}
        </div>

        {item.modifierGroups.map((g) => (
          <fieldset key={g.id} className="opt-group">
            <legend>
              {g.name}
              <span className={`chip ${g.required ? 'chip-dark' : ''}`}>{g.required ? 'Required' : 'Optional'}</span>
            </legend>
            {g.options.map((o) => {
              const on = selected[g.id].some((s) => s.name === o.name);
              const soldOut = Boolean(o.soldOut);
              const lowStock = !soldOut && o.stockQty !== null && o.stockQty !== undefined && o.stockQty <= 5;
              return (
                <button
                  key={o.name}
                  type="button"
                  className={`opt${on ? ' on' : ''}`}
                  aria-pressed={on}
                  disabled={soldOut}
                  style={soldOut ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                  onClick={() => toggle(g, o)}
                >
                  <span>
                    {o.name}
                    {soldOut && <small style={{ marginLeft: 6, color: '#b91c1c', fontWeight: 700 }}>Sold out</small>}
                    {lowStock && <small style={{ marginLeft: 6, color: '#c2410c', fontWeight: 600 }}>Only {o.stockQty} left</small>}
                  </span>
                  {o.price > 0 && <span className="muted">+{formatNaira(o.price)}</span>}
                </button>
              );
            })}
          </fieldset>
        ))}

        <label className="field">
          <span>Note for the kitchen (optional)</span>
          <textarea className="textarea" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Allergies, spice level, packaging…" />
        </label>
      </div>

      <div className="sheet-foot">
        <div className="qty" style={{ gap: 12 }}>
          <button onClick={() => setQty((q) => Math.max(1, Math.min(q, maxQty) - 1))} aria-label="Decrease quantity"><Minus size={14} /></button>
          <span aria-live="polite">{effectiveQty}</span>
          <button onClick={() => setQty((q) => Math.min(maxQty, q + 1))} disabled={effectiveQty >= maxQty} aria-label="Increase quantity"><Plus size={14} /></button>
        </div>
        <button
          className="btn btn-primary"
          style={{ flex: 1 }}
          disabled={hasSoldOutSelection}
          onClick={() => onAdd({ item, qty: effectiveQty, note: note.trim(), modifiers: selectedOptions, unitPrice: unit })}
        >
          {hasSoldOutSelection ? 'Selected option sold out' : `Add to order · ${formatNaira(unit * effectiveQty)}`}
        </button>
      </div>
    </Modal>
  );
}
