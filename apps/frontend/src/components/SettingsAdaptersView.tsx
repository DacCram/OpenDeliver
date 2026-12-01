import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Download,
  Globe,
  HardDrive,
  Mail,
  RotateCcw,
  Save,
  ShieldCheck,
  Smartphone,
  Upload
} from 'lucide-react';
import type {
  AdapterConfigRecord,
  DiagnosticCheckResult,
  DiagnosticsSummaryResponse
} from '@opendeliver/shared';
import { api } from '../lib/api';

interface SettingsAdaptersViewProps {
  onAdaptersChanged: () => void;
}

function getDiagnosticBadgeClass(status: DiagnosticCheckResult['status']) {
  switch (status) {
    case 'ok':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'warn':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'error':
    default:
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  }
}

export function SettingsAdaptersView({ onAdaptersChanged }: SettingsAdaptersViewProps) {
  const [summary, setSummary] = useState<DiagnosticsSummaryResponse | null>(null);
  const [adapters, setAdapters] = useState<AdapterConfigRecord[]>([]);
  const [selectedAdapterId, setSelectedAdapterId] = useState<string>('');
  const [displayName, setDisplayName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [overridesText, setOverridesText] = useState('{}');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const [browserDiag, setBrowserDiag] = useState<DiagnosticCheckResult | null>(null);
  const [imapDiag, setImapDiag] = useState<DiagnosticCheckResult | null>(null);
  const [otpDiag, setOtpDiag] = useState<DiagnosticCheckResult | null>(null);
  const [emailAliasDiag, setEmailAliasDiag] = useState<DiagnosticCheckResult | null>(null);
  const [runningDiag, setRunningDiag] = useState<'browser' | 'imap' | 'otp' | 'email-alias' | null>(null);

  const hydrateForm = useCallback((adapter: AdapterConfigRecord) => {
    setDisplayName(adapter.displayName);
    setBaseUrl(adapter.baseUrl);
    setEnabled(adapter.enabled);
    const hasOverrides = Object.keys(adapter.selectorOverrides).length > 0;
    setOverridesText(
      JSON.stringify(
        hasOverrides ? adapter.selectorOverrides : adapter.effectiveSelectors,
        null,
        2
      )
    );
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sumRes, adaptersRes] = await Promise.all([
        api.getDiagnosticsSummary(),
        api.getAdapters()
      ]);
      setSummary(sumRes);
      setAdapters(adaptersRes.adapters);

      const current =
        adaptersRes.adapters.find((a) => a.adapterId === selectedAdapterId) ??
        adaptersRes.adapters[0];
      if (current) {
        setSelectedAdapterId(current.adapterId);
        hydrateForm(current);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load settings and diagnostics.'
      });
    } finally {
      setLoading(false);
    }
  }, [hydrateForm, selectedAdapterId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function handleSelectAdapter(adapterId: string) {
    setSelectedAdapterId(adapterId);
    setFeedback(null);
    const found = adapters.find((a) => a.adapterId === adapterId);
    if (found) {
      hydrateForm(found);
    }
  }

  async function handleSaveAdapter() {
    if (!selectedAdapterId || saving) return;
    setFeedback(null);

    let parsedOverrides: Record<string, unknown>;
    try {
      const raw = JSON.parse(overridesText) as unknown;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        setFeedback({ type: 'error', text: 'Selector overrides JSON must be an object.' });
        return;
      }
      parsedOverrides = raw as Record<string, unknown>;
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Invalid JSON syntax: ${err instanceof Error ? err.message : 'Parse error'}`
      });
      return;
    }

    setSaving(true);
    try {
      const res = await api.updateAdapter(selectedAdapterId, {
        displayName,
        baseUrl,
        enabled,
        selectorOverrides: parsedOverrides
      });
      setAdapters((prev) =>
        prev.map((a) => (a.adapterId === res.adapter.adapterId ? res.adapter : a))
      );
      hydrateForm(res.adapter);
      onAdaptersChanged();
      setFeedback({
        type: 'ok',
        text: `Saved runtime overrides for ${res.adapter.displayName}.`
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save adapter overrides.'
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleResetAdapter() {
    if (!selectedAdapterId || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api.resetAdapter(selectedAdapterId);
      setAdapters((prev) =>
        prev.map((a) => (a.adapterId === res.adapter.adapterId ? res.adapter : a))
      );
      hydrateForm(res.adapter);
      onAdaptersChanged();
      setFeedback({
        type: 'ok',
        text: `Reset ${res.adapter.displayName} to disk defaults.`
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reset adapter.'
      });
    } finally {
      setSaving(false);
    }
  }

  function handleExportJson() {
    if (!selectedAdapterId) return;
    const blob = new Blob([overridesText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${selectedAdapterId}.selectors.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function handleImportJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setOverridesText(reader.result);
        setFeedback({ type: 'ok', text: `Loaded ${file.name}. Click Save Overrides to apply.` });
      }
    };
    reader.readAsText(file);
    event.target.value = '';
  }

  async function runCheck(kind: 'browser' | 'imap' | 'otp' | 'email-alias') {
    setRunningDiag(kind);
    try {
      if (kind === 'browser') {
        const res = await api.runBrowserDiagnostic();
        setBrowserDiag(res.result);
      } else if (kind === 'imap') {
        const res = await api.runImapDiagnostic();
        setImapDiag(res.result);
      } else if (kind === 'email-alias') {
        const res = await api.runEmailAliasDiagnostic();
        setEmailAliasDiag(res.result);
      } else {
        const res = await api.runOtpDiagnostic();
        setOtpDiag(res.result);
      }
    } finally {
      setRunningDiag(null);
    }
  }

  const selectedAdapter = adapters.find((a) => a.adapterId === selectedAdapterId) ?? null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-100">Settings & Diagnostics</h1>
        <p className="text-xs text-slate-400 mt-1">
          Verify runtime providers in 1 click and manage DB-backed adapter URLs and JSON selector
          overrides without restarting the server.
        </p>
      </div>

      {/* System & Provider Diagnostics */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              System & Provider Diagnostics
            </h2>
          </div>
          {summary && (
            <span className="text-[11px] font-mono text-slate-400">
              DATA_DIR: {summary.dataDir} ({summary.dataDirWritable ? 'writable' : 'read-only'})
            </span>
          )}
        </div>

        {summary && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3 space-y-1">
              <div className="text-slate-400 flex items-center gap-1.5">
                <HardDrive className="h-3.5 w-3.5 text-sky-400" />
                <span>Storage & DB</span>
              </div>
              <div className="font-mono text-slate-100 uppercase">{summary.dbDialect}</div>
              <div className="text-[11px] text-slate-500 truncate">{summary.storageStateDir}</div>
            </div>

            <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3 space-y-1">
              <div className="text-slate-400 flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-emerald-400" />
                <span>Proxy Template / URL</span>
              </div>
              <div className="font-mono text-slate-100 truncate">
                {summary.providers.proxyConfigured
                  ? summary.providers.proxyMasked
                  : 'Direct (no proxy)'}
              </div>
              <div className="text-[11px] text-slate-500">
                Active Contexts: {summary.activeBrowserContexts} · Bandwidth saver:{' '}
                {summary.providers.proxySaveBandwidthEnabled ? 'on' : 'off'} (
                {summary.providers.bandwidthBlockedRequests} blocked)
              </div>
            </div>

            <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3 space-y-1">
              <div className="text-slate-400 flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-amber-400" />
                <span>IMAP Inbox</span>
              </div>
              <div className="font-mono text-slate-100 truncate">
                {summary.providers.imapConfigured
                  ? summary.providers.imapHostMasked
                  : 'Not configured'}
              </div>
              <div className="text-[11px] text-slate-500">
                Active provider: {summary.providers.inboxProvider} · Alias:{' '}
                {summary.providers.emailAliasProvider}
                {summary.providers.emailAliasConfigured ? '' : ' (not configured)'}
              </div>
            </div>

            <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3 space-y-1">
              <div className="text-slate-400 flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-purple-400" />
                <span>REST OTP Provider</span>
              </div>
              <div className="font-mono text-slate-100 truncate">
                {summary.providers.restOtpConfigured
                  ? summary.providers.restOtpBaseUrlMasked
                  : 'Not configured'}
              </div>
              <div className="text-[11px] text-slate-500">
                Webhook: {summary.providers.webhookConfigured ? 'Configured' : 'Unset'}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {[
            {
              key: 'browser' as const,
              label: 'Test Browser & Proxy',
              result: browserDiag
            },
            {
              key: 'imap' as const,
              label: 'Test IMAP Inbox',
              result: imapDiag
            },
            {
              key: 'email-alias' as const,
              label: 'Test Email Alias',
              result: emailAliasDiag
            },
            {
              key: 'otp' as const,
              label: 'Test REST OTP',
              result: otpDiag
            }
          ].map((check) => (
            <div
              key={check.key}
              className="rounded-xl bg-[#090d16] border border-slate-800 p-3.5 space-y-2.5"
            >
              <button
                type="button"
                onClick={() => void runCheck(check.key)}
                disabled={runningDiag !== null}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-50 px-3 py-2 text-xs font-medium text-slate-100 transition-colors"
              >
                {runningDiag === check.key ? 'Running check...' : check.label}
              </button>

              {check.result && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border uppercase ${getDiagnosticBadgeClass(
                        check.result.status
                      )}`}
                    >
                      {check.result.status}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {check.result.latencyMs}ms
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{check.result.summary}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* DB-Backed Adapter & Selector Override Editor */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Adapters & Selector Override Editor
            </h2>
          </div>

          <div className="flex flex-wrap gap-2">
            {adapters.map((adapter) => (
              <button
                key={adapter.adapterId}
                type="button"
                onClick={() => handleSelectAdapter(adapter.adapterId)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                  adapter.adapterId === selectedAdapterId
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-[#090d16] text-slate-400 border-slate-800 hover:text-slate-100'
                }`}
              >
                {adapter.displayName}
                {adapter.hasCustomOverride ? ' *' : ''}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="text-xs text-slate-400 py-6 text-center">Loading adapter configs...</div>
        ) : selectedAdapter ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Display Name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-400 mb-1">Target Base URL</label>
                <input
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="w-full rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-xs font-mono text-sky-300 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-emerald-500"
              />
              <span>Adapter Enabled</span>
            </label>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] text-slate-400">
                  Selector Map / Overrides (JSON)
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white"
                  >
                    <Download className="h-3 w-3" />
                    <span>Export JSON</span>
                  </button>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white cursor-pointer">
                    <Upload className="h-3 w-3" />
                    <span>Import JSON</span>
                    <input
                      type="file"
                      accept="application/json,.json"
                      onChange={handleImportJson}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
              <textarea
                rows={12}
                value={overridesText}
                onChange={(e) => setOverridesText(e.target.value)}
                spellCheck={false}
                className="w-full rounded-xl bg-[#090d16] border border-slate-800 p-3 font-mono text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {feedback && (
              <div
                className={`rounded-xl px-4 py-2.5 text-xs border flex items-center gap-2 ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                {feedback.type === 'ok' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => void handleSaveAdapter()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold px-4 py-2 text-xs transition-colors"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save Overrides'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleResetAdapter()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset to Defaults</span>
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
