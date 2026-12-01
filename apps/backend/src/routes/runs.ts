import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import {
  ApplyVoucherRequestSchema,
  ChangeRestaurantRequestSchema,
  StartOrderRunRequestSchema,
  UpdateBasketRequestSchema,
  UpdateCutleryRequestSchema,
  ViewportActionSchema,
  type RunDetailResponse,
  type RunsListResponse
} from '@opendeliver/shared';
import type { OpenDeliverRepository } from '../db/repositories.js';
import type { WorkflowOrchestrator } from '../engine/workflow-orchestrator.js';
import type { EventBroker } from '../sse/event-broker.js';

export function registerRunRoutes(
  app: FastifyInstance,
  deps: {
    repo: OpenDeliverRepository;
    orchestrator: WorkflowOrchestrator;
    eventBroker: EventBroker;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  const { repo, orchestrator, eventBroker, requireOwnerAuth } = deps;

  app.get('/api/runs', { preHandler: requireOwnerAuth }, async (): Promise<RunsListResponse> => {
    const runs = await repo.listRuns();
    return { runs };
  });

  app.get<{ Params: { runId: string } }>(
    '/api/runs/:runId',
    { preHandler: requireOwnerAuth },
    async (request, reply): Promise<RunDetailResponse | void> => {
      const run = await repo.getRun(request.params.runId);
      if (!run) {
        return reply.code(404).send({ error: 'Run not found' });
      }
      const logs = await repo.listRunLogs(request.params.runId);
      return { run, logs };
    }
  );

  app.post('/api/runs', { preHandler: requireOwnerAuth }, async (request, reply) => {
    const parsed = StartOrderRunRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid run request', details: parsed.error.flatten() });
    }
    const run = await orchestrator.startOrderRun(parsed.data);
    return reply.code(201).send({ run });
  });

  app.patch<{ Params: { runId: string } }>(
    '/api/runs/:runId/basket',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const parsed = UpdateBasketRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid basket payload', details: parsed.error.flatten() });
      }
      const run = await orchestrator.updateBasket(request.params.runId, parsed.data.items);
      return { run };
    }
  );

  app.patch<{ Params: { runId: string } }>(
    '/api/runs/:runId/cutlery',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const parsed = UpdateCutleryRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid cutlery payload', details: parsed.error.flatten() });
      }
      const run = await orchestrator.updateCutlery(
        request.params.runId,
        parsed.data.cutleryRequested
      );
      return { run };
    }
  );

  app.patch<{ Params: { runId: string } }>(
    '/api/runs/:runId/voucher',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const parsed = ApplyVoucherRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid voucher payload', details: parsed.error.flatten() });
      }
      const run = await orchestrator.applyVoucher(request.params.runId, parsed.data);
      return { run };
    }
  );

  app.patch<{ Params: { runId: string } }>(
    '/api/runs/:runId/restaurant',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const parsed = ChangeRestaurantRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid restaurant payload', details: parsed.error.flatten() });
      }
      const run = await orchestrator.changeRestaurant(
        request.params.runId,
        parsed.data.restaurantId
      );
      return { run };
    }
  );

  app.post<{ Params: { runId: string } }>(
    '/api/runs/:runId/recheck',
    { preHandler: requireOwnerAuth },
    async (request) => {
      return orchestrator.recheckOrder(request.params.runId);
    }
  );

  app.post<{ Params: { runId: string } }>(
    '/api/runs/:runId/apple-pay',
    { preHandler: requireOwnerAuth },
    async (request) => {
      const run = await orchestrator.initiateApplePayHandoff(request.params.runId);
      return { run };
    }
  );

  app.post<{ Params: { runId: string } }>(
    '/api/runs/:runId/apple-pay/refresh',
    { preHandler: requireOwnerAuth },
    async (request) => {
      const run = await orchestrator.refreshApplePayHandoff(request.params.runId);
      return { run };
    }
  );

  app.post<{ Params: { runId: string } }>(
    '/api/runs/:runId/complete',
    { preHandler: requireOwnerAuth },
    async (request) => {
      const run = await orchestrator.confirmOrderPaid(request.params.runId);
      return { run };
    }
  );

  app.post<{ Params: { runId: string } }>(
    '/api/runs/:runId/cancel',
    { preHandler: requireOwnerAuth },
    async (request) => {
      const run = await orchestrator.cancelOrderRun(request.params.runId);
      return { run };
    }
  );

  app.get<{ Params: { runId: string } }>(
    '/api/runs/:runId/viewport/frame',
    { preHandler: requireOwnerAuth },
    async (request) => {
      const frame = await orchestrator.captureViewportFrame(request.params.runId);
      return { frame };
    }
  );

  app.post<{ Params: { runId: string } }>(
    '/api/runs/:runId/viewport/action',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const parsed = ViewportActionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid viewport action payload',
          details: parsed.error.flatten()
        });
      }
      const frame = await orchestrator.performViewportAction(request.params.runId, parsed.data);
      return { frame };
    }
  );

  app.post<{ Params: { runId: string } }>(
    '/api/runs/:runId/resume',
    { preHandler: requireOwnerAuth },
    async (request) => {
      const run = await orchestrator.resumeOrderRun(request.params.runId);
      return { run };
    }
  );

  app.get<{ Params: { runId: string } }>(
    '/api/runs/:runId/events',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const run = await repo.getRun(request.params.runId);
      if (!run) {
        return reply.code(404).send({ error: 'Run not found' });
      }

      const existingLogs = await repo.listRunLogs(request.params.runId);

      reply.hijack();
      eventBroker.subscribe(request.params.runId, reply.raw);

      for (const log of existingLogs) {
        reply.raw.write(`event: log\ndata: ${JSON.stringify(log)}\n\n`);
      }
      reply.raw.write(`event: state\ndata: ${JSON.stringify(run)}\n\n`);
    }
  );
}
