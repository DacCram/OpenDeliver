import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import {
  parseBlockedResourceTypes,
  shouldBlockBandwidthRequest
} from '../src/engine/session-context.js';
import {
  DuckDuckGoAliasProvider,
  MockAliasProvider,
  StaticAliasProvider
} from '../src/providers/email-alias.js';
import {
  RestOtpClient,
  formatOtpAuthHeader,
  getJsonPathValue,
  messageMatchesRecipientAlias,
  parseRecipientHeaders
} from '../src/providers/inbox-client.js';

describe('Email alias, IMAP filtering, bandwidth saver, and REST OTP upgrades', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('generates a DuckDuckGo alias from the address handle', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ address: 'quiet-river-42' }), { status: 200 })
    );
    const env = parseEnv({
      MOCK_MODE: 'false',
      EMAIL_ALIAS_PROVIDER: 'duckduckgo',
      DDG_EMAIL_TOKEN: 'placeholder-token'
    });

    const provider = new DuckDuckGoAliasProvider(env, fetchMock as typeof fetch);
    await expect(provider.generateAlias()).resolves.toBe('quiet-river-42@duck.com');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://quack.duckduckgo.com/api/email/addresses',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer placeholder-token' })
      })
    );
  });

  it('reports DuckDuckGo missing, expired, and rate-limited token states clearly', async () => {
    const missingEnv = parseEnv({ MOCK_MODE: 'false', DDG_EMAIL_TOKEN: '' });
    await expect(new DuckDuckGoAliasProvider(missingEnv).generateAlias()).rejects.toThrow(
      'DDG_EMAIL_TOKEN is not configured'
    );

    const env = parseEnv({ MOCK_MODE: 'false', DDG_EMAIL_TOKEN: 'placeholder-token' });
    const unauthorized = new DuckDuckGoAliasProvider(
      env,
      vi.fn(async () => new Response('unauthorized', { status: 401 })) as typeof fetch
    );
    await expect(unauthorized.generateAlias()).rejects.toThrow('invalid or expired (401)');

    const rateLimited = new DuckDuckGoAliasProvider(
      env,
      vi.fn(async () => new Response('rate limited', { status: 429 })) as typeof fetch
    );
    await expect(rateLimited.generateAlias()).rejects.toThrow('rate-limited (429)');
  });

  it('generates static catch-all and deterministic mock aliases', async () => {
    const staticEnv = parseEnv({
      MOCK_MODE: 'false',
      EMAIL_ALIAS_PROVIDER: 'static',
      EMAIL_CATCHALL_DOMAIN: 'aliases.example.invalid',
      EMAIL_ALIAS_PREFIX: 'run'
    });
    await expect(new StaticAliasProvider(staticEnv).generateAlias()).resolves.toMatch(
      /^run-[a-f0-9]{8}@aliases\.example\.invalid$/
    );

    const mock = new MockAliasProvider();
    const first = await mock.generateAlias({ runId: 'run_123' });
    const second = await mock.generateAlias({ runId: 'run_123' });
    expect(first).toBe(second);
    expect(first).toMatch(/^mock-[a-f0-9]{8}@duck\.example$/);
  });

  it('matches IMAP recipient aliases from To and Delivered-To headers', () => {
    const raw = [
      'From: Sender <sender@example.invalid>',
      'To: Account Holder <holder@example.invalid>',
      'Delivered-To: fresh-alias@duck.com',
      'Subject: Verification code 123456',
      '',
      'Your code is 123456.'
    ].join('\r\n');

    const recipients = parseRecipientHeaders(raw);
    expect(recipients).toEqual(['holder@example.invalid', 'fresh-alias@duck.com']);
    expect(messageMatchesRecipientAlias(recipients, 'fresh-alias@duck.com')).toBe(true);
    expect(messageMatchesRecipientAlias(recipients, 'other-alias@duck.com')).toBe(false);
  });

  it('blocks heavy and tracker requests while allowing payment and QR flows', () => {
    const blocked = parseBlockedResourceTypes('media,font');

    expect(
      shouldBlockBandwidthRequest(
        { url: 'https://cdn.example.invalid/video.mp4', resourceType: 'media' },
        blocked
      )
    ).toBe(true);
    expect(
      shouldBlockBandwidthRequest(
        { url: 'https://cdn.example.invalid/font.woff2', resourceType: 'font' },
        blocked
      )
    ).toBe(true);
    expect(
      shouldBlockBandwidthRequest(
        { url: 'https://www.google-analytics.com/g/collect', resourceType: 'script' },
        blocked
      )
    ).toBe(true);
    expect(
      shouldBlockBandwidthRequest(
        { url: 'https://checkout.example.invalid/payment/qr', resourceType: 'image' },
        blocked
      )
    ).toBe(false);
    expect(
      shouldBlockBandwidthRequest(
        { url: 'https://merchant.example.invalid/app.js', resourceType: 'script' },
        blocked
      )
    ).toBe(false);
    expect(
      shouldBlockBandwidthRequest(
        { url: 'https://merchant.example.invalid/challenge', resourceType: 'document' },
        blocked
      )
    ).toBe(false);
  });

  it('extracts nested JSON paths and formats configurable OTP auth headers', () => {
    const payload = { sms: [{ code: '123456' }], data: { id: 'ch_1' } };
    expect(getJsonPathValue(payload, 'sms.0.code')).toBe('123456');
    expect(getJsonPathValue(payload, 'data.id')).toBe('ch_1');
    expect(getJsonPathValue(payload, 'sms.2.code')).toBeUndefined();

    expect(formatOtpAuthHeader('Authorization: Bearer {apiKey}', 'placeholder-key')).toEqual({
      Authorization: 'Bearer placeholder-key'
    });
    expect(formatOtpAuthHeader('X-API-Key: {apiKey}', 'placeholder-key')).toEqual({
      'X-API-Key': 'placeholder-key'
    });
  });

  it('uses JSON-path REST OTP fields with a configurable auth header', async () => {
    const seenHeaders: Record<string, string>[] = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      if (url.endsWith('/request')) {
        return new Response(
          JSON.stringify({ data: { id: 'ch_json', phone: '+10000000000' } }),
          { status: 200 }
        );
      }
      if (url.includes('/poll/ch_json')) {
        return new Response(JSON.stringify({ sms: [{ code: '246810' }] }), { status: 200 });
      }
      if (url.includes('/release/ch_json')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const env = parseEnv({
      INBOX_PROVIDER: 'rest-otp',
      OTP_API_BASE_URL: 'https://otp.example.invalid/api',
      OTP_API_KEY: 'placeholder-key',
      OTP_AUTH_HEADER: 'X-API-Key: {apiKey}',
      OTP_REQUEST_METHOD: 'POST',
      OTP_POLL_METHOD: 'POST',
      OTP_RELEASE_METHOD: 'POST',
      OTP_ID_JSON_PATH: 'data.id',
      OTP_PHONE_JSON_PATH: 'data.phone',
      OTP_CODE_JSON_PATH: 'sms.0.code',
      OTP_POLL_TIMEOUT_MS: '2000',
      OTP_POLL_INTERVAL_MS: '50'
    });

    const client = new RestOtpClient(env);
    await expect(client.acquireAndWaitForOtp({ service: 'delivery-alpha' })).resolves.toEqual({
      code: '246810',
      address: '+10000000000'
    });
    expect(seenHeaders.every((headers) => headers['X-API-Key'] === 'placeholder-key')).toBe(true);
    expect(seenHeaders.some((headers) => 'Authorization' in headers)).toBe(false);
  });
});
