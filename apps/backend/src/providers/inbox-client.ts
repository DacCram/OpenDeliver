import { ImapFlow } from 'imapflow';
import type { InboxMessage } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import { AdapterError } from '../adapters/merchant-adapter.js';

export interface FetchInboxOptions {
  recipient?: string;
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
          const toAddress = msg.envelope?.to?.[0]?.address ?? user;
          if (
            options.recipient &&
            !toAddress.toLowerCase().includes(options.recipient.trim().toLowerCase())
          ) {
            continue;
          }

          const rawText = msg.source ? msg.source.toString('utf8') : '';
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
    if (options.recipient) {
      url.searchParams.set('recipient', options.recipient);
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
    const apiKey = this.env.OTP_API_KEY.trim();
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
      headers['X-API-Key'] = apiKey;
    }
    return headers;
  }

  async requestChannel(params: { service?: string; recipient?: string } = {}): Promise<RestOtpChannel> {
    const url = this.buildUrl(this.env.OTP_REQUEST_PATH);
    const response = await fetch(url, {
      method: 'POST',
      headers: this.buildHeaders(true),
      body: JSON.stringify(params)
    });

    if (!response.ok) {
      throw new Error(`REST OTP request failed with status ${response.status}`);
    }

    const payload = (await response.json()) as {
      id?: string | number;
      requestId?: string | number;
      address?: string;
      phone?: string;
      email?: string;
      recipient?: string;
    };

    const id = String(payload.id ?? payload.requestId ?? '');
    const address = payload.address ?? payload.phone ?? payload.email ?? payload.recipient ?? '';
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
      const url = this.buildUrl(this.env.OTP_POLL_PATH, id);
      const response = await fetch(url, {
        method: 'GET',
        headers: this.buildHeaders(false)
      });

      if (response.ok) {
        const payload = (await response.json()) as {
          code?: string | null;
          otp?: string | null;
          message?: string | null;
          text?: string | null;
          body?: string | null;
          sender?: string | null;
          recipient?: string | null;
          status?: string | null;
        };

        const rawText = [payload.code, payload.otp, payload.message, payload.text, payload.body]
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .join(' ');

        const directCode =
          typeof payload.code === 'string' && payload.code.trim()
            ? payload.code.trim()
            : typeof payload.otp === 'string' && payload.otp.trim()
              ? payload.otp.trim()
              : null;

        const extracted = directCode ?? extractOtpCode(rawText, this.otpRegex);
        if (extracted) {
          this.recentMessages.unshift({
            id: `otp_${id}_${Date.now()}`,
            recipient: payload.recipient ?? id,
            sender: payload.sender ?? 'rest-otp-provider',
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
    const url = this.buildUrl(this.env.OTP_RELEASE_PATH, id);
    await fetch(url, {
      method: 'POST',
      headers: this.buildHeaders(false)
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
    const filtered = options.recipient
      ? this.recentMessages.filter((msg) =>
          msg.recipient.toLowerCase().includes(options.recipient!.trim().toLowerCase())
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

    const filtered = options.recipient
      ? sampleMessages.filter((msg) =>
          msg.recipient.toLowerCase().includes(options.recipient!.trim().toLowerCase())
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
