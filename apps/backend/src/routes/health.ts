import type { FastifyInstance } from 'fastify';
import type { DatabaseHandle } from '../db/client.js';
import type { OpenDeliverRepository } from '../db/repositories.js';

export function registerHealthRoutes(
  app: FastifyInstance,
  deps: { db: DatabaseHandle; repo: OpenDeliverRepository }
): void {
  app.get('/healthz', async () => {
    return { status: 'ok' };
  });

  app.get('/readyz', async (_request, reply) => {
    try {
      await deps.repo.countPendingJobs();
      return { status: 'ready', dialect: deps.db.dialect };
    } catch {
      return reply.code(503).send({ status: 'not_ready' });
    }
  });
}
