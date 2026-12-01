import { z } from 'zod';
import {
  BasketItemSchema,
  PricingBreakdownSchema,
  VoucherModeSchema,
  VoucherRecordSchema
} from './vouchers.js';

export const RunStateSchema = z.enum([
  'initializing',
  'review_ready',
  'awaiting_manual_intervention',
  'awaiting_apple_pay',
  'completed',
  'cancelled',
  'failed'
]);
export type RunState = z.infer<typeof RunStateSchema>;

export const RunErrorCodeSchema = z.enum([
  'PLAYWRIGHT_TIMEOUT',
  'CHALLENGE_REQUIRED',
  'INVALID_VOUCHER',
  'TOTAL_CHANGED',
  'ADAPTER_SELECTOR_MISMATCH',
  'OTP_TIMEOUT',
  'AUTH_EXPIRED',
  'INTERNAL_ERROR'
]);
export type RunErrorCode = z.infer<typeof RunErrorCodeSchema>;

export const StepTimingSchema = z.object({
  step: z.string().min(1),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  status: z.enum(['running', 'success', 'failed'])
});
export type StepTiming = z.infer<typeof StepTimingSchema>;

export const RestaurantOptionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  cuisine: z.string().min(1),
  etaMinutes: z.number().int().positive(),
  deliveryFeeCents: z.number().int().nonnegative(),
  serviceFeeCents: z.number().int().nonnegative(),
  menu: z.array(BasketItemSchema).default([])
});
export type RestaurantOption = z.infer<typeof RestaurantOptionSchema>;

export const ApplePayHandoffPayloadSchema = z.object({
  handoffToken: z.string().min(1),
  checkoutUrl: z.string().url(),
  totalCents: z.number().int().nonnegative(),
  currency: z.string().min(3).max(3),
  merchantName: z.string().min(1),
  expiresAt: z.string().datetime(),
  instructions: z.string().min(1),
  qrImageDataUri: z.string().nullable().default(null),
  capturedAt: z.string().datetime().nullable().default(null)
});
export type ApplePayHandoffPayload = z.infer<typeof ApplePayHandoffPayloadSchema>;

export const OrderRunSnapshotSchema = z.object({
  runId: z.string().min(1),
  adapterId: z.string().min(1),
  adapterName: z.string().min(1),
  mode: z.enum(['mock', 'live']),
  state: RunStateSchema,
  restaurantId: z.string().min(1),
  restaurantName: z.string().min(1),
  deliveryAddress: z.string().min(1),
  basket: z.array(BasketItemSchema),
  availableRestaurants: z.array(RestaurantOptionSchema).default([]),
  availablePoolVouchers: z.array(VoucherRecordSchema).default([]),
  cutleryRequested: z.boolean(),
  voucherMode: VoucherModeSchema,
  voucherCode: z.string().nullable(),
  voucherVaultId: z.string().nullable(),
  pricing: PricingBreakdownSchema,
  cleanupJobId: z.string().nullable(),
  cleanupScheduledFor: z.string().datetime().nullable(),
  handoff: ApplePayHandoffPayloadSchema.nullable(),
  proxySessionId: z.string().nullable().default(null),
  storageStateRef: z.string().nullable().default(null),
  errorCode: RunErrorCodeSchema.nullable(),
  errorMessage: z.string().nullable(),
  stepTimings: z.array(StepTimingSchema).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type OrderRunSnapshot = z.infer<typeof OrderRunSnapshotSchema>;

export const RunLogEventSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  timestamp: z.string().datetime(),
  level: z.enum(['info', 'warn', 'error', 'success']),
  step: z.string().min(1),
  message: z.string().min(1)
});
export type RunLogEvent = z.infer<typeof RunLogEventSchema>;
