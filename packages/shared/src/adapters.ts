import { z } from 'zod';

export const AdapterConfigRecordSchema = z.object({
  adapterId: z.string().min(1),
  displayName: z.string().min(1).max(120),
  baseUrl: z.string().url(),
  enabled: z.boolean(),
  defaultDisplayName: z.string().min(1),
  defaultBaseUrl: z.string().url(),
  defaultSelectors: z.record(z.unknown()),
  selectorOverrides: z.record(z.unknown()),
  effectiveSelectors: z.record(z.unknown()),
  hasCustomOverride: z.boolean(),
  updatedAt: z.string().datetime()
});
export type AdapterConfigRecord = z.infer<typeof AdapterConfigRecordSchema>;

export const UpdateAdapterConfigRequestSchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
  baseUrl: z.string().trim().url().optional(),
  enabled: z.boolean().optional(),
  selectorOverrides: z.record(z.unknown()).optional()
});
export type UpdateAdapterConfigRequest = z.infer<typeof UpdateAdapterConfigRequestSchema>;

export const AdaptersListResponseSchema = z.object({
  adapters: z.array(AdapterConfigRecordSchema)
});
export type AdaptersListResponse = z.infer<typeof AdaptersListResponseSchema>;
