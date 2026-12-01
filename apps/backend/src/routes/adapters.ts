import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import {
  UpdateAdapterConfigRequestSchema,
  type AdaptersListResponse
} from '@opendeliver/shared';
import { ZodError } from 'zod';
import type { OpenDeliverRepository } from '../db/repositories.js';
import type { PluginRegistry } from '../plugins/registry.js';

export function registerAdapterRoutes(
  app: FastifyInstance,
  deps: {
    registry: PluginRegistry;
    repo: OpenDeliverRepository;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  const { registry, repo, requireOwnerAuth } = deps;

  app.get('/api/adapters', { preHandler: requireOwnerAuth }, async (): Promise<AdaptersListResponse> => {
    const adapters = registry.listOrderWorkflows().map((adapter) => adapter.getAdapterConfigSnapshot());
    return { adapters };
  });

  app.put<{ Params: { adapterId: string } }>(
    '/api/adapters/:adapterId',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const adapter = registry.getOrderWorkflow(request.params.adapterId);
      if (!adapter) {
        return reply.code(404).send({ error: 'Adapter not found' });
      }

      const parsed = UpdateAdapterConfigRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid adapter configuration payload',
          details: parsed.error.flatten()
        });
      }

      const current = adapter.getAdapterConfigSnapshot();
      const now = new Date().toISOString();
      const nextDisplayName = parsed.data.displayName ?? current.displayName;
      const nextBaseUrl = parsed.data.baseUrl ?? current.baseUrl;
      const nextEnabled = parsed.data.enabled ?? current.enabled;
      const nextOverrides = parsed.data.selectorOverrides ?? current.selectorOverrides;

      try {
        adapter.applyRuntimeOverride({
          displayName: nextDisplayName,
          baseUrl: nextBaseUrl,
          enabled: nextEnabled,
          selectorOverrides: nextOverrides,
          updatedAt: now
        });
      } catch (err) {
        if (err instanceof ZodError) {
          return reply.code(400).send({
            error: 'Selector override failed schema validation',
            details: err.flatten()
          });
        }
        throw err;
      }

      registry.syncOrderWorkflowDescriptor(adapter.descriptor.id);

      await repo.upsertAdapterConfig({
        adapterId: adapter.descriptor.id,
        displayName: nextDisplayName,
        baseUrl: nextBaseUrl,
        enabled: nextEnabled,
        selectorOverrides: nextOverrides,
        updatedAt: now
      });

      return { adapter: adapter.getAdapterConfigSnapshot() };
    }
  );

  app.post<{ Params: { adapterId: string } }>(
    '/api/adapters/:adapterId/reset',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const adapter = registry.getOrderWorkflow(request.params.adapterId);
      if (!adapter) {
        return reply.code(404).send({ error: 'Adapter not found' });
      }

      adapter.resetRuntimeOverride();
      registry.syncOrderWorkflowDescriptor(adapter.descriptor.id);
      await repo.deleteAdapterConfig(adapter.descriptor.id);

      return { adapter: adapter.getAdapterConfigSnapshot() };
    }
  );
}
