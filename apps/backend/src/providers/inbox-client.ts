import { ImapFlow } from 'imapflow';
import type { InboxMessage } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';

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
    case 'mock':
    default:
      return new MockInboxClient();
  }
}
