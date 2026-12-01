import crypto from 'node:crypto';
import type {
  CreateResourceItemInput,
  CreateVoucherInput,
  GeneratedCodeRecord,
  OrderRunSnapshot,
  ResourceItem,
  ResourceItemStatus,
  RunLogEvent,
  ScheduledJobRecord,
  ScheduledJobStatus,
  ScheduledJobType,
  UpdateVoucherInput,
  VoucherRecord
} from '@opendeliver/shared';
import type { DatabaseHandle } from './client.js';

export interface ModuleStateRecord {
  moduleId: string;
  cooldownUntil: string | null;
  unavailableReason: string | null;
  updatedAt: string;
}

export interface StoredAdapterConfig {
  adapterId: string;
  displayName: string;
  baseUrl: string;
  enabled: boolean;
  selectorOverrides: Record<string, unknown>;
  updatedAt: string;
}

interface VoucherRow {
  id: string;
  code: string;
  label: string;
  merchant_tag: string;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  min_order_cents: number;
  max_discount_cents: number | null;
  expiry_note: string | null;
  is_active: boolean | number;
  source: 'vault' | 'pool' | 'inline';
  created_at: string;
  updated_at: string;
}

interface ResourceItemRow {
  id: string;
  pool_module_id: string;
  label: string;
  identifier: string;
  secret_value: string;
  notes: string | null;
  status: ResourceItemStatus;
  claimed_at: string | null;
  created_at: string;
}

interface ScheduledJobRow {
  id: string;
  type: ScheduledJobType;
  module_id: string;
  run_id: string | null;
  status: ScheduledJobStatus;
  run_at: string;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  alert_active: boolean | number;
  payload_json: string;
  created_at: string;
  updated_at: string;
}

interface GeneratedCodeRow {
  id: string;
  module_id: string;
  code: string;
  merchant_tag: string;
  discount_summary: string;
  saved_to_vault_id: string | null;
  created_at: string;
}

type SqlParam = string | number | boolean | null;

function toBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 't' || value === 'true';
}

function mapVoucher(row: VoucherRow): VoucherRecord {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    merchantTag: row.merchant_tag,
    discountType: row.discount_type,
    discountValue: Number(row.discount_value),
    minOrderCents: Number(row.min_order_cents),
    maxDiscountCents:
      row.max_discount_cents === null || row.max_discount_cents === undefined
        ? null
        : Number(row.max_discount_cents),
    expiryNote: row.expiry_note ?? null,
    isActive: toBool(row.is_active),
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapResourceItem(row: ResourceItemRow): ResourceItem {
  return {
    id: row.id,
    poolModuleId: row.pool_module_id,
    label: row.label,
    identifier: row.identifier,
    secretValue: row.secret_value,
    notes: row.notes ?? null,
    status: row.status,
    claimedAt: row.claimed_at ?? null,
    createdAt: row.created_at
  };
}

function mapScheduledJob(row: ScheduledJobRow): ScheduledJobRecord {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payload_json || '{}') as Record<string, unknown>;
  } catch {
    payload = {};
  }
  return {
    id: row.id,
    type: row.type,
    moduleId: row.module_id,
    runId: row.run_id ?? null,
    status: row.status,
    runAt: row.run_at,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    lastError: row.last_error ?? null,
    alertActive: toBool(row.alert_active),
    payload,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapGeneratedCode(row: GeneratedCodeRow): GeneratedCodeRecord {
  return {
    id: row.id,
    moduleId: row.module_id,
    code: row.code,
    merchantTag: row.merchant_tag,
    discountSummary: row.discount_summary,
    savedToVaultId: row.saved_to_vault_id ?? null,
    createdAt: row.created_at
  };
}

/**
 * Dual-dialect repository for all OpenDeliver persistence operations.
 */
export class OpenDeliverRepository {
  constructor(private readonly db: DatabaseHandle) {}

  private boolParam(value: boolean): boolean | number {
    return this.db.dialect === 'postgresql' ? value : value ? 1 : 0;
  }

  private toPgSql(sql: string): string {
    let idx = 0;
    return sql.replace(/\?/g, () => `$${++idx}`);
  }

  private async queryAll<T extends Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T[]> {
    if (this.db.dialect === 'postgresql' && this.db.pg) {
      const result = await this.db.pg.pool.query(this.toPgSql(sql), params);
      return result.rows as T[];
    }
    if (this.db.sqlite) {
      const result = await this.db.sqlite.client.execute({
        sql,
        args: params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p))
      });
      return result.rows as unknown as T[];
    }
    throw new Error('Database handle is not initialized');
  }

  private async queryOne<T extends Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T | null> {
    const rows = await this.queryAll<T>(sql, params);
    return rows[0] ?? null;
  }

  private async execute(sql: string, params: SqlParam[] = []): Promise<number> {
    if (this.db.dialect === 'postgresql' && this.db.pg) {
      const result = await this.db.pg.pool.query(this.toPgSql(sql), params);
      return result.rowCount ?? 0;
    }
    if (this.db.sqlite) {
      const result = await this.db.sqlite.client.execute({
        sql,
        args: params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p))
      });
      return result.rowsAffected;
    }
    throw new Error('Database handle is not initialized');
  }

  // ==================== Vouchers ====================

  async listVouchers(merchantTag?: string): Promise<VoucherRecord[]> {
    const rows = merchantTag
      ? await this.queryAll<VoucherRow & Record<string, unknown>>(
          `SELECT * FROM vouchers WHERE merchant_tag = ? ORDER BY created_at DESC`,
          [merchantTag]
        )
      : await this.queryAll<VoucherRow & Record<string, unknown>>(
          `SELECT * FROM vouchers ORDER BY created_at DESC`
        );
    return rows.map(mapVoucher);
  }

  async getVoucherById(id: string): Promise<VoucherRecord | null> {
    const row = await this.queryOne<VoucherRow & Record<string, unknown>>(
      `SELECT * FROM vouchers WHERE id = ?`,
      [id]
    );
    return row ? mapVoucher(row) : null;
  }

  async createVoucher(
    input: CreateVoucherInput & { id?: string; source?: 'vault' | 'pool' | 'inline' }
  ): Promise<VoucherRecord> {
    const now = new Date().toISOString();
    const id = input.id ?? `vch_${crypto.randomUUID()}`;
    const source = input.source ?? 'vault';

    await this.execute(
      `INSERT INTO vouchers (
        id, code, label, merchant_tag, discount_type, discount_value,
        min_order_cents, max_discount_cents, expiry_note, is_active, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.code,
        input.label,
        input.merchantTag,
        input.discountType,
        input.discountValue,
        input.minOrderCents ?? 0,
        input.maxDiscountCents ?? null,
        input.expiryNote ?? null,
        this.boolParam(input.isActive ?? true),
        source,
        now,
        now
      ]
    );

    const created = await this.getVoucherById(id);
    if (!created) {
      throw new Error('Failed to load created voucher');
    }
    return created;
  }

  async updateVoucher(id: string, input: UpdateVoucherInput): Promise<VoucherRecord | null> {
    const existing = await this.getVoucherById(id);
    if (!existing) {
      return null;
    }
    const now = new Date().toISOString();
    await this.execute(
      `UPDATE vouchers SET
        code = ?,
        label = ?,
        merchant_tag = ?,
        discount_type = ?,
        discount_value = ?,
        min_order_cents = ?,
        max_discount_cents = ?,
        expiry_note = ?,
        is_active = ?,
        updated_at = ?
       WHERE id = ?`,
      [
        input.code ?? existing.code,
        input.label ?? existing.label,
        input.merchantTag ?? existing.merchantTag,
        input.discountType ?? existing.discountType,
        input.discountValue ?? existing.discountValue,
        input.minOrderCents ?? existing.minOrderCents,
        input.maxDiscountCents !== undefined ? input.maxDiscountCents : existing.maxDiscountCents,
        input.expiryNote !== undefined ? input.expiryNote : existing.expiryNote,
        this.boolParam(input.isActive ?? existing.isActive),
        now,
        id
      ]
    );
    return this.getVoucherById(id);
  }

  async deleteVoucher(id: string): Promise<boolean> {
    const affected = await this.execute(`DELETE FROM vouchers WHERE id = ?`, [id]);
    return affected > 0;
  }

  // ==================== Runs & Logs ====================

  async saveRun(snapshot: OrderRunSnapshot): Promise<void> {
    const json = JSON.stringify(snapshot);
    await this.execute(
      `INSERT INTO runs (run_id, adapter_id, state, snapshot_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (run_id) DO UPDATE SET
         adapter_id = EXCLUDED.adapter_id,
         state = EXCLUDED.state,
         snapshot_json = EXCLUDED.snapshot_json,
         updated_at = EXCLUDED.updated_at`,
      [
        snapshot.runId,
        snapshot.adapterId,
        snapshot.state,
        json,
        snapshot.createdAt,
        snapshot.updatedAt
      ]
    );
  }

  async getRun(runId: string): Promise<OrderRunSnapshot | null> {
    const row = await this.queryOne<{ snapshot_json: string }>(
      `SELECT snapshot_json FROM runs WHERE run_id = ?`,
      [runId]
    );
    if (!row) {
      return null;
    }
    return JSON.parse(row.snapshot_json) as OrderRunSnapshot;
  }

  async listRuns(limit = 50): Promise<OrderRunSnapshot[]> {
    const rows = await this.queryAll<{ snapshot_json: string }>(
      `SELECT snapshot_json FROM runs ORDER BY updated_at DESC LIMIT ?`,
      [limit]
    );
    return rows.map((r) => JSON.parse(r.snapshot_json) as OrderRunSnapshot);
  }

  async appendRunLog(event: RunLogEvent): Promise<void> {
    await this.execute(
      `INSERT INTO run_logs (id, run_id, timestamp, level, step, message)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
      [event.id, event.runId, event.timestamp, event.level, event.step, event.message]
    );
  }

  async listRunLogs(runId: string): Promise<RunLogEvent[]> {
    const rows = await this.queryAll<{
      id: string;
      run_id: string;
      timestamp: string;
      level: RunLogEvent['level'];
      step: string;
      message: string;
    }>(
      `SELECT id, run_id, timestamp, level, step, message
       FROM run_logs
       WHERE run_id = ?
       ORDER BY timestamp ASC`,
      [runId]
    );

    return rows.map((row) => ({
      id: row.id,
      runId: row.run_id,
      timestamp: row.timestamp,
      level: row.level,
      step: row.step,
      message: row.message
    }));
  }

  // ==================== Module States ====================

  async getModuleState(moduleId: string): Promise<ModuleStateRecord | null> {
    const row = await this.queryOne<{
      module_id: string;
      cooldown_until: string | null;
      unavailable_reason: string | null;
      updated_at: string;
    }>(`SELECT * FROM module_states WHERE module_id = ?`, [moduleId]);

    if (!row) {
      return null;
    }
    return {
      moduleId: row.module_id,
      cooldownUntil: row.cooldown_until ?? null,
      unavailableReason: row.unavailable_reason ?? null,
      updatedAt: row.updated_at
    };
  }

  async listModuleStates(): Promise<Record<string, ModuleStateRecord>> {
    const rows = await this.queryAll<{
      module_id: string;
      cooldown_until: string | null;
      unavailable_reason: string | null;
      updated_at: string;
    }>(`SELECT * FROM module_states`);

    const result: Record<string, ModuleStateRecord> = {};
    for (const row of rows) {
      result[row.module_id] = {
        moduleId: row.module_id,
        cooldownUntil: row.cooldown_until ?? null,
        unavailableReason: row.unavailable_reason ?? null,
        updatedAt: row.updated_at
      };
    }
    return result;
  }

  async setModuleCooldown(
    moduleId: string,
    cooldownUntil: string | null,
    unavailableReason: string | null = null
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO module_states (module_id, cooldown_until, unavailable_reason, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (module_id) DO UPDATE SET
         cooldown_until = EXCLUDED.cooldown_until,
         unavailable_reason = EXCLUDED.unavailable_reason,
         updated_at = EXCLUDED.updated_at`,
      [moduleId, cooldownUntil, unavailableReason, now]
    );
  }

  async clearModuleCooldown(moduleId: string): Promise<void> {
    await this.setModuleCooldown(moduleId, null, null);
  }

  // ==================== Resource Pool Items ====================

  async listResourceItems(poolModuleId?: string): Promise<ResourceItem[]> {
    const rows = poolModuleId
      ? await this.queryAll<ResourceItemRow & Record<string, unknown>>(
          `SELECT * FROM resource_items WHERE pool_module_id = ? ORDER BY created_at DESC`,
          [poolModuleId]
        )
      : await this.queryAll<ResourceItemRow & Record<string, unknown>>(
          `SELECT * FROM resource_items ORDER BY created_at DESC`
        );
    return rows.map(mapResourceItem);
  }

  async createResourceItem(input: CreateResourceItemInput): Promise<ResourceItem> {
    const id = `res_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO resource_items (
        id, pool_module_id, label, identifier, secret_value, notes, status, claimed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'available', NULL, ?)`,
      [
        id,
        input.poolModuleId,
        input.label,
        input.identifier,
        input.secretValue,
        input.notes ?? null,
        now
      ]
    );
    const created = await this.queryOne<ResourceItemRow & Record<string, unknown>>(
      `SELECT * FROM resource_items WHERE id = ?`,
      [id]
    );
    if (!created) {
      throw new Error('Failed to load created resource item');
    }
    return mapResourceItem(created);
  }

  /**
   * Atomically claim the oldest available resource item for a pool module.
   * Uses a conditional UPDATE with a retry loop on concurrent contention.
   */
  async claimNextResourceItem(poolModuleId: string): Promise<ResourceItem | null> {
    const maxAttempts = 10;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const now = new Date().toISOString();
      const claimed = await this.queryOne<ResourceItemRow & Record<string, unknown>>(
        `UPDATE resource_items
         SET status = 'claimed', claimed_at = ?
         WHERE id = (
           SELECT id FROM resource_items
           WHERE pool_module_id = ? AND status = 'available'
           ORDER BY created_at ASC
           LIMIT 1
         ) AND status = 'available'
         RETURNING id, pool_module_id, label, identifier, secret_value, notes, status, claimed_at, created_at`,
        [now, poolModuleId]
      );
      if (claimed) {
        return mapResourceItem(claimed);
      }
      const remaining = await this.queryOne<{ cnt: number | string }>(
        `SELECT COUNT(*) AS cnt FROM resource_items WHERE pool_module_id = ? AND status = 'available'`,
        [poolModuleId]
      );
      if (!remaining || Number(remaining.cnt) === 0) {
        return null;
      }
    }
    return null;
  }

  async updateResourceItemStatus(
    id: string,
    status: ResourceItemStatus
  ): Promise<ResourceItem | null> {
    const claimedAt = status === 'claimed' ? new Date().toISOString() : null;
    await this.execute(
      `UPDATE resource_items SET status = ?, claimed_at = ? WHERE id = ?`,
      [status, claimedAt, id]
    );
    const row = await this.queryOne<ResourceItemRow & Record<string, unknown>>(
      `SELECT * FROM resource_items WHERE id = ?`,
      [id]
    );
    return row ? mapResourceItem(row) : null;
  }

  async deleteResourceItem(id: string): Promise<boolean> {
    const affected = await this.execute(`DELETE FROM resource_items WHERE id = ?`, [id]);
    return affected > 0;
  }

  async getResourceStockCounts(): Promise<Record<string, number>> {
    const rows = await this.queryAll<{ pool_module_id: string; cnt: number | string }>(
      `SELECT pool_module_id, COUNT(*) AS cnt
       FROM resource_items
       WHERE status = 'available'
       GROUP BY pool_module_id`
    );
    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[row.pool_module_id] = Number(row.cnt);
    }
    return counts;
  }

  // ==================== Scheduled Jobs ====================

  async createScheduledJob(
    job: Omit<ScheduledJobRecord, 'createdAt' | 'updatedAt'> & {
      createdAt?: string;
      updatedAt?: string;
    }
  ): Promise<ScheduledJobRecord> {
    const now = new Date().toISOString();
    const createdAt = job.createdAt ?? now;
    const updatedAt = job.updatedAt ?? now;

    await this.execute(
      `INSERT INTO scheduled_jobs (
        id, type, module_id, run_id, status, run_at, attempts, max_attempts,
        last_error, alert_active, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        job.id,
        job.type,
        job.moduleId,
        job.runId,
        job.status,
        job.runAt,
        job.attempts,
        job.maxAttempts,
        job.lastError,
        this.boolParam(job.alertActive),
        JSON.stringify(job.payload ?? {}),
        createdAt,
        updatedAt
      ]
    );

    const created = await this.getScheduledJob(job.id);
    if (!created) {
      throw new Error('Failed to load created scheduled job');
    }
    return created;
  }

  async getScheduledJob(id: string): Promise<ScheduledJobRecord | null> {
    const row = await this.queryOne<ScheduledJobRow & Record<string, unknown>>(
      `SELECT * FROM scheduled_jobs WHERE id = ?`,
      [id]
    );
    return row ? mapScheduledJob(row) : null;
  }

  async listScheduledJobs(): Promise<ScheduledJobRecord[]> {
    const rows = await this.queryAll<ScheduledJobRow & Record<string, unknown>>(
      `SELECT * FROM scheduled_jobs ORDER BY created_at DESC LIMIT 100`
    );
    return rows.map(mapScheduledJob);
  }

  async listDueJobs(nowIso: string): Promise<ScheduledJobRecord[]> {
    const rows = await this.queryAll<ScheduledJobRow & Record<string, unknown>>(
      `SELECT * FROM scheduled_jobs
       WHERE status IN ('scheduled', 'retrying') AND run_at <= ?
       ORDER BY run_at ASC`,
      [nowIso]
    );
    return rows.map(mapScheduledJob);
  }

  async recoverInterruptedJobs(): Promise<number> {
    const now = new Date().toISOString();
    return this.execute(
      `UPDATE scheduled_jobs
       SET status = 'retrying', updated_at = ?
       WHERE status = 'running'`,
      [now]
    );
  }

  async updateScheduledJob(
    id: string,
    patch: Partial<
      Pick<
        ScheduledJobRecord,
        'status' | 'runAt' | 'attempts' | 'lastError' | 'alertActive' | 'payload'
      >
    >
  ): Promise<ScheduledJobRecord | null> {
    const existing = await this.getScheduledJob(id);
    if (!existing) {
      return null;
    }
    const now = new Date().toISOString();
    await this.execute(
      `UPDATE scheduled_jobs SET
        status = ?,
        run_at = ?,
        attempts = ?,
        last_error = ?,
        alert_active = ?,
        payload_json = ?,
        updated_at = ?
       WHERE id = ?`,
      [
        patch.status ?? existing.status,
        patch.runAt ?? existing.runAt,
        patch.attempts ?? existing.attempts,
        patch.lastError !== undefined ? patch.lastError : existing.lastError,
        this.boolParam(patch.alertActive ?? existing.alertActive),
        JSON.stringify(patch.payload ?? existing.payload),
        now,
        id
      ]
    );
    return this.getScheduledJob(id);
  }

  async countPendingJobs(): Promise<number> {
    const row = await this.queryOne<{ cnt: number | string }>(
      `SELECT COUNT(*) AS cnt FROM scheduled_jobs WHERE status IN ('scheduled', 'retrying', 'running')`
    );
    return row ? Number(row.cnt) : 0;
  }

  async countActiveAlerts(): Promise<number> {
    const row = await this.queryOne<{ cnt: number | string }>(
      `SELECT COUNT(*) AS cnt FROM scheduled_jobs WHERE alert_active = ?`,
      [this.boolParam(true)]
    );
    return row ? Number(row.cnt) : 0;
  }

  // ==================== Generated Codes ====================

  async listGeneratedCodes(limit = 50): Promise<GeneratedCodeRecord[]> {
    const rows = await this.queryAll<GeneratedCodeRow & Record<string, unknown>>(
      `SELECT * FROM generated_codes ORDER BY created_at DESC LIMIT ?`,
      [limit]
    );
    return rows.map(mapGeneratedCode);
  }

  async createGeneratedCode(record: GeneratedCodeRecord): Promise<GeneratedCodeRecord> {
    await this.execute(
      `INSERT INTO generated_codes (
        id, module_id, code, merchant_tag, discount_summary, saved_to_vault_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.moduleId,
        record.code,
        record.merchantTag,
        record.discountSummary,
        record.savedToVaultId,
        record.createdAt
      ]
    );
    return record;
  }

  async markGeneratedCodeSaved(
    id: string,
    voucherId: string
  ): Promise<GeneratedCodeRecord | null> {
    await this.execute(
      `UPDATE generated_codes SET saved_to_vault_id = ? WHERE id = ?`,
      [voucherId, id]
    );
    const row = await this.queryOne<GeneratedCodeRow & Record<string, unknown>>(
      `SELECT * FROM generated_codes WHERE id = ?`,
      [id]
    );
    return row ? mapGeneratedCode(row) : null;
  }

  // ==================== Adapter Config Overrides ====================

  async listAdapterConfigs(): Promise<StoredAdapterConfig[]> {
    const rows = await this.queryAll<{
      adapter_id: string;
      display_name: string;
      base_url: string;
      enabled: boolean | number;
      selector_overrides_json: string;
      updated_at: string;
    }>(`SELECT * FROM adapter_configs ORDER BY adapter_id ASC`);

    return rows.map((row) => ({
      adapterId: row.adapter_id,
      displayName: row.display_name,
      baseUrl: row.base_url,
      enabled: toBool(row.enabled),
      selectorOverrides: JSON.parse(row.selector_overrides_json || '{}') as Record<string, unknown>,
      updatedAt: row.updated_at
    }));
  }

  async getAdapterConfig(adapterId: string): Promise<StoredAdapterConfig | null> {
    const row = await this.queryOne<{
      adapter_id: string;
      display_name: string;
      base_url: string;
      enabled: boolean | number;
      selector_overrides_json: string;
      updated_at: string;
    }>(`SELECT * FROM adapter_configs WHERE adapter_id = ?`, [adapterId]);

    if (!row) {
      return null;
    }

    return {
      adapterId: row.adapter_id,
      displayName: row.display_name,
      baseUrl: row.base_url,
      enabled: toBool(row.enabled),
      selectorOverrides: JSON.parse(row.selector_overrides_json || '{}') as Record<string, unknown>,
      updatedAt: row.updated_at
    };
  }

  async upsertAdapterConfig(record: StoredAdapterConfig): Promise<StoredAdapterConfig> {
    const existing = await this.getAdapterConfig(record.adapterId);
    const json = JSON.stringify(record.selectorOverrides);

    if (existing) {
      await this.execute(
        `UPDATE adapter_configs
         SET display_name = ?, base_url = ?, enabled = ?, selector_overrides_json = ?, updated_at = ?
         WHERE adapter_id = ?`,
        [
          record.displayName,
          record.baseUrl,
          this.boolParam(record.enabled),
          json,
          record.updatedAt,
          record.adapterId
        ]
      );
    } else {
      await this.execute(
        `INSERT INTO adapter_configs (
          adapter_id, display_name, base_url, enabled, selector_overrides_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          record.adapterId,
          record.displayName,
          record.baseUrl,
          this.boolParam(record.enabled),
          json,
          record.updatedAt
        ]
      );
    }

    return record;
  }

  async deleteAdapterConfig(adapterId: string): Promise<boolean> {
    const existing = await this.getAdapterConfig(adapterId);
    if (!existing) {
      return false;
    }
    await this.execute(`DELETE FROM adapter_configs WHERE adapter_id = ?`, [adapterId]);
    return true;
  }
}
