import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import {
  CreateVoucherInputSchema,
  UpdateVoucherInputSchema,
  type VouchersListResponse
} from '@opendeliver/shared';
import type { VoucherService } from '../services/voucher-service.js';

export function registerVoucherRoutes(
  app: FastifyInstance,
  deps: {
    voucherService: VoucherService;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  const { voucherService, requireOwnerAuth } = deps;

  app.get<{ Querystring: { merchantTag?: string } }>(
    '/api/vouchers',
    { preHandler: requireOwnerAuth },
    async (request): Promise<VouchersListResponse> => {
      const allVouchers = await voucherService.listVouchers();
      const tag = request.query.merchantTag?.trim();
      const vouchers = tag
        ? allVouchers.filter((v) => v.merchantTag === tag)
        : allVouchers;
      return { vouchers };
    }
  );

  app.post('/api/vouchers', { preHandler: requireOwnerAuth }, async (request, reply) => {
    const parsed = CreateVoucherInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid voucher payload', details: parsed.error.flatten() });
    }
    const voucher = await voucherService.createVoucher(parsed.data);
    return reply.code(201).send({ voucher });
  });

  app.patch<{ Params: { id: string } }>(
    '/api/vouchers/:id',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const parsed = UpdateVoucherInputSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid voucher update', details: parsed.error.flatten() });
      }
      const voucher = await voucherService.updateVoucher(request.params.id, parsed.data);
      if (!voucher) {
        return reply.code(404).send({ error: 'Voucher not found' });
      }
      return { voucher };
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/vouchers/:id',
    { preHandler: requireOwnerAuth },
    async (request, reply) => {
      const deleted = await voucherService.deleteVoucher(request.params.id);
      if (!deleted) {
        return reply.code(404).send({ error: 'Voucher not found' });
      }
      return { ok: true };
    }
  );
}
