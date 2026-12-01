import type { ReactNode } from 'react';
import {
  AlertTriangle,
  Boxes,
  Clock,
  KeyRound,
  LayoutGrid,
  LogOut,
  Settings,
  ShoppingBag,
  Ticket,
  Zap
} from 'lucide-react';
import type { AuthSessionResponse, SystemStatusResponse } from '@opendeliver/shared';

export type NavTab =
  | 'modules'
  | 'review'
  | 'pools'
  | 'codes'
  | 'vouchers'
  | 'history'
  | 'settings';

interface LayoutProps {
  session: AuthSessionResponse;
  systemStatus: SystemStatusResponse | null;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeRunId: string | null;
  activeAlertsCount: number;
  onLogout: () => void;
  children: ReactNode;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: typeof LayoutGrid;
}> = [
  { id: 'modules', label: 'Modules', shortLabel: 'Modules', icon: LayoutGrid },
  { id: 'review', label: 'Order Review', shortLabel: 'Order', icon: ShoppingBag },
  { id: 'pools', label: 'Pools & Inbox', shortLabel: 'Pools', icon: Boxes },
  { id: 'codes', label: 'Code Workflows', shortLabel: 'Codes', icon: Zap },
  { id: 'vouchers', label: 'Voucher Vault', shortLabel: 'Vault', icon: Ticket },
  { id: 'history', label: 'Runs & Jobs', shortLabel: 'History', icon: Clock },
  { id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Settings }
];

export function Layout({
  session,
  systemStatus,
  activeTab,
  onSelectTab,
  activeRunId,
  activeAlertsCount,
  onLogout,
  children
}: LayoutProps) {
  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col">
      {session.mockMode && (
        <div className="bg-amber-500/15 border-b border-amber-500/40 px-4 py-2 text-amber-200 text-xs sm:text-sm font-medium flex items-center justify-center gap-2 text-center">
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
          <span>
            MOCK MODE ACTIVE — Deterministic dry-run simulator. Live Playwright automation is disabled.
          </span>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        {/* Desktop Sidebar */}
        <aside className="hidden md:flex md:w-64 md:flex-col md:border-r md:border-slate-800 bg-[#0b101b]">
          <div className="p-5 border-b border-slate-800 flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <div className="font-semibold text-sm tracking-tight text-slate-100">OpenDeliver</div>
              <div className="text-[11px] text-slate-400">
                {session.mockMode ? 'Simulator Mode' : 'Live Automation'}
              </div>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </span>

                  {item.id === 'review' && activeRunId && (
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  )}
                  {item.id === 'history' && activeAlertsCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 tabular-nums">
                      {activeAlertsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-800 space-y-3">
            {systemStatus && (
              <div className="rounded-xl bg-[#111827] border border-slate-800 p-3 text-xs space-y-1.5 text-slate-400">
                <div className="flex justify-between">
                  <span>DB Dialect</span>
                  <span className="text-slate-200 font-mono uppercase">{systemStatus.dbDialect}</span>
                </div>
                <div className="flex justify-between">
                  <span>Browser Contexts</span>
                  <span className="text-slate-200 tabular-nums">{systemStatus.activeBrowserContexts}</span>
                </div>
                <div className="flex justify-between">
                  <span>Pending Jobs</span>
                  <span className="text-slate-200 tabular-nums">{systemStatus.pendingJobsCount}</span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={onLogout}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-[#111827] hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Mobile Header */}
          <header className="md:hidden flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-[#0b101b]">
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-emerald-400" />
              <span className="font-semibold text-sm">OpenDeliver</span>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </header>

          <main className="flex-1 overflow-y-auto p-4 sm:p-6 pb-24 md:pb-8 max-w-7xl w-full mx-auto">
            {children}
          </main>
        </div>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0b101b]/95 backdrop-blur border-t border-slate-800 grid grid-cols-7 pb-[env(safe-area-inset-bottom)]">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative flex flex-col items-center justify-center py-2.5 px-1 text-[10px] font-medium transition-colors ${
                isActive ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4 mb-1" />
              <span className="truncate max-w-full">{item.shortLabel}</span>
              {item.id === 'review' && activeRunId && (
                <span className="absolute top-1.5 right-3 h-1.5 w-1.5 rounded-full bg-emerald-400" />
              )}
              {item.id === 'history' && activeAlertsCount > 0 && (
                <span className="absolute top-1 right-2 px-1 rounded-full bg-rose-500 text-[9px] text-white tabular-nums">
                  {activeAlertsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
