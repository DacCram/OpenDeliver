import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Boxes,
  Check,
  Copy,
  Inbox,
  KeyRound,
  Plus,
  RefreshCw,
  Sparkles
} from 'lucide-react';
import type {
  InboxMessage,
  ModuleRuntimeView,
  ResourceItem
} from '@opendeliver/shared';
import { api } from '../lib/api';

interface ResourcePoolViewProps {
  modules: ModuleRuntimeView[];
  initialPoolId?: string | null;
  onModulesChanged: () => void;
}

export function ResourcePoolView({
  modules,
  initialPoolId,
  onModulesChanged
}: ResourcePoolViewProps) {
  const poolModules = useMemo(
    () => modules.filter((m) => m.archetype === 'resource-pool'),
    [modules]
  );

  const [selectedPoolId, setSelectedPoolId] = useState<string>(
    initialPoolId ?? poolModules[0]?.id ?? ''
  );
  const [items, setItems] = useState<ResourceItem[]>([]);
  const [claimedItem, setClaimedItem] = useState<ResourceItem | null>(null);
  const [inboxProvider, setInboxProvider] = useState<string>('mock');
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add item form
  const [label, setLabel] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [notes, setNotes] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (initialPoolId) {
      setSelectedPoolId(initialPoolId);
    } else if (!selectedPoolId && poolModules[0]) {
      setSelectedPoolId(poolModules[0].id);
    }
  }, [initialPoolId, poolModules, selectedPoolId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [resItems, inboxRes] = await Promise.all([
        api.getResources(selectedPoolId || undefined),
        api.getInboxMessages()
      ]);
      setItems(resItems.items);
      setInboxProvider(inboxRes.provider);
      setMessages(inboxRes.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load resource pool data.');
    } finally {
      setLoading(false);
    }
  }, [selectedPoolId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard error
    }
  }

  async function handleClaimNext(poolId: string) {
    if (!poolId || claiming) return;
    setClaiming(true);
    setError(null);
    try {
      const res = await api.claimNextResource(poolId);
      setClaimedItem(res.item);
      await loadData();
      onModulesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No available items to claim.');
    } finally {
      setClaiming(false);
    }
  }

  async function handleAddItem(event: FormEvent) {
    event.preventDefault();
    if (!selectedPoolId || !label.trim() || !identifier.trim() || !secretValue.trim() || adding) {
      return;
    }
    setAdding(true);
    setError(null);
    try {
      await api.createResource({
        poolModuleId: selectedPoolId,
        label: label.trim(),
        identifier: identifier.trim(),
        secretValue: secretValue.trim(),
        notes: notes.trim() || null
      });
      setLabel('');
      setIdentifier('');
      setSecretValue('');
      setNotes('');
      await loadData();
      onModulesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add resource item.');
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Resource Pools &amp; Inbox
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Atomically claim stored credentials/passes and inspect incoming OTP verification codes.
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="self-start sm:self-auto inline-flex items-center gap-2 rounded-xl bg-[#111827] border border-slate-800 hover:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Pool Selector Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {poolModules.map((pool) => {
          const isSelected = pool.id === selectedPoolId;
          return (
            <div
              key={pool.id}
              onClick={() => setSelectedPoolId(pool.id)}
              className={`cursor-pointer rounded-2xl border p-5 transition-colors flex flex-col justify-between gap-4 ${
                isSelected
                  ? 'bg-[#111827] border-emerald-500/50'
                  : 'bg-[#111827] border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
                    <Boxes className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-semibold text-sm text-slate-100">{pool.name}</h2>
                    <p className="text-xs text-slate-400">{pool.description}</p>
                  </div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30 tabular-nums">
                  Stock: {pool.stockCount ?? 0}
                </span>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                <span className="text-[11px] font-mono text-slate-500">{pool.id}</span>
                <button
                  type="button"
                  disabled={claiming || (pool.stockCount ?? 0) === 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedPoolId(pool.id);
                    handleClaimNext(pool.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold px-3.5 py-1.5 text-xs transition-colors"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{claiming ? 'Claiming...' : 'Claim next item'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Newly Claimed Credential Card */}
      {claimedItem && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/40 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-emerald-300 font-semibold text-sm">
              <KeyRound className="h-4 w-4" />
              <span>Claimed Resource: {claimedItem.label}</span>
            </div>
            <span className="text-[11px] font-mono text-emerald-400/80">{claimedItem.id}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-400">Identifier</div>
                <div className="text-xs font-mono text-slate-100 truncate">
                  {claimedItem.identifier}
                </div>
              </div>
              <button
                type="button"
                onClick={() => copyText(claimedItem.identifier, 'claimed-id')}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0"
              >
                {copiedKey === 'claimed-id' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-400">Secret Value</div>
                <div className="text-xs font-mono text-emerald-300 truncate">
                  {claimedItem.secretValue}
                </div>
              </div>
              <button
                type="button"
                onClick={() => copyText(claimedItem.secretValue, 'claimed-secret')}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0"
              >
                {copiedKey === 'claimed-secret' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {claimedItem.notes && (
            <p className="text-xs text-slate-300">Notes: {claimedItem.notes}</p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Add Item & Pool Inventory */}
        <div className="space-y-5">
          <form
            onSubmit={handleAddItem}
            className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Plus className="h-4 w-4 text-emerald-400" />
              <span>Add Item to Pool ({selectedPoolId || 'none'})</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Label (e.g. Pass #4)"
                className="rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Identifier / Email / ID"
                className="rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
              <input
                type="text"
                required
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder="Secret / Token / Code"
                className="rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
            </div>

            <button
              type="submit"
              disabled={adding || !selectedPoolId}
              className="rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold px-4 py-2 text-xs transition-colors"
            >
              {adding ? 'Adding...' : 'Add Resource Item'}
            </button>
          </form>

          <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Pool Items ({items.length})
            </h3>
            {items.length === 0 ? (
              <p className="text-xs text-slate-400">No items in this pool.</p>
            ) : (
              <div className="divide-y divide-slate-800 max-h-72 overflow-y-auto">
                {items.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-100 truncate">
                        {item.label}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">
                        {item.identifier}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium border capitalize shrink-0 ${
                        item.status === 'available'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : item.status === 'claimed'
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Live Verification-Code Inbox Viewer */}
        <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Inbox className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Verification-Code Inbox Viewer
              </h3>
            </div>
            <span className="px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-mono text-slate-300">
              provider: {inboxProvider}
            </span>
          </div>

          {messages.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No verification messages received yet.
            </p>
          ) : (
            <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className="rounded-xl bg-[#090d16] border border-slate-800 p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100 truncate">
                        {msg.subject}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        From: {msg.sender} → {msg.recipient}
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">
                      {new Date(msg.receivedAt).toLocaleTimeString()}
                    </span>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">{msg.snippet}</p>

                  {msg.extractedCode && (
                    <div className="flex items-center justify-between pt-1">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-xs font-mono font-semibold text-emerald-300 tabular-nums">
                        OTP: {msg.extractedCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(msg.extractedCode!, `otp-${msg.id}`)}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] text-slate-200"
                      >
                        {copiedKey === `otp-${msg.id}` ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy OTP</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
