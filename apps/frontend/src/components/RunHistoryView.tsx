import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellOff,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Play,
  RefreshCw
} from 'lucide-react';
import {
  formatCurrency,
  type OrderRunSnapshot,
  type RunLogEvent,
  type ScheduledJobRecord
} from '@opendeliver/shared';
import { api, formatCountdown } from '../lib/api';

interface RunHistoryViewProps {
  runs: OrderRunSnapshot[];
  jobs: ScheduledJobRecord[];
  onRefresh: () => Promise<void>;
  onSelectRun: (run: OrderRunSnapshot) => void;
}

export function RunHistoryView({
  runs,
  jobs,
  onRefresh,
  onSelectRun
}: RunHistoryViewProps) {
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [runLogsMap, setRunLogsMap] = useState<Record<string, RunLogEvent[]>>({});
  const [loadingLogsFor, setLoadingLogsFor] = useState<string | null>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function handleToggleExpand(runId: string) {
    if (expandedRunId === runId) {
      setExpandedRunId(null);
      return;
    }
    setExpandedRunId(runId);
    if (!runLogsMap[runId]) {
      setLoadingLogsFor(runId);
      try {
        const detail = await api.getRunDetail(runId);
        setRunLogsMap((prev) => ({ ...prev, [runId]: detail.logs }));
      } catch {
        // Ignore log fetch error
      } finally {
        setLoadingLogsFor(null);
      }
    }
  }

  async function handleTriggerJob(jobId: string) {
    setBusyJobId(jobId);
    setError(null);
    try {
      await api.triggerJobNow(jobId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to trigger job.');
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleDismissAlert(jobId: string) {
    setBusyJobId(jobId);
    setError(null);
    try {
      await api.dismissJobAlert(jobId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to dismiss alert.');
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleRefreshAll() {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Runs &amp; Scheduled Jobs
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Inspect past order runs, step timings, execution logs, and background cleanup jobs.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefreshAll}
          disabled={refreshing}
          className="self-start sm:self-auto inline-flex items-center gap-2 rounded-xl bg-[#111827] border border-slate-800 hover:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Scheduled Cleanup Jobs Panel */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Scheduled Cleanup &amp; Cooldown Jobs ({jobs.length})
            </h2>
          </div>
        </div>

        {jobs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No scheduled jobs recorded.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {jobs.map((job) => (
              <div
                key={job.id}
                className={`p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                  job.alertActive ? 'bg-rose-500/5' : ''
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-100">
                      {job.type.replace(/_/g, ' ')}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-slate-800 text-[11px] font-mono text-slate-300">
                      {job.moduleId}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium border capitalize ${
                        job.status === 'completed'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : job.status === 'failed'
                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                          : job.status === 'retrying'
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      }`}
                    >
                      {job.status}
                    </span>
                    {job.alertActive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                        <AlertTriangle className="h-3 w-3" />
                        Alert Active
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-slate-400 tabular-nums">
                    Run At: {new Date(job.runAt).toLocaleString()} (
                    {job.status === 'scheduled' || job.status === 'retrying'
                      ? `in ${formatCountdown(job.runAt, nowMs)}`
                      : `Attempts: ${job.attempts}/${job.maxAttempts}`}
                    )
                  </div>

                  {job.lastError && (
                    <div className="text-xs text-rose-300 font-mono">{job.lastError}</div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {(job.status === 'scheduled' ||
                    job.status === 'retrying' ||
                    job.status === 'failed') && (
                    <button
                      type="button"
                      disabled={busyJobId === job.id}
                      onClick={() => handleTriggerJob(job.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 px-3 py-1.5 text-xs font-medium text-amber-300"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Trigger Now</span>
                    </button>
                  )}

                  {job.alertActive && (
                    <button
                      type="button"
                      disabled={busyJobId === job.id}
                      onClick={() => handleDismissAlert(job.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#090d16] hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200"
                    >
                      <BellOff className="h-3.5 w-3.5" />
                      <span>Dismiss Alert</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Past Runs Table */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-slate-100">
            Order Run History ({runs.length})
          </h2>
        </div>

        {runs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No order runs recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {runs.map((run) => {
              const isExpanded = expandedRunId === run.runId;
              const logs = runLogsMap[run.runId] ?? [];

              return (
                <div key={run.runId}>
                  <div className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-800/30 transition-colors">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-slate-100">
                          {run.restaurantName}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[11px]">
                          {run.adapterName}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 text-[11px] uppercase">
                          {run.mode}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[11px] text-slate-200 capitalize">
                          {run.state.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 tabular-nums">
                        {run.runId} • {new Date(run.createdAt).toLocaleString()} • Total:{' '}
                        <span className="text-emerald-300 font-semibold">
                          {formatCurrency(run.pricing.totalCents, run.pricing.currency)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onSelectRun(run)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 px-3 py-1.5 text-xs font-medium text-emerald-300"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Open</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleExpand(run.runId)}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-300"
                      >
                        <span>Timings &amp; Logs</span>
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="bg-[#090d16] border-t border-slate-800 p-4 space-y-4">
                      {run.stepTimings.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Step Timings
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {run.stepTimings.map((st, idx) => (
                              <div
                                key={`${st.step}-${idx}`}
                                className="rounded-xl bg-[#111827] border border-slate-800 px-3 py-2 flex items-center justify-between text-xs"
                              >
                                <span className="font-mono text-slate-200">{st.step}</span>
                                <span
                                  className={`tabular-nums ${
                                    st.status === 'failed'
                                      ? 'text-rose-400'
                                      : st.status === 'running'
                                      ? 'text-amber-300'
                                      : 'text-emerald-300'
                                  }`}
                                >
                                  {st.durationMs !== null ? `${st.durationMs}ms` : st.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Execution Logs
                        </div>
                        {loadingLogsFor === run.runId ? (
                          <div className="text-xs text-slate-500">Loading logs...</div>
                        ) : logs.length === 0 ? (
                          <div className="text-xs text-slate-500">No logs recorded for this run.</div>
                        ) : (
                          <div className="max-h-56 overflow-y-auto font-mono text-xs space-y-1">
                            {logs.map((log) => (
                              <div key={log.id} className="flex gap-2">
                                <span className="text-slate-500 tabular-nums shrink-0">
                                  {new Date(log.timestamp).toLocaleTimeString()}
                                </span>
                                <span className="text-sky-300 shrink-0">[{log.step}]</span>
                                <span className="text-slate-200">{log.message}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
