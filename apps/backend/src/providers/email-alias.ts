import crypto from 'node:crypto';
import type { EnvConfig } from '../config/env.js';

export interface GenerateEmailAliasOptions {
  runId?: string;
  prefix?: string;
}

export interface IEmailAliasProvider {
  readonly providerName: string;
  generateAlias(options?: GenerateEmailAliasOptions): Promise<string>;
}

type FetchFn = typeof fetch;

function normalizePrefix(prefix: string | undefined, fallback: string): string {
  const raw = (prefix ?? fallback).trim().toLowerCase();
  const normalized = raw.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return normalized || 'opendeliver';
}

function deterministicShortId(seed: string): string {
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 8);
}

function randomShortId(): string {
  return crypto.randomBytes(4).toString('hex');
}

/**
 * DuckDuckGo Email Protection alias provider.
 * Creates a fresh @duck.com address that forwards to the configured inbox.
 */
export class DuckDuckGoAliasProvider implements IEmailAliasProvider {
  readonly providerName = 'duckduckgo';
  private readonly env: EnvConfig;
  private readonly fetchFn: FetchFn;

  constructor(env: EnvConfig, fetchFn: FetchFn = fetch) {
    this.env = env;
    this.fetchFn = fetchFn;
  }

  async generateAlias(): Promise<string> {
    const token = this.env.DDG_EMAIL_TOKEN.trim();
    if (!token) {
      throw new Error('DDG_EMAIL_TOKEN is not configured for DuckDuckGo email alias generation.');
    }

    const response = await this.fetchFn('https://quack.duckduckgo.com/api/email/addresses', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({})
    });

    if (response.status === 401) {
      throw new Error('DuckDuckGo email alias token is invalid or expired (401). Refresh DDG_EMAIL_TOKEN.');
    }
    if (response.status === 429) {
      throw new Error('DuckDuckGo email alias generation is rate-limited (429). Try again later.');
    }
    if (!response.ok) {
      throw new Error(`DuckDuckGo email alias generation failed with status ${response.status}.`);
    }

    const payload = (await response.json()) as { address?: unknown };
    const rawAddress = typeof payload.address === 'string' ? payload.address.trim() : '';
    const handle = rawAddress.replace(/@duck\.com$/i, '').trim();
    if (!handle || !/^[A-Za-z0-9._-]+$/.test(handle)) {
      throw new Error('DuckDuckGo email alias response did not include a valid address handle.');
    }

    return `${handle}@duck.com`;
  }
}

/**
 * Catch-all domain alias provider for operators who control DNS mail routing.
 */
export class StaticAliasProvider implements IEmailAliasProvider {
  readonly providerName = 'static';
  private readonly env: EnvConfig;

  constructor(env: EnvConfig) {
    this.env = env;
  }

  async generateAlias(options: GenerateEmailAliasOptions = {}): Promise<string> {
    const domain = this.env.EMAIL_CATCHALL_DOMAIN.trim().replace(/^@/, '').toLowerCase();
    if (!domain) {
      throw new Error('EMAIL_CATCHALL_DOMAIN is not configured for static email alias generation.');
    }
    const prefix = normalizePrefix(options.prefix, this.env.EMAIL_ALIAS_PREFIX);
    return `${prefix}-${randomShortId()}@${domain}`;
  }
}

/**
 * Deterministic mock alias provider used in MOCK_MODE and tests.
 */
export class MockAliasProvider implements IEmailAliasProvider {
  readonly providerName = 'mock';

  async generateAlias(options: GenerateEmailAliasOptions = {}): Promise<string> {
    const seed = options.runId?.trim() || options.prefix?.trim() || 'opendeliver';
    return `mock-${deterministicShortId(seed)}@duck.example`;
  }
}

export function createEmailAliasProvider(env: EnvConfig): IEmailAliasProvider {
  if (env.MOCK_MODE || env.EMAIL_ALIAS_PROVIDER === 'mock') {
    return new MockAliasProvider();
  }
  if (env.EMAIL_ALIAS_PROVIDER === 'static') {
    return new StaticAliasProvider(env);
  }
  return new DuckDuckGoAliasProvider(env);
}

export function isEmailAliasConfigured(env: EnvConfig): boolean {
  if (env.MOCK_MODE || env.EMAIL_ALIAS_PROVIDER === 'mock') {
    return true;
  }
  if (env.EMAIL_ALIAS_PROVIDER === 'static') {
    return Boolean(env.EMAIL_CATCHALL_DOMAIN.trim());
  }
  return Boolean(env.DDG_EMAIL_TOKEN.trim());
}
