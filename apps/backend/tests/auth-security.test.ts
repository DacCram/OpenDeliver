import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';

describe('Auth & Security Hardening', () => {
  const contexts: AppContext[] = [];

  afterEach(async () => {
    for (const ctx of contexts.splice(0)) {
      ctx.scheduler.stop();
      await ctx.app.close();
      await ctx.db.close();
    }
  });

  async function createTestApp(overrides: Record<string, string> = {}): Promise<AppContext> {
    const env = parseEnv({
      NODE_ENV: 'test',
      MOCK_MODE: 'true',
      DATABASE_URL: ':memory:',
      OWNER_ACCESS_SECRET: 'test-owner-secret-12345',
      SESSION_SECRET: 'test-session-secret-1234567890abcdef',
      COOKIE_SECURE: 'false',
      LOGIN_RATE_LIMIT_MAX: '10',
      LOGIN_RATE_LIMIT_WINDOW_MS: '60000',
      ...overrides
    });
    const ctx = await buildApp({ env });
    contexts.push(ctx);
    return ctx;
  }

  it('allows public access to /healthz and /readyz and sets Helmet headers', async () => {
    const { app } = await createTestApp();

    const healthz = await app.inject({ method: 'GET', url: '/healthz' });
    expect(healthz.statusCode).toBe(200);
    expect(healthz.json()).toEqual({ status: 'ok' });
    expect(healthz.headers['x-content-type-options']).toBe('nosniff');

    const readyz = await app.inject({ method: 'GET', url: '/readyz' });
    expect(readyz.statusCode).toBe(200);
    expect(readyz.json()).toEqual({ status: 'ready', dialect: 'sqlite' });
  });

  it('returns 401 on protected /api/modules without a valid session cookie', async () => {
    const { app } = await createTestApp();

    const res = await app.inject({ method: 'GET', url: '/api/modules' });
    expect(res.statusCode).toBe(401);
  });

  it('issues HttpOnly SameSite=Lax session cookie on valid login and grants access', async () => {
    const { app } = await createTestApp();

    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { secret: 'wrong-secret' }
    });
    expect(badLogin.statusCode).toBe(401);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { secret: 'test-owner-secret-12345' }
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().authenticated).toBe(true);

    const setCookieHeader = login.headers['set-cookie'];
    const cookieStr = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
    expect(cookieStr).toBeDefined();
    expect(cookieStr).toContain('od_session=');
    expect(cookieStr).toContain('HttpOnly');
    expect(cookieStr).toContain('SameSite=Lax');
    expect(cookieStr).toContain('Path=/');

    const sessionCookie = cookieStr!.split(';')[0]!;
    const modulesRes = await app.inject({
      method: 'GET',
      url: '/api/modules',
      headers: { cookie: sessionCookie }
    });
    expect(modulesRes.statusCode).toBe(200);
    expect(Array.isArray(modulesRes.json().modules)).toBe(true);
  });

  it('enforces login rate limiting with 429 Too Many Requests', async () => {
    const { app } = await createTestApp({
      LOGIN_RATE_LIMIT_MAX: '3',
      LOGIN_RATE_LIMIT_WINDOW_MS: '60000'
    });

    for (let i = 0; i < 3; i += 1) {
      const attempt = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { secret: 'wrong-secret' }
      });
      expect(attempt.statusCode).toBe(401);
    }

    const blocked = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { secret: 'wrong-secret' }
    });
    expect(blocked.statusCode).toBe(429);
  });
});
