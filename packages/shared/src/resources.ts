import { z } from 'zod';

export const ResourceItemStatusSchema = z.enum(['available', 'claimed', 'exhausted']);
export type ResourceItemStatus = z.infer<typeof ResourceItemStatusSchema>;

export const ResourceItemSchema = z.object({
  id: z.string().min(1),
  poolModuleId: z.string().min(1),
  label: z.string().min(1).max(120),
  identifier: z.string().min(1).max(240),
  secretValue: z.string().min(1).max(500),
  notes: z.string().max(300).nullable().default(null),
  status: ResourceItemStatusSchema,
  claimedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime()
});
export type ResourceItem = z.infer<typeof ResourceItemSchema>;

export const CreateResourceItemInputSchema = z.object({
  poolModuleId: z.string().trim().min(1),
  label: z.string().trim().min(1).max(120),
  identifier: z.string().trim().min(1).max(240),
  secretValue: z.string().trim().min(1).max(500),
  notes: z.string().trim().max(300).nullable().default(null)
});
export type CreateResourceItemInput = z.infer<typeof CreateResourceItemInputSchema>;

export const InboxMessageSchema = z.object({
  id: z.string().min(1),
  recipient: z.string().min(1),
  sender: z.string().min(1),
  subject: z.string().min(1),
  extractedCode: z.string().nullable(),
  snippet: z.string(),
  receivedAt: z.string().datetime()
});
export type InboxMessage = z.infer<typeof InboxMessageSchema>;

export const GeneratedCodeRecordSchema = z.object({
  id: z.string().min(1),
  moduleId: z.string().min(1),
  code: z.string().min(1),
  merchantTag: z.string().min(1),
  discountSummary: z.string().min(1),
  savedToVaultId: z.string().nullable(),
  createdAt: z.string().datetime()
});
export type GeneratedCodeRecord = z.infer<typeof GeneratedCodeRecordSchema>;
