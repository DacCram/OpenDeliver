import { z } from 'zod';
import {
  BasketItemSchema,
  CreateVoucherInputSchema,
  UpdateVoucherInputSchema,
  VoucherModeSchema,
  VoucherRecordSchema
} from './vouchers.js';
import {
  OrderRunSnapshotSchema,
  RunLogEventSchema
} from './runs.js';
import {
  CreateResourceItemInputSchema,
  GeneratedCodeRecordSchema,
  InboxMessageSchema,
  ResourceItemSchema
} from './resources.js';
import { ModuleRuntimeViewSchema } from './modules.js';
import { ScheduledJobRecordSchema } from './jobs.js';

// Auth
export const LoginRequestSchema = z.object({
  secret: z.string().min(1)
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthSessionResponseSchema = z.object({
  authenticated: z.boolean(),
  mockMode: z.boolean(),
  currency: z.string(),
  defaultAddress: z.string()
});
export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

// System Status
export const SystemStatusResponseSchema = z.object({
  mockMode: z.boolean(),
  dbDialect: z.enum(['sqlite', 'postgresql']),
  inboxProvider: z.string(),
  activeBrowserContexts: z.number().int().nonnegative(),
  pendingJobsCount: z.number().int().nonnegative(),
  activeAlertsCount: z.number().int().nonnegative()
});
export type SystemStatusResponse = z.infer<typeof SystemStatusResponseSchema>;

// Order Runs
export const StartOrderRunRequestSchema = z.object({
  adapterId: z.string().min(1),
  deliveryAddress: z.string().trim().min(1).optional(),
  restaurantId: z.string().min(1).optional(),
  scheduleCleanupMinutes: z.number().int().min(1).max(240).optional()
});
export type StartOrderRunRequest = z.infer<typeof StartOrderRunRequestSchema>;

export const UpdateBasketRequestSchema = z.object({
  items: z.array(BasketItemSchema).min(1)
});
export type UpdateBasketRequest = z.infer<typeof UpdateBasketRequestSchema>;

export const UpdateCutleryRequestSchema = z.object({
  cutleryRequested: z.boolean()
});
export type UpdateCutleryRequest = z.infer<typeof UpdateCutleryRequestSchema>;

export const ApplyVoucherRequestSchema = z.object({
  mode: VoucherModeSchema,
  voucherCode: z.string().trim().optional(),
  voucherVaultId: z.string().trim().optional()
});
export type ApplyVoucherRequest = z.infer<typeof ApplyVoucherRequestSchema>;

export const ChangeRestaurantRequestSchema = z.object({
  restaurantId: z.string().min(1)
});
export type ChangeRestaurantRequest = z.infer<typeof ChangeRestaurantRequestSchema>;

export const RecheckRunResponseSchema = z.object({
  run: OrderRunSnapshotSchema,
  drifted: z.boolean(),
  deltaCents: z.number().int()
});
export type RecheckRunResponse = z.infer<typeof RecheckRunResponseSchema>;

// Lists
export const ModulesListResponseSchema = z.object({
  modules: z.array(ModuleRuntimeViewSchema)
});
export type ModulesListResponse = z.infer<typeof ModulesListResponseSchema>;

export const RunsListResponseSchema = z.object({
  runs: z.array(OrderRunSnapshotSchema)
});
export type RunsListResponse = z.infer<typeof RunsListResponseSchema>;

export const RunDetailResponseSchema = z.object({
  run: OrderRunSnapshotSchema,
  logs: z.array(RunLogEventSchema)
});
export type RunDetailResponse = z.infer<typeof RunDetailResponseSchema>;

export const VouchersListResponseSchema = z.object({
  vouchers: z.array(VoucherRecordSchema)
});
export type VouchersListResponse = z.infer<typeof VouchersListResponseSchema>;

export const ResourceItemsResponseSchema = z.object({
  items: z.array(ResourceItemSchema)
});
export type ResourceItemsResponse = z.infer<typeof ResourceItemsResponseSchema>;

export const InboxMessagesResponseSchema = z.object({
  provider: z.string(),
  messages: z.array(InboxMessageSchema)
});
export type InboxMessagesResponse = z.infer<typeof InboxMessagesResponseSchema>;

export const GeneratedCodesResponseSchema = z.object({
  codes: z.array(GeneratedCodeRecordSchema)
});
export type GeneratedCodesResponse = z.infer<typeof GeneratedCodesResponseSchema>;

export const ScheduledJobsResponseSchema = z.object({
  jobs: z.array(ScheduledJobRecordSchema)
});
export type ScheduledJobsResponse = z.infer<typeof ScheduledJobsResponseSchema>;

export {
  CreateVoucherInputSchema,
  UpdateVoucherInputSchema,
  CreateResourceItemInputSchema
};
