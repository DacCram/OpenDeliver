import {
  calculatePricingBreakdown,
  type BasketItem,
  type PricingBreakdown,
  type RestaurantOption,
  type RunErrorCode
} from '@opendeliver/shared';
import type { Page } from '../engine/browser-driver.js';
import {
  capturePaymentHandoff,
  type PaymentHandoffCaptureResult
} from '../engine/payment-handoff-capture.js';
import type { IEmailAliasProvider } from '../providers/email-alias.js';
import { ImapInboxClient, RestOtpClient, type IInboxClient } from '../providers/inbox-client.js';
import type { SelectorMap } from './selector-loader.js';

export class StepExecutionError extends Error {
  readonly code: RunErrorCode;
  override readonly cause?: unknown;

  constructor(code: RunErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'StepExecutionError';
    this.code = code;
    this.cause = cause;
  }
}

function parsePriceCents(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  if (!cleaned) {
    return null;
  }
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.round(Math.abs(parsed) * 100);
}

/**
 * Reusable JSON-driven Playwright step executor powered by externalized SelectorMaps.
 */
export class JsonStepExecutor {
  private readonly adapterId: string;
  private readonly adapterName: string;
  private readonly baseUrl: string;
  private readonly selectors: SelectorMap;
  private readonly timeoutMs: number;

  constructor(params: {
    adapterId: string;
    adapterName: string;
    baseUrl: string;
    selectors: SelectorMap;
    timeoutMs?: number;
  }) {
    this.adapterId = params.adapterId;
    this.adapterName = params.adapterName;
    this.baseUrl = params.baseUrl.replace(/\/+$/, '');
    this.selectors = params.selectors;
    this.timeoutMs = params.timeoutMs ?? 15_000;
  }

  private resolveUrl(relativePath: string): string {
    const normalized = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
    return `${this.baseUrl}${normalized}`;
  }

  async assertNoChallenge(page: Page): Promise<void> {
    const challenge = page.locator(this.selectors.challengeInterstitial).first();
    if (await challenge.isVisible().catch(() => false)) {
      throw new StepExecutionError(
        'CHALLENGE_REQUIRED',
        `${this.adapterName} presented an interactive verification challenge. Complete it manually before retrying.`
      );
    }
  }

  async navigateHome(page: Page): Promise<void> {
    await page.goto(this.resolveUrl(this.selectors.urls.homePath), {
      waitUntil: 'domcontentloaded',
      timeout: this.timeoutMs
    });
    await this.assertNoChallenge(page);
  }

  async runOnboardingIfNeeded(
    page: Page,
    inboxClient?: IInboxClient,
    options: {
      runId?: string;
      emailAliasProvider?: IEmailAliasProvider;
      emailAlias?: string;
    } = {}
  ): Promise<void> {
    const onboarding = this.selectors.onboarding;
    if (!onboarding) {
      return;
    }

    if (onboarding.loggedInIndicator) {
      const loggedIn = page.locator(onboarding.loggedInIndicator).first();
      if (await loggedIn.isVisible().catch(() => false)) {
        return;
      }
    }

    if (!onboarding.triggerButton || !onboarding.identifierInput || !onboarding.submitButton) {
      return;
    }

    const trigger = page.locator(onboarding.triggerButton).first();
    if (!(await trigger.isVisible().catch(() => false))) {
      return;
    }

    const submitIdentifier = async (identifier: string): Promise<void> => {
      const idInput = page.locator(onboarding.identifierInput!).first();
      await idInput.waitFor({ state: 'visible', timeout: this.timeoutMs });
      await idInput.fill(identifier);
      await page.locator(onboarding.submitButton!).first().click({ timeout: this.timeoutMs });
    };

    const submitCode = async (code: string): Promise<void> => {
      if (onboarding.otpInput && onboarding.otpSubmitButton) {
        const otpField = page.locator(onboarding.otpInput).first();
        await otpField.waitFor({ state: 'visible', timeout: this.timeoutMs });
        await otpField.fill(code);
        await page.locator(onboarding.otpSubmitButton).first().click({ timeout: this.timeoutMs });
      }
    };

    if (inboxClient instanceof RestOtpClient) {
      await trigger.click({ timeout: this.timeoutMs });
      const { code } = await inboxClient.acquireAndWaitForOtp({
        service: this.adapterId,
        onChannelAllocated: submitIdentifier
      });
      await submitCode(code);
      return;
    }

    if (inboxClient instanceof ImapInboxClient) {
      const alias =
        options.emailAlias ??
        (options.emailAliasProvider
          ? await options.emailAliasProvider.generateAlias({ runId: options.runId })
          : undefined);
      if (!alias) {
        return;
      }
      await trigger.click({ timeout: this.timeoutMs });
      await submitIdentifier(alias);
      const { code } = await inboxClient.waitForCode({ recipientAlias: alias });
      await submitCode(code);
    }
  }

  async enterDeliveryAddress(page: Page, deliveryAddress: string): Promise<void> {
    await this.assertNoChallenge(page);
    const addressField = page.locator(this.selectors.addressInput).first();
    await addressField.waitFor({ state: 'visible', timeout: this.timeoutMs });
    await addressField.fill(deliveryAddress);

    if (this.selectors.addressSuggestionItem) {
      const suggestion = page.locator(this.selectors.addressSuggestionItem).first();
      if (await suggestion.isVisible().catch(() => false)) {
        await suggestion.click({ timeout: this.timeoutMs });
      } else {
        await addressField.press('Enter').catch(() => undefined);
      }
    } else {
      await addressField.press('Enter').catch(() => undefined);
    }

    if (this.selectors.addressConfirmButton) {
      const confirmBtn = page.locator(this.selectors.addressConfirmButton).first();
      if (await confirmBtn.isVisible().catch(() => false)) {
        await confirmBtn.click({ timeout: this.timeoutMs });
      }
    }
  }

  async searchAndSelectRestaurant(page: Page, restaurant: RestaurantOption): Promise<void> {
    await this.assertNoChallenge(page);

    if (this.selectors.merchantSearchInput) {
      const searchInput = page.locator(this.selectors.merchantSearchInput).first();
      if (await searchInput.isVisible().catch(() => false)) {
        await searchInput.fill(restaurant.name);
        await searchInput.press('Enter').catch(() => undefined);
      }
    }

    const cards = page.locator(this.selectors.restaurantCard);
    const count = await cards.count().catch(() => 0);
    if (count > 0) {
      const target = cards.filter({ hasText: restaurant.name }).first();
      if (await target.isVisible().catch(() => false)) {
        await target.click({ timeout: this.timeoutMs });
      } else {
        await cards.first().click({ timeout: this.timeoutMs });
      }
    }
  }

  async syncBasketItems(page: Page, items: BasketItem[]): Promise<void> {
    await this.assertNoChallenge(page);

    if (this.selectors.basketItemRemoveButton) {
      const removeBtns = page.locator(this.selectors.basketItemRemoveButton);
      let existingCount = await removeBtns.count().catch(() => 0);
      while (existingCount > 0) {
        const btn = removeBtns.first();
        if (!(await btn.isVisible().catch(() => false))) {
          break;
        }
        await btn.click({ timeout: this.timeoutMs });
        existingCount -= 1;
      }
    }

    if (!this.selectors.menuItemCard || !this.selectors.menuItemAddButton) {
      return;
    }

    const menuCards = page.locator(this.selectors.menuItemCard);
    const menuCount = await menuCards.count().catch(() => 0);
    if (menuCount === 0) {
      return;
    }

    for (const item of items) {
      const card = menuCards.filter({ hasText: item.name }).first();
      if (!(await card.isVisible().catch(() => false))) {
        continue;
      }

      for (let q = 0; q < item.quantity; q += 1) {
        const addBtn = card.locator(this.selectors.menuItemAddButton).first();
        await addBtn.click({ timeout: this.timeoutMs });

        if (this.selectors.modifierOption) {
          for (const mod of item.modifiers) {
            if (!mod.selected) continue;
            const modOpt = page.locator(this.selectors.modifierOption).filter({ hasText: mod.name }).first();
            if (await modOpt.isVisible().catch(() => false)) {
              await modOpt.click({ timeout: this.timeoutMs });
            }
          }
        }

        if (this.selectors.modifierConfirmButton) {
          const confirmMod = page.locator(this.selectors.modifierConfirmButton).first();
          if (await confirmMod.isVisible().catch(() => false)) {
            await confirmMod.click({ timeout: this.timeoutMs });
          }
        }
      }
    }

    if (this.selectors.basketCheckoutButton) {
      const checkoutBtn = page.locator(this.selectors.basketCheckoutButton).first();
      if (await checkoutBtn.isVisible().catch(() => false)) {
        await checkoutBtn.click({ timeout: this.timeoutMs });
      }
    }
  }

  async setCutlery(page: Page, requested: boolean): Promise<void> {
    await this.assertNoChallenge(page);
    const toggle = page.locator(this.selectors.cutleryToggle).first();
    if (await toggle.isVisible().catch(() => false)) {
      const isChecked = await toggle.isChecked().catch(() => false);
      if (isChecked !== requested) {
        await toggle.click({ timeout: this.timeoutMs });
      }
    }
  }

  async applyVoucherCode(page: Page, code: string | null): Promise<void> {
    await this.assertNoChallenge(page);

    if (!code) {
      if (this.selectors.voucherRemoveBtn) {
        const removeBtn = page.locator(this.selectors.voucherRemoveBtn).first();
        if (await removeBtn.isVisible().catch(() => false)) {
          await removeBtn.click({ timeout: this.timeoutMs });
        }
      }
      return;
    }

    const input = page.locator(this.selectors.voucherInput).first();
    const applyBtn = page.locator(this.selectors.voucherApplyBtn).first();

    if (await input.isVisible().catch(() => false)) {
      await input.fill(code);
      await applyBtn.click({ timeout: this.timeoutMs });

      const errBanner = page.locator(this.selectors.voucherErrorBanner).first();
      if (await errBanner.isVisible().catch(() => false)) {
        const reason = ((await errBanner.textContent()) ?? 'Voucher rejected by merchant.').trim();
        throw new StepExecutionError('INVALID_VOUCHER', reason);
      }
    }
  }

  private async readOptionalPrice(page: Page, selector?: string): Promise<number | null> {
    if (!selector) {
      return null;
    }
    const locator = page.locator(selector).first();
    if (!(await locator.isVisible().catch(() => false))) {
      return null;
    }
    const raw = (await locator.textContent()) ?? '';
    return parsePriceCents(raw);
  }

  async scrapePricingBreakdown(
    page: Page,
    fallback: {
      items: BasketItem[];
      deliveryFeeCents: number;
      serviceFeeCents: number;
      currency: string;
      expectedTotalCents?: number;
    }
  ): Promise<PricingBreakdown> {
    await this.assertNoChallenge(page);

    const calculated = calculatePricingBreakdown(
      fallback.items,
      fallback.deliveryFeeCents,
      fallback.serviceFeeCents,
      null,
      fallback.currency
    ).breakdown;

    const totalLocator = page.locator(this.selectors.totalPrice).first();
    const totalVisible = await totalLocator.isVisible().catch(() => false);
    if (!totalVisible) {
      if (fallback.expectedTotalCents !== undefined) {
        return {
          ...calculated,
          totalCents: fallback.expectedTotalCents
        };
      }
      return calculated;
    }

    const totalRaw = (await totalLocator.textContent()) ?? '';
    const scrapedTotal = parsePriceCents(totalRaw);
    if (scrapedTotal === null) {
      throw new StepExecutionError(
        'ADAPTER_SELECTOR_MISMATCH',
        `Could not parse total price from selector "${this.selectors.totalPrice}" (raw: "${totalRaw.trim()}")`
      );
    }

    const subtotalCents =
      (await this.readOptionalPrice(page, this.selectors.subtotalPrice)) ?? calculated.subtotalCents;
    const deliveryFeeCents =
      (await this.readOptionalPrice(page, this.selectors.deliveryFeePrice)) ??
      fallback.deliveryFeeCents;
    const serviceFeeCents =
      (await this.readOptionalPrice(page, this.selectors.serviceFeePrice)) ??
      fallback.serviceFeeCents;
    const voucherDiscountCents =
      (await this.readOptionalPrice(page, this.selectors.voucherDiscountPrice)) ?? 0;

    return {
      currency: fallback.currency,
      subtotalCents,
      deliveryFeeCents,
      serviceFeeCents,
      voucherDiscountCents,
      totalCents: scrapedTotal
    };
  }

  async captureHandoff(page: Page): Promise<PaymentHandoffCaptureResult> {
    await this.assertNoChallenge(page);
    return capturePaymentHandoff(
      page,
      {
        applePayButton: this.selectors.applePayButton,
        paymentModal: this.selectors.paymentModal,
        paymentQrCanvas: this.selectors.paymentQrCanvas,
        paymentHandoffLink: this.selectors.paymentHandoffLink
      },
      this.timeoutMs
    );
  }

  async executeCleanup(page: Page): Promise<void> {
    await page.goto(this.resolveUrl(this.selectors.urls.cleanupPath), {
      waitUntil: 'domcontentloaded',
      timeout: this.timeoutMs
    });
    await this.assertNoChallenge(page);

    const cancelLink = page.locator(this.selectors.postOrderCancelLink).first();
    if (await cancelLink.isVisible().catch(() => false)) {
      await cancelLink.click({ timeout: this.timeoutMs });

      if (this.selectors.postOrderConfirmCancelButton) {
        const confirmBtn = page.locator(this.selectors.postOrderConfirmCancelButton).first();
        if (await confirmBtn.isVisible().catch(() => false)) {
          await confirmBtn.click({ timeout: this.timeoutMs });
        }
      }
    }
  }
}
