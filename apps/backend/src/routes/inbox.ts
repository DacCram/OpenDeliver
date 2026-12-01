import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { InboxMessagesResponse } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import type { IInboxClient } from '../providers/inbox-client.js';

export function registerInboxRoutes(
  app: FastifyInstance,
  deps: {
    env: EnvConfig;
    inboxClient: IInboxClient;
    requireOwnerAuth: preHandlerHookHandler;
  }
): void {
  app.get<{ Querystring: { recipient?: string } }>(
    '/api/inbox',
    { preHandler: deps.requireOwnerAuth },
    async (request): Promise<InboxMessagesResponse> => {
      const messages = await deps.inboxClient.fetchMessages({
        recipient: request.query.recipient
      });
      return {
        provider: deps.env.INBOX_PROVIDER,
        messages
      };
    }
  );
}
