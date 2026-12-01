import { useCallback, useEffect, useState, type FormEvent, type MouseEvent } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  Monitor,
  Play,
  RefreshCw,
  Send
} from 'lucide-react';
import type { OrderRunSnapshot, ViewportAction, ViewportFrame } from '@opendeliver/shared';
import { api } from '../lib/api';

interface LiveBrowserViewportProps {
  run: OrderRunSnapshot;
  onRunResumed: (run: OrderRunSnapshot) => void;
}

export function LiveBrowserViewport({ run, onRunResumed }: LiveBrowserViewportProps) {
  const needsIntervention =
    run.state === 'awaiting_manual_intervention' ||
    run.errorCode === 'CHALLENGE_REQUIRED' ||
    run.errorCode === 'AUTH_EXPIRED';

  const [expanded, setExpanded] = useState(needsIntervention);
  const [frame, setFrame] = useState<ViewportFrame | null>(null);
  const [loading, setLoading] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [autoPoll, setAutoPoll] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [ripple, setRipple] = useState<{ xPct: number; yPct: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (needsIntervention) {
      setExpanded(true);
    }
  }, [needsIntervention]);

  const fetchFrame = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getViewportFrame(run.runId);
      setFrame(res.frame);
      setUrlInput(res.frame.pageUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to capture browser viewport.');
    } finally {
      setLoading(false);
    }
  }, [run.runId]);

  useEffect(() => {
    if (!expanded) {
      return;
    }
    void fetchFrame();
  }, [expanded, fetchFrame]);

  useEffect(() => {
    if (!expanded || !autoPoll) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchFrame();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [expanded, autoPoll, fetchFrame]);

  async function dispatchAction(action: ViewportAction) {
    setLoading(true);
    setError(null);
    try {
      const res = await api.sendViewportAction(run.runId, action);
      setFrame(res.frame);
      setUrlInput(res.frame.pageUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Viewport action failed.');
    } finally {
      setLoading(false);
    }
  }

  function handleImageClick(event: MouseEvent<HTMLImageElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const xRatio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const yRatio = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    setRipple({ xPct: xRatio * 100, yPct: yRatio * 100 });
    window.setTimeout(() => setRipple(null), 500);

    void dispatchAction({ type: 'click', xRatio, yRatio });
  }

  async function handleTypeSubmit(event: FormEvent) {
    event.preventDefault();
    if (!textInput.trim()) return;
    const text = textInput;
    setTextInput('');
    await dispatchAction({ type: 'type', text });
  }

  async function handleGotoSubmit(event: FormEvent) {
    event.preventDefault();
    if (!urlInput.trim()) return;
    await dispatchAction({ type: 'goto', url: urlInput.trim() });
  }

  async function handleResume() {
    if (resuming) return;
    setResuming(true);
    setError(null);
    try {
      const res = await api.resumeRun(run.runId);
      onRunResumed(res.run);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resume automation.');
    } finally {
      setResuming(false);
    }
  }

  return (
    <div
      className={`rounded-2xl border overflow-hidden ${
        needsIntervention
          ? 'bg-amber-950/20 border-amber-500/40'
          : 'bg-[#111827] border-slate-800'
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-800/40 transition-colors"
      >
        <div className="flex items-center gap-2.5">
          <Monitor className={`h-4 w-4 ${needsIntervention ? 'text-amber-400' : 'text-sky-400'}`} />
          <span className="text-sm font-semibold text-slate-100">
            Live Browser View {needsIntervention ? '— Manual Intervention Needed' : ''}
          </span>
          {frame && (
            <span className="hidden sm:inline-block text-[11px] font-mono text-slate-400">
              {frame.width}×{frame.height}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4 text-slate-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-400" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-slate-800 p-4 space-y-3 bg-[#090d16]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'back' })}
                disabled={loading}
                className="rounded-lg border border-slate-800 bg-[#111827] hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 inline-flex items-center gap-1"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => void fetchFrame()}
                disabled={loading}
                className="rounded-lg border border-slate-800 bg-[#111827] hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 inline-flex items-center gap-1"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-400 ml-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPoll}
                  onChange={(e) => setAutoPoll(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 text-emerald-500"
                />
                <span>Auto-refresh</span>
              </label>
            </div>

            <button
              type="button"
              onClick={handleResume}
              disabled={resuming}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold px-3.5 py-1.5 text-xs transition-colors"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{resuming ? 'Resuming...' : 'Resume Automation'}</span>
            </button>
          </div>

          {/* URL Bar */}
          <form onSubmit={handleGotoSubmit} className="flex gap-2">
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://..."
              className="flex-1 rounded-xl bg-[#111827] border border-slate-800 px-3 py-1.5 text-xs font-mono text-sky-300 focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={loading}
              className="rounded-xl border border-slate-800 bg-[#111827] hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200"
            >
              Go
            </button>
          </form>

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Interactive Screenshot */}
          <div className="relative rounded-xl border border-slate-800 bg-black overflow-hidden">
            {frame ? (
              <>
                <img
                  src={frame.imageDataUri}
                  alt="Live Browser Viewport"
                  onClick={handleImageClick}
                  className="w-full h-auto block cursor-crosshair select-none"
                />
                {ripple && (
                  <span
                    style={{ left: `${ripple.xPct}%`, top: `${ripple.yPct}%` }}
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 h-6 w-6 rounded-full border-2 border-emerald-400 bg-emerald-400/20 animate-ping"
                  />
                )}
              </>
            ) : (
              <div className="h-56 flex items-center justify-center text-xs text-slate-500">
                Loading browser viewport frame...
              </div>
            )}
          </div>

          {/* Text & Keyboard Controls */}
          <div className="flex flex-col sm:flex-row gap-2">
            <form onSubmit={handleTypeSubmit} className="flex-1 flex gap-2">
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Type text into focused field..."
                className="flex-1 rounded-xl bg-[#111827] border border-slate-800 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={loading || !textInput.trim()}
                className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-semibold px-3 py-2 text-xs inline-flex items-center gap-1"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'press', key: 'Enter' })}
                disabled={loading}
                className="rounded-xl border border-slate-800 bg-[#111827] hover:bg-slate-800 px-2.5 py-2 text-xs text-slate-200 inline-flex items-center gap-1"
              >
                <CornerDownLeft className="h-3.5 w-3.5" />
                <span>Enter</span>
              </button>
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'press', key: 'Tab' })}
                disabled={loading}
                className="rounded-xl border border-slate-800 bg-[#111827] hover:bg-slate-800 px-2.5 py-2 text-xs text-slate-200"
              >
                Tab
              </button>
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'press', key: 'Escape' })}
                disabled={loading}
                className="rounded-xl border border-slate-800 bg-[#111827] hover:bg-slate-800 px-2.5 py-2 text-xs text-slate-200"
              >
                Esc
              </button>
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'scroll', deltaY: -360 })}
                disabled={loading}
                className="rounded-xl border border-slate-800 bg-[#111827] hover:bg-slate-800 p-2 text-slate-200"
                title="Scroll Up"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'scroll', deltaY: 360 })}
                disabled={loading}
                className="rounded-xl border border-slate-800 bg-[#111827] hover:bg-slate-800 p-2 text-slate-200"
                title="Scroll Down"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
