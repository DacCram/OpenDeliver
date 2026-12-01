import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type {
  ModuleAvailabilityStatus,
  ModuleRuntimeView,
  ModulesListResponse
} from '@opendeliver/shared';
import type { OpenDeliverRepository } from '../db/repositories.js';
import type { PluginRegistry } from '../plugins/registry.js';

export function registerModuleRoutes(
  app: FastifyInstance,
  deps: {
    registry: PluginRegistry;
    repo: OpenDeliverRepository;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  app.get(
    '/api/modules',
    { preHandler: deps.requireOwnerAuth },
    async (): Promise<ModulesListResponse> => {
      const [descriptors, states, stockCounts] = await Promise.all([
        Promise.resolve(deps.registry.listModules()),
        deps.repo.listModuleStates(),
        deps.repo.getResourceStockCounts()
      ]);

      const nowMs = Date.now();
      const modules: ModuleRuntimeView[] = descriptors.map((descriptor) => {
        const state = states[descriptor.id];
        const cooldownUntil = state?.cooldownUntil ?? null;
        const unavailableReason = state?.unavailableReason ?? null;
        const stockCount =
          descriptor.archetype === 'resource-pool' ? (stockCounts[descriptor.id] ?? 0) : null;

        let status: ModuleAvailabilityStatus = 'ready';
        if (!descriptor.enabled || unavailableReason) {
          status = 'unavailable';
        } else if (cooldownUntil && new Date(cooldownUntil).getTime() > nowMs) {
          status = 'cooling_down';
        } else if (descriptor.archetype === 'resource-pool' && (stockCount ?? 0) === 0) {
          status = 'out_of_stock';
        }

        return {
          ...descriptor,
          status,
          cooldownUntil,
          stockCount,
          unavailableReason
        };
      });

      return { modules };
    }
  );

  app.post<{ Params: { moduleId: string } }>(
    '/api/modules/:moduleId/cooldown/clear',
    { preHandler: deps.requireOwnerAuth },
    async (request) => {
      await deps.repo.clearModuleCooldown(request.params.moduleId);
      return { ok: true };
    }
  );
}
