import type { EnvConfig } from '../config/env.js';
import {
  launchChromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Route,
  type StorageState
} from './browser-driver.js';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export type ResolvedProxyConfig = NonNullable<BrowserContextOptions['proxy']>;

/**
 * Resolves a sticky per-run proxy configuration from PROXY_URL_TEMPLATE
 * (substituting `{sessionId}`) or falls back to PLAYWRIGHT_PROXY_URL.
 */
export function resolveProxyConfig(
  env: Pick<EnvConfig, 'PROXY_URL_TEMPLATE' | 'PLAYWRIGHT_PROXY_URL'>,
  sessionId: string
): ResolvedProxyConfig | undefined {
  const template = env.PROXY_URL_TEMPLATE.trim();
  const rawUrl = template
    ? template.replaceAll('{sessionId}', encodeURIComponent(sessionId))
    : env.PLAYWRIGHT_PROXY_URL.trim();

  if (!rawUrl) {
    return undefined;
  }

  try {
    const parsed = new URL(rawUrl);
    const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
    const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
    parsed.username = '';
    parsed.password = '';
    const server = parsed.toString().replace(/\/$/, '');

    return {
      server,
      ...(username !== undefined ? { username } : {}),
      ...(password !== undefined ? { password } : {})
    };
  } catch {
    return { server: rawUrl };
  }
}

export interface CreateRunContextOptions {
  proxySessionId?: string;
  storageState?: StorageState;
}

export interface BandwidthSaverStats {
  blockedRequests: number;
  estimatedBytesSaved: number;
  blockedByResourceType: Record<string, number>;
}

export interface BandwidthSaverStatus {
  enabled: boolean;
  blockedResourceTypes: string[];
  blockedRequests: number;
  estimatedBytesSaved: number;
}

const TRACKER_HOST_SUFFIXES = [
  'google-analytics.com',
  'googletagmanager.com',
  'doubleclick.net',
  'facebook.net',
  'connect.facebook.net',
  'hotjar.com',
  'segment.io',
  'mixpanel.com',
  'amplitude.com',
  'fullstory.com',
  'clarity.ms',
  'bat.bing.com',
  'ads-twitter.com',
  'analytics.twitter.com',
  'snap.licdn.com',
  'pinterest.com',
  'analytics.tiktok.com'
];

const BANDWIDTH_ALLOWLIST_TERMS = [
  'payment',
  'checkout',
  'applepay',
  'apple-pay',
  'qr',
  'captcha',
  'challenge',
  'verification',
  'verify',
  'interstitial',
  'handoff'
];

const ESTIMATED_BYTES_BY_RESOURCE_TYPE: Record<string, number> = {
  media: 250_000,
  font: 30_000,
  image: 80_000,
  stylesheet: 20_000,
  script: 40_000,
  other: 10_000
};

export function parseBlockedResourceTypes(value: string | undefined): Set<string> {
  return new Set(
    (value ?? 'media,font')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  );
}

function hostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isTrackerUrl(url: string): boolean {
  const hostname = hostnameFromUrl(url);
  return TRACKER_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
  );
}

export function isBandwidthAllowlistedUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return BANDWIDTH_ALLOWLIST_TERMS.some((term) => lower.includes(term));
}

export function shouldBlockBandwidthRequest(
  request: { url: string; resourceType: string },
  blockedResourceTypes: Set<string>
): boolean {
  if (isBandwidthAllowlistedUrl(request.url)) {
    return false;
  }

  const resourceType = request.resourceType.toLowerCase();
  if (blockedResourceTypes.has(resourceType)) {
    return true;
  }

  return isTrackerUrl(request.url);
}

function estimateSavedBytes(resourceType: string, url: string): number {
  if (isTrackerUrl(url)) {
    return 5_000;
  }
  return ESTIMATED_BYTES_BY_RESOURCE_TYPE[resourceType.toLowerCase()] ?? 10_000;
}

/**
 * Manages isolated Patchright BrowserContexts per order run.
 * Lazily launches Chromium only when the first live run context is requested.
 */
export class SessionContextService {
  private readonly env: EnvConfig;
  private readonly contexts = new Map<string, BrowserContext>();
  private readonly bandwidthStats = new Map<string, BandwidthSaverStats>();
  private lifetimeBlockedRequests = 0;
  private lifetimeEstimatedBytesSaved = 0;
  private browser: Browser | null = null;
  private launchPromise: Promise<Browser> | null = null;

  constructor(env: EnvConfig) {
    this.env = env;
  }

  private async ensureBrowser(): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) {
      return this.browser;
    }

    if (!this.launchPromise) {
      this.launchPromise = launchChromium({
        headless: this.env.BROWSER_HEADLESS
      })
        .then((browser) => {
          this.browser = browser;
          this.launchPromise = null;
          browser.on('disconnected', () => {
            if (this.browser === browser) {
              this.browser = null;
            }
          });
          return browser;
        })
        .catch((err) => {
          this.launchPromise = null;
          throw err;
        });
    }

    return this.launchPromise;
  }

  getBandwidthSaverStatus(runId?: string): BandwidthSaverStatus {
    const blockedResourceTypes = Array.from(
      parseBlockedResourceTypes(this.env.PROXY_BLOCKED_RESOURCE_TYPES)
    );
    const activeTotals = runId
      ? (this.bandwidthStats.get(runId) ?? {
          blockedRequests: 0,
          estimatedBytesSaved: 0,
          blockedByResourceType: {}
        })
      : Array.from(this.bandwidthStats.values()).reduce<BandwidthSaverStats>(
          (total, entry) => ({
            blockedRequests: total.blockedRequests + entry.blockedRequests,
            estimatedBytesSaved: total.estimatedBytesSaved + entry.estimatedBytesSaved,
            blockedByResourceType: total.blockedByResourceType
          }),
          {
            blockedRequests: this.lifetimeBlockedRequests,
            estimatedBytesSaved: this.lifetimeEstimatedBytesSaved,
            blockedByResourceType: {}
          }
        );

    return {
      enabled: this.env.PROXY_SAVE_BANDWIDTH,
      blockedResourceTypes,
      blockedRequests: activeTotals.blockedRequests,
      estimatedBytesSaved: activeTotals.estimatedBytesSaved
    };
  }

  private async registerBandwidthSaver(runId: string, context: BrowserContext): Promise<void> {
    const blockedResourceTypes = parseBlockedResourceTypes(this.env.PROXY_BLOCKED_RESOURCE_TYPES);
    this.bandwidthStats.set(runId, {
      blockedRequests: 0,
      estimatedBytesSaved: 0,
      blockedByResourceType: {}
    });

    await context.route('**/*', async (route: Route) => {
      const request = route.request();
      const url = request.url();
      const resourceType = request.resourceType();

      if (!shouldBlockBandwidthRequest({ url, resourceType }, blockedResourceTypes)) {
        await route.continue().catch(() => undefined);
        return;
      }

      const stats = this.bandwidthStats.get(runId);
      if (stats) {
        stats.blockedRequests += 1;
        stats.estimatedBytesSaved += estimateSavedBytes(resourceType, url);
        stats.blockedByResourceType[resourceType] =
          (stats.blockedByResourceType[resourceType] ?? 0) + 1;
      }
      await route.abort().catch(() => undefined);
    });
  }

  /**
   * Creates an isolated BrowserContext for a run with sticky proxy session and optional storageState.
   */
  async createRunContext(
    runId: string,
    options: CreateRunContextOptions = {}
  ): Promise<BrowserContext> {
    if (this.contexts.has(runId)) {
      await this.closeRunContext(runId);
    }

    const browser = await this.ensureBrowser();
    const proxy = resolveProxyConfig(this.env, options.proxySessionId ?? runId);
    const userAgent = this.env.PLAYWRIGHT_USER_AGENT.trim() || DEFAULT_USER_AGENT;

    const context = await browser.newContext({
      storageState: options.storageState ?? { cookies: [], origins: [] },
      viewport: {
        width: this.env.PLAYWRIGHT_VIEWPORT_WIDTH,
        height: this.env.PLAYWRIGHT_VIEWPORT_HEIGHT
      },
      locale: this.env.PLAYWRIGHT_LOCALE,
      timezoneId: this.env.PLAYWRIGHT_TIMEZONE,
      userAgent,
      ...(proxy ? { proxy } : {})
    });

    if (proxy && this.env.PROXY_SAVE_BANDWIDTH) {
      await this.registerBandwidthSaver(runId, context);
    }

    this.contexts.set(runId, context);
    return context;
  }

  getContext(runId: string): BrowserContext | undefined {
    return this.contexts.get(runId);
  }

  async exportStorageState(runId: string): Promise<StorageState | null> {
    const context = this.contexts.get(runId);
    if (!context) {
      return null;
    }
    return context.storageState();
  }

  getActiveContextCount(): number {
    return this.contexts.size;
  }

  private archiveBandwidthStats(runId: string): void {
    const stats = this.bandwidthStats.get(runId);
    if (!stats) {
      return;
    }
    this.lifetimeBlockedRequests += stats.blockedRequests;
    this.lifetimeEstimatedBytesSaved += stats.estimatedBytesSaved;
    this.bandwidthStats.delete(runId);
  }

  async closeRunContext(runId: string): Promise<void> {
    this.archiveBandwidthStats(runId);
    const context = this.contexts.get(runId);
    if (!context) {
      return;
    }
    this.contexts.delete(runId);
    await context.close().catch(() => undefined);
  }

  async closeAll(): Promise<void> {
    for (const runId of this.bandwidthStats.keys()) {
      this.archiveBandwidthStats(runId);
    }
    const entries = Array.from(this.contexts.entries());
    this.contexts.clear();

    await Promise.all(entries.map(([, ctx]) => ctx.close().catch(() => undefined)));

    if (this.browser) {
      const browser = this.browser;
      this.browser = null;
      await browser.close().catch(() => undefined);
    }
  }
}
