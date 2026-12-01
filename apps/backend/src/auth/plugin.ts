import type { FastifyReply, FastifyRequest } from 'fastify';
import type { EnvConfig } from '../config/env.js';
import { SESSION_COOKIE_NAME, verifySessionToken } from './session.js';

/**
 * Create a Fastify preHandler enforcing single-owner cookie authentication.
 */
export function createRequireOwnerAuth(env: EnvConfig) {
  return async function requireOwnerAuth(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    const session = verifySessionToken(token, env.SESSION_SECRET);
    if (!session) {
      await reply.code(401).send({ error: 'Unauthorized' });
    }
  };
}
