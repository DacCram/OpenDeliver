import { z } from 'zod';

export const VoucherModeSchema = z.enum(['none', 'pool', 'custom']);
export type VoucherMode = z.infer<typeof VoucherModeSchema>;

export const VoucherDiscountTypeSchema = z.enum(['percentage', 'fixed']);
export type VoucherDiscountType = z.infer<typeof VoucherDiscountTypeSchema>;

export const VoucherRecordSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  merchantTag: z.string().min(1).max(64),
  discountType: VoucherDiscountTypeSchema,
  /** Percentage in whole numbers (e.g. 20 = 20%) or fixed amount in minor units (cents/pence) */
  discountValue: z.number().int().positive(),
  minOrderCents: z.number().int().nonnegative().default(0),
  maxDiscountCents: z.number().int().positive().nullable().default(null),
  expiryNote: z.string().max(240).nullable().default(null),
  isActive: z.boolean().default(true),
  source: z.enum(['vault', 'pool', 'inline']).default('vault'),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type VoucherRecord = z.infer<typeof VoucherRecordSchema>;

export const CreateVoucherInputSchema = z.object({
  code: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  merchantTag: z.string().trim().min(1).max(64),
  discountType: VoucherDiscountTypeSchema,
  discountValue: z.number().int().positive(),
  minOrderCents: z.number().int().nonnegative().default(0),
  maxDiscountCents: z.number().int().positive().nullable().default(null),
  expiryNote: z.string().trim().max(240).nullable().default(null),
  isActive: z.boolean().default(true)
});
export type CreateVoucherInput = z.infer<typeof CreateVoucherInputSchema>;

export const UpdateVoucherInputSchema = CreateVoucherInputSchema.partial();
export type UpdateVoucherInput = z.infer<typeof UpdateVoucherInputSchema>;

export const BasketItemModifierSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  priceCents: z.number().int().nonnegative(),
  selected: z.boolean().default(true)
});
export type BasketItemModifier = z.infer<typeof BasketItemModifierSchema>;

export const BasketItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  unitPriceCents: z.number().int().nonnegative(),
  modifiers: z.array(BasketItemModifierSchema).default([]),
  notes: z.string().max(240).nullable().default(null)
});
export type BasketItem = z.infer<typeof BasketItemSchema>;

export const PricingBreakdownSchema = z.object({
  currency: z.string().min(3).max(3).default('GBP'),
  subtotalCents: z.number().int().nonnegative(),
  deliveryFeeCents: z.number().int().nonnegative(),
  serviceFeeCents: z.number().int().nonnegative(),
  voucherDiscountCents: z.number().int().nonnegative(),
  totalCents: z.number().int().nonnegative()
});
export type PricingBreakdown = z.infer<typeof PricingBreakdownSchema>;
