import type { Locator, Page } from './browser-driver.js';

export interface PaymentHandoffSelectors {
  applePayButton: string;
  paymentModal: string;
  paymentQrCanvas: string;
  paymentHandoffLink?: string;
}

export interface PaymentHandoffCaptureResult {
  qrImageDataUri: string | null;
  checkoutUrl: string;
  capturedAt: string;
}

async function findVisibleLocator(page: Page, selector: string): Promise<Locator | null> {
  const topLocator = page.locator(selector).first();
  if (await topLocator.isVisible().catch(() => false)) {
    return topLocator;
  }

  for (const frame of page.frames()) {
    const frameLocator = frame.locator(selector).first();
    if (await frameLocator.isVisible().catch(() => false)) {
      return frameLocator;
    }
  }

  return null;
}

/**
 * Triggers the Apple Pay checkout modal if needed, waits for the configured
 * modal or QR canvas selector, and captures a cropped PNG encoded as a base64 data URI.
 */
export async function capturePaymentHandoff(
  page: Page,
  selectors: PaymentHandoffSelectors,
  timeoutMs = 12_000
): Promise<PaymentHandoffCaptureResult> {
  let target =
    (await findVisibleLocator(page, selectors.paymentQrCanvas)) ??
    (await findVisibleLocator(page, selectors.paymentModal));

  if (!target) {
    const applePayBtn = page.locator(selectors.applePayButton).first();
    await applePayBtn.waitFor({ state: 'visible', timeout: timeoutMs });
    await applePayBtn.click({ timeout: timeoutMs });

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      target =
        (await findVisibleLocator(page, selectors.paymentQrCanvas)) ??
        (await findVisibleLocator(page, selectors.paymentModal));
      if (target) {
        break;
      }
      await page.waitForTimeout(200);
    }
  }

  let qrImageDataUri: string | null = null;
  if (target) {
    const pngBuffer = await target.screenshot({ type: 'png', timeout: timeoutMs });
    qrImageDataUri = `data:image/png;base64,${pngBuffer.toString('base64')}`;
  }

  let checkoutUrl = page.url();
  if (selectors.paymentHandoffLink) {
    const linkLocator = await findVisibleLocator(page, selectors.paymentHandoffLink);
    if (linkLocator) {
      const href =
        (await linkLocator.getAttribute('href').catch(() => null)) ??
        (await linkLocator.getAttribute('data-handoff-url').catch(() => null));
      if (href && /^https?:\/\//i.test(href)) {
        checkoutUrl = href;
      }
    }
  }

  return {
    qrImageDataUri,
    checkoutUrl,
    capturedAt: new Date().toISOString()
  };
}
