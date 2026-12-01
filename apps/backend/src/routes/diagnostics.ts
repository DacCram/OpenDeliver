import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { DiagnosticsService } from '../services/diagnostics-service.js';

export function registerDiagnosticsRoutes(
  app: FastifyInstance,
  deps: {
    diagnostics: DiagnosticsService;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  const { diagnostics, requireOwnerAuth } = deps;

  app.get('/api/diagnostics/summary', { preHandler: requireOwnerAuth }, async () => {
    return diagnostics.getSummary();
  });

  app.post('/api/diagnostics/browser', { preHandler: requireOwnerAuth }, async () => {
    return { result: await diagnostics.testBrowser() };
  });

  app.post('/api/diagnostics/imap', { preHandler: requireOwnerAuth }, async () => {
    return { result: await diagnostics.testImap() };
  });

  app.post('/api/diagnostics/email-alias', { preHandler: requireOwnerAuth }, async () => {
    return { result: await diagnostics.testEmailAlias() };
  });

  app.post('/api/diagnostics/otp', { preHandler: requireOwnerAuth }, async () => {
    return { result: await diagnostics.testOtp() };
  });
}
