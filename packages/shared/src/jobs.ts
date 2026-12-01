import { z } from 'zod';

export const ScheduledJobTypeSchema = z.enum(['post_order_cleanup', 'cooldown_release']);
export type ScheduledJobType = z.infer<typeof ScheduledJobTypeSchema>;

export const ScheduledJobStatusSchema = z.enum([
  'scheduled',
  'running',
  'completed',
  'retrying',
  'failed',
  'cancelled'
]);
export type ScheduledJobStatus = z.infer<typeof ScheduledJobStatusSchema>;

export const ScheduledJobRecordSchema = z.object({
  id: z.string().min(1),
  type: ScheduledJobTypeSchema,
  moduleId: z.string().min(1),
  runId: z.string().nullable(),
  status: ScheduledJobStatusSchema,
  runAt: z.string().datetime(),
  attempts: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  lastError: z.string().nullable(),
  alertActive: z.boolean(),
  payload: z.record(z.unknown()).default({}),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type ScheduledJobRecord = z.infer<typeof ScheduledJobRecordSchema>;
