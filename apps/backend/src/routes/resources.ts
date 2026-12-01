import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import {
  CreateResourceItemInputSchema,
  ResourceItemStatusSchema,
  type ResourceItemsResponse
} from '@opendeliver/shared';
import type { OpenDeliverRepository } from '../db/repositories.js';

const UpdateStatusBodySchema = z.object({
  status: ResourceItemStatusSchema
});

export function registerResourceRoutes(
  app: FastifyInstance,
  deps: {
    repo: OpenDeliverRepository;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  const { repo, requireOwnerAuth } = deps;

  app.get<{ Querystring: { poolModuleId?: string } }>(
    '/api/resources',
    { preHandler: requireOwnerAuth },
    async (request): Promise<ResourceItemsResponse> => {
      const items = await repo.listResourceItems(request.query.poolModuleId);
      return { items };
    }
  );

  app.post('/api/resources', { preHandler: requireOwnerAuth }, async (request, reply) => {
    const parsed = CreateResourceItemInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid resource item payload', details: parsed.error.flatten() });
    }
    const item = await repo.createResourceItem(parsed.data);
    return reply.code(201).send({ item });
  });

  app.post<{ Params: { poolModuleId: string } }>(
    '/api/resources/:poolModuleId/claim',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const item = await repo.claimNextResourceItem(request.params.poolModuleId);
      if (!item) {
        return reply.code(409).send({ error: 'No available resource items in pool' });
      }
      return { item };
    }
  );

  app.patch<{ Params: { id: string } }>(
    '/api/resources/:id/status',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const parsed = UpdateStatusBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid status payload', details: parsed.error.flatten() });
      }
      const item = await repo.updateResourceItemStatus(request.params.id, parsed.data.status);
      if (!item) {
        return reply.code(404).send({ error: 'Resource item not found' });
      }
      return { item };
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/resources/:id',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const deleted = await repo.deleteResourceItem(request.params.id);
      if (!deleted) {
        return reply.code(404).send({ error: 'Resource item not found' });
      }
      return { ok: true };
    }
  );
}
