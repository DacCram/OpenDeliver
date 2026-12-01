import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const schemaMigrations = sqliteTable('schema_migrations', {
  id: text('id').primaryKey(),
  appliedAt: text('applied_at').notNull()
});

export const vouchers = sqliteTable('vouchers', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  label: text('label').notNull(),
  merchantTag: text('merchant_tag').notNull(),
  discountType: text('discount_type').notNull(),
  discountValue: integer('discount_value').notNull(),
  minOrderCents: integer('min_order_cents').notNull().default(0),
  maxDiscountCents: integer('max_discount_cents'),
  expiryNote: text('expiry_note'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  source: text('source').notNull().default('vault'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const runs = sqliteTable('runs', {
  runId: text('run_id').primaryKey(),
  adapterId: text('adapter_id').notNull(),
  state: text('state').notNull(),
  snapshotJson: text('snapshot_json').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const runLogs = sqliteTable('run_logs', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  timestamp: text('timestamp').notNull(),
  level: text('level').notNull(),
  step: text('step').notNull(),
  message: text('message').notNull()
});

export const moduleStates = sqliteTable('module_states', {
  moduleId: text('module_id').primaryKey(),
  cooldownUntil: text('cooldown_until'),
  unavailableReason: text('unavailable_reason'),
  updatedAt: text('updated_at').notNull()
});

export const resourceItems = sqliteTable('resource_items', {
  id: text('id').primaryKey(),
  poolModuleId: text('pool_module_id').notNull(),
  label: text('label').notNull(),
  identifier: text('identifier').notNull(),
  secretValue: text('secret_value').notNull(),
  notes: text('notes'),
  status: text('status').notNull().default('available'),
  claimedAt: text('claimed_at'),
  createdAt: text('created_at').notNull()
});

export const scheduledJobs = sqliteTable('scheduled_jobs', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  moduleId: text('module_id').notNull(),
  runId: text('run_id'),
  status: text('status').notNull(),
  runAt: text('run_at').notNull(),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  lastError: text('last_error'),
  alertActive: integer('alert_active', { mode: 'boolean' }).notNull().default(false),
  payloadJson: text('payload_json').notNull().default('{}'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const generatedCodes = sqliteTable('generated_codes', {
  id: text('id').primaryKey(),
  moduleId: text('module_id').notNull(),
  code: text('code').notNull(),
  merchantTag: text('merchant_tag').notNull(),
  discountSummary: text('discount_summary').notNull(),
  savedToVaultId: text('saved_to_vault_id'),
  createdAt: text('created_at').notNull()
});

export const adapterConfigs = sqliteTable('adapter_configs', {
  adapterId: text('adapter_id').primaryKey(),
  displayName: text('display_name').notNull(),
  baseUrl: text('base_url').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  selectorOverridesJson: text('selector_overrides_json').notNull().default('{}'),
  updatedAt: text('updated_at').notNull()
});
