import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Boxes,
  ChevronDown,
  ChevronUp,
  Clock,
  Play,
  RefreshCw,
  Search,
  ShoppingBag,
  X,
  Zap
} from 'lucide-react';
import type {
  ModuleArchetype,
  ModuleRuntimeView,
  StartOrderRunRequest
} from '@opendeliver/shared';
import { formatCountdown } from '../lib/api';

interface ModuleDashboardProps {
  modules: ModuleRuntimeView[];
  defaultAddress: string;
  loading: boolean;
  onRefresh: () => void;
  onStartOrderRun: (payload: StartOrderRunRequest) => Promise<void>;
  onOpenResourcePool: (moduleId: string) => void;
  onOpenCodeWorkflow: (moduleId: string) => void;
}

type FilterOption = 'all' | ModuleArchetype;

const ARCHETYPE_FILTERS: Array<{ id: FilterOption; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'order-workflow', label: 'Order Workflows' },
  { id: 'resource-pool', label: 'Resource Pools' },
  { id: 'code-workflow', label: 'Code Workflows' }
];

function getStatusBadge(status: ModuleRuntimeView['status']) {
  switch (status) {
    case 'ready':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'cooling_down':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'out_of_stock':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    case 'unavailable':
      return 'bg-slate-700/40 text-slate-400 border-slate-700';
  }
}

function getArchetypeIcon(archetype: ModuleArchetype) {
  switch (archetype) {
    case 'order-workflow':
      return ShoppingBag;
    case 'resource-pool':
      return Boxes;
    case 'code-workflow':
      return Zap;
  }
}

export function ModuleDashboard({
  modules,
  defaultAddress,
  loading,
  onRefresh,
  onStartOrderRun,
  onOpenResourcePool,
  onOpenCodeWorkflow
}: ModuleDashboardProps) {
  const [filter, setFilter] = useState<FilterOption>('all');
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Launch modal state for order-workflow
  const [launchingModule, setLaunchingModule] = useState<ModuleRuntimeView | null>(null);
  const [deliveryAddress, setDeliveryAddress] = useState(defaultAddress);
  const [restaurantId, setRestaurantId] = useState('');
  const [cleanupMinutes, setCleanupMinutes] = useState('');
  const [startingRun, setStartingRun] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setDeliveryAddress(defaultAddress);
  }, [defaultAddress]);

  const hiddenCount = useMemo(
    () => modules.filter((m) => m.status !== 'ready').length,
    [modules]
  );

  const filteredModules = useMemo(() => {
    const query = search.trim().toLowerCase();
    return modules.filter((mod) => {
      if (filter !== 'all' && mod.archetype !== filter) return false;
      if (!showAll && mod.status !== 'ready') return false;
      if (!query) return true;
      return (
        mod.name.toLowerCase().includes(query) ||
        mod.description.toLowerCase().includes(query) ||
        mod.merchantTag.toLowerCase().includes(query) ||
        mod.id.toLowerCase().includes(query)
      );
    });
  }, [modules, filter, showAll, search]);

  function openLaunchModal(mod: ModuleRuntimeView) {
    setLaunchingModule(mod);
    setDeliveryAddress(defaultAddress);
    setRestaurantId('');
    setCleanupMinutes('');
    setLaunchError(null);
  }

  async function handleLaunchSubmit(event: FormEvent) {
    event.preventDefault();
    if (!launchingModule || startingRun) return;

    setStartingRun(true);
    setLaunchError(null);

    try {
      const parsedCleanup = cleanupMinutes.trim() ? Number(cleanupMinutes.trim()) : undefined;
      await onStartOrderRun({
        adapterId: launchingModule.id,
        deliveryAddress: deliveryAddress.trim() || undefined,
        restaurantId: restaurantId.trim() || undefined,
        scheduleCleanupMinutes:
          parsedCleanup && Number.isFinite(parsedCleanup) ? parsedCleanup : undefined
      });
      setLaunchingModule(null);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Failed to start workflow run.');
    } finally {
      setStartingRun(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">Module Dashboard</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Launch order workflows, inspect resource pools, or generate promo codes.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="self-start sm:self-auto inline-flex items-center gap-2 rounded-xl bg-[#111827] border border-slate-800 hover:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {ARCHETYPE_FILTERS.map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-[#111827] text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search modules..."
              className="w-full sm:w-64 rounded-xl bg-[#111827] border border-slate-800 pl-9 pr-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="inline-flex items-center justify-between gap-2 rounded-xl bg-[#111827] border border-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:text-slate-100"
          >
            <span>
              Show all modules {hiddenCount > 0 && !showAll ? `(+${hiddenCount} hidden)` : ''}
            </span>
            {showAll ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Module Cards */}
      {filteredModules.length === 0 ? (
        <div className="rounded-2xl bg-[#111827] border border-slate-800 p-10 text-center">
          <p className="text-sm text-slate-400">
            No modules match your current filters.
            {!showAll && hiddenCount > 0 && ' Try enabling "Show all modules".'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredModules.map((mod) => {
            const Icon = getArchetypeIcon(mod.archetype);
            const isCoolingDown = mod.status === 'cooling_down' && mod.cooldownUntil;
            const readyIn = isCoolingDown ? formatCountdown(mod.cooldownUntil, nowMs) : null;

            return (
              <div
                key={mod.id}
                className="rounded-2xl bg-[#111827] border border-slate-800 p-5 flex flex-col justify-between gap-4 hover:border-slate-700 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-sky-400 shrink-0">
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="font-semibold text-slate-100 text-sm">{mod.name}</h2>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[11px] font-mono text-slate-400">{mod.merchantTag}</span>
                          <span className="text-slate-600">•</span>
                          <span className="text-[11px] text-slate-400">{mod.archetype}</span>
                        </div>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium border capitalize shrink-0 ${getStatusBadge(
                        mod.status
                      )}`}
                    >
                      {mod.status.replace('_', ' ')}
                    </span>
                  </div>

                  <p className="text-xs text-slate-400 leading-relaxed">{mod.description}</p>

                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {mod.stockCount !== null && (
                      <span className="px-2 py-0.5 rounded-lg bg-sky-500/10 text-sky-300 border border-sky-500/20 tabular-nums">
                        Stock: {mod.stockCount}
                      </span>
                    )}
                    {mod.supportsCustomVouchers && (
                      <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700">
                        Custom Vouchers
                      </span>
                    )}
                    {mod.supportsInboxViewer && (
                      <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700">
                        Inbox OTP
                      </span>
                    )}
                  </div>

                  {isCoolingDown && readyIn && (
                    <div className="flex items-center gap-1.5 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-1.5 tabular-nums">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>Ready in {readyIn}</span>
                    </div>
                  )}

                  {mod.unavailableReason && mod.status !== 'ready' && (
                    <p className="text-xs text-slate-400 italic">{mod.unavailableReason}</p>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-800/80">
                  {mod.archetype === 'order-workflow' && (
                    <button
                      type="button"
                      disabled={mod.status !== 'ready'}
                      onClick={() => openLaunchModal(mod)}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-slate-950 font-semibold py-2 text-xs transition-colors"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Launch Order Workflow</span>
                    </button>
                  )}
                  {mod.archetype === 'resource-pool' && (
                    <button
                      type="button"
                      onClick={() => onOpenResourcePool(mod.id)}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 font-semibold py-2 text-xs transition-colors"
                    >
                      <Boxes className="h-3.5 w-3.5" />
                      <span>Open Resource Pool</span>
                    </button>
                  )}
                  {mod.archetype === 'code-workflow' && (
                    <button
                      type="button"
                      disabled={mod.status !== 'ready'}
                      onClick={() => onOpenCodeWorkflow(mod.id)}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 text-amber-300 border border-amber-500/30 font-semibold py-2 text-xs transition-colors"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      <span>Open Code Generator</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Launch Order Workflow Modal */}
      {launchingModule && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#111827] border border-slate-800 shadow-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-100">Launch {launchingModule.name}</h3>
                <p className="text-xs text-slate-400">Configure delivery &amp; cleanup options</p>
              </div>
              <button
                type="button"
                onClick={() => setLaunchingModule(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleLaunchSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Delivery Address
                </label>
                <input
                  type="text"
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="10 Example Street, London"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Restaurant ID <span className="text-slate-500">(optional)</span>
                </label>
                <input
                  type="text"
                  value={restaurantId}
                  onChange={(e) => setRestaurantId(e.target.value)}
                  placeholder="Leave blank for default restaurant"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Scheduled Cleanup Countdown (minutes) <span className="text-slate-500">(optional, 1–240)</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={cleanupMinutes}
                  onChange={(e) => setCleanupMinutes(e.target.value)}
                  placeholder="e.g. 45"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-sm text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>

              {launchError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
                  {launchError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setLaunchingModule(null)}
                  className="rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={startingRun}
                  className="rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-950"
                >
                  {startingRun ? 'Starting...' : 'Start Run'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
