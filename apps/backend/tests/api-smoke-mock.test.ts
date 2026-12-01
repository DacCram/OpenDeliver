import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrderRunSnapshot, VoucherRecord } from '@opendeliver/shared';
import { buildApp, type AppContext } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';

describe('API Smoke Suite (MOCK_MODE=true)', () => {
  let ctx: AppContext;
  let cookie = '';

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      MOCK_MODE: 'true',
      DATABASE_URL: ':memory:',
      OWNER_ACCESS_SECRET: 'smoke-owner-secret-999',
      SESSION_SECRET: 'smoke-session-secret-0123456789abcdef',
      COOKIE_SECURE: 'false',
      INBOX_PROVIDER: 'mock'
    });
    ctx = await buildApp({ env });

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { secret: 'smoke-owner-secret-999' }
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookie = loginRes.headers['set-cookie'];
    const rawCookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    expect(rawCookie).toBeDefined();
    cookie = rawCookie!.split(';')[0]!;
  });

  afterAll(async () => {
    ctx.scheduler.stop();
    await ctx.app.close();
    await ctx.db.close();
  });

  it('supports Voucher Vault CRUD lifecycle', async () => {
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/vouchers',
      headers: { cookie },
      payload: {
        code: 'VAULT500',
        label: '£5 Off Smoke Test',
        merchantTag: 'delivery-alpha',
        discountType: 'fixed',
        discountValue: 500,
        minOrderCents: 1000,
        maxDiscountCents: null,
        expiryNote: 'Valid for smoke test',
        isActive: true
      }
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json().voucher as VoucherRecord;
    expect(created.code).toBe('VAULT500');

    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/vouchers',
      headers: { cookie }
    });
    expect(listRes.statusCode).toBe(200);
    expect((listRes.json().vouchers as VoucherRecord[]).some((v) => v.id === created.id)).toBe(true);

    const patchRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/vouchers/${created.id}`,
      headers: { cookie },
      payload: { label: '£5 Off Updated' }
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().voucher.label).toBe('£5 Off Updated');

    const deleteRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/vouchers/${created.id}`,
      headers: { cookie }
    });
    expect(deleteRes.statusCode).toBe(200);
  });

  it('executes delivery-alpha order run with basket edits, cutlery, pool/vault vouchers, INVALID_TEST rejection, drift recheck, Apple Pay, and cleanup', async () => {
    // Seed a Vault voucher to apply in custom mode
    const vaultRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/vouchers',
      headers: { cookie },
      payload: {
        code: 'SMOKEVAULT',
        label: '£3 Off Alpha',
        merchantTag: 'delivery-alpha',
        discountType: 'fixed',
        discountValue: 300,
        minOrderCents: 500,
        maxDiscountCents: null,
        expiryNote: null,
        isActive: true
      }
    });
    expect(vaultRes.statusCode).toBe(201);
    const vaultVoucher = vaultRes.json().voucher as VoucherRecord;

    // 1. Start delivery-alpha run on alpha-drift-bistro so recheck triggers drift
    const startRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/runs',
      headers: { cookie },
      payload: {
        adapterId: 'delivery-alpha',
        deliveryAddress: '10 Example High Street, Demo Town',
        restaurantId: 'alpha-drift-bistro',
        scheduleCleanupMinutes: 15
      }
    });
    expect(startRes.statusCode).toBe(201);
    let run = startRes.json().run as OrderRunSnapshot;
    expect(run.adapterId).toBe('delivery-alpha');
    expect(run.mode).toBe('mock');
    expect(run.basket.length).toBeGreaterThan(0);

    // 2. Edit basket item quantity & modifier
    const updatedBasket = run.basket.map((item, idx) =>
      idx === 0
        ? {
            ...item,
            quantity: 2,
            modifiers: item.modifiers.map((m) => ({ ...m, selected: true }))
          }
        : item
    );
    const basketRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/runs/${run.runId}/basket`,
      headers: { cookie },
      payload: { items: updatedBasket }
    });
    expect(basketRes.statusCode).toBe(200);
    run = basketRes.json().run as OrderRunSnapshot;
    expect(run.basket[0]?.quantity).toBe(2);

    // 3. Toggle cutlery
    const cutleryRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/runs/${run.runId}/cutlery`,
      headers: { cookie },
      payload: { cutleryRequested: true }
    });
    expect(cutleryRes.statusCode).toBe(200);
    expect(cutleryRes.json().run.cutleryRequested).toBe(true);

    // 4. Apply pool voucher
    const poolVoucherRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/runs/${run.runId}/voucher`,
      headers: { cookie },
      payload: { mode: 'pool' }
    });
    expect(poolVoucherRes.statusCode).toBe(200);
    expect(poolVoucherRes.json().run.pricing.voucherDiscountCents).toBeGreaterThan(0);

    // 5. Reject INVALID_TEST voucher
    const invalidVoucherRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/runs/${run.runId}/voucher`,
      headers: { cookie },
      payload: { mode: 'custom', voucherCode: 'INVALID_TEST' }
    });
    expect(invalidVoucherRes.statusCode).toBeGreaterThanOrEqual(400);

    // 6. Apply custom Vault voucher
    const customVoucherRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/runs/${run.runId}/voucher`,
      headers: { cookie },
      payload: { mode: 'custom', voucherVaultId: vaultVoucher.id }
    });
    expect(customVoucherRes.statusCode).toBe(200);
    expect(customVoucherRes.json().run.pricing.voucherDiscountCents).toBe(300);

    // 7. Recheck totals + drift detection on alpha-drift-bistro
    const recheckRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${run.runId}/recheck`,
      headers: { cookie }
    });
    expect(recheckRes.statusCode).toBe(200);
    expect(recheckRes.json().drifted).toBe(true);
    expect(recheckRes.json().deltaCents).not.toBe(0);

    // 8. Apple Pay handoff & refresh
    const applePayRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${run.runId}/apple-pay`,
      headers: { cookie }
    });
    expect(applePayRes.statusCode).toBe(200);
    run = applePayRes.json().run as OrderRunSnapshot;
    expect(run.state).toBe('awaiting_apple_pay');
    expect(run.handoff).not.toBeNull();
    expect(run.handoff?.capturedAt).toBeTruthy();

    const refreshRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${run.runId}/apple-pay/refresh`,
      headers: { cookie }
    });
    expect(refreshRes.statusCode).toBe(200);
    expect(refreshRes.json().run.state).toBe('awaiting_apple_pay');

    // 9. Confirm order + verify scheduled cleanup job & immediate trigger
    const completeRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${run.runId}/complete`,
      headers: { cookie }
    });
    expect(completeRes.statusCode).toBe(200);
    expect(completeRes.json().run.state).toBe('completed');

    const jobsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/jobs',
      headers: { cookie }
    });
    expect(jobsRes.statusCode).toBe(200);
    const cleanupJob = (jobsRes.json().jobs as Array<{ id: string; type: string; runId: string | null }>).find(
      (j) => j.runId === run.runId && j.type === 'post_order_cleanup'
    );
    expect(cleanupJob).toBeDefined();

    const triggerRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/jobs/${cleanupJob!.id}/trigger`,
      headers: { cookie }
    });
    expect(triggerRes.statusCode).toBe(200);
    expect(triggerRes.json().job.status).toBe('completed');

    // Clear module cooldown so subsequent tests/runs remain clean
    await ctx.app.inject({
      method: 'POST',
      url: '/api/modules/delivery-alpha/cooldown/clear',
      headers: { cookie }
    });
  });

  it('supports delivery-beta order run and safe cancel setup', async () => {
    const startRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/runs',
      headers: { cookie },
      payload: {
        adapterId: 'delivery-beta',
        deliveryAddress: '22 Demo Avenue'
      }
    });
    expect(startRes.statusCode).toBe(201);
    const run = startRes.json().run as OrderRunSnapshot;
    expect(run.adapterId).toBe('delivery-beta');

    const cancelRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/runs/${run.runId}/cancel`,
      headers: { cookie }
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().run.state).toBe('cancelled');
  });

  it('enforces atomic resource-pool claim protection under concurrent requests', async () => {
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/resources',
      headers: { cookie },
      payload: {
        poolModuleId: 'loyalty-passes-pool',
        label: 'Single Pass',
        identifier: 'pass-user@example.invalid',
        secretValue: 'PASS-CODE-1234',
        notes: 'Atomic claim test'
      }
    });
    expect(createRes.statusCode).toBe(201);

    const [claimA, claimB] = await Promise.all([
      ctx.app.inject({
        method: 'POST',
        url: '/api/resources/loyalty-passes-pool/claim',
        headers: { cookie }
      }),
      ctx.app.inject({
        method: 'POST',
        url: '/api/resources/loyalty-passes-pool/claim',
        headers: { cookie }
      })
    ]);

    const statuses = [claimA.statusCode, claimB.statusCode].sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('fetches mock inbox OTP messages, generates code-workflow promos, saves to vault, and returns run telemetry', async () => {
    const inboxRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/inbox',
      headers: { cookie }
    });
    expect(inboxRes.statusCode).toBe(200);
    expect(inboxRes.json().provider).toBe('mock');
    expect(Array.isArray(inboxRes.json().messages)).toBe(true);
    expect(inboxRes.json().messages.length).toBeGreaterThan(0);

    const genRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/codes/generate',
      headers: { cookie },
      payload: { moduleId: 'promo-code-generator' }
    });
    expect(genRes.statusCode).toBe(201);
    const generated = genRes.json().code as { id: string; code: string };
    expect(generated.code.length).toBeGreaterThan(0);

    const saveRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/codes/${generated.id}/save-to-vault`,
      headers: { cookie }
    });
    expect(saveRes.statusCode).toBe(200);
    expect(saveRes.json().voucher.code).toBe(generated.code);

    const runsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/runs',
      headers: { cookie }
    });
    expect(runsRes.statusCode).toBe(200);
    const runs = runsRes.json().runs as OrderRunSnapshot[];
    expect(runs.length).toBeGreaterThanOrEqual(2);

    const firstRunId = runs[0]!.runId;
    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/runs/${firstRunId}`,
      headers: { cookie }
    });
    expect(detailRes.statusCode).toBe(200);
    expect(Array.isArray(detailRes.json().logs)).toBe(true);

    const sysRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/system/status',
      headers: { cookie }
    });
    expect(sysRes.statusCode).toBe(200);
    expect(sysRes.json().mockMode).toBe(true);
  });
});
