import crypto from 'node:crypto';
import type { ScheduledJobRecord, ScheduledJobType } from '@opendeliver/shared';
import type { OpenDeliverRepository } from '../db/repositories.js';

export type JobHandler = (job: ScheduledJobRecord) => Promise<void>;

export interface ScheduleJobInput {
  type: ScheduledJobType;
  moduleId: string;
  runId?: string | null;
  runAt: string | Date;
  maxAttempts?: number;
  payload?: Record<string, unknown>;
}

/**
 * Persistent background job scheduler backed by the scheduled_jobs table.
 */
export class JobScheduler {
  private readonly handlers = new Map<ScheduledJobType, JobHandler>();
  private pollTimer: NodeJS.Timeout | null = null;
  private isPolling = false;
  private started = false;

  constructor(
    private readonly repo: OpenDeliverRepository,
    private readonly pollIntervalMs = 5_000
  ) {}

  registerHandler(type: ScheduledJobType, handler: JobHandler): void {
    this.handlers.set(type, handler);
  }

  /**
   * Recover interrupted jobs from previous runs and begin polling for due jobs.
   */
  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;
    await this.repo.recoverInterruptedJobs();
    await this.pollOnce();

    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, this.pollIntervalMs);
    this.pollTimer.unref();
  }

  stop(): void {
    this.started = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async scheduleJob(input: ScheduleJobInput): Promise<ScheduledJobRecord> {
    const runAtIso =
      input.runAt instanceof Date ? input.runAt.toISOString() : input.runAt;

    return this.repo.createScheduledJob({
      id: `job_${crypto.randomUUID()}`,
      type: input.type,
      moduleId: input.moduleId,
      runId: input.runId ?? null,
      status: 'scheduled',
      runAt: runAtIso,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      lastError: null,
      alertActive: false,
      payload: input.payload ?? {}
    });
  }

  async cancelJob(id: string): Promise<ScheduledJobRecord | null> {
    const existing = await this.repo.getScheduledJob(id);
    if (!existing) {
      return null;
    }
    if (existing.status === 'completed' || existing.status === 'cancelled') {
      return existing;
    }
    return this.repo.updateScheduledJob(id, {
      status: 'cancelled',
      alertActive: false
    });
  }

  async triggerNow(id: string): Promise<ScheduledJobRecord | null> {
    const job = await this.repo.getScheduledJob(id);
    if (!job) {
      return null;
    }
    if (job.status === 'completed' || job.status === 'cancelled') {
      return job;
    }
    await this.executeJob(job);
    return this.repo.getScheduledJob(id);
  }

  async dismissAlert(id: string): Promise<ScheduledJobRecord | null> {
    return this.repo.updateScheduledJob(id, { alertActive: false });
  }

  async pollOnce(): Promise<void> {
    if (this.isPolling) {
      return;
    }
    this.isPolling = true;
    try {
      const dueJobs = await this.repo.listDueJobs(new Date().toISOString());
      for (const job of dueJobs) {
        await this.executeJob(job);
      }
    } finally {
      this.isPolling = false;
    }
  }

  private async executeJob(job: ScheduledJobRecord): Promise<void> {
    const handler = this.handlers.get(job.type);
    const nextAttempt = job.attempts + 1;

    await this.repo.updateScheduledJob(job.id, {
      status: 'running',
      attempts: nextAttempt
    });

    if (!handler) {
      await this.handleFailure(job, nextAttempt, `No handler registered for job type "${job.type}"`);
      return;
    }

    try {
      await handler({ ...job, attempts: nextAttempt, status: 'running' });
      await this.repo.updateScheduledJob(job.id, {
        status: 'completed',
        lastError: null,
        alertActive: false
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.handleFailure(job, nextAttempt, message);
    }
  }

  private async handleFailure(
    job: ScheduledJobRecord,
    attempts: number,
    errorMessage: string
  ): Promise<void> {
    if (attempts >= job.maxAttempts) {
      await this.repo.updateScheduledJob(job.id, {
        status: 'failed',
        lastError: errorMessage,
        alertActive: true
      });
      return;
    }

    const backoffMs = Math.min(60_000, 1000 * 2 ** attempts);
    const nextRunAt = new Date(Date.now() + backoffMs).toISOString();

    await this.repo.updateScheduledJob(job.id, {
      status: 'retrying',
      runAt: nextRunAt,
      lastError: errorMessage
    });
  }
}
