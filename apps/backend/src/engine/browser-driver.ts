import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type LaunchOptions,
  type Locator,
  type Page,
  type Request,
  type Route
} from 'patchright';

export type { Browser, BrowserContext, BrowserContextOptions, Locator, Page, Request, Route };
export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

/**
 * Launches a Chromium browser instance via patchright.
 * This module is the sole boundary importing patchright across the repository.
 */
export async function launchChromium(options: LaunchOptions = {}): Promise<Browser> {
  return chromium.launch({
    headless: true,
    ...options
  });
}
