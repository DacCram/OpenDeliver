import { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, Check, Copy, RefreshCw, Zap } from 'lucide-react';
import type { GeneratedCodeRecord, ModuleRuntimeView } from '@opendeliver/shared';
import { api } from '../lib/api';

interface CodeWorkflowViewProps {
  modules: ModuleRuntimeView[];
  onVaultUpdated: () => void;
}

export function CodeWorkflowView({ modules, onVaultUpdated }: CodeWorkflowViewProps) {
  const codeModules = useMemo(
    () => modules.filter((m) => m.archetype === 'code-workflow'),
    [modules]
  );

  const [codes, setCodes] = useState<GeneratedCodeRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadCodes() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getGeneratedCodes();
      setCodes(res.codes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load generated codes.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCodes();
  }, []);

  async function handleGenerate(moduleId: string) {
    if (generatingId) return;
    setGeneratingId(moduleId);
    setError(null);
    try {
      const res = await api.generateCode(moduleId);
      setCodes((prev) => [res.code, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate code.');
    } finally {
      setGeneratingId(null);
    }
  }

  async function handleSaveToVault(codeId: string) {
    if (savingId) return;
    setSavingId(codeId);
    setError(null);
    try {
      const res = await api.saveCodeToVault(codeId);
      setCodes((prev) => prev.map((c) => (c.id === codeId ? res.code : c)));
      onVaultUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save code to Voucher Vault.');
    } finally {
      setSavingId(null);
    }
  }

  async function handleCopy(code: string, id: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard error
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">Code Workflows</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Trigger automated promo-code workflows and save single-use codes to your Voucher Vault.
          </p>
        </div>

        <button
          type="button"
          onClick={loadCodes}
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

      {/* Trigger Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {codeModules.map((mod) => (
          <div
            key={mod.id}
            className="rounded-2xl bg-[#111827] border border-slate-800 p-5 flex items-center justify-between gap-4"
          >
            <div>
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-amber-400" />
                <h2 className="font-semibold text-sm text-slate-100">{mod.name}</h2>
              </div>
              <p className="text-xs text-slate-400 mt-1">{mod.description}</p>
            </div>

            <button
              type="button"
              disabled={mod.status !== 'ready' || generatingId === mod.id}
              onClick={() => handleGenerate(mod.id)}
              className="shrink-0 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold px-4 py-2 text-xs transition-colors"
            >
              {generatingId === mod.id ? 'Generating...' : 'Generate Code'}
            </button>
          </div>
        ))}
      </div>

      {/* Generated Codes Table */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800">
          <h3 className="text-sm font-semibold text-slate-100">
            Generated Codes ({codes.length})
          </h3>
        </div>

        {codes.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No codes generated yet. Trigger a workflow above.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {codes.map((record) => (
              <div
                key={record.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-sm font-semibold text-emerald-300">
                      {record.code}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-slate-800 text-[11px] font-mono text-slate-300">
                      {record.merchantTag}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400">
                    {record.discountSummary} • {new Date(record.createdAt).toLocaleString()}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(record.code, record.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200"
                  >
                    {copiedId === record.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>

                  {record.savedToVaultId ? (
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-3 py-1.5 text-xs text-emerald-300">
                      <Check className="h-3.5 w-3.5" />
                      <span>Saved to Vault</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={savingId === record.id}
                      onClick={() => handleSaveToVault(record.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 px-3 py-1.5 text-xs font-medium text-emerald-300"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>{savingId === record.id ? 'Saving...' : 'Save to Voucher Vault'}</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
