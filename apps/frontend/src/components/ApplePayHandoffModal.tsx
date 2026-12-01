import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  RefreshCw,
  Smartphone,
  X
} from 'lucide-react';
import { formatCurrency, type ApplePayHandoffPayload } from '@opendeliver/shared';
import { formatCountdown } from '../lib/api';

interface ApplePayHandoffModalProps {
  handoff: ApplePayHandoffPayload;
  onClose: () => void;
  onConfirmPayment: () => Promise<void>;
  onRefreshCapture?: () => Promise<void>;
}

export function ApplePayHandoffModal({
  handoff,
  onClose,
  onConfirmPayment,
  onRefreshCapture
}: ApplePayHandoffModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedField, setCopiedField] = useState<'url' | 'token' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (handoff.qrImageDataUri) {
      setQrDataUrl('');
      return;
    }

    let active = true;
    QRCode.toDataURL(handoff.checkoutUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#090d16',
        light: '#f8fafc'
      }
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [handoff.checkoutUrl, handoff.qrImageDataUri]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function copyValue(value: string, field: 'url' | 'token') {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard API may be unavailable in insecure contexts
    }
  }

  async function handleConfirm() {
    if (confirming) return;
    setConfirming(true);
    setError(null);
    try {
      await onConfirmPayment();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm payment.');
    } finally {
      setConfirming(false);
    }
  }

  async function handleRefresh() {
    if (!onRefreshCapture || refreshing) return;
    setRefreshing(true);
    setError(null);
    try {
      await onRefreshCapture();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh payment capture.');
    } finally {
      setRefreshing(false);
    }
  }

  const displayedImage = handoff.qrImageDataUri || qrDataUrl;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#111827] border border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-100">Apple Pay Handoff</h3>
              <p className="text-xs text-slate-400">{handoff.merchantName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="flex items-center justify-between rounded-xl bg-[#090d16] border border-slate-800 px-4 py-3">
            <div>
              <div className="text-xs text-slate-400">Total Due</div>
              <div className="text-2xl font-bold text-emerald-400 tabular-nums">
                {formatCurrency(handoff.totalCents, handoff.currency)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-400 flex items-center justify-end gap-1">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                <span>Expires in</span>
              </div>
              <div className="text-sm font-semibold text-amber-300 tabular-nums">
                {formatCountdown(handoff.expiresAt, nowMs)}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center gap-3">
            {handoff.qrImageDataUri && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/10 border border-sky-500/30 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
                <Camera className="h-3 w-3" />
                <span>
                  Live Browser Capture
                  {handoff.capturedAt
                    ? ` • ${new Date(handoff.capturedAt).toLocaleTimeString()}`
                    : ''}
                </span>
              </div>
            )}

            {displayedImage ? (
              <div className="p-3 rounded-2xl bg-white shadow-lg ring-1 ring-white/20">
                <img
                  src={displayedImage}
                  alt="Apple Pay Checkout QR Code"
                  className="max-w-[224px] max-h-[224px] w-auto h-auto block rounded-lg object-contain"
                />
              </div>
            ) : (
              <div className="w-48 h-48 rounded-2xl bg-[#090d16] border border-slate-800 flex items-center justify-center text-xs text-slate-500">
                Generating QR...
              </div>
            )}

            {onRefreshCapture && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-50 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Refreshing capture...' : 'Refresh capture'}</span>
              </button>
            )}

            <p className="text-xs text-slate-300 text-center max-w-sm leading-relaxed">
              {handoff.instructions}
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400 mb-1">Checkout URL</div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-sky-300 truncate">{handoff.checkoutUrl}</span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => copyValue(handoff.checkoutUrl, 'url')}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                    title="Copy URL"
                  >
                    {copiedField === 'url' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <a
                    href={handoff.checkoutUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                    title="Open checkout URL"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#090d16] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400 mb-1">Handoff Token</div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-slate-200 truncate">
                  {handoff.handoffToken}
                </span>
                <button
                  type="button"
                  onClick={() => copyValue(handoff.handoffToken, 'token')}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0"
                  title="Copy Token"
                >
                  {copiedField === 'token' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleConfirm}
              disabled={confirming}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold py-2.5 text-sm transition-colors"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{confirming ? 'Confirming...' : 'Confirm Payment Completed'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-800 bg-[#090d16] hover:bg-slate-800 px-4 py-2.5 text-xs font-medium text-slate-300"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
