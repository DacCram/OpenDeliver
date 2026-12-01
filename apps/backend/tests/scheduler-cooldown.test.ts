import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseHandle } from '../src/db/client.js';
import { OpenDeliverRepository } from '../src/db/repositories.js';
import { JobScheduler } from '../src/scheduler/job-scheduler.js';

describe('JobScheduler & Module Cooldowns', () => {
  const openDbs: DatabaseHandle[] = [];
  const activeSchedulers: JobScheduler[] = [];

  afterEach(async () => {
    for (const scheduler of activeSchedulers.splice(0)) {
      scheduler.stop();
    }
    for (const db of openDbs.splice(0)) {
      await db.close();
    }
  });

  async function setup(): Promise<{
    repo: OpenDeliverRepository;
    scheduler: JobScheduler;
  }> {
    const db = createDatabase(':memory:');
    openDbs.push(db);
    await db.runMigrations();
    const repo = new OpenDeliverRepository(db);
    const scheduler = new JobScheduler(repo, 60_000);
    activeSchedulers.push(scheduler);
    return { repo, scheduler };
  }

  it('activates a module cooldown and releases it when cooldown_release fires', async () => {
    const { repo, scheduler } = await setup();

    const cooldownUntil = new Date(Date.now() + 60_000).toISOString();
    await repo.setModuleCooldown('delivery-alpha', cooldownUntil, 'Post-order cooldown');

    const lockedState = await repo.getModuleState('delivery-alpha');
    expect(lockedState?.cooldownUntil).toBe(cooldownUntil);
    expect(lockedState?.unavailableReason).toBe('Post-order cooldown');

    scheduler.registerHandler('cooldown_release', async (job) => {
      await repo.clearModuleCooldown(job.moduleId);
    });

    const releaseJob = await scheduler.scheduleJob({
      type: 'cooldown_release',
      moduleId: 'delivery-alpha',
      runAt: new Date(Date.now() - 1_000)
    });

    await scheduler.pollOnce();

    const releasedState = await repo.getModuleState('delivery-alpha');
    expect(releasedState?.cooldownUntil).toBeNull();
    expect(releasedState?.unavailableReason).toBeNull();

    const completedJob = await repo.getScheduledJob(releaseJob.id);
    expect(completedJob?.status).toBe('completed');
  });

  it('recovers interrupted running jobs on scheduler restart', async () => {
    const { repo, scheduler } = await setup();

    const interrupted = await repo.createScheduledJob({
      id: 'job_interrupted_1',
      type: 'post_order_cleanup',
      moduleId: 'delivery-alpha',
      runId: 'run_123',
      status: 'running',
      runAt: new Date(Date.now() - 2_000).toISOString(),
      attempts: 1,
      maxAttempts: 3,
      lastError: null,
      alertActive: false,
      payload: { reason: 'container-restart' }
    });

    const recoveredPayloads: Array<Record<string, unknown>> = [];
    scheduler.registerHandler('post_order_cleanup', async (job) => {
      recoveredPayloads.push(job.payload);
    });

    await scheduler.start();

    expect(recoveredPayloads).toHaveLength(1);
    expect(recoveredPayloads[0]).toEqual({ reason: 'container-restart' });

    const jobAfter = await repo.getScheduledJob(interrupted.id);
    expect(jobAfter?.status).toBe('completed');
    expect(jobAfter?.attempts).toBe(2);
  });

  it('applies retry backoff on failing handler and raises alertActive when maxAttempts reached', async () => {
    const { repo, scheduler } = await setup();

    scheduler.registerHandler('post_order_cleanup', async () => {
      throw new Error('Cleanup hook failed');
    });

    const job = await scheduler.scheduleJob({
      type: 'post_order_cleanup',
      moduleId: 'delivery-beta',
      runAt: new Date(Date.now() - 1_000),
      maxAttempts: 2
    });

    // First attempt -> retrying with future backoff runAt
    await scheduler.pollOnce();
    const afterFirst = await repo.getScheduledJob(job.id);
    expect(afterFirst?.status).toBe('retrying');
    expect(afterFirst?.attempts).toBe(1);
    expect(afterFirst?.alertActive).toBe(false);
    expect(afterFirst?.lastError).toBe('Cleanup hook failed');
    expect(Date.parse(afterFirst!.runAt)).toBeGreaterThan(Date.now());

    // Force due and trigger second (final) attempt -> failed + alertActive
    await repo.updateScheduledJob(job.id, {
      runAt: new Date(Date.now() - 1_000).toISOString()
    });
    await scheduler.pollOnce();

    const afterSecond = await repo.getScheduledJob(job.id);
    expect(afterSecond?.status).toBe('failed');
    expect(afterSecond?.attempts).toBe(2);
    expect(afterSecond?.alertActive).toBe(true);
    expect(afterSecond?.lastError).toBe('Cleanup hook failed');

    const dismissed = await scheduler.dismissAlert(job.id);
    expect(dismissed?.alertActive).toBe(false);
  });

  it('executes immediate cleanup trigger via triggerNow', async () => {
    const { repo, scheduler } = await setup();
    const cleanupSpy = vi.fn(async () => {});

    scheduler.registerHandler('post_order_cleanup', cleanupSpy);

    const futureJob = await scheduler.scheduleJob({
      type: 'post_order_cleanup',
      moduleId: 'delivery-alpha',
      runId: 'run_future',
      runAt: new Date(Date.now() + 30 * 60_000),
      payload: { immediateTest: true }
    });

    const triggered = await scheduler.triggerNow(futureJob.id);
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    expect(triggered?.status).toBe('completed');
    expect(await repo.countPendingJobs()).toBe(0);
  });
});
