import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { ScheduledJobsResponse } from '@opendeliver/shared';
import type { OpenDeliverRepository } from '../db/repositories.js';
import type { JobScheduler } from '../scheduler/job-scheduler.js';

export function registerJobRoutes(
  app: FastifyInstance,
  deps: {
    repo: OpenDeliverRepository;
    scheduler: JobScheduler;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  const { repo, scheduler, requireOwnerAuth } = deps;

  app.get(
    '/api/jobs',
    { preHandler: requireOwnerAuth },
    async (): Promise<ScheduledJobsResponse> => {
      const jobs = await repo.listScheduledJobs();
      return { jobs };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/jobs/:id/trigger',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const job = await scheduler.triggerNow(request.params.id);
      if (!job) {
        return reply.code(404).send({ error: 'Job not found' });
      }
      return { job };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/jobs/:id/cancel',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const job = await scheduler.cancelJob(request.params.id);
      if (!job) {
        return reply.code(404).send({ error: 'Job not found' });
      }
      return { job };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/jobs/:id/dismiss-alert',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const job = await scheduler.dismissAlert(request.params.id);
      if (!job) {
        return reply.code(404).send({ error: 'Job not found' });
      }
      return { job };
    }
  );
}
