import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Edit3,
  MapPin,
  RefreshCw,
  Store,
  Terminal,
  Ticket,
  Utensils,
  XCircle
} from 'lucide-react';
import {
  calculateItemTotalCents,
  formatCurrency,
  type BasketItem,
  type OrderRunSnapshot,
  type RunLogEvent,
  type VoucherMode,
  type VoucherRecord
} from '@opendeliver/shared';
import { api, formatCountdown } from '../lib/api';
import { BasketEditorModal } from './BasketEditorModal';
import { ApplePayHandoffModal } from './ApplePayHandoffModal';
import { LiveBrowserViewport } from './LiveBrowserViewport';

interface OrderReviewViewProps {
  run: OrderRunSnapshot | null;
  vouchers: VoucherRecord[];
  onRunUpdated: (run: OrderRunSnapshot) => void;
  onGoToModules: () => void;
}

function getStateBadgeClass(state: OrderRunSnapshot['state']) {
  switch (state) {
    case 'review_ready':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'awaiting_apple_pay':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'awaiting_manual_intervention':
      return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    case 'initializing':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'completed':
      return 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40';
    case 'cancelled':
      return 'bg-slate-700/40 text-slate-300 border-slate-600';
    case 'failed':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  }
}

function getLogLevelClass(level: RunLogEvent['level']) {
  switch (level) {
    case 'info':
      return 'text-sky-300';
    case 'warn':
      return 'text-amber-300';
    case 'error':
      return 'text-rose-400';
    case 'success':
      return 'text-emerald-400';
  }
}

export function OrderReviewView({
  run,
  vouchers,
  onRunUpdated,
  onGoToModules
}: OrderReviewViewProps) {
  const [logs, setLogs] = useState<RunLogEvent[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);
  const [basketModalOpen, setBasketModalOpen] = useState(false);
  const [handoffModalOpen, setHandoffModalOpen] = useState(false);
  const [restaurantPickerOpen, setRestaurantPickerOpen] = useState(false);

  const [voucherTab, setVoucherTab] = useState<'pool' | 'custom'>('pool');
  const [selectedPoolCode, setSelectedPoolCode] = useState('');
  const [customVoucherInput, setCustomVoucherInput] = useState('');
  const [selectedVaultId, setSelectedVaultId] = useState('');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'info' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const onRunUpdatedRef = useRef(onRunUpdated);
  onRunUpdatedRef.current = onRunUpdated;
  const currentRunId = run?.runId ?? null;

  // Load initial logs + subscribe to SSE stream for the active run
  useEffect(() => {
    if (!currentRunId) {
      setLogs([]);
      return;
    }

    let cancelled = false;

    api
      .getRunDetail(currentRunId)
      .then((detail) => {
        if (!cancelled) {
          setLogs(detail.logs);
          onRunUpdatedRef.current(detail.run);
        }
      })
      .catch(() => {
        // Ignore transient detail fetch errors; SSE will still stream
      });

    const source = new EventSource(`/api/runs/${encodeURIComponent(currentRunId)}/events`, {
      withCredentials: true
    });

    source.addEventListener('log', (event) => {
      try {
        const entry = JSON.parse((event as MessageEvent<string>).data) as RunLogEvent;
        setLogs((prev) => {
          if (prev.some((item) => item.id === entry.id)) return prev;
          return [...prev, entry];
        });
      } catch {
        // Ignore malformed SSE payload
      }
    });

    source.addEventListener('state', (event) => {
      try {
        const updated = JSON.parse((event as MessageEvent<string>).data) as OrderRunSnapshot;
        onRunUpdatedRef.current(updated);
      } catch {
        // Ignore malformed SSE payload
      }
    });

    return () => {
      cancelled = true;
      source.close();
    };
  }, [currentRunId]);

  const runVoucherMode = run?.voucherMode;
  const runVoucherCode = run?.voucherCode ?? '';
  const runVoucherVaultId = run?.voucherVaultId ?? '';
  const defaultPoolCode = run?.availablePoolVouchers[0]?.code ?? '';

  // Sync voucher UI controls when run changes
  useEffect(() => {
    if (!currentRunId || !runVoucherMode) return;
    if (runVoucherMode === 'custom') {
      setVoucherTab('custom');
      setCustomVoucherInput(runVoucherCode);
      setSelectedVaultId(runVoucherVaultId);
    } else {
      setVoucherTab('pool');
      setSelectedPoolCode(runVoucherCode || defaultPoolCode);
    }
  }, [currentRunId, runVoucherMode, runVoucherCode, runVoucherVaultId, defaultPoolCode]);

  const currentRestaurantMenu = useMemo(() => {
    if (!run) return [];
    const match = run.availableRestaurants.find((r) => r.id === run.restaurantId);
    return match?.menu ?? [];
  }, [run]);

  if (!run) {
    return (
      <div className="rounded-2xl bg-[#111827] border border-slate-800 p-10 text-center space-y-4">
        <h2 className="text-lg font-semibold text-slate-100">No Active Order Run</h2>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Launch an order workflow from the Module Dashboard to inspect the basket, apply vouchers,
          and hand off checkout to Apple Pay.
        </p>
        <button
          type="button"
          onClick={onGoToModules}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold px-4 py-2 text-xs transition-colors"
        >
          Go to Modules
        </button>
      </div>
    );
  }

  const isTerminal =
    run.state === 'completed' || run.state === 'cancelled' || run.state === 'failed';

  async function runAction(name: string, fn: () => Promise<void>) {
    setBusyAction(name);
    setActionFeedback(null);
    try {
      await fn();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Action failed.'
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveBasket(items: BasketItem[]) {
    const res = await api.updateBasket(run!.runId, { items });
    onRunUpdated(res.run);
  }

  async function handleToggleCutlery() {
    await runAction('cutlery', async () => {
      const res = await api.updateCutlery(run!.runId, {
        cutleryRequested: !run!.cutleryRequested
      });
      onRunUpdated(res.run);
    });
  }

  async function handleApplyVoucher(mode: VoucherMode) {
    await runAction('voucher', async () => {
      const payload =
        mode === 'none'
          ? { mode: 'none' as const }
          : mode === 'pool'
          ? { mode: 'pool' as const, voucherCode: selectedPoolCode || undefined }
          : {
              mode: 'custom' as const,
              voucherCode: customVoucherInput.trim() || undefined,
              voucherVaultId: selectedVaultId || undefined
            };
      const res = await api.applyVoucher(run!.runId, payload);
      onRunUpdated(res.run);
    });
  }

  async function handleRecheck() {
    await runAction('recheck', async () => {
      const res = await api.recheckRun(run!.runId);
      onRunUpdated(res.run);
      if (res.drifted) {
        setActionFeedback({
          type: 'warn',
          text: `Total changed by ${formatCurrency(res.deltaCents, res.run.pricing.currency)}. Review updated pricing before Apple Pay.`
        });
      } else {
        setActionFeedback({
          type: 'info',
          text: 'Basket and checkout total verified — no price drift detected.'
        });
      }
    });
  }

  async function handleChangeRestaurant(restaurantId: string) {
    await runAction('restaurant', async () => {
      const res = await api.changeRestaurant(run!.runId, { restaurantId });
      onRunUpdated(res.run);
      setRestaurantPickerOpen(false);
    });
  }

  async function handleContinueToApplePay() {
    if (run!.handoff) {
      setHandoffModalOpen(true);
      return;
    }
    await runAction('handoff', async () => {
      const res = await api.requestApplePayHandoff(run!.runId);
      onRunUpdated(res.run);
      setHandoffModalOpen(true);
    });
  }

  async function handleConfirmPayment() {
    const res = await api.confirmPaymentCompleted(run!.runId);
    onRunUpdated(res.run);
  }

  async function handleRefreshApplePayHandoff() {
    const res = await api.refreshApplePayHandoff(run!.runId);
    onRunUpdated(res.run);
  }

  async function handleCancelSetup() {
    await runAction('cancel', async () => {
      const res = await api.cancelRun(run!.runId);
      onRunUpdated(res.run);
    });
  }

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                {run.adapterName}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border uppercase ${
                  run.mode === 'mock'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {run.mode}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border capitalize ${getStateBadgeClass(
                  run.state
                )}`}
              >
                {run.state.replace(/_/g, ' ')}
              </span>
            </div>
            <h1 className="text-xl font-semibold text-slate-100">{run.restaurantName}</h1>
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <MapPin className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              <span>{run.deliveryAddress}</span>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-[11px] font-mono text-slate-500">Run ID: {run.runId}</div>
            {run.cleanupScheduledFor && (
              <div className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-1 text-xs text-amber-300 tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                <span>Cleanup in {formatCountdown(run.cleanupScheduledFor, nowMs)}</span>
              </div>
            )}
          </div>
        </div>

        {/* Error / Challenge Banner */}
        {run.errorCode && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 flex items-start gap-3 text-sm text-rose-200"
          >
            <AlertOctagon className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-rose-300">{run.errorCode}</div>
              <div className="text-xs text-rose-200/90 mt-0.5">
                {run.errorMessage ?? 'An error occurred during checkout automation.'}
              </div>
            </div>
          </div>
        )}

        {actionFeedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs border flex items-center gap-2 ${
              actionFeedback.type === 'error'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                : actionFeedback.type === 'warn'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{actionFeedback.text}</span>
          </div>
        )}
      </div>

      {/* Restaurant Switcher Drawer */}
      {restaurantPickerOpen && run.availableRestaurants.length > 0 && (
        <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Select Restaurant</h2>
            <button
              type="button"
              onClick={() => setRestaurantPickerOpen(false)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {run.availableRestaurants.map((rest) => {
              const selected = rest.id === run.restaurantId;
              return (
                <button
                  key={rest.id}
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleChangeRestaurant(rest.id)}
                  className={`rounded-xl border p-3.5 text-left transition-colors ${
                    selected
                      ? 'bg-emerald-500/15 border-emerald-500/40'
                      : 'bg-[#090d16] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="font-medium text-sm text-slate-100">{rest.name}</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {rest.cuisine} • {rest.etaMinutes} min
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    Delivery {formatCurrency(rest.deliveryFeeCents, run.pricing.currency)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left 2 cols: Basket + Vouchers */}
        <div className="lg:col-span-2 space-y-5">
          {/* Basket Items */}
          <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                Itemized Basket ({run.basket.length})
              </h2>
              <div className="flex items-center gap-2 text-xs">
                <Utensils className="h-3.5 w-3.5 text-slate-400" />
                <span className={run.cutleryRequested ? 'text-emerald-300' : 'text-slate-400'}>
                  Cutlery: {run.cutleryRequested ? 'Requested' : 'Not requested'}
                </span>
              </div>
            </div>

            <div className="divide-y divide-slate-800">
              {run.basket.map((item, idx) => (
                <div key={`${item.id}-${idx}`} className="py-3 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-slate-100">
                      <span className="text-emerald-400 font-semibold tabular-nums mr-1.5">
                        {item.quantity}×
                      </span>
                      {item.name}
                    </div>
                    {item.modifiers.some((m) => m.selected) && (
                      <div className="flex flex-wrap gap-1.5">
                        {item.modifiers
                          .filter((m) => m.selected)
                          .map((mod) => (
                            <span
                              key={mod.id}
                              className="px-2 py-0.5 rounded-md bg-[#090d16] border border-slate-800 text-[11px] text-slate-300 tabular-nums"
                            >
                              {mod.name}
                              {mod.priceCents > 0
                                ? ` (+${formatCurrency(mod.priceCents, run.pricing.currency)})`
                                : ''}
                            </span>
                          ))}
                      </div>
                    )}
                    {item.notes && <p className="text-xs text-slate-400 italic">{item.notes}</p>}
                  </div>
                  <div className="text-sm font-semibold text-slate-100 tabular-nums shrink-0">
                    {formatCurrency(calculateItemTotalCents(item), run.pricing.currency)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Inline Voucher Selector */}
          <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Ticket className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-slate-100">Voucher &amp; Promos</h2>
              </div>
              {run.voucherMode !== 'none' && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Active: {run.voucherCode ?? run.voucherMode}
                </span>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setVoucherTab('pool')}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                  voucherTab === 'pool'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-[#090d16] text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                Adapter Pool Promos
              </button>
              <button
                type="button"
                onClick={() => setVoucherTab('custom')}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                  voucherTab === 'custom'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-[#090d16] text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                Custom / Voucher Vault
              </button>
            </div>

            {voucherTab === 'pool' ? (
              <div className="space-y-3">
                {run.availablePoolVouchers.length === 0 ? (
                  <p className="text-xs text-slate-400">No pool promos available for this adapter.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {run.availablePoolVouchers.map((promo) => (
                      <button
                        key={promo.id}
                        type="button"
                        onClick={() => setSelectedPoolCode(promo.code)}
                        className={`rounded-xl border p-3 text-left transition-colors ${
                          selectedPoolCode === promo.code
                            ? 'bg-emerald-500/15 border-emerald-500/40'
                            : 'bg-[#090d16] border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="font-mono text-xs font-semibold text-emerald-300">
                          {promo.code}
                        </div>
                        <div className="text-xs text-slate-300 mt-0.5">{promo.label}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Inline Voucher Code
                  </label>
                  <input
                    type="text"
                    value={customVoucherInput}
                    onChange={(e) => {
                      setCustomVoucherInput(e.target.value);
                      setSelectedVaultId('');
                    }}
                    placeholder="e.g. SAVE20"
                    className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Or Pick from Voucher Vault
                  </label>
                  <select
                    value={selectedVaultId}
                    onChange={(e) => {
                      setSelectedVaultId(e.target.value);
                      const found = vouchers.find((v) => v.id === e.target.value);
                      if (found) setCustomVoucherInput(found.code);
                    }}
                    className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  >
                    <option value="">-- Select Vault Voucher --</option>
                    {vouchers
                      .filter((v) => v.isActive)
                      .map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.code} — {v.label}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={isTerminal || busyAction !== null}
                onClick={() => handleApplyVoucher(voucherTab)}
                className="rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold px-3.5 py-1.5 text-xs transition-colors"
              >
                {run.voucherMode === voucherTab ? 'Re-apply' : 'Apply'}
              </button>
              <button
                type="button"
                disabled={isTerminal || busyAction !== null || run.voucherMode === 'none'}
                onClick={() => handleApplyVoucher('none')}
                className="rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 disabled:opacity-40 text-slate-300 px-3.5 py-1.5 text-xs font-medium"
              >
                Clear
              </button>
            </div>
          </div>
        </div>

        {/* Right col: Pricing Breakdown & Actions */}
        <div className="space-y-5">
          <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-100">Pricing Breakdown</h2>
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between text-slate-300">
                <span>Subtotal</span>
                <span className="tabular-nums">
                  {formatCurrency(run.pricing.subtotalCents, run.pricing.currency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Delivery Fee</span>
                <span className="tabular-nums">
                  {formatCurrency(run.pricing.deliveryFeeCents, run.pricing.currency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Service Fee</span>
                <span className="tabular-nums">
                  {formatCurrency(run.pricing.serviceFeeCents, run.pricing.currency)}
                </span>
              </div>
              <div className="flex justify-between text-emerald-400">
                <span>Voucher Discount</span>
                <span className="tabular-nums">
                  -{formatCurrency(run.pricing.voucherDiscountCents, run.pricing.currency)}
                </span>
              </div>
              <div className="pt-3 border-t border-slate-800 flex justify-between text-base font-bold text-slate-100">
                <span>Final Total</span>
                <span className="tabular-nums text-emerald-400">
                  {formatCurrency(run.pricing.totalCents, run.pricing.currency)}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                disabled={isTerminal || busyAction !== null}
                onClick={handleContinueToApplePay}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold py-2.5 px-4 text-sm transition-colors tabular-nums"
              >
                <CreditCard className="h-4 w-4" />
                <span>
                  Continue to Apple Pay — {formatCurrency(run.pricing.totalCents, run.pricing.currency)}
                </span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isTerminal || busyAction !== null}
                  onClick={() => setBasketModalOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 disabled:opacity-40 py-2 px-3 text-xs font-medium text-slate-200"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit basket</span>
                </button>
                <button
                  type="button"
                  disabled={isTerminal || busyAction !== null}
                  onClick={handleToggleCutlery}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 disabled:opacity-40 py-2 px-3 text-xs font-medium text-slate-200"
                >
                  <Utensils className="h-3.5 w-3.5" />
                  <span>Request cutlery</span>
                </button>
              </div>

              <button
                type="button"
                disabled={isTerminal || busyAction !== null}
                onClick={handleRecheck}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 disabled:opacity-40 py-2 px-3 text-xs font-medium text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'recheck' ? 'animate-spin' : ''}`} />
                <span>Recheck basket and total</span>
              </button>

              <button
                type="button"
                disabled={isTerminal || busyAction !== null || run.availableRestaurants.length === 0}
                onClick={() => setRestaurantPickerOpen((prev) => !prev)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 disabled:opacity-40 py-2 px-3 text-xs font-medium text-slate-200"
              >
                <Store className="h-3.5 w-3.5" />
                <span>Change restaurant</span>
              </button>

              <button
                type="button"
                disabled={isTerminal || busyAction !== null}
                onClick={handleCancelSetup}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 py-2 px-3 text-xs font-medium text-rose-300"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>Cancel setup</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Live Browser Viewport (for manual intervention & inspection) */}
      <LiveBrowserViewport run={run} onRunResumed={onRunUpdated} />

      {/* Collapsible Live SSE Execution Log Drawer */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setLogsOpen((prev) => !prev)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-800/40 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <Terminal className="h-4 w-4 text-emerald-400" />
            <span className="text-sm font-semibold text-slate-100">
              Live SSE Execution Log ({logs.length})
            </span>
          </div>
          {logsOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {logsOpen && (
          <div className="border-t border-slate-800 bg-[#090d16] p-4 max-h-72 overflow-y-auto font-mono text-xs space-y-1.5">
            {logs.length === 0 ? (
              <div className="text-slate-500">Waiting for execution log events...</div>
            ) : (
              logs.map((entry) => (
                <div key={entry.id} className="flex items-start gap-2.5 leading-relaxed">
                  <span className="text-slate-500 shrink-0 tabular-nums">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                  <span className={`uppercase font-semibold shrink-0 ${getLogLevelClass(entry.level)}`}>
                    [{entry.step}]
                  </span>
                  <span className="text-slate-200 break-all">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {basketModalOpen && (
        <BasketEditorModal
          initialItems={run.basket}
          menuItems={currentRestaurantMenu}
          currency={run.pricing.currency}
          onClose={() => setBasketModalOpen(false)}
          onSave={handleSaveBasket}
        />
      )}

      {handoffModalOpen && run.handoff && (
        <ApplePayHandoffModal
          handoff={run.handoff}
          onClose={() => setHandoffModalOpen(false)}
          onConfirmPayment={handleConfirmPayment}
          onRefreshCapture={handleRefreshApplePayHandoff}
        />
      )}
    </div>
  );
}
