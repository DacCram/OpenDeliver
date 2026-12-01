import { useState } from 'react';
import { Minus, Plus, Trash2, X } from 'lucide-react';
import {
  calculateItemTotalCents,
  formatCurrency,
  type BasketItem
} from '@opendeliver/shared';

interface BasketEditorModalProps {
  initialItems: BasketItem[];
  menuItems: BasketItem[];
  currency: string;
  onClose: () => void;
  onSave: (items: BasketItem[]) => Promise<void>;
}

export function BasketEditorModal({
  initialItems,
  menuItems,
  currency,
  onClose,
  onSave
}: BasketEditorModalProps) {
  const [items, setItems] = useState<BasketItem[]>(() =>
    initialItems.map((item) => ({
      ...item,
      modifiers: item.modifiers.map((m) => ({ ...m }))
    }))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const previewSubtotalCents = items.reduce((sum, item) => sum + calculateItemTotalCents(item), 0);

  function updateQuantity(index: number, delta: number) {
    setItems((prev) =>
      prev.map((item, idx) =>
        idx === index ? { ...item, quantity: Math.max(1, item.quantity + delta) } : item
      )
    );
  }

  function toggleModifier(itemIndex: number, modId: string) {
    setItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== itemIndex) return item;
        return {
          ...item,
          modifiers: item.modifiers.map((mod) =>
            mod.id === modId ? { ...mod, selected: !mod.selected } : mod
          )
        };
      })
    );
  }

  function removeItem(index: number) {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, idx) => idx !== index));
  }

  function addMenuItem(menuItem: BasketItem) {
    setItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.id === menuItem.id);
      if (existingIdx >= 0) {
        return prev.map((item, idx) =>
          idx === existingIdx ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [
        ...prev,
        {
          ...menuItem,
          quantity: 1,
          modifiers: menuItem.modifiers.map((m) => ({ ...m }))
        }
      ];
    });
  }

  async function handleSave() {
    if (items.length === 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(items);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update basket.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-[#111827] border border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold text-slate-100">Edit Basket</h3>
            <p className="text-xs text-slate-400">
              Adjust quantities, toggle modifiers, or add items from the menu.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Current Basket Items */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Current Basket ({items.length})
            </h4>
            {items.map((item, idx) => (
              <div
                key={`${item.id}-${idx}`}
                className="rounded-xl bg-[#090d16] border border-slate-800 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-sm text-slate-100">{item.name}</div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      Base: {formatCurrency(item.unitPriceCents, currency)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex items-center rounded-lg border border-slate-800 bg-[#111827]">
                      <button
                        type="button"
                        onClick={() => updateQuantity(idx, -1)}
                        disabled={item.quantity <= 1}
                        className="p-1.5 text-slate-300 hover:text-white disabled:opacity-30"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="px-2.5 text-xs font-semibold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQuantity(idx, 1)}
                        className="p-1.5 text-slate-300 hover:text-white"
                        aria-label="Increase quantity"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <span className="text-sm font-semibold text-emerald-300 tabular-nums min-w-[4.5rem] text-right">
                      {formatCurrency(calculateItemTotalCents(item), currency)}
                    </span>

                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      disabled={items.length <= 1}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-30"
                      aria-label="Remove item"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {item.modifiers.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {item.modifiers.map((mod) => (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => toggleModifier(idx, mod.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs border transition-colors tabular-nums ${
                          mod.selected
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                            : 'bg-[#111827] text-slate-400 border-slate-800 hover:text-slate-200'
                        }`}
                      >
                        {mod.name}{' '}
                        {mod.priceCents > 0 ? `+${formatCurrency(mod.priceCents, currency)}` : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Add from Menu */}
          {menuItems.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Add from Menu
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {menuItems.map((menuItem) => (
                  <button
                    key={menuItem.id}
                    type="button"
                    onClick={() => addMenuItem(menuItem)}
                    className="flex items-center justify-between rounded-xl bg-[#090d16] border border-slate-800 hover:border-emerald-500/40 px-3.5 py-2.5 text-left transition-colors"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="text-xs font-medium text-slate-100 truncate">
                        {menuItem.name}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        {formatCurrency(menuItem.unitPriceCents, currency)}
                      </div>
                    </div>
                    <Plus className="h-4 w-4 text-emerald-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-800 bg-[#0b101b] flex items-center justify-between gap-4">
          <div className="text-sm">
            <span className="text-slate-400">Preview Subtotal: </span>
            <span className="font-semibold text-slate-100 tabular-nums">
              {formatCurrency(previewSubtotalCents, currency)}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-800 bg-[#111827] hover:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || items.length === 0}
              className="rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-950"
            >
              {saving ? 'Updating...' : 'Save Basket'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
