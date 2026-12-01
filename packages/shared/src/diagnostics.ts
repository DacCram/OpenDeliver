import { z } from 'zod';

export const DiagnosticCheckStatusSchema = z.enum(['ok', 'warn', 'error']);
export type DiagnosticCheckStatus = z.infer<typeof DiagnosticCheckStatusSchema>;

export const DiagnosticCheckResultSchema = z.object({
  provider: z.enum(['browser', 'imap', 'otp']),
  status: DiagnosticCheckStatusSchema,
  latencyMs: z.number().int().nonnegative(),
  summary: z.string().min(1),
  details: z.record(z.string()).default({}),
  checkedAt: z.string().datetime()
});
export type DiagnosticCheckResult = z.infer<typeof DiagnosticCheckResultSchema>;

export const DiagnosticsSummaryResponseSchema = z.object({
  mockMode: z.boolean(),
  dbDialect: z.enum(['sqlite', 'postgresql']),
  dataDir: z.string(),
  dataDirWritable: z.boolean(),
  storageStateDir: z.string(),
  activeBrowserContexts: z.number().int().nonnegative(),
  providers: z.object({
    proxyConfigured: z.boolean(),
    proxyMasked: z.string().nullable(),
    inboxProvider: z.string(),
    imapConfigured: z.boolean(),
    imapHostMasked: z.string().nullable(),
    restOtpConfigured: z.boolean(),
    restOtpBaseUrlMasked: z.string().nullable(),
    webhookConfigured: z.boolean()
  })
});
export type DiagnosticsSummaryResponse = z.infer<typeof DiagnosticsSummaryResponseSchema>;
