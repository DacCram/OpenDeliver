import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { GeneratedCodesResponse } from '@opendeliver/shared';
import type { OpenDeliverRepository } from '../db/repositories.js';
import type { WorkflowOrchestrator } from '../engine/workflow-orchestrator.js';
import type { VoucherService } from '../services/voucher-service.js';

const GenerateCodeBodySchema = z.object({
  moduleId: z.string().trim().min(1)
});

export function registerCodeRoutes(
  app: FastifyInstance,
  deps: {
    repo: OpenDeliverRepository;
    orchestrator: WorkflowOrchestrator;
    voucherService: VoucherService;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  const { repo, orchestrator, voucherService, requireOwnerAuth } = deps;

  app.get(
    '/api/codes',
    { preHandler: requireOwnerAuth },
    async (): Promise<GeneratedCodesResponse> => {
      const codes = await repo.listGeneratedCodes();
      return { codes };
    }
  );

  app.post('/api/codes/generate', { preHandler: requireOwnerAuth }, async (request, reply) => {
    const parsed = GenerateCodeBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid code generation request' });
    }
    const code = await orchestrator.runCodeWorkflow(parsed.data.moduleId);
    return reply.code(201).send({ code });
  });

  app.post<{ Params: { id: string } }>(
    '/api/codes/:id/save-to-vault',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const codes = await repo.listGeneratedCodes(200);
      const record = codes.find((c) => c.id === request.params.id);
      if (!record) {
        return reply.code(404).send({ error: 'Generated code not found' });
      }
      if (record.savedToVaultId) {
        const existingVoucher = await voucherService.getVoucher(record.savedToVaultId);
        if (existingVoucher) {
          return { code: record, voucher: existingVoucher };
        }
      }

      const voucher = await voucherService.createVoucher({
        code: record.code,
        label: record.discountSummary,
        merchantTag: record.merchantTag,
        discountType: 'fixed',
        discountValue: 500,
        minOrderCents: 0,
        maxDiscountCents: null,
        expiryNote: `Saved from ${record.moduleId}`,
        isActive: true
      });

      const updated = await repo.markGeneratedCodeSaved(record.id, voucher.id);
      return { code: updated ?? record, voucher };
    }
  );
}
