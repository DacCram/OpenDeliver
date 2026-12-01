import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ImapFlow } from 'imapflow';
import type {
  DiagnosticCheckResult,
  DiagnosticsSummaryResponse
} from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import type { DatabaseHandle } from '../db/client.js';
import type { SessionContextService } from '../engine/session-context.js';
import {
  createEmailAliasProvider,
  isEmailAliasConfigured,
  type IEmailAliasProvider
} from '../providers/email-alias.js';

/**
 * Masks sensitive URLs (stripping userinfo/credentials and preserving only scheme + host).
 */
export function maskUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    const portSuffix = url.port ? `:${url.port}` : '';
    return `${url.protocol}//${url.hostname}${portSuffix}`;
  } catch {
    return '***configured***';
  }
}

function maskHost(host: string): string | null {
  const trimmed = host.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed;
}

/**
 * Provides 1-click runtime & provider diagnostics without ever exposing raw secrets.
 */
export class DiagnosticsService {
  private readonly emailAliasProvider: IEmailAliasProvider;

  constructor(
    private readonly env: EnvConfig,
    private readonly db: DatabaseHandle,
    private readonly sessionContext: SessionContextService,
    emailAliasProvider: IEmailAliasProvider = createEmailAliasProvider(env)
  ) {
    this.emailAliasProvider = emailAliasProvider;
  }

  private async isDataDirWritable(): Promise<boolean> {
    try {
      const targetDir = path.resolve(this.env.DATA_DIR);
      await fs.mkdir(targetDir, { recursive: true });
      const probeFile = path.join(targetDir, `.write-probe-${crypto.randomBytes(4).toString('hex')}`);
      await fs.writeFile(probeFile, 'ok', 'utf8');
      await fs.unlink(probeFile);
      return true;
    } catch {
      return false;
    }
  }

  async getSummary(): Promise<DiagnosticsSummaryResponse> {
    const proxyRaw = this.env.PROXY_URL_TEMPLATE.trim() || this.env.PLAYWRIGHT_PROXY_URL.trim();
    const imapConfigured = Boolean(
      this.env.IMAP_HOST.trim() && this.env.IMAP_USER.trim() && this.env.IMAP_PASS.trim()
    );
    const restOtpConfigured = Boolean(this.env.OTP_API_BASE_URL.trim());
    const webhookConfigured = Boolean(this.env.INBOX_WEBHOOK_URL.trim());
    const bandwidthSaver = this.sessionContext.getBandwidthSaverStatus();

    return {
      mockMode: this.env.MOCK_MODE,
      dbDialect: this.db.dialect,
      dataDir: this.env.DATA_DIR,
      dataDirWritable: await this.isDataDirWritable(),
      storageStateDir: this.env.STORAGE_STATE_DIR,
      activeBrowserContexts: this.sessionContext.getActiveContextCount(),
      providers: {
        proxyConfigured: Boolean(proxyRaw),
        proxyMasked: maskUrl(proxyRaw),
        proxySaveBandwidthEnabled: Boolean(proxyRaw) && bandwidthSaver.enabled,
        proxyBlockedResourceTypes: bandwidthSaver.blockedResourceTypes,
        bandwidthBlockedRequests: bandwidthSaver.blockedRequests,
        bandwidthEstimatedBytesSaved: bandwidthSaver.estimatedBytesSaved,
        inboxProvider: this.env.INBOX_PROVIDER,
        imapConfigured,
        imapHostMasked: maskHost(this.env.IMAP_HOST),
        emailAliasProvider: this.emailAliasProvider.providerName,
        emailAliasConfigured: isEmailAliasConfigured(this.env),
        restOtpConfigured,
        restOtpBaseUrlMasked: maskUrl(this.env.OTP_API_BASE_URL),
        webhookConfigured
      }
    };
  }

  async testBrowser(): Promise<DiagnosticCheckResult> {
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();

    if (this.env.MOCK_MODE) {
      return {
        provider: 'browser',
        status: 'ok',
        latencyMs: 12,
        summary: 'MOCK_MODE active: simulated Chromium + proxy connectivity check passed.',
        details: {
          mode: 'mock',
          exitIp: '198.51.100.42',
          browserVersion: 'mock-chromium'
        },
        checkedAt
      };
    }

    const tempRunId = `diag_${crypto.randomBytes(4).toString('hex')}`;
    try {
      const ctx = await this.sessionContext.createRunContext(tempRunId, {
        proxySessionId: tempRunId
      });
      const browserVersion = ctx.browser()?.version() ?? 'unknown';
      const page = await ctx.newPage();
      await page.goto(this.env.DIAGNOSTIC_IP_CHECK_URL, {
        waitUntil: 'domcontentloaded',
        timeout: Math.min(this.env.PLAYWRIGHT_TIMEOUT_MS, 15_000)
      });
      const bodyText = ((await page.textContent('body')) ?? '').trim();
      let exitIp = 'unknown';
      try {
        const parsed = JSON.parse(bodyText) as { ip?: string };
        if (parsed.ip) {
          exitIp = parsed.ip;
        }
      } catch {
        const match = /\b\d{1,3}(?:\.\d{1,3}){3}\b/.exec(bodyText);
        if (match) {
          exitIp = match[0];
        }
      }

      return {
        provider: 'browser',
        status: 'ok',
        latencyMs: Math.max(1, Date.now() - startedAt),
        summary: `Patchright Chromium (${browserVersion}) connected successfully.`,
        details: {
          browserVersion,
          exitIp,
          proxyConfigured: String(
            Boolean(this.env.PROXY_URL_TEMPLATE.trim() || this.env.PLAYWRIGHT_PROXY_URL.trim())
          )
        },
        checkedAt
      };
    } catch (err) {
      return {
        provider: 'browser',
        status: 'error',
        latencyMs: Math.max(1, Date.now() - startedAt),
        summary: err instanceof Error ? err.message : 'Browser diagnostic failed.',
        details: {},
        checkedAt
      };
    } finally {
      await this.sessionContext.closeRunContext(tempRunId).catch(() => undefined);
    }
  }

  async testImap(): Promise<DiagnosticCheckResult> {
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();

    if (this.env.MOCK_MODE && !this.env.IMAP_HOST.trim()) {
      return {
        provider: 'imap',
        status: 'warn',
        latencyMs: 4,
        summary: 'MOCK_MODE active and IMAP_HOST is unset. Mock inbox messages are used.',
        details: {
          mode: 'mock',
          mailbox: this.env.IMAP_MAILBOX
        },
        checkedAt
      };
    }

    const host = this.env.IMAP_HOST.trim();
    const user = this.env.IMAP_USER.trim();
    const pass = this.env.IMAP_PASS.trim();
    if (!host || !user || !pass) {
      return {
        provider: 'imap',
        status: 'warn',
        latencyMs: Math.max(1, Date.now() - startedAt),
        summary: 'IMAP is not fully configured (IMAP_HOST, IMAP_USER, or IMAP_PASS missing).',
        details: {},
        checkedAt
      };
    }

    const client = new ImapFlow({
      host,
      port: this.env.IMAP_PORT,
      secure: this.env.IMAP_SECURE,
      auth: { user, pass },
      logger: false
    });

    try {
      await client.connect();
      const lock = await client.getMailboxLock(this.env.IMAP_MAILBOX || 'INBOX');
      let exists = 0;
      try {
        const mailbox = client.mailbox;
        exists = mailbox && typeof mailbox === 'object' ? mailbox.exists : 0;
      } finally {
        lock.release();
      }
      await client.logout().catch(() => undefined);

      return {
        provider: 'imap',
        status: 'ok',
        latencyMs: Math.max(1, Date.now() - startedAt),
        summary: `Connected to IMAP host ${host} (${exists} messages in ${this.env.IMAP_MAILBOX}).`,
        details: {
          host,
          mailbox: this.env.IMAP_MAILBOX,
          messageCount: String(exists)
        },
        checkedAt
      };
    } catch (err) {
      await client.logout().catch(() => undefined);
      return {
        provider: 'imap',
        status: 'error',
        latencyMs: Math.max(1, Date.now() - startedAt),
        summary: err instanceof Error ? err.message : 'IMAP diagnostic failed.',
        details: { host },
        checkedAt
      };
    }
  }

  async testEmailAlias(): Promise<DiagnosticCheckResult> {
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();

    try {
      const alias = await this.emailAliasProvider.generateAlias({ runId: 'diagnostics' });
      return {
        provider: 'email-alias',
        status: 'ok',
        latencyMs: Math.max(1, Date.now() - startedAt),
        summary: `Generated email alias ${alias}.`,
        details: {
          alias,
          provider: this.emailAliasProvider.providerName,
          tokenConfigured: String(Boolean(this.env.DDG_EMAIL_TOKEN.trim()))
        },
        checkedAt
      };
    } catch (err) {
      return {
        provider: 'email-alias',
        status: isEmailAliasConfigured(this.env) ? 'error' : 'warn',
        latencyMs: Math.max(1, Date.now() - startedAt),
        summary: err instanceof Error ? err.message : 'Email alias diagnostic failed.',
        details: {
          provider: this.emailAliasProvider.providerName,
          tokenConfigured: String(Boolean(this.env.DDG_EMAIL_TOKEN.trim()))
        },
        checkedAt
      };
    }
  }

  async testOtp(): Promise<DiagnosticCheckResult> {
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();
    const baseUrl = this.env.OTP_API_BASE_URL.trim();

    if (!baseUrl) {
      return {
        provider: 'otp',
        status: 'warn',
        latencyMs: 2,
        summary: this.env.MOCK_MODE
          ? 'MOCK_MODE active and OTP_API_BASE_URL is unset.'
          : 'REST OTP is not configured (OTP_API_BASE_URL is unset).',
        details: {
          inboxProvider: this.env.INBOX_PROVIDER
        },
        checkedAt
      };
    }

    const maskedBase = maskUrl(baseUrl) ?? '***configured***';
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const response = await fetch(baseUrl, {
          method: 'HEAD',
          signal: controller.signal
        }).catch(() => fetch(baseUrl, { method: 'GET', signal: controller.signal }));

        return {
          provider: 'otp',
          status: response.status < 500 ? 'ok' : 'warn',
          latencyMs: Math.max(1, Date.now() - startedAt),
          summary: `REST OTP endpoint ${maskedBase} reachable (HTTP ${response.status}).`,
          details: {
            endpoint: maskedBase,
            apiKeyConfigured: String(Boolean(this.env.OTP_API_KEY.trim())),
            httpStatus: String(response.status)
          },
          checkedAt
        };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return {
        provider: 'otp',
        status: 'error',
        latencyMs: Math.max(1, Date.now() - startedAt),
        summary: err instanceof Error ? err.message : 'REST OTP reachability check failed.',
        details: {
          endpoint: maskedBase,
          apiKeyConfigured: String(Boolean(this.env.OTP_API_KEY.trim()))
        },
        checkedAt
      };
    }
  }
}
