import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { SystemStatusResponse } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import type { DatabaseHandle } from '../db/client.js';
import type { OpenDeliverRepository } from '../db/repositories.js';
import type { SessionContextService } from '../engine/session-context.js';

export function registerSystemRoutes(
  app: FastifyInstance,
  deps: {
    env: EnvConfig;
    db: DatabaseHandle;
    repo: OpenDeliverRepository;
    sessionContextService: SessionContextService;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  app.get(
    '/api/system/status',
    { preHandler: deps.requireOwnerAuth },
    async (): Promise<SystemStatusResponse> => {
      const [pendingJobsCount, activeAlertsCount] = await Promise.all([
        deps.repo.countPendingJobs(),
        deps.repo.countActiveAlerts()
      ]);

      return {
        mockMode: deps.env.MOCK_MODE,
        dbDialect: deps.db.dialect,
        inboxProvider: deps.env.INBOX_PROVIDER,
        activeBrowserContexts: deps.sessionContextService.getActiveContextCount(),
        pendingJobsCount,
        activeAlertsCount
      };
    }
  );
}
