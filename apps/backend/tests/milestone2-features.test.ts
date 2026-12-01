import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mapNormalizedToViewportPixels } from '@opendeliver/shared';
import { parseEnv } from '../src/config/env.js';
import { buildApp, type AppContext } from '../src/app.js';

const TEST_OWNER_SECRET = 'milestone2-owner-secret-123';
const TEST_SESSION_SECRET = 'milestone2-session-secret-1234567890';

async function loginCookie(ctx: AppContext): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { secret: TEST_OWNER_SECRET }
  });
  expect(res.statusCode).toBe(200);
  const cookieHeader = res.headers['set-cookie'];
  const firstCookie = Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader;
  return (firstCookie ?? '').split(';')[0] ?? '';
}

describe('Milestone 2: Viewport, Adapter Overrides, Diagnostics & DATA_DIR', () => {
  let ctx: AppContext;

  beforeEach(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      MOCK_MODE: 'true',
      OWNER_ACCESS_SECRET: TEST_OWNER_SECRET,
      SESSION_SECRET: TEST_SESSION_SECRET,
      DATABASE_URL: ':memory:',
      DATA_DIR: './data',
      PROXY_URL_TEMPLATE: 'http://user-{sessionId}:supersecretpass@proxy.example.invalid:8080',
      OTP_API_BASE_URL: 'https://otp.example.invalid/api',
      OTP_API_KEY: 'top-secret-otp-key-999'
    });
    ctx = await buildApp({ env });
    await ctx.scheduler.start();
  });

  afterEach(async () => {
    ctx.scheduler.stop();
    await ctx.orchestrator.shutdown();
    await ctx.app.close();
    await ctx.db.close();
  });

  it('resolves unified DATA_DIR paths for SQLite DB and encrypted storageState', () => {
    const env = parseEnv({
      DATA_DIR: '/data',
      OWNER_ACCESS_SECRET: TEST_OWNER_SECRET,
      SESSION_SECRET: TEST_SESSION_SECRET
    });

    expect(env.DATABASE_URL).toBe('file:/data/opendeliver.db');
    expect(env.STORAGE_STATE_DIR).toMatch(/[/\\]data[/\\]states$/);
  });

  it('maps normalized [0,1] viewport ratios to clamped pixel coordinates', () => {
    expect(mapNormalizedToViewportPixels(0, 0, 1280, 800)).toEqual({ x: 0, y: 0 });
    expect(mapNormalizedToViewportPixels(1, 1, 1280, 800)).toEqual({ x: 1279, y: 799 });
    expect(mapNormalizedToViewportPixels(0.5, 0.25, 1000, 500)).toEqual({ x: 500, y: 125 });
    expect(mapNormalizedToViewportPixels(-0.5, 2.5, 800, 600)).toEqual({ x: 0, y: 599 });
  });

  it('requires authentication on viewport, adapter, and diagnostic routes', async () => {
    const unauthViewport = await ctx.app.inject({
      method: 'GET',
      url: '/api/runs/run_missing/viewport/frame'
    });
    expect(unauthViewport.statusCode).toBe(401);

    const unauthAdapters = await ctx.app.inject({
      method: 'GET',
      url: '/api/adapters'
    });
    expect(unauthAdapters.statusCode).toBe(401);

    const unauthDiag = await ctx.app.inject({
      method: 'GET',
      url: '/api/diagnostics/summary'
    });
    expect(unauthDiag.statusCode).toBe(401);
  });

  it('supports interactive MOCK_MODE viewport frame, actions, and resume workflow', async () => {
    const cookie = await loginCookie(ctx);

    const startRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/runs',
      headers: { cookie },
      payload: { adapterId: 'delivery-alpha' }
    });
    expect(startRes.statusCode).toBe(201);
    const runId = startRes.json().run.runId as string;

    const frameRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/runs/${runId}/viewport/frame`,
      headers: { cookie }
    });
    expect(frameRes.statusCode).toBe(200);
    expect(frameRes.json().frame.imageDataUri).toMatch(/^data:image\/svg\+xml;base64,/);

    const clickRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/viewport/action`,
      headers: { cookie },
      payload: { type: 'click', xRatio: 0.5, yRatio: 0.5 }
    });
    expect(clickRes.statusCode).toBe(200);
    expect(clickRes.json().frame.mode).toBe('mock');

    const typeRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/viewport/action`,
      headers: { cookie },
      payload: { type: 'type', text: '123456' }
    });
    expect(typeRes.statusCode).toBe(200);

    const gotoRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/viewport/action`,
      headers: { cookie },
      payload: { type: 'goto', url: 'https://alpha-delivery.example.invalid/verify' }
    });
    expect(gotoRes.statusCode).toBe(200);
    expect(gotoRes.json().frame.pageUrl).toBe('https://alpha-delivery.example.invalid/verify');

    const resumeRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/resume`,
      headers: { cookie }
    });
    expect(resumeRes.statusCode).toBe(200);
    expect(resumeRes.json().run.state).toBe('review_ready');
  });

  it('persists, validates, merges, and resets DB-backed adapter & selector overrides', async () => {
    const cookie = await loginCookie(ctx);

    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/adapters',
      headers: { cookie }
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().adapters.length).toBe(2);

    // Reject invalid selector override (empty required selector string)
    const badRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/adapters/delivery-alpha',
      headers: { cookie },
      payload: {
        selectorOverrides: {
          addressInput: ''
        }
      }
    });
    expect(badRes.statusCode).toBe(400);

    // Save valid override
    const updateRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/adapters/delivery-alpha',
      headers: { cookie },
      payload: {
        displayName: 'Alpha Custom Name',
        baseUrl: 'https://custom-alpha.example.invalid',
        selectorOverrides: {
          addressInput: '#custom-address-field',
          urls: {
            checkoutPath: '/custom-checkout'
          }
        }
      }
    });
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.json().adapter.displayName).toBe('Alpha Custom Name');
    expect(updateRes.json().adapter.effectiveSelectors.addressInput).toBe('#custom-address-field');
    expect(updateRes.json().adapter.effectiveSelectors.urls.checkoutPath).toBe('/custom-checkout');
    expect(updateRes.json().adapter.hasCustomOverride).toBe(true);

    // Verify module descriptor updated live without restart
    const modulesRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/modules',
      headers: { cookie }
    });
    const alphaModule = (modulesRes.json().modules as Array<{ id: string; name: string }>).find(
      (m) => m.id === 'delivery-alpha'
    );
    expect(alphaModule?.name).toBe('Alpha Custom Name');

    // Reset to disk defaults
    const resetRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/adapters/delivery-alpha/reset',
      headers: { cookie }
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json().adapter.displayName).toBe('Delivery Alpha');
    expect(resetRes.json().adapter.hasCustomOverride).toBe(false);
  });

  it('returns masked diagnostics summary and runs provider checks without leaking secrets', async () => {
    const cookie = await loginCookie(ctx);

    const summaryRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/diagnostics/summary',
      headers: { cookie }
    });
    expect(summaryRes.statusCode).toBe(200);
    const summaryText = summaryRes.body;
    expect(summaryText).not.toContain('supersecretpass');
    expect(summaryText).not.toContain('top-secret-otp-key-999');
    expect(summaryRes.json().providers.proxyMasked).toBe('http://proxy.example.invalid:8080');

    const browserRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/diagnostics/browser',
      headers: { cookie }
    });
    expect(browserRes.statusCode).toBe(200);
    expect(browserRes.json().result.status).toBe('ok');

    const imapRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/diagnostics/imap',
      headers: { cookie }
    });
    expect(imapRes.statusCode).toBe(200);
    expect(imapRes.json().result.provider).toBe('imap');

    const otpRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/diagnostics/otp',
      headers: { cookie }
    });
    expect(otpRes.statusCode).toBe(200);
    expect(otpRes.body).not.toContain('top-secret-otp-key-999');
  });
});
