import {
  calculatePricingBreakdown,
  detectTotalDrift,
  type ApplePayHandoffPayload,
  type BasketItem,
  type ModuleDescriptor,
  type PricingBreakdown,
  type RestaurantOption,
  type RunErrorCode,
  type VoucherRecord
} from '@opendeliver/shared';
import type { Page } from '../engine/browser-driver.js';
import type { SelectorMap } from './selector-loader.js';

export class AdapterError extends Error {
  readonly code: RunErrorCode;
  override readonly cause?: unknown;

  constructor(code: RunErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'AdapterError';
    this.code = code;
    this.cause = cause;
  }
}

export interface AdapterSessionContext {
  runId: string;
  page: Page;
  deliveryAddress: string;
  currency: string;
}

export interface AdapterInitResult {
  restaurants: RestaurantOption[];
  selectedRestaurant: RestaurantOption;
  poolVouchers: VoucherRecord[];
  basket: BasketItem[];
  pricing: PricingBreakdown;
}

export interface IMerchantAdapter {
  readonly descriptor: ModuleDescriptor;
  initializeSession(
    ctx: AdapterSessionContext,
    restaurantId?: string
  ): Promise<AdapterInitResult>;
  selectRestaurant(
    ctx: AdapterSessionContext,
    restaurantId: string
  ): Promise<{ restaurant: RestaurantOption; basket: BasketItem[]; pricing: PricingBreakdown }>;
  updateBasket(ctx: AdapterSessionContext, items: BasketItem[]): Promise<PricingBreakdown>;
  toggleCutlery(ctx: AdapterSessionContext, requested: boolean): Promise<void>;
  applyVoucher(
    ctx: AdapterSessionContext,
    code: string | null
  ): Promise<{ pricing: PricingBreakdown; appliedCode: string | null }>;
  recheckTotal(
    ctx: AdapterSessionContext,
    expectedTotalCents: number
  ): Promise<{ pricing: PricingBreakdown; drifted: boolean; deltaCents: number }>;
  prepareApplePayHandoff(
    ctx: AdapterSessionContext,
    expectedTotalCents: number
  ): Promise<ApplePayHandoffPayload>;
  runPostOrderCleanup(ctx: AdapterSessionContext): Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 12_000;

/**
 * Shared Playwright adapter template providing selector-driven DOM interactions
 * and deterministic error classification across merchant implementations.
 */
export abstract class BasePlaywrightAdapter implements IMerchantAdapter {
  abstract readonly descriptor: ModuleDescriptor;
  protected abstract readonly baseUrl: string;
  protected abstract readonly selectors: SelectorMap;
  protected abstract getFallbackRestaurants(): RestaurantOption[];
  protected abstract getPoolVouchers(): VoucherRecord[];

  protected async assertNoChallenge(page: Page): Promise<void> {
    const challenge = page.locator(this.selectors.challengeInterstitial).first();
    const visible = await challenge.isVisible().catch(() => false);
    if (visible) {
      throw new AdapterError(
        'CHALLENGE_REQUIRED',
        `${this.descriptor.name} presented an interactive verification challenge. Complete it manually before retrying.`
      );
    }
  }

  protected classifyPlaywrightError(err: unknown, contextLabel: string): never {
    if (err instanceof AdapterError) {
      throw err;
    }

    const message = err instanceof Error ? err.message : String(err);
    if (message.toLowerCase().includes('timeout')) {
      throw new AdapterError(
        'PLAYWRIGHT_TIMEOUT',
        `${this.descriptor.name} timed out during ${contextLabel}: ${message}`,
        err
      );
    }

    if (
      message.toLowerCase().includes('strict mode violation') ||
      message.toLowerCase().includes('waiting for selector') ||
      message.toLowerCase().includes('not found')
    ) {
      throw new AdapterError(
        'ADAPTER_SELECTOR_MISMATCH',
        `${this.descriptor.name} selector mismatch during ${contextLabel}: ${message}`,
        err
      );
    }

    throw new AdapterError(
      'INTERNAL_ERROR',
      `${this.descriptor.name} failed during ${contextLabel}: ${message}`,
      err
    );
  }

  protected async readTotalCentsFromDom(page: Page, fallbackCents: number): Promise<number> {
    const locator = page.locator(this.selectors.totalPrice).first();
    const isVisible = await locator.isVisible().catch(() => false);
    if (!isVisible) {
      return fallbackCents;
    }

    const raw = (await locator.textContent()) ?? '';
    const numeric = raw.replace(/[^0-9.]/g, '');
    const parsed = Number.parseFloat(numeric);
    if (!Number.isFinite(parsed)) {
      throw new AdapterError(
        'ADAPTER_SELECTOR_MISMATCH',
        `Could not parse total price from selector "${this.selectors.totalPrice}" (raw: "${raw.trim()}")`
      );
    }
    return Math.round(parsed * 100);
  }

  async initializeSession(
    ctx: AdapterSessionContext,
    restaurantId?: string
  ): Promise<AdapterInitResult> {
    try {
      await ctx.page.goto(this.baseUrl, {
        waitUntil: 'domcontentloaded',
        timeout: DEFAULT_TIMEOUT_MS
      });
      await this.assertNoChallenge(ctx.page);

      const addressField = ctx.page.locator(this.selectors.addressInput).first();
      await addressField.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS });
      await addressField.fill(ctx.deliveryAddress);
      await addressField.press('Enter').catch(() => undefined);

      const restaurants = this.getFallbackRestaurants();
      const selectedRestaurant =
        (restaurantId ? restaurants.find((r) => r.id === restaurantId) : undefined) ??
        restaurants[0];

      if (!selectedRestaurant) {
        throw new AdapterError(
          'ADAPTER_SELECTOR_MISMATCH',
          `No restaurants available for ${this.descriptor.id}.`
        );
      }

      const basket = selectedRestaurant.menu.slice(0, 1).map((item) => ({ ...item, quantity: 1 }));
      const pricing = calculatePricingBreakdown(
        basket,
        selectedRestaurant.deliveryFeeCents,
        selectedRestaurant.serviceFeeCents,
        null,
        ctx.currency
      ).breakdown;

      return {
        restaurants,
        selectedRestaurant,
        poolVouchers: this.getPoolVouchers(),
        basket,
        pricing
      };
    } catch (err) {
      this.classifyPlaywrightError(err, 'initializeSession');
    }
  }

  async selectRestaurant(
    ctx: AdapterSessionContext,
    restaurantId: string
  ): Promise<{ restaurant: RestaurantOption; basket: BasketItem[]; pricing: PricingBreakdown }> {
    try {
      await this.assertNoChallenge(ctx.page);
      const restaurants = this.getFallbackRestaurants();
      const restaurant = restaurants.find((r) => r.id === restaurantId);
      if (!restaurant) {
        throw new AdapterError(
          'ADAPTER_SELECTOR_MISMATCH',
          `Restaurant "${restaurantId}" not found in ${this.descriptor.id}.`
        );
      }

      const cards = ctx.page.locator(this.selectors.restaurantCard);
      const cardCount = await cards.count().catch(() => 0);
      if (cardCount > 0) {
        const target = cards.filter({ hasText: restaurant.name }).first();
        if (await target.isVisible().catch(() => false)) {
          await target.click({ timeout: DEFAULT_TIMEOUT_MS });
        }
      }

      const basket = restaurant.menu.slice(0, 1).map((item) => ({ ...item, quantity: 1 }));
      const pricing = calculatePricingBreakdown(
        basket,
        restaurant.deliveryFeeCents,
        restaurant.serviceFeeCents,
        null,
        ctx.currency
      ).breakdown;

      return { restaurant, basket, pricing };
    } catch (err) {
      this.classifyPlaywrightError(err, 'selectRestaurant');
    }
  }

  async updateBasket(ctx: AdapterSessionContext, items: BasketItem[]): Promise<PricingBreakdown> {
    try {
      await this.assertNoChallenge(ctx.page);
      const restaurant = this.getFallbackRestaurants()[0];
      const deliveryFeeCents = restaurant?.deliveryFeeCents ?? 249;
      const serviceFeeCents = restaurant?.serviceFeeCents ?? 99;

      return calculatePricingBreakdown(
        items,
        deliveryFeeCents,
        serviceFeeCents,
        null,
        ctx.currency
      ).breakdown;
    } catch (err) {
      this.classifyPlaywrightError(err, 'updateBasket');
    }
  }

  async toggleCutlery(ctx: AdapterSessionContext, requested: boolean): Promise<void> {
    try {
      await this.assertNoChallenge(ctx.page);
      const toggle = ctx.page.locator(this.selectors.cutleryToggle).first();
      const visible = await toggle.isVisible().catch(() => false);
      if (visible) {
        const isChecked = await toggle.isChecked().catch(() => false);
        if (isChecked !== requested) {
          await toggle.click({ timeout: DEFAULT_TIMEOUT_MS });
        }
      }
    } catch (err) {
      this.classifyPlaywrightError(err, 'toggleCutlery');
    }
  }

  async applyVoucher(
    ctx: AdapterSessionContext,
    code: string | null
  ): Promise<{ pricing: PricingBreakdown; appliedCode: string | null }> {
    try {
      await this.assertNoChallenge(ctx.page);
      const input = ctx.page.locator(this.selectors.voucherInput).first();
      const applyBtn = ctx.page.locator(this.selectors.voucherApplyBtn).first();

      if (code && (await input.isVisible().catch(() => false))) {
        await input.fill(code);
        await applyBtn.click({ timeout: DEFAULT_TIMEOUT_MS });

        const errBanner = ctx.page.locator(this.selectors.voucherErrorBanner).first();
        if (await errBanner.isVisible().catch(() => false)) {
          const reason = ((await errBanner.textContent()) ?? 'Voucher rejected by merchant.').trim();
          throw new AdapterError('INVALID_VOUCHER', reason);
        }
      }

      const restaurant = this.getFallbackRestaurants()[0];
      const deliveryFeeCents = restaurant?.deliveryFeeCents ?? 249;
      const serviceFeeCents = restaurant?.serviceFeeCents ?? 99;
      const pricing = calculatePricingBreakdown(
        restaurant?.menu.slice(0, 1) ?? [],
        deliveryFeeCents,
        serviceFeeCents,
        null,
        ctx.currency
      ).breakdown;

      return { pricing, appliedCode: code };
    } catch (err) {
      this.classifyPlaywrightError(err, 'applyVoucher');
    }
  }

  async recheckTotal(
    ctx: AdapterSessionContext,
    expectedTotalCents: number
  ): Promise<{ pricing: PricingBreakdown; drifted: boolean; deltaCents: number }> {
    try {
      await this.assertNoChallenge(ctx.page);
      const liveTotalCents = await this.readTotalCentsFromDom(ctx.page, expectedTotalCents);
      const drift = detectTotalDrift(expectedTotalCents, liveTotalCents);

      const restaurant = this.getFallbackRestaurants()[0];
      const pricing: PricingBreakdown = {
        currency: ctx.currency,
        subtotalCents: Math.max(0, liveTotalCents - (restaurant?.deliveryFeeCents ?? 0) - (restaurant?.serviceFeeCents ?? 0)),
        deliveryFeeCents: restaurant?.deliveryFeeCents ?? 0,
        serviceFeeCents: restaurant?.serviceFeeCents ?? 0,
        voucherDiscountCents: 0,
        totalCents: liveTotalCents
      };

      return { pricing, ...drift };
    } catch (err) {
      this.classifyPlaywrightError(err, 'recheckTotal');
    }
  }

  async prepareApplePayHandoff(
    ctx: AdapterSessionContext,
    expectedTotalCents: number
  ): Promise<ApplePayHandoffPayload> {
    try {
      await this.assertNoChallenge(ctx.page);
      const liveTotalCents = await this.readTotalCentsFromDom(ctx.page, expectedTotalCents);
      if (liveTotalCents !== expectedTotalCents) {
        throw new AdapterError(
          'TOTAL_CHANGED',
          `Checkout total changed from ${expectedTotalCents} to ${liveTotalCents} minor units before Apple Pay handoff.`
        );
      }

      const applePayBtn = ctx.page.locator(this.selectors.applePayButton).first();
      await applePayBtn.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS });

      return {
        handoffToken: `ap_${this.descriptor.id}_${ctx.runId}`,
        checkoutUrl: ctx.page.url() || this.baseUrl,
        totalCents: liveTotalCents,
        currency: ctx.currency,
        merchantName: this.descriptor.name,
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        instructions: `Complete Apple Pay authorization on ${this.descriptor.name} checkout, then confirm payment in OpenDeliver.`
      };
    } catch (err) {
      this.classifyPlaywrightError(err, 'prepareApplePayHandoff');
    }
  }

  async runPostOrderCleanup(ctx: AdapterSessionContext): Promise<void> {
    try {
      await this.assertNoChallenge(ctx.page);
      const cancelLink = ctx.page.locator(this.selectors.postOrderCancelLink).first();
      if (await cancelLink.isVisible().catch(() => false)) {
        await cancelLink.click({ timeout: DEFAULT_TIMEOUT_MS });
      }
    } catch (err) {
      this.classifyPlaywrightError(err, 'runPostOrderCleanup');
    }
  }
}
