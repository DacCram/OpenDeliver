import { useState, type FormEvent } from 'react';
import { AlertTriangle, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import type { AuthSessionResponse } from '@opendeliver/shared';
import { ApiError, api } from '../lib/api';

interface LoginScreenProps {
  onAuthenticated: (session: AuthSessionResponse) => void;
}

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!secret.trim() || submitting) return;

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const session = await api.login(secret);
      onAuthenticated(session);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setErrorMessage('Invalid owner access secret. Please verify and try again.');
        } else if (err.status === 429) {
          setErrorMessage('Rate limit exceeded. Too many login attempts—please wait and try again.');
        } else {
          setErrorMessage(err.message);
        }
      } else {
        setErrorMessage('Unable to reach the OpenDeliver backend.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#111827] border border-slate-800 shadow-2xl p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="h-11 w-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">OpenDeliver</h1>
            <p className="text-xs text-slate-400">Single-Owner Workflow Console</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="owner-secret" className="block text-sm font-medium text-slate-300 mb-1.5">
              Owner Access Secret
            </label>
            <div className="relative">
              <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
                <Lock className="h-4 w-4" />
              </div>
              <input
                id="owner-secret"
                type={showSecret ? 'text' : 'password'}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                autoComplete="current-password"
                autoFocus
                placeholder="Enter owner secret..."
                className="w-full rounded-xl bg-[#090d16] border border-slate-800 pl-10 pr-10 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={() => setShowSecret((prev) => !prev)}
                aria-label={showSecret ? 'Hide secret' : 'Show secret'}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-200"
              >
                {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-sm text-rose-300"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !secret.trim()}
            className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-semibold py-2.5 text-sm transition-colors"
          >
            {submitting ? 'Authenticating...' : 'Unlock Console'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-500">
          Protected by HttpOnly HMAC session cookies &amp; rate limiting.
        </p>
      </div>
    </div>
  );
}
