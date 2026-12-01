import { z } from 'zod';

export const ModuleArchetypeSchema = z.enum([
  'order-workflow',
  'resource-pool',
  'code-workflow'
]);
export type ModuleArchetype = z.infer<typeof ModuleArchetypeSchema>;

export const ModuleAvailabilityStatusSchema = z.enum([
  'ready',
  'cooling_down',
  'out_of_stock',
  'unavailable'
]);
export type ModuleAvailabilityStatus = z.infer<typeof ModuleAvailabilityStatusSchema>;

export const ModuleDescriptorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  archetype: ModuleArchetypeSchema,
  description: z.string(),
  merchantTag: z.string().min(1),
  defaultCooldownSeconds: z.number().int().nonnegative(),
  supportsCustomVouchers: z.boolean().default(false),
  supportsInboxViewer: z.boolean().default(false),
  enabled: z.boolean().default(true)
});
export type ModuleDescriptor = z.infer<typeof ModuleDescriptorSchema>;

export const ModuleRuntimeViewSchema = ModuleDescriptorSchema.extend({
  status: ModuleAvailabilityStatusSchema,
  cooldownUntil: z.string().datetime().nullable(),
  stockCount: z.number().int().nonnegative().nullable(),
  unavailableReason: z.string().nullable()
});
export type ModuleRuntimeView = z.infer<typeof ModuleRuntimeViewSchema>;
