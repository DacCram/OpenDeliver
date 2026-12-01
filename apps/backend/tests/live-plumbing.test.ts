import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSelectorMap } from '../src/adapters/selector-loader.js';
import { parseEnv } from '../src/config/env.js';
import { resolveProxyConfig } from '../src/engine/session-context.js';
import { EncryptedStorageStateStore } from '../src/engine/storage-state-store.js';
import { RestOtpClient } from '../src/providers/inbox-client.js';

describe('Live Automation Plumbing', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.unstubAllGlobals();
    await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
    tempDirs.length = 0;
  });

  it('encrypts, round-trips, and deletes Playwright storageState at rest', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'od-state-'));
    tempDirs.push(dir);

    const store = new EncryptedStorageStateStore({
      STORAGE_STATE_DIR: dir,
      SESSION_SECRET: 'super-secret-session-key-123456'
    });

    const sampleState = {
      cookies: [
        {
          name: 'session_tok',
          value: 'abc123xyz',
          domain: 'alpha-delivery.example.invalid',
          path: '/',
          expires: -1,
          httpOnly: true,
          secure: true,
          sameSite: 'Lax' as const
        }
      ],
      origins: []
    };

    const ref = await store.save('run_test_1', sampleState);
    expect(ref).toBe('file:run_test_1.state.enc');

    const rawDisk = await fs.readFile(path.join(dir, 'run_test_1.state.enc'), 'utf8');
    expect(rawDisk).not.toContain('abc123xyz');

    const loaded = await store.load('run_test_1');
    expect(loaded).toEqual(sampleState);

    const wrongKeyStore = new EncryptedStorageStateStore({
      STORAGE_STATE_DIR: dir,
      SESSION_SECRET: 'different-secret-key-987654321'
    });
    await expect(wrongKeyStore.load('run_test_1')).rejects.toThrow();

    await store.delete('run_test_1');
    expect(await store.load('run_test_1')).toBeNull();
  });

  it('resolves sticky per-run proxy sessions from PROXY_URL_TEMPLATE', () => {
    const proxyA1 = resolveProxyConfig(
      {
        PROXY_URL_TEMPLATE: 'http://user-session-{sessionId}:pass123@proxy.example.invalid:8080',
        PLAYWRIGHT_PROXY_URL: ''
      },
      'run_alpha_1'
    );
    const proxyA2 = resolveProxyConfig(
      {
        PROXY_URL_TEMPLATE: 'http://user-session-{sessionId}:pass123@proxy.example.invalid:8080',
        PLAYWRIGHT_PROXY_URL: ''
      },
      'run_alpha_1'
    );
    const proxyB = resolveProxyConfig(
      {
        PROXY_URL_TEMPLATE: 'http://user-session-{sessionId}:pass123@proxy.example.invalid:8080',
        PLAYWRIGHT_PROXY_URL: ''
      },
      'run_beta_2'
    );

    expect(proxyA1).toEqual({
      server: 'http://proxy.example.invalid:8080',
      username: 'user-session-run_alpha_1',
      password: 'pass123'
    });
    expect(proxyA1).toEqual(proxyA2);
    expect(proxyB?.username).toBe('user-session-run_beta_2');
  });

  it('polls RestOtpClient with regex extraction and guarantees release on failure', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/request')) {
        return new Response(JSON.stringify({ id: 'ch_99', address: 'temp99@otp.example.invalid' }), {
          status: 200
        });
      }
      if (url.includes('/poll/ch_99')) {
        return new Response(
          JSON.stringify({ message: 'Your verification code is 654321 for OpenDeliver' }),
          { status: 200 }
        );
      }
      if (url.includes('/release/ch_99')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const env = parseEnv({
      INBOX_PROVIDER: 'rest-otp',
      OTP_API_BASE_URL: 'https://otp.example.invalid/api',
      OTP_API_KEY: 'test-otp-key',
      OTP_POLL_TIMEOUT_MS: '2000',
      OTP_POLL_INTERVAL_MS: '50'
    });

    const client = new RestOtpClient(env);
    const result = await client.acquireAndWaitForOtp({
      service: 'delivery-alpha'
    });

    expect(result).toEqual({
      code: '654321',
      address: 'temp99@otp.example.invalid'
    });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/release/ch_99'))).toBe(true);

    // Verify release is STILL called when onChannelAllocated fails
    fetchMock.mockClear();
    await expect(
      client.acquireAndWaitForOtp({
        service: 'delivery-alpha',
        onChannelAllocated: async () => {
          throw new Error('UI submit failed');
        }
      })
    ).rejects.toThrow('UI submit failed');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/release/ch_99'))).toBe(true);
  });

  it('validates external JSON selector maps for delivery-alpha and delivery-beta', () => {
    const alpha = loadSelectorMap('delivery-alpha');
    const beta = loadSelectorMap('delivery-beta');

    expect(alpha.urls.checkoutPath).toBeTruthy();
    expect(alpha.paymentModal).toBeTruthy();
    expect(alpha.paymentQrCanvas).toBeTruthy();

    expect(beta.urls.cleanupPath).toBeTruthy();
    expect(beta.paymentModal).toBeTruthy();
    expect(beta.paymentQrCanvas).toBeTruthy();
  });
});
