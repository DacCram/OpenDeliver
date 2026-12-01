import {
  calculatePricingBreakdown,
  detectTotalDrift,
  type AdapterConfigRecord,
  type ApplePayHandoffPayload,
  type BasketItem,
  type ModuleDescriptor,
  type PricingBreakdown,
  type RestaurantOption,
  type RunErrorCode,
  type VoucherRecord
} from '@opendeliver/shared';
import type { Page } from '../engine/browser-driver.js';
import type { IEmailAliasProvider } from '../providers/email-alias.js';
import type { IInboxClient } from '../providers/inbox-client.js';
import { JsonStepExecutor, StepExecutionError } from './json-step-executor.js';
import { mergeSelectorOverrides, type SelectorMap } from './selector-loader.js';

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
  inboxClient?: IInboxClient;
  emailAliasProvider?: IEmailAliasProvider;
  emailAlias?: string;
  timeoutMs?: number;
}

export interface AdapterInitResult {
  restaurants: RestaurantOption[];
  selectedRestaurant: RestaurantOption;
  poolVouchers: VoucherRecord[];
  basket: BasketItem[];
  pricing: PricingBreakdown;
}

export interface IMerchantAdapter {
  descriptor: ModuleDescriptor;
  getAdapterConfigSnapshot(): AdapterConfigRecord;
  applyRuntimeOverride(override: {
    displayName: string;
    baseUrl: string;
    enabled: boolean;
    selectorOverrides: Record<string, unknown>;
    updatedAt: string;
  }): void;
  resetRuntimeOverride(): void;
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

/**
 * Shared Patchright adapter template delegating DOM automation to JsonStepExecutor
 * powered by externalized JSON selector maps and classifying errors cleanly.
 */
export abstract class BasePlaywrightAdapter implements IMerchantAdapter {
  abstract descriptor: ModuleDescriptor;
  protected abstract readonly defaultDisplayName: string;
  protected abstract readonly defaultBaseUrl: string;
  protected abstract readonly defaultSelectors: SelectorMap;
  protected abstract baseUrl: string;
  protected abstract selectors: SelectorMap;
  protected selectorOverrides: Record<string, unknown> = {};
  protected hasCustomOverride = false;
  protected configUpdatedAt = new Date().toISOString();
  protected abstract getFallbackRestaurants(): RestaurantOption[];
  protected abstract getPoolVouchers(): VoucherRecord[];

  getAdapterConfigSnapshot(): AdapterConfigRecord {
    return {
      adapterId: this.descriptor.id,
      displayName: this.descriptor.name,
      baseUrl: this.baseUrl,
      enabled: this.descriptor.enabled,
      defaultDisplayName: this.defaultDisplayName,
      defaultBaseUrl: this.defaultBaseUrl,
      defaultSelectors: this.defaultSelectors as unknown as Record<string, unknown>,
      selectorOverrides: this.selectorOverrides,
      effectiveSelectors: this.selectors as unknown as Record<string, unknown>,
      hasCustomOverride: this.hasCustomOverride,
      updatedAt: this.configUpdatedAt
    };
  }

  applyRuntimeOverride(override: {
    displayName: string;
    baseUrl: string;
    enabled: boolean;
    selectorOverrides: Record<string, unknown>;
    updatedAt: string;
  }): void {
    const mergedSelectors = mergeSelectorOverrides(
      this.defaultSelectors,
      override.selectorOverrides
    );
    this.descriptor = {
      ...this.descriptor,
      name: override.displayName,
      enabled: override.enabled
    };
    this.baseUrl = override.baseUrl;
    this.selectors = mergedSelectors;
    this.selectorOverrides = override.selectorOverrides;
    this.hasCustomOverride = true;
    this.configUpdatedAt = override.updatedAt;
  }

  resetRuntimeOverride(): void {
    this.descriptor = {
      ...this.descriptor,
      name: this.defaultDisplayName,
      enabled: true
    };
    this.baseUrl = this.defaultBaseUrl;
    this.selectors = this.defaultSelectors;
    this.selectorOverrides = {};
    this.hasCustomOverride = false;
    this.configUpdatedAt = new Date().toISOString();
  }

  private createExecutor(timeoutMs?: number): JsonStepExecutor {
    return new JsonStepExecutor({
      adapterId: this.descriptor.id,
      adapterName: this.descriptor.name,
      baseUrl: this.baseUrl,
      selectors: this.selectors,
      timeoutMs
    });
  }

  protected classifyPlaywrightError(err: unknown, contextLabel: string): never {
    if (err instanceof AdapterError) {
      throw err;
    }
    if (err instanceof StepExecutionError) {
      throw new AdapterError(err.code, err.message, err.cause ?? err);
    }

    const message = err instanceof Error ? err.message : String(err);
    const lower = message.toLowerCase();
    if (lower.includes('timeout')) {
      throw new AdapterError(
        'PLAYWRIGHT_TIMEOUT',
        `${this.descriptor.name} timed out during ${contextLabel}: ${message}`,
        err
      );
    }

    if (
      lower.includes('strict mode violation') ||
      lower.includes('waiting for selector') ||
      lower.includes('not found')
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

  async initializeSession(
    ctx: AdapterSessionContext,
    restaurantId?: string
  ): Promise<AdapterInitResult> {
    try {
      const executor = this.createExecutor(ctx.timeoutMs);
      await executor.navigateHome(ctx.page);
      await executor.runOnboardingIfNeeded(ctx.page, ctx.inboxClient, {
        runId: ctx.runId,
        emailAliasProvider: ctx.emailAliasProvider,
        emailAlias: ctx.emailAlias
      });
      await executor.enterDeliveryAddress(ctx.page, ctx.deliveryAddress);

      const restaurants = this.getFallbackRestaurants();
      const selectedRestaurant =
        (restaurantId ? restaurants.find((r: RestaurantOption) => r.id === restaurantId) : undefined) ??
        restaurants[0];

      if (!selectedRestaurant) {
        throw new AdapterError(
          'ADAPTER_SELECTOR_MISMATCH',
          `No restaurants available for ${this.descriptor.id}.`
        );
      }

      await executor.searchAndSelectRestaurant(ctx.page, selectedRestaurant);

      const basket = selectedRestaurant.menu
        .slice(0, 1)
        .map((item: BasketItem) => ({ ...item, quantity: 1 }));
      await executor.syncBasketItems(ctx.page, basket);

      const pricing = await executor.scrapePricingBreakdown(ctx.page, {
        items: basket,
        deliveryFeeCents: selectedRestaurant.deliveryFeeCents,
        serviceFeeCents: selectedRestaurant.serviceFeeCents,
        currency: ctx.currency
      });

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
      const executor = this.createExecutor(ctx.timeoutMs);
      const restaurants = this.getFallbackRestaurants();
      const restaurant = restaurants.find((r: RestaurantOption) => r.id === restaurantId);
      if (!restaurant) {
        throw new AdapterError(
          'ADAPTER_SELECTOR_MISMATCH',
          `Restaurant "${restaurantId}" not found in ${this.descriptor.id}.`
        );
      }

      await executor.searchAndSelectRestaurant(ctx.page, restaurant);
      const basket = restaurant.menu
        .slice(0, 1)
        .map((item: BasketItem) => ({ ...item, quantity: 1 }));
      await executor.syncBasketItems(ctx.page, basket);

      const pricing = await executor.scrapePricingBreakdown(ctx.page, {
        items: basket,
        deliveryFeeCents: restaurant.deliveryFeeCents,
        serviceFeeCents: restaurant.serviceFeeCents,
        currency: ctx.currency
      });

      return { restaurant, basket, pricing };
    } catch (err) {
      this.classifyPlaywrightError(err, 'selectRestaurant');
    }
  }

  async updateBasket(ctx: AdapterSessionContext, items: BasketItem[]): Promise<PricingBreakdown> {
    try {
      const executor = this.createExecutor(ctx.timeoutMs);
      await executor.syncBasketItems(ctx.page, items);
      const restaurant = this.getFallbackRestaurants()[0];
      const deliveryFeeCents = restaurant?.deliveryFeeCents ?? 249;
      const serviceFeeCents = restaurant?.serviceFeeCents ?? 99;

      return await executor.scrapePricingBreakdown(ctx.page, {
        items,
        deliveryFeeCents,
        serviceFeeCents,
        currency: ctx.currency
      });
    } catch (err) {
      this.classifyPlaywrightError(err, 'updateBasket');
    }
  }

  async toggleCutlery(ctx: AdapterSessionContext, requested: boolean): Promise<void> {
    try {
      const executor = this.createExecutor(ctx.timeoutMs);
      await executor.setCutlery(ctx.page, requested);
    } catch (err) {
      this.classifyPlaywrightError(err, 'toggleCutlery');
    }
  }

  async applyVoucher(
    ctx: AdapterSessionContext,
    code: string | null
  ): Promise<{ pricing: PricingBreakdown; appliedCode: string | null }> {
    try {
      const executor = this.createExecutor(ctx.timeoutMs);
      await executor.applyVoucherCode(ctx.page, code);

      const restaurant = this.getFallbackRestaurants()[0];
      const deliveryFeeCents = restaurant?.deliveryFeeCents ?? 249;
      const serviceFeeCents = restaurant?.serviceFeeCents ?? 99;
      const fallbackItems = restaurant?.menu.slice(0, 1) ?? [];

      const pricing = await executor.scrapePricingBreakdown(ctx.page, {
        items: fallbackItems,
        deliveryFeeCents,
        serviceFeeCents,
        currency: ctx.currency
      });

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
      const executor = this.createExecutor(ctx.timeoutMs);
      const restaurant = this.getFallbackRestaurants()[0];
      const pricing = await executor.scrapePricingBreakdown(ctx.page, {
        items: restaurant?.menu.slice(0, 1) ?? [],
        deliveryFeeCents: restaurant?.deliveryFeeCents ?? 0,
        serviceFeeCents: restaurant?.serviceFeeCents ?? 0,
        currency: ctx.currency,
        expectedTotalCents
      });
      const drift = detectTotalDrift(expectedTotalCents, pricing.totalCents);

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
      const executor = this.createExecutor(ctx.timeoutMs);
      const restaurant = this.getFallbackRestaurants()[0];
      const pricing = await executor.scrapePricingBreakdown(ctx.page, {
        items: restaurant?.menu.slice(0, 1) ?? [],
        deliveryFeeCents: restaurant?.deliveryFeeCents ?? 0,
        serviceFeeCents: restaurant?.serviceFeeCents ?? 0,
        currency: ctx.currency,
        expectedTotalCents
      });

      if (pricing.totalCents !== expectedTotalCents) {
        throw new AdapterError(
          'TOTAL_CHANGED',
          `Checkout total changed from ${expectedTotalCents} to ${pricing.totalCents} minor units before Apple Pay handoff.`
        );
      }

      const capture = await executor.captureHandoff(ctx.page);
      const fallbackCheckout = calculatePricingBreakdown(
        restaurant?.menu.slice(0, 1) ?? [],
        restaurant?.deliveryFeeCents ?? 0,
        restaurant?.serviceFeeCents ?? 0,
        null,
        ctx.currency
      ).breakdown;

      return {
        handoffToken: `ap_${this.descriptor.id}_${ctx.runId}`,
        checkoutUrl: capture.checkoutUrl || this.baseUrl,
        totalCents: pricing.totalCents || fallbackCheckout.totalCents,
        currency: ctx.currency,
        merchantName: this.descriptor.name,
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        instructions: `Scan the QR code with your iPhone or open the checkout URL to complete Apple Pay authorization on ${this.descriptor.name}.`,
        qrImageDataUri: capture.qrImageDataUri,
        capturedAt: capture.capturedAt
      };
    } catch (err) {
      this.classifyPlaywrightError(err, 'prepareApplePayHandoff');
    }
  }

  async runPostOrderCleanup(ctx: AdapterSessionContext): Promise<void> {
    try {
      const executor = this.createExecutor(ctx.timeoutMs);
      await executor.executeCleanup(ctx.page);
    } catch (err) {
      this.classifyPlaywrightError(err, 'runPostOrderCleanup');
    }
  }
}
