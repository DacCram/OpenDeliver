import type {
  AdapterConfigRecord,
  AdaptersListResponse,
  ApplyVoucherRequest,
  AuthSessionResponse,
  ChangeRestaurantRequest,
  CreateResourceItemInput,
  CreateVoucherInput,
  DiagnosticCheckResult,
  DiagnosticsSummaryResponse,
  GeneratedCodeRecord,
  GeneratedCodesResponse,
  InboxMessagesResponse,
  ModulesListResponse,
  OrderRunSnapshot,
  RecheckRunResponse,
  ResourceItem,
  ResourceItemsResponse,
  RunDetailResponse,
  RunsListResponse,
  ScheduledJobRecord,
  ScheduledJobsResponse,
  StartOrderRunRequest,
  SystemStatusResponse,
  UpdateAdapterConfigRequest,
  UpdateBasketRequest,
  UpdateCutleryRequest,
  UpdateVoucherInput,
  ViewportAction,
  ViewportFrame,
  VoucherRecord,
  VouchersListResponse
} from '@opendeliver/shared';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'include'
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;

    try {
      const payload = (await response.json()) as {
        error?: string;
        message?: string;
        code?: string;
      };
      message = payload.message ?? payload.error ?? message;
      code = payload.code;
    } catch {
      // Ignore JSON parse error on non-JSON error responses
    }

    throw new ApiError(response.status, message, code);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const api = {
  // Auth
  getSession: () => request<AuthSessionResponse>('/api/auth/session'),
  login: (secret: string) =>
    request<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ secret })
    }),
  logout: () =>
    request<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST'
    }),

  // System & Modules
  getSystemStatus: () => request<SystemStatusResponse>('/api/system/status'),
  getModules: () => request<ModulesListResponse>('/api/modules'),

  // Order Runs
  getRuns: () => request<RunsListResponse>('/api/runs'),
  startRun: (body: StartOrderRunRequest) =>
    request<{ run: OrderRunSnapshot }>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(body)
    }),
  getRunDetail: (runId: string) => request<RunDetailResponse>(`/api/runs/${encodeURIComponent(runId)}`),
  updateBasket: (runId: string, body: UpdateBasketRequest) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/basket`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    }),
  updateCutlery: (runId: string, body: UpdateCutleryRequest) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/cutlery`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    }),
  applyVoucher: (runId: string, body: ApplyVoucherRequest) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/voucher`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    }),
  changeRestaurant: (runId: string, body: ChangeRestaurantRequest) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/restaurant`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    }),
  recheckRun: (runId: string) =>
    request<RecheckRunResponse>(`/api/runs/${encodeURIComponent(runId)}/recheck`, {
      method: 'POST'
    }),
  requestApplePayHandoff: (runId: string) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/apple-pay`, {
      method: 'POST'
    }),
  refreshApplePayHandoff: (runId: string) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/apple-pay/refresh`, {
      method: 'POST'
    }),
  confirmPaymentCompleted: (runId: string) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/complete`, {
      method: 'POST'
    }),
  cancelRun: (runId: string) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/cancel`, {
      method: 'POST'
    }),
  getViewportFrame: (runId: string) =>
    request<{ frame: ViewportFrame }>(`/api/runs/${encodeURIComponent(runId)}/viewport/frame`),
  sendViewportAction: (runId: string, action: ViewportAction) =>
    request<{ frame: ViewportFrame }>(`/api/runs/${encodeURIComponent(runId)}/viewport/action`, {
      method: 'POST',
      body: JSON.stringify(action)
    }),
  resumeRun: (runId: string) =>
    request<{ run: OrderRunSnapshot }>(`/api/runs/${encodeURIComponent(runId)}/resume`, {
      method: 'POST'
    }),

  // Adapters & Diagnostics
  getAdapters: () => request<AdaptersListResponse>('/api/adapters'),
  updateAdapter: (adapterId: string, body: UpdateAdapterConfigRequest) =>
    request<{ adapter: AdapterConfigRecord }>(`/api/adapters/${encodeURIComponent(adapterId)}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    }),
  resetAdapter: (adapterId: string) =>
    request<{ adapter: AdapterConfigRecord }>(
      `/api/adapters/${encodeURIComponent(adapterId)}/reset`,
      { method: 'POST' }
    ),
  getDiagnosticsSummary: () => request<DiagnosticsSummaryResponse>('/api/diagnostics/summary'),
  runBrowserDiagnostic: () =>
    request<{ result: DiagnosticCheckResult }>('/api/diagnostics/browser', { method: 'POST' }),
  runImapDiagnostic: () =>
    request<{ result: DiagnosticCheckResult }>('/api/diagnostics/imap', { method: 'POST' }),
  runEmailAliasDiagnostic: () =>
    request<{ result: DiagnosticCheckResult }>('/api/diagnostics/email-alias', { method: 'POST' }),
  runOtpDiagnostic: () =>
    request<{ result: DiagnosticCheckResult }>('/api/diagnostics/otp', { method: 'POST' }),

  // Resource Pools & Inbox
  getResources: (poolModuleId?: string) => {
    const query = poolModuleId ? `?poolModuleId=${encodeURIComponent(poolModuleId)}` : '';
    return request<ResourceItemsResponse>(`/api/resources${query}`);
  },
  createResource: (body: CreateResourceItemInput) =>
    request<{ item: ResourceItem }>('/api/resources', {
      method: 'POST',
      body: JSON.stringify(body)
    }),
  claimNextResource: (poolModuleId: string) =>
    request<{ item: ResourceItem }>(`/api/resources/${encodeURIComponent(poolModuleId)}/claim`, {
      method: 'POST'
    }),
  getInboxMessages: () => request<InboxMessagesResponse>('/api/inbox'),

  // Code Workflows
  getGeneratedCodes: () => request<GeneratedCodesResponse>('/api/codes'),
  generateCode: (moduleId: string) =>
    request<{ code: GeneratedCodeRecord }>('/api/codes/generate', {
      method: 'POST',
      body: JSON.stringify({ moduleId })
    }),
  saveCodeToVault: (codeId: string) =>
    request<{ code: GeneratedCodeRecord; voucher: VoucherRecord }>(
      `/api/codes/${encodeURIComponent(codeId)}/save-to-vault`,
      { method: 'POST' }
    ),

  // Voucher Vault
  getVouchers: (merchantTag?: string) => {
    const query = merchantTag ? `?merchantTag=${encodeURIComponent(merchantTag)}` : '';
    return request<VouchersListResponse>(`/api/vouchers${query}`);
  },
  createVoucher: (body: CreateVoucherInput) =>
    request<{ voucher: VoucherRecord }>('/api/vouchers', {
      method: 'POST',
      body: JSON.stringify(body)
    }),
  updateVoucher: (id: string, body: UpdateVoucherInput) =>
    request<{ voucher: VoucherRecord }>(`/api/vouchers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    }),
  deleteVoucher: (id: string) =>
    request<{ ok: boolean }>(`/api/vouchers/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),

  // Scheduled Jobs
  getJobs: () => request<ScheduledJobsResponse>('/api/jobs'),
  triggerJobNow: (jobId: string) =>
    request<{ job: ScheduledJobRecord }>(`/api/jobs/${encodeURIComponent(jobId)}/trigger`, {
      method: 'POST'
    }),
  dismissJobAlert: (jobId: string) =>
    request<{ job: ScheduledJobRecord }>(`/api/jobs/${encodeURIComponent(jobId)}/dismiss-alert`, {
      method: 'POST'
    })
};

/**
 * Formats remaining time until an ISO timestamp as `Xh Ym Zs`, `Ym Zs`, or `Ready now`.
 */
export function formatCountdown(targetIso: string | null | undefined, nowMs: number): string {
  if (!targetIso) return '—';
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) return '—';

  const diffSeconds = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  if (diffSeconds === 0) return '0s';

  const hours = Math.floor(diffSeconds / 3600);
  const minutes = Math.floor((diffSeconds % 3600) / 60);
  const seconds = diffSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}
