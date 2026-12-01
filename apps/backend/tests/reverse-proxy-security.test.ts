import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { buildApp, type AppContext } from '../src/app.js';
import {
  SessionContextService,
  shouldBlockBandwidthRequest
} from '../src/engine/session-context.js';
import { RestOtpClient } from '../src/providers/inbox-client.js';

const TEST_OWNER_SECRET = 'proxy-audit-owner-secret-123';
const TEST_SESSION_SECRET = 'proxy-audit-session-secret-123456';

describe('Reverse-Proxy Security, Bandwidth Rollup & Env Wiring', () => {
  let ctx: AppContext;

  beforeEach(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      MOCK_MODE: 'true',
      TRUST_PROXY: 'true',
      COOKIE_SECURE: 'false',
      OWNER_ACCESS_SECRET: TEST_OWNER_SECRET,
      SESSION_SECRET: TEST_SESSION_SECRET,
      DATABASE_URL: ':memory:',
      LOGIN_RATE_LIMIT_MAX: '2',
      LOGIN_RATE_LIMIT_WINDOW_MS: '60000'
    });
    ctx = await buildApp({ env });
    await ctx.scheduler.start();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    ctx.scheduler.stop();
    await ctx.orchestrator.shutdown();
    await ctx.app.close();
    await ctx.db.close();
  });

  it('sets Secure cookie when X-Forwarded-Proto is https behind Caddy or Cloudflare Tunnel', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '198.51.100.10'
      },
      payload: { secret: TEST_OWNER_SECRET }
    });

    expect(loginRes.statusCode).toBe(200);
    const rawCookie = String(loginRes.headers['set-cookie']);
    expect(rawCookie).toContain('HttpOnly');
    expect(rawCookie).toContain('SameSite=Lax');
    expect(rawCookie).toContain('Secure');

    const logoutRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '198.51.100.10'
      }
    });
    expect(logoutRes.statusCode).toBe(200);
    expect(String(logoutRes.headers['set-cookie'])).toContain('Secure');
  });

  it('isolates login rate limiting per client IP via X-Forwarded-For when TRUST_PROXY=true', async () => {
    for (let i = 0; i < 2; i += 1) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: { secret: 'wrong-secret' }
      });
      expect(res.statusCode).toBe(401);
    }

    const blockedIp = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-forwarded-for': '203.0.113.10' },
      payload: { secret: TEST_OWNER_SECRET }
    });
    expect(blockedIp.statusCode).toBe(429);

    const otherClientIp = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-forwarded-for': '203.0.113.20' },
      payload: { secret: TEST_OWNER_SECRET }
    });
    expect(otherClientIp.statusCode).toBe(200);
  });

  it('allowlists Apple Pay assets in bandwidth saver and archives stats on close', async () => {
    const blockedSet = new Set(['media', 'font', 'image']);
    expect(
      shouldBlockBandwidthRequest(
        { url: 'https://cdn.example.invalid/assets/apple-pay-qr.png', resourceType: 'image' },
        blockedSet
      )
    ).toBe(false);
    expect(
      shouldBlockBandwidthRequest(
        { url: 'https://cdn.example.invalid/assets/hero.mp4', resourceType: 'media' },
        blockedSet
      )
    ).toBe(true);

    const env = parseEnv({
      BROWSER_HEADLESS: 'false',
      PLAYWRIGHT_HEADLESS: 'true',
      PROXY_SAVE_BANDWIDTH: 'true'
    });
    expect(env.BROWSER_HEADLESS).toBe(false);

    const svc = new SessionContextService(env);
    await svc.closeRunContext('nonexistent');
    expect(svc.getBandwidthSaverStatus().enabled).toBe(true);
  });

  it('honors OTP_HTTP_METHOD when per-endpoint method overrides are unset', async () => {
    const fetchMock = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      expect(init?.method).toBe('GET');
      return new Response(JSON.stringify({ id: 'ch_get_1', address: 'user@otp.example' }), {
        status: 200
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const env = parseEnv({
      INBOX_PROVIDER: 'rest-otp',
      OTP_API_BASE_URL: 'https://otp.example.invalid/api',
      OTP_HTTP_METHOD: 'GET'
    });

    const client = new RestOtpClient(env);
    const channel = await client.requestChannel({ service: 'delivery-alpha' });
    expect(channel.id).toBe('ch_get_1');
  });
});
