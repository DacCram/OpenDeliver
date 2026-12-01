import type { EnvConfig } from '../config/env.js';
import { launchChromium, type Browser, type BrowserContext } from './browser-driver.js';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Manages isolated Playwright BrowserContexts per order run.
 * Lazily launches Chromium only when the first live run context is requested.
 */
export class SessionContextService {
  private readonly env: EnvConfig;
  private readonly contexts = new Map<string, BrowserContext>();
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
        headless: this.env.PLAYWRIGHT_HEADLESS ?? true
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

  /**
   * Creates a fresh, isolated BrowserContext with empty storageState for a run.
   */
  async createRunContext(runId: string): Promise<BrowserContext> {
    if (this.contexts.has(runId)) {
      await this.closeRunContext(runId);
    }

    const browser = await this.ensureBrowser();
    const proxyUrl = this.env.PLAYWRIGHT_PROXY_URL.trim();
    const userAgent = this.env.PLAYWRIGHT_USER_AGENT.trim() || DEFAULT_USER_AGENT;

    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
      viewport: {
        width: this.env.PLAYWRIGHT_VIEWPORT_WIDTH,
        height: this.env.PLAYWRIGHT_VIEWPORT_HEIGHT
      },
      locale: this.env.PLAYWRIGHT_LOCALE,
      timezoneId: this.env.PLAYWRIGHT_TIMEZONE,
      userAgent,
      ...(proxyUrl ? { proxy: { server: proxyUrl } } : {})
    });

    this.contexts.set(runId, context);
    return context;
  }

  getContext(runId: string): BrowserContext | undefined {
    return this.contexts.get(runId);
  }

  getActiveContextCount(): number {
    return this.contexts.size;
  }

  async closeRunContext(runId: string): Promise<void> {
    const context = this.contexts.get(runId);
    if (!context) {
      return;
    }
    this.contexts.delete(runId);
    await context.close().catch(() => undefined);
  }

  async closeAll(): Promise<void> {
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
