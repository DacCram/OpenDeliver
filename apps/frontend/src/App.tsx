import { useCallback, useEffect, useState } from 'react';
import type {
  AuthSessionResponse,
  ModuleRuntimeView,
  OrderRunSnapshot,
  ScheduledJobRecord,
  StartOrderRunRequest,
  SystemStatusResponse,
  VoucherRecord
} from '@opendeliver/shared';
import { api } from './lib/api';
import { LoginScreen } from './components/LoginScreen';
import { Layout, type NavTab } from './components/Layout';
import { ModuleDashboard } from './components/ModuleDashboard';
import { OrderReviewView } from './components/OrderReviewView';
import { ResourcePoolView } from './components/ResourcePoolView';
import { CodeWorkflowView } from './components/CodeWorkflowView';
import { VoucherVaultView } from './components/VoucherVaultView';
import { RunHistoryView } from './components/RunHistoryView';
import { SettingsAdaptersView } from './components/SettingsAdaptersView';

export default function App() {
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  const [activeTab, setActiveTab] = useState<NavTab>('modules');
  const [selectedPoolId, setSelectedPoolId] = useState<string | null>(null);

  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [modules, setModules] = useState<ModuleRuntimeView[]>([]);
  const [runs, setRuns] = useState<OrderRunSnapshot[]>([]);
  const [activeRun, setActiveRun] = useState<OrderRunSnapshot | null>(null);
  const [vouchers, setVouchers] = useState<VoucherRecord[]>([]);
  const [jobs, setJobs] = useState<ScheduledJobRecord[]>([]);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getSession()
      .then((res) => {
        if (active && res.authenticated) {
          setSession(res);
        }
      })
      .catch(() => {
        // Unauthenticated or unreachable
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const refreshWorkspace = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const [statusRes, modulesRes, runsRes, vouchersRes, jobsRes] = await Promise.all([
        api.getSystemStatus(),
        api.getModules(),
        api.getRuns(),
        api.getVouchers(),
        api.getJobs()
      ]);

      setSystemStatus(statusRes);
      setModules(modulesRes.modules);
      setRuns(runsRes.runs);
      setVouchers(vouchersRes.vouchers);
      setJobs(jobsRes.jobs);

      setActiveRun((prev) => {
        if (prev) {
          const updated = runsRes.runs.find((r) => r.runId === prev.runId);
          return updated ?? prev;
        }
        return (
          runsRes.runs.find(
            (r) =>
              r.state === 'review_ready' ||
              r.state === 'awaiting_apple_pay' ||
              r.state === 'initializing'
          ) ?? null
        );
      });
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    if (session?.authenticated) {
      refreshWorkspace();
    }
  }, [session?.authenticated, refreshWorkspace]);

  async function handleStartOrderRun(payload: StartOrderRunRequest) {
    const res = await api.startRun(payload);
    setActiveRun(res.run);
    setRuns((prev) => [res.run, ...prev.filter((r) => r.runId !== res.run.runId)]);
    setActiveTab('review');
    api.getModules().then((m) => setModules(m.modules)).catch(() => {});
  }

  function handleRunUpdated(updated: OrderRunSnapshot) {
    setActiveRun(updated);
    setRuns((prev) => {
      const exists = prev.some((r) => r.runId === updated.runId);
      if (!exists) return [updated, ...prev];
      return prev.map((r) => (r.runId === updated.runId ? updated : r));
    });
  }

  async function handleLogout() {
    try {
      await api.logout();
    } finally {
      setSession(null);
      setActiveRun(null);
      setRuns([]);
      setModules([]);
      setVouchers([]);
      setJobs([]);
    }
  }

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#090d16] text-slate-400 flex items-center justify-center text-sm">
        Checking session...
      </div>
    );
  }

  if (!session || !session.authenticated) {
    return <LoginScreen onAuthenticated={(auth) => setSession(auth)} />;
  }

  const activeAlertsCount = jobs.filter((j) => j.alertActive).length;

  return (
    <Layout
      session={session}
      systemStatus={systemStatus}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      activeRunId={activeRun?.runId ?? null}
      activeAlertsCount={activeAlertsCount}
      onLogout={handleLogout}
    >
      {activeTab === 'modules' && (
        <ModuleDashboard
          modules={modules}
          defaultAddress={session.defaultAddress}
          loading={loadingWorkspace}
          onRefresh={refreshWorkspace}
          onStartOrderRun={handleStartOrderRun}
          onOpenResourcePool={(poolId) => {
            setSelectedPoolId(poolId);
            setActiveTab('pools');
          }}
          onOpenCodeWorkflow={() => setActiveTab('codes')}
        />
      )}

      {activeTab === 'review' && (
        <OrderReviewView
          run={activeRun}
          vouchers={vouchers}
          onRunUpdated={handleRunUpdated}
          onGoToModules={() => setActiveTab('modules')}
        />
      )}

      {activeTab === 'pools' && (
        <ResourcePoolView
          modules={modules}
          initialPoolId={selectedPoolId}
          onModulesChanged={() => {
            api.getModules().then((m) => setModules(m.modules)).catch(() => {});
          }}
        />
      )}

      {activeTab === 'codes' && (
        <CodeWorkflowView
          modules={modules}
          onVaultUpdated={() => {
            api.getVouchers().then((v) => setVouchers(v.vouchers)).catch(() => {});
          }}
        />
      )}

      {activeTab === 'vouchers' && (
        <VoucherVaultView
          vouchers={vouchers}
          currency={session.currency}
          onVouchersChanged={async () => {
            const v = await api.getVouchers();
            setVouchers(v.vouchers);
          }}
        />
      )}

      {activeTab === 'history' && (
        <RunHistoryView
          runs={runs}
          jobs={jobs}
          onRefresh={refreshWorkspace}
          onSelectRun={(run) => {
            setActiveRun(run);
            setActiveTab('review');
          }}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsAdaptersView
          onAdaptersChanged={() => {
            api.getModules().then((m) => setModules(m.modules)).catch(() => {});
          }}
        />
      )}
    </Layout>
  );
}
