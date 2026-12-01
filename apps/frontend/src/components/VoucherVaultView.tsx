import { useMemo, useState, type FormEvent } from 'react';
import { Edit2, Plus, Ticket, Trash2, X } from 'lucide-react';
import {
  formatCurrency,
  type CreateVoucherInput,
  type VoucherDiscountType,
  type VoucherRecord
} from '@opendeliver/shared';
import { api } from '../lib/api';

interface VoucherVaultViewProps {
  vouchers: VoucherRecord[];
  currency: string;
  onVouchersChanged: () => Promise<void>;
}

interface VoucherFormState {
  code: string;
  label: string;
  merchantTag: string;
  discountType: VoucherDiscountType;
  discountValue: string;
  minOrderPounds: string;
  maxDiscountPounds: string;
  expiryNote: string;
  isActive: boolean;
}

const EMPTY_FORM: VoucherFormState = {
  code: '',
  label: '',
  merchantTag: 'delivery-alpha',
  discountType: 'percentage',
  discountValue: '20',
  minOrderPounds: '15.00',
  maxDiscountPounds: '',
  expiryNote: '',
  isActive: true
};

export function VoucherVaultView({
  vouchers,
  currency,
  onVouchersChanged
}: VoucherVaultViewProps) {
  const [merchantFilter, setMerchantFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<VoucherFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const merchantTags = useMemo(() => {
    const tags = new Set(vouchers.map((v) => v.merchantTag));
    return ['all', ...Array.from(tags).sort()];
  }, [vouchers]);

  const filteredVouchers = useMemo(() => {
    if (merchantFilter === 'all') return vouchers;
    return vouchers.filter((v) => v.merchantTag === merchantFilter);
  }, [vouchers, merchantFilter]);

  function openCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError(null);
    setModalOpen(true);
  }

  function openEdit(v: VoucherRecord) {
    setEditingId(v.id);
    setForm({
      code: v.code,
      label: v.label,
      merchantTag: v.merchantTag,
      discountType: v.discountType,
      discountValue:
        v.discountType === 'percentage'
          ? String(v.discountValue)
          : (v.discountValue / 100).toFixed(2),
      minOrderPounds: (v.minOrderCents / 100).toFixed(2),
      maxDiscountPounds:
        v.maxDiscountCents !== null ? (v.maxDiscountCents / 100).toFixed(2) : '',
      expiryNote: v.expiryNote ?? '',
      isActive: v.isActive
    });
    setError(null);
    setModalOpen(true);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;

    const rawDiscount = Number(form.discountValue);
    const discountValue =
      form.discountType === 'percentage'
        ? Math.round(rawDiscount)
        : Math.round(rawDiscount * 100);
    const minOrderCents = Math.max(0, Math.round(Number(form.minOrderPounds || '0') * 100));
    const maxDiscountCents = form.maxDiscountPounds.trim()
      ? Math.max(1, Math.round(Number(form.maxDiscountPounds) * 100))
      : null;

    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      setError('Discount value must be greater than zero.');
      return;
    }

    const payload: CreateVoucherInput = {
      code: form.code.trim(),
      label: form.label.trim(),
      merchantTag: form.merchantTag.trim(),
      discountType: form.discountType,
      discountValue,
      minOrderCents,
      maxDiscountCents,
      expiryNote: form.expiryNote.trim() || null,
      isActive: form.isActive
    };

    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await api.updateVoucher(editingId, payload);
      } else {
        await api.createVoucher(payload);
      }
      await onVouchersChanged();
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save voucher.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(v: VoucherRecord) {
    try {
      await api.updateVoucher(v.id, { isActive: !v.isActive });
      await onVouchersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update voucher.');
    }
  }

  async function handleDelete(id: string) {
    try {
      await api.deleteVoucher(id);
      await onVouchersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete voucher.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">Voucher Vault</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Manage personal promo codes with minimum spend rules and merchant tags.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="self-start sm:self-auto inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold px-4 py-2 text-xs transition-colors"
        >
          <Plus className="h-4 w-4" />
          <span>New Voucher</span>
        </button>
      </div>

      {/* Merchant Tag Filter */}
      <div className="flex flex-wrap gap-2">
        {merchantTags.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => setMerchantFilter(tag)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
              merchantFilter === tag
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-[#111827] text-slate-400 border-slate-800 hover:text-slate-200'
            }`}
          >
            {tag === 'all' ? 'All Merchants' : tag}
          </button>
        ))}
      </div>

      {error && !modalOpen && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Vouchers Grid */}
      {filteredVouchers.length === 0 ? (
        <div className="rounded-2xl bg-[#111827] border border-slate-800 p-10 text-center text-sm text-slate-400">
          No vouchers found in this view.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredVouchers.map((v) => (
            <div
              key={v.id}
              className="rounded-2xl bg-[#111827] border border-slate-800 p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Ticket className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span className="font-mono text-sm font-bold text-emerald-300">{v.code}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleActive(v)}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      v.isActive
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {v.isActive ? 'Active' : 'Inactive'}
                  </button>
                </div>

                <div>
                  <div className="text-sm font-medium text-slate-100">{v.label}</div>
                  <div className="text-xs text-slate-400 mt-0.5 font-mono">{v.merchantTag}</div>
                </div>

                <div className="flex flex-wrap gap-2 text-[11px] tabular-nums">
                  <span className="px-2 py-0.5 rounded-lg bg-sky-500/10 text-sky-300 border border-sky-500/20">
                    {v.discountType === 'percentage'
                      ? `${v.discountValue}% OFF`
                      : `${formatCurrency(v.discountValue, currency)} OFF`}
                  </span>
                  {v.minOrderCents > 0 && (
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700">
                      Min {formatCurrency(v.minOrderCents, currency)}
                    </span>
                  )}
                  {v.maxDiscountCents !== null && (
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700">
                      Cap {formatCurrency(v.maxDiscountCents, currency)}
                    </span>
                  )}
                </div>

                {v.expiryNote && (
                  <p className="text-xs text-slate-400 italic">{v.expiryNote}</p>
                )}
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => openEdit(v)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200"
                >
                  <Edit2 className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(v.id)}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-1.5 text-xs text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#111827] border border-slate-800 shadow-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-100">
                {editingId ? 'Edit Voucher' : 'Create Voucher'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Code</label>
                  <input
                    type="text"
                    required
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    placeholder="SAVE20"
                    className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Merchant Tag</label>
                  <input
                    type="text"
                    required
                    value={form.merchantTag}
                    onChange={(e) => setForm({ ...form, merchantTag: e.target.value })}
                    placeholder="delivery-alpha"
                    className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Label</label>
                <input
                  type="text"
                  required
                  value={form.label}
                  onChange={(e) => setForm({ ...form, label: e.target.value })}
                  placeholder="20% off weekend orders"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Discount Type</label>
                  <select
                    value={form.discountType}
                    onChange={(e) =>
                      setForm({ ...form, discountType: e.target.value as VoucherDiscountType })
                    }
                    className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed Amount ({currency})</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    {form.discountType === 'percentage' ? 'Percentage (%)' : `Amount (${currency})`}
                  </label>
                  <input
                    type="number"
                    step={form.discountType === 'percentage' ? '1' : '0.01'}
                    min="0.01"
                    required
                    value={form.discountValue}
                    onChange={(e) => setForm({ ...form, discountValue: e.target.value })}
                    className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs tabular-nums text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Min Spend ({currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.minOrderPounds}
                    onChange={(e) => setForm({ ...form, minOrderPounds: e.target.value })}
                    className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs tabular-nums text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Max Discount Cap ({currency}, optional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.maxDiscountPounds}
                    onChange={(e) => setForm({ ...form, maxDiscountPounds: e.target.value })}
                    placeholder="No cap"
                    className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs tabular-nums text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Expiry Note (optional)</label>
                <input
                  type="text"
                  value={form.expiryNote}
                  onChange={(e) => setForm({ ...form, expiryNote: e.target.value })}
                  placeholder="Valid until Sunday"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 pt-1">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  className="rounded border-slate-700 bg-[#090d16] text-emerald-500"
                />
                <span>Active and available for checkout</span>
              </label>

              {error && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 px-4 py-2 text-xs text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-950"
                >
                  {saving ? 'Saving...' : 'Save Voucher'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
