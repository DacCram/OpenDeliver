import { ImapFlow } from 'imapflow';
import type { InboxMessage } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import { AdapterError } from '../adapters/merchant-adapter.js';

export interface FetchInboxOptions {
  recipient?: string;
  recipientAlias?: string;
  limit?: number;
}

export interface IInboxClient {
  readonly providerName: string;
  fetchMessages(options?: FetchInboxOptions): Promise<InboxMessage[]>;
}

const DEFAULT_OTP_REGEX = '\\b(\\d{4,8})\\b';

function compileOtpRegex(pattern?: string): RegExp {
  const source = pattern && pattern.trim().length > 0 ? pattern.trim() : DEFAULT_OTP_REGEX;
  return new RegExp(source, 'i');
}

function extractOtpCode(text: string, regex: RegExp): string | null {
  const match = regex.exec(text);
  if (!match) {
    return null;
  }
  return match[1] ?? match[0] ?? null;
}

export function extractEmailAddresses(value: string): string[] {
  const matches = value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [];
  return Array.from(new Set(matches.map((address) => address.trim().toLowerCase())));
}

export function parseRecipientHeaders(rawText: string): string[] {
  const headerBlock = rawText.split(/\r?\n\r?\n/, 1)[0] ?? '';
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
  const recipients: string[] = [];

  for (const line of unfolded.split(/\r?\n/)) {
    const separatorIndex = line.indexOf(':');
    if (separatorIndex <= 0) {
      continue;
    }
    const name = line.slice(0, separatorIndex).trim().toLowerCase();
    if (name !== 'to' && name !== 'delivered-to') {
      continue;
    }
    recipients.push(...extractEmailAddresses(line.slice(separatorIndex + 1)));
  }

  return Array.from(new Set(recipients));
}

export function messageMatchesRecipientAlias(
  candidates: Iterable<string>,
  recipientAlias: string | undefined
): boolean {
  const alias = recipientAlias?.trim().toLowerCase();
  if (!alias) {
    return true;
  }
  for (const candidate of candidates) {
    if (candidate.trim().toLowerCase() === alias) {
      return true;
    }
  }
  return false;
}

export function getJsonPathValue(payload: unknown, path: string | undefined): unknown {
  const trimmed = path?.trim();
  if (!trimmed) {
    return undefined;
  }

  let current: unknown = payload;
  for (const segment of trimmed.split('.')) {
    if (segment.length === 0 || current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return undefined;
      }
      current = current[index];
      continue;
    }
    if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[segment];
      continue;
    }
    return undefined;
  }

  return current;
}

function stringifyJsonPathValue(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

export function formatOtpAuthHeader(
  template: string | undefined,
  apiKey: string | undefined
): Record<string, string> {
  const key = apiKey?.trim();
  const rawTemplate = template?.trim();
  if (!key || !rawTemplate) {
    return {};
  }

  const rendered = rawTemplate.replaceAll('{apiKey}', key);
  const separatorIndex = rendered.indexOf(':');
  if (separatorIndex <= 0) {
    return { Authorization: rendered };
  }

  const headerName = rendered.slice(0, separatorIndex).trim();
  const headerValue = rendered.slice(separatorIndex + 1).trim();
  if (!headerName || !headerValue) {
    return {};
  }
  return { [headerName]: headerValue };
}

/**
 * IMAP-backed inbox reader for extracting verification codes from inbound emails.
 */
export class ImapInboxClient implements IInboxClient {
  readonly providerName = 'imap';
  private readonly env: EnvConfig;
  private readonly otpRegex: RegExp;

  constructor(env: EnvConfig) {
    this.env = env;
    this.otpRegex = compileOtpRegex(env.IMAP_OTP_REGEX);
  }

  async fetchMessages(options: FetchInboxOptions = {}): Promise<InboxMessage[]> {
    const host = this.env.IMAP_HOST?.trim();
    const user = this.env.IMAP_USER?.trim();
    const pass = this.env.IMAP_PASS?.trim();

    if (!host || !user || !pass) {
      throw new Error('IMAP inbox provider is selected but IMAP_HOST, IMAP_USER, or IMAP_PASS is not configured.');
    }

    const limit = Math.max(1, Math.min(options.limit ?? 20, 50));
    const client = new ImapFlow({
      host,
      port: this.env.IMAP_PORT ?? 993,
      secure: this.env.IMAP_SECURE ?? true,
      auth: { user, pass },
      logger: false
    });

    await client.connect();
    const messages: InboxMessage[] = [];

    try {
      const lock = await client.getMailboxLock(this.env.IMAP_MAILBOX || 'INBOX');
      try {
        const mailbox = client.mailbox;
        const total = mailbox && typeof mailbox === 'object' ? mailbox.exists : 0;
        if (total === 0) {
          return [];
        }

        const startSeq = Math.max(1, total - limit + 1);
        for await (const msg of client.fetch(`${startSeq}:*`, {
          envelope: true,
          source: true
        })) {
          const rawText = msg.source ? msg.source.toString('utf8') : '';
          const envelopeRecipients = (msg.envelope?.to ?? [])
            .map((entry) => entry.address?.trim().toLowerCase())
            .filter((address): address is string => Boolean(address));
          const recipientCandidates = Array.from(
            new Set([...envelopeRecipients, ...parseRecipientHeaders(rawText)])
          );
          const recipientAlias = options.recipientAlias?.trim().toLowerCase();
          if (recipientAlias && !messageMatchesRecipientAlias(recipientCandidates, recipientAlias)) {
            continue;
          }
          if (!recipientAlias && options.recipient) {
            const needle = options.recipient.trim().toLowerCase();
            if (!recipientCandidates.some((candidate) => candidate.includes(needle))) {
              continue;
            }
          }

          const toAddress = recipientAlias ?? recipientCandidates[0] ?? user;
          const normalizedSnippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 220);
          const subject = msg.envelope?.subject ?? '(No Subject)';
          const sender = msg.envelope?.from?.[0]?.address ?? 'unknown@sender.invalid';
          const extractedCode =
            extractOtpCode(subject, this.otpRegex) ?? extractOtpCode(rawText, this.otpRegex);

          messages.push({
            id: String(msg.uid ?? msg.seq),
            recipient: toAddress,
            sender,
            subject,
            extractedCode,
            snippet: normalizedSnippet || subject,
            receivedAt: (msg.envelope?.date ?? new Date()).toISOString()
          });
        }
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => undefined);
    }

    return messages.reverse();
  }

  async waitForCode(
    options: {
      recipientAlias?: string;
      timeoutMs?: number;
      intervalMs?: number;
      limit?: number;
    } = {}
  ): Promise<{ code: string; message: InboxMessage }> {
    const timeoutMs = options.timeoutMs ?? 60_000;
    const intervalMs = options.intervalMs ?? 3_000;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() <= deadline) {
      const messages = await this.fetchMessages({
        recipientAlias: options.recipientAlias,
        limit: options.limit ?? 20
      });
      const match = messages.find((message) => message.extractedCode);
      if (match?.extractedCode) {
        return { code: match.extractedCode, message: match };
      }
      if (Date.now() + intervalMs > deadline) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }

    throw new AdapterError(
      'OTP_TIMEOUT',
      options.recipientAlias
        ? `Timed out after ${timeoutMs}ms waiting for a verification code for ${options.recipientAlias}.`
        : `Timed out after ${timeoutMs}ms waiting for a verification code.`
    );
  }
}

/**
 * HTTP webhook-backed inbox reader supporting optional bearer token authentication.
 */
export class WebhookInboxClient implements IInboxClient {
  readonly providerName = 'webhook';
  private readonly env: EnvConfig;

  constructor(env: EnvConfig) {
    this.env = env;
  }

  async fetchMessages(options: FetchInboxOptions = {}): Promise<InboxMessage[]> {
    const baseUrl = this.env.INBOX_WEBHOOK_URL?.trim();
    if (!baseUrl) {
      throw new Error('Webhook inbox provider is selected but INBOX_WEBHOOK_URL is not configured.');
    }

    const url = new URL(baseUrl);
    const recipient = options.recipientAlias ?? options.recipient;
    if (recipient) {
      url.searchParams.set('recipient', recipient);
    }
    if (options.recipientAlias) {
      url.searchParams.set('recipientAlias', options.recipientAlias);
    }
    if (options.limit !== undefined) {
      url.searchParams.set('limit', String(options.limit));
    }

    const headers: Record<string, string> = {
      Accept: 'application/json'
    };
    const token = this.env.INBOX_WEBHOOK_TOKEN?.trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(url.toString(), { headers });
    if (!response.ok) {
      throw new Error(`Webhook inbox request failed with status ${response.status}`);
    }

    const payload = (await response.json()) as { messages?: InboxMessage[] } | InboxMessage[];
    const list = Array.isArray(payload) ? payload : (payload.messages ?? []);
    const limit = options.limit ?? 20;
    return list.slice(0, limit);
  }
}

export interface RestOtpChannel {
  id: string;
  address: string;
}

/**
 * Generic, environment-configured REST OTP inbox/verification client.
 * Supports channel allocation, polling with backoff, regex extraction, and guaranteed release.
 */
export class RestOtpClient implements IInboxClient {
  readonly providerName = 'rest-otp';
  private readonly env: EnvConfig;
  private readonly otpRegex: RegExp;
  private readonly recentMessages: InboxMessage[] = [];

  constructor(env: EnvConfig) {
    this.env = env;
    this.otpRegex = compileOtpRegex(env.OTP_CODE_REGEX);
  }

  private buildUrl(pathTemplate: string, id?: string): string {
    const baseUrl = this.env.OTP_API_BASE_URL.trim().replace(/\/+$/, '');
    if (!baseUrl) {
      throw new Error('REST OTP provider is selected but OTP_API_BASE_URL is not configured.');
    }
    const normalizedPath = pathTemplate.startsWith('/') ? pathTemplate : `/${pathTemplate}`;
    const resolvedPath = id
      ? normalizedPath.replaceAll('{id}', encodeURIComponent(id))
      : normalizedPath;
    return `${baseUrl}${resolvedPath}`;
  }

  private buildHeaders(hasBody = false): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json'
    };
    if (hasBody) {
      headers['Content-Type'] = 'application/json';
    }
    return {
      ...headers,
      ...formatOtpAuthHeader(this.env.OTP_AUTH_HEADER, this.env.OTP_API_KEY)
    };
  }

  private resolveMethod(
    specific: 'GET' | 'POST' | undefined,
    fallback: 'GET' | 'POST'
  ): 'GET' | 'POST' {
    return specific ?? this.env.OTP_HTTP_METHOD ?? fallback;
  }

  async requestChannel(params: { service?: string; recipient?: string } = {}): Promise<RestOtpChannel> {
    const method = this.resolveMethod(this.env.OTP_REQUEST_METHOD, 'POST');
    const url = new URL(this.buildUrl(this.env.OTP_REQUEST_PATH));
    if (method === 'GET') {
      if (params.service) {
        url.searchParams.set('service', params.service);
      }
      if (params.recipient) {
        url.searchParams.set('recipient', params.recipient);
      }
    }

    const response = await fetch(url.toString(), {
      method,
      headers: this.buildHeaders(method === 'POST'),
      ...(method === 'POST' ? { body: JSON.stringify(params) } : {})
    });

    if (!response.ok) {
      throw new Error(`REST OTP request failed with status ${response.status}`);
    }

    const payload = (await response.json()) as Record<string, unknown>;

    const id =
      stringifyJsonPathValue(getJsonPathValue(payload, this.env.OTP_ID_JSON_PATH)) ??
      stringifyJsonPathValue(getJsonPathValue(payload, 'requestId')) ??
      '';
    const address =
      stringifyJsonPathValue(getJsonPathValue(payload, this.env.OTP_PHONE_JSON_PATH)) ??
      stringifyJsonPathValue(getJsonPathValue(payload, 'phone')) ??
      stringifyJsonPathValue(getJsonPathValue(payload, 'email')) ??
      stringifyJsonPathValue(getJsonPathValue(payload, 'recipient')) ??
      '';
    if (!id || !address) {
      throw new Error('REST OTP request response missing id or address.');
    }

    return { id, address };
  }

  async pollForCode(
    id: string,
    options: { timeoutMs?: number; intervalMs?: number } = {}
  ): Promise<{ code: string; rawText: string }> {
    const timeoutMs = options.timeoutMs ?? this.env.OTP_POLL_TIMEOUT_MS;
    const baseIntervalMs = options.intervalMs ?? this.env.OTP_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeoutMs;
    let attempt = 0;

    while (Date.now() <= deadline) {
      attempt += 1;
      const method = this.resolveMethod(this.env.OTP_POLL_METHOD, 'GET');
      const url = this.buildUrl(this.env.OTP_POLL_PATH, id);
      const response = await fetch(url, {
        method,
        headers: this.buildHeaders(method === 'POST'),
        ...(method === 'POST' ? { body: JSON.stringify({ id }) } : {})
      });

      if (response.ok) {
        const payload = (await response.json()) as Record<string, unknown>;
        const codePathValue = stringifyJsonPathValue(
          getJsonPathValue(payload, this.env.OTP_CODE_JSON_PATH)
        );
        const legacyText = ['code', 'otp', 'message', 'text', 'body']
          .map((path) => stringifyJsonPathValue(getJsonPathValue(payload, path)))
          .filter((v): v is string => Boolean(v))
          .join(' ');
        const rawText = [codePathValue, legacyText, JSON.stringify(payload)]
          .filter((v): v is string => Boolean(v && v.trim().length > 0))
          .join(' ');

        const extracted =
          (codePathValue ? (extractOtpCode(codePathValue, this.otpRegex) ?? codePathValue) : null) ??
          extractOtpCode(rawText, this.otpRegex);
        if (extracted) {
          const recipient =
            stringifyJsonPathValue(getJsonPathValue(payload, 'recipient')) ?? id;
          const sender =
            stringifyJsonPathValue(getJsonPathValue(payload, 'sender')) ?? 'rest-otp-provider';
          this.recentMessages.unshift({
            id: `otp_${id}_${Date.now()}`,
            recipient,
            sender,
            subject: `Verification code ${extracted}`,
            extractedCode: extracted,
            snippet: rawText.slice(0, 220) || `Code: ${extracted}`,
            receivedAt: new Date().toISOString()
          });
          if (this.recentMessages.length > 50) {
            this.recentMessages.length = 50;
          }
          return { code: extracted, rawText };
        }
      } else if (response.status >= 500) {
        // Transient upstream error; continue bounded retry until deadline
      } else if (response.status !== 202 && response.status !== 404) {
        throw new Error(`REST OTP poll failed with status ${response.status}`);
      }

      const waitMs = Math.min(10_000, Math.round(baseIntervalMs * Math.min(2, 1 + (attempt - 1) * 0.25)));
      if (Date.now() + waitMs > deadline) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    throw new AdapterError(
      'OTP_TIMEOUT',
      `Timed out after ${timeoutMs}ms waiting for verification code on channel "${id}".`
    );
  }

  async releaseChannel(id: string): Promise<void> {
    const method = this.resolveMethod(this.env.OTP_RELEASE_METHOD, 'POST');
    const url = this.buildUrl(this.env.OTP_RELEASE_PATH, id);
    await fetch(url, {
      method,
      headers: this.buildHeaders(method === 'POST'),
      ...(method === 'POST' ? { body: JSON.stringify({ id }) } : {})
    }).catch(() => undefined);
  }

  /**
   * Allocates an OTP channel, invokes the trigger callback, polls for the code,
   * and guarantees channel release in all success/failure paths.
   */
  async acquireAndWaitForOtp(params: {
    service?: string;
    recipient?: string;
    onChannelAllocated?: (address: string) => Promise<void>;
  }): Promise<{ code: string; address: string }> {
    const channel = await this.requestChannel({
      service: params.service,
      recipient: params.recipient
    });

    try {
      if (params.onChannelAllocated) {
        await params.onChannelAllocated(channel.address);
      }
      const result = await this.pollForCode(channel.id);
      return { code: result.code, address: channel.address };
    } finally {
      await this.releaseChannel(channel.id);
    }
  }

  async fetchMessages(options: FetchInboxOptions = {}): Promise<InboxMessage[]> {
    const limit = Math.max(1, options.limit ?? 20);
    const recipient = options.recipientAlias ?? options.recipient;
    const filtered = recipient
      ? this.recentMessages.filter((msg) =>
          msg.recipient.toLowerCase().includes(recipient.trim().toLowerCase())
        )
      : this.recentMessages;
    return filtered.slice(0, limit);
  }
}

/**
 * Deterministic mock inbox client for local development and MOCK_MODE testing.
 */
export class MockInboxClient implements IInboxClient {
  readonly providerName = 'mock';

  async fetchMessages(options: FetchInboxOptions = {}): Promise<InboxMessage[]> {
    const now = Date.now();
    const sampleMessages: InboxMessage[] = [
      {
        id: 'mock-msg-1',
        recipient: 'pool-pass-01@opendeliver.local',
        sender: 'noreply@merchant-alpha.example',
        subject: 'Your verification code is 482910',
        extractedCode: '482910',
        snippet: 'Use one-time verification code 482910 to confirm your loyalty pass sign-in.',
        receivedAt: new Date(now - 90_000).toISOString()
      },
      {
        id: 'mock-msg-2',
        recipient: 'pool-pass-02@opendeliver.local',
        sender: 'security@merchant-beta.example',
        subject: 'Sign-in code: 739104',
        extractedCode: '739104',
        snippet: 'Enter 739104 within 10 minutes to authorize your checkout session.',
        receivedAt: new Date(now - 240_000).toISOString()
      },
      {
        id: 'mock-msg-3',
        recipient: 'pool-pass-01@opendeliver.local',
        sender: 'alerts@loyalty-pool.example',
        subject: 'Loyalty pass activated',
        extractedCode: null,
        snippet: 'Your monthly delivery pass benefits are active for eligible orders.',
        receivedAt: new Date(now - 600_000).toISOString()
      }
    ];

    const recipient = options.recipientAlias ?? options.recipient;
    const filtered = recipient
      ? sampleMessages.filter((msg) =>
          msg.recipient.toLowerCase().includes(recipient.trim().toLowerCase())
        )
      : sampleMessages;

    const limit = Math.max(1, options.limit ?? 20);
    return filtered.slice(0, limit);
  }
}

/**
 * Instantiates the configured inbox provider based on environment settings.
 */
export function createInboxClient(env: EnvConfig): IInboxClient {
  const provider = env.INBOX_PROVIDER ?? (env.MOCK_MODE ? 'mock' : 'imap');

  switch (provider) {
    case 'imap':
      return new ImapInboxClient(env);
    case 'webhook':
      return new WebhookInboxClient(env);
    case 'rest-otp':
      return new RestOtpClient(env);
    case 'mock':
    default:
      return new MockInboxClient();
  }
}
