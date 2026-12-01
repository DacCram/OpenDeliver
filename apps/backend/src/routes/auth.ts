import type { FastifyInstance } from 'fastify';
import { LoginRequestSchema, type AuthSessionResponse } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import {
  SESSION_COOKIE_NAME,
  buildSessionCookieOptions,
  createSessionToken,
  verifyOwnerSecret,
  verifySessionToken
} from '../auth/session.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: { env: EnvConfig }
): void {
  const { env } = deps;

  app.post(
    '/api/auth/login',
    {
      config: {
        rateLimit: {
          max: env.LOGIN_RATE_LIMIT_MAX,
          timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS
        }
      }
    },
    async (request, reply) => {
      const parsed = LoginRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid login payload' });
      }

      if (!verifyOwnerSecret(parsed.data.secret, env.OWNER_ACCESS_SECRET)) {
        return reply.code(401).send({ error: 'Invalid access secret' });
      }

      const token = createSessionToken(env.SESSION_SECRET);
      const isHttps = request.protocol === 'https';
      reply.setCookie(SESSION_COOKIE_NAME, token, buildSessionCookieOptions(env, isHttps));

      const response: AuthSessionResponse = {
        authenticated: true,
        mockMode: env.MOCK_MODE,
        currency: env.DEFAULT_CURRENCY,
        defaultAddress: env.DEFAULT_DELIVERY_ADDRESS
      };
      return response;
    }
  );

  app.post('/api/auth/logout', async (request, reply) => {
    const isHttps = request.protocol === 'https';
    reply.clearCookie(SESSION_COOKIE_NAME, buildSessionCookieOptions(env, isHttps));
    return { ok: true };
  });

  app.get('/api/auth/session', async (request) => {
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    const session = verifySessionToken(token, env.SESSION_SECRET);
    const response: AuthSessionResponse = {
      authenticated: Boolean(session),
      mockMode: env.MOCK_MODE,
      currency: env.DEFAULT_CURRENCY,
      defaultAddress: env.DEFAULT_DELIVERY_ADDRESS
    };
    return response;
  });
}
