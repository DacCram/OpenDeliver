import {
  chromium,
  type Browser,
  type BrowserContext,
  type LaunchOptions,
  type Page
} from 'playwright-core';

export type { Browser, BrowserContext, Page };

/**
 * Launches a Chromium browser instance via playwright-core.
 * This module is the sole boundary importing playwright-core across the repository.
 */
export async function launchChromium(options: LaunchOptions = {}): Promise<Browser> {
  return chromium.launch({
    headless: true,
    ...options
  });
}
