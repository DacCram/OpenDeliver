import crypto from 'node:crypto';
import {
  mapNormalizedToViewportPixels,
  type ApplyVoucherRequest,
  type BasketItem,
  type GeneratedCodeRecord,
  type OrderRunSnapshot,
  type RunErrorCode,
  type RunLogEvent,
  type StartOrderRunRequest,
  type StepTiming,
  type ViewportAction,
  type ViewportFrame,
  type VoucherRecord
} from '@opendeliver/shared';
import {
  AdapterError,
  type AdapterSessionContext
} from '../adapters/merchant-adapter.js';
import type { EnvConfig } from '../config/env.js';
import type { OpenDeliverRepository } from '../db/repositories.js';
import { MockEngine } from '../mock/mock-engine.js';
import type { PluginRegistry } from '../plugins/registry.js';
import type { IEmailAliasProvider } from '../providers/email-alias.js';
import type { IInboxClient } from '../providers/inbox-client.js';
import type { JobScheduler } from '../scheduler/job-scheduler.js';
import type { VoucherService } from '../services/voucher-service.js';
import type { EventBroker } from '../sse/event-broker.js';
import type { Page } from './browser-driver.js';
import type { SessionContextService } from './session-context.js';
import type { EncryptedStorageStateStore } from './storage-state-store.js';

export interface WorkflowOrchestratorDeps {
  env: EnvConfig;
  repo: OpenDeliverRepository;
  registry: PluginRegistry;
  voucherService: VoucherService;
  sessionContext: SessionContextService;
  storageStateStore: EncryptedStorageStateStore;
  inboxClient: IInboxClient;
  emailAliasProvider: IEmailAliasProvider;
  eventBroker: EventBroker;
  scheduler: JobScheduler;
}

/**
 * Coordinates order runs, code workflows, and post-order cleanup jobs across
 * MOCK_MODE (MockEngine) and live Playwright execution (SessionContextService + Adapters).
 */
export class WorkflowOrchestrator {
  private readonly env: EnvConfig;
  private readonly repo: OpenDeliverRepository;
  private readonly registry: PluginRegistry;
  private readonly voucherService: VoucherService;
  private readonly sessionContext: SessionContextService;
  private readonly storageStateStore: EncryptedStorageStateStore;
  private readonly inboxClient: IInboxClient;
  private readonly emailAliasProvider: IEmailAliasProvider;
  private readonly eventBroker: EventBroker;
  private readonly scheduler: JobScheduler;
  private readonly mockEngine: MockEngine;
  private readonly livePages = new Map<string, Page>();
  private readonly runEmailAliases = new Map<string, string | null>();
  private readonly runCleanupMinutes = new Map<string, number>();

  constructor(deps: WorkflowOrchestratorDeps) {
    this.env = deps.env;
    this.repo = deps.repo;
    this.registry = deps.registry;
    this.voucherService = deps.voucherService;
    this.sessionContext = deps.sessionContext;
    this.storageStateStore = deps.storageStateStore;
    this.inboxClient = deps.inboxClient;
    this.emailAliasProvider = deps.emailAliasProvider;
    this.eventBroker = deps.eventBroker;
    this.scheduler = deps.scheduler;
    this.mockEngine = new MockEngine(deps.voucherService);
  }

  private async logStep(
    runId: string,
    level: RunLogEvent['level'],
    step: string,
    message: string
  ): Promise<void> {
    const event: RunLogEvent = {
      id: `log_${crypto.randomBytes(6).toString('hex')}`,
      runId,
      timestamp: new Date().toISOString(),
      level,
      step,
      message
    };
    await this.eventBroker.emitLog(runId, event);
  }

  private async saveAndBroadcast(run: OrderRunSnapshot): Promise<OrderRunSnapshot> {
    const updated: OrderRunSnapshot = {
      ...run,
      updatedAt: new Date().toISOString()
    };
    await this.repo.saveRun(updated);
    this.eventBroker.emitState(updated.runId, updated);
    return updated;
  }

  private async requireRun(runId: string): Promise<OrderRunSnapshot> {
    const run = await this.repo.getRun(runId);
    if (!run) {
      throw new AdapterError('INTERNAL_ERROR', `Order run "${runId}" was not found.`);
    }
    return run;
  }

  private async ensureEmailAlias(runId: string): Promise<string | undefined> {
    if (this.runEmailAliases.has(runId)) {
      return this.runEmailAliases.get(runId) ?? undefined;
    }

    try {
      const alias = await this.emailAliasProvider.generateAlias({ runId });
      this.runEmailAliases.set(runId, alias);
      await this.logStep(
        runId,
        'info',
        'email_alias',
        `Generated email alias ${alias} for verification messages.`
      );
      return alias;
    } catch (err) {
      this.runEmailAliases.set(runId, null);
      await this.logStep(
        runId,
        'warn',
        'email_alias',
        err instanceof Error ? err.message : 'Email alias generation failed.'
      );
      return undefined;
    }
  }

  private async getLiveContext(
    run: OrderRunSnapshot,
    options: { reloadSavedState?: boolean } = {}
  ): Promise<AdapterSessionContext> {
    let page = this.livePages.get(run.runId);
    if (!page || page.isClosed()) {
      const savedState = options.reloadSavedState
        ? await this.storageStateStore.load(run.runId)
        : null;
      const ctx = await this.sessionContext.createRunContext(run.runId, {
        proxySessionId: run.proxySessionId ?? run.runId,
        storageState: savedState ?? undefined
      });
      page = await ctx.newPage();
      this.livePages.set(run.runId, page);
    }

    const emailAlias = await this.ensureEmailAlias(run.runId);

    return {
      runId: run.runId,
      page,
      deliveryAddress: run.deliveryAddress,
      currency: run.pricing.currency,
      inboxClient: this.inboxClient,
      emailAliasProvider: this.emailAliasProvider,
      emailAlias,
      timeoutMs: this.env.PLAYWRIGHT_TIMEOUT_MS
    };
  }

  private async persistLiveStorageState(runId: string): Promise<string | null> {
    if (this.env.MOCK_MODE) {
      return null;
    }
    const state = await this.sessionContext.exportStorageState(runId);
    if (!state) {
      return null;
    }
    return this.storageStateStore.save(runId, state);
  }

  private classifyError(err: unknown): { code: RunErrorCode; message: string } {
    if (err instanceof AdapterError) {
      return { code: err.code, message: err.message };
    }
    return {
      code: 'INTERNAL_ERROR',
      message: err instanceof Error ? err.message : String(err)
    };
  }

  private completeTiming(step: string, startedAtMs: number, status: StepTiming['status']): StepTiming {
    const finishedAtMs = Date.now();
    return {
      step,
      startedAt: new Date(startedAtMs).toISOString(),
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(0, finishedAtMs - startedAtMs),
      status
    };
  }

  async startOrderRun(input: StartOrderRunRequest): Promise<OrderRunSnapshot> {
    const adapter = this.registry.getOrderWorkflow(input.adapterId);
    if (!adapter) {
      throw new AdapterError('INTERNAL_ERROR', `Unknown order workflow adapter "${input.adapterId}".`);
    }

    const runId = `run_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const deliveryAddress = input.deliveryAddress?.trim() || this.env.DEFAULT_DELIVERY_ADDRESS;
    const currency = this.env.DEFAULT_CURRENCY;
    const startedAtMs = Date.now();

    if (input.scheduleCleanupMinutes) {
      this.runCleanupMinutes.set(runId, input.scheduleCleanupMinutes);
    }

    let run: OrderRunSnapshot = {
      runId,
      adapterId: adapter.descriptor.id,
      adapterName: adapter.descriptor.name,
      mode: this.env.MOCK_MODE ? 'mock' : 'live',
      state: 'initializing',
      restaurantId: input.restaurantId ?? 'pending',
      restaurantName: 'Initializing...',
      deliveryAddress,
      basket: [],
      availableRestaurants: [],
      availablePoolVouchers: [],
      cutleryRequested: false,
      voucherMode: 'none',
      voucherCode: null,
      voucherVaultId: null,
      pricing: {
        currency,
        subtotalCents: 0,
        deliveryFeeCents: 0,
        serviceFeeCents: 0,
        voucherDiscountCents: 0,
        totalCents: 0
      },
      cleanupJobId: null,
      cleanupScheduledFor: null,
      handoff: null,
      proxySessionId: runId,
      storageStateRef: null,
      errorCode: null,
      errorMessage: null,
      stepTimings: [],
      createdAt: now,
      updatedAt: now
    };

    run = await this.saveAndBroadcast(run);
    await this.logStep(
      runId,
      'info',
      'initialize',
      `Starting ${run.mode.toUpperCase()} order run for ${adapter.descriptor.name} (${deliveryAddress}).`
    );

    try {
      const initResult = this.env.MOCK_MODE
        ? this.mockEngine.initializeRun({
            adapterId: adapter.descriptor.id,
            restaurantId: input.restaurantId,
            currency
          })
        : await adapter.initializeSession(await this.getLiveContext(run), input.restaurantId);

      const storageStateRef = await this.persistLiveStorageState(runId);

      run = await this.saveAndBroadcast({
        ...run,
        state: 'review_ready',
        restaurantId: initResult.selectedRestaurant.id,
        restaurantName: initResult.selectedRestaurant.name,
        availableRestaurants: initResult.restaurants,
        availablePoolVouchers: initResult.poolVouchers,
        basket: initResult.basket,
        pricing: initResult.pricing,
        storageStateRef,
        stepTimings: [
          ...run.stepTimings,
          this.completeTiming('initialize', startedAtMs, 'success')
        ]
      });

      await this.logStep(
        runId,
        'success',
        'initialize',
        `Basket ready at ${initResult.selectedRestaurant.name} (${initResult.basket.length} items).`
      );

      return run;
    } catch (err) {
      const { code, message } = this.classifyError(err);
      const needsManualIntervention = code === 'CHALLENGE_REQUIRED' || code === 'AUTH_EXPIRED';

      if (!needsManualIntervention) {
        await this.sessionContext.closeRunContext(runId);
        this.livePages.delete(runId);
      }

      const failedOrPaused = await this.saveAndBroadcast({
        ...run,
        state: needsManualIntervention ? 'awaiting_manual_intervention' : 'failed',
        errorCode: code,
        errorMessage: message,
        stepTimings: [
          ...run.stepTimings,
          this.completeTiming('initialize', startedAtMs, 'failed')
        ]
      });
      await this.logStep(
        runId,
        needsManualIntervention ? 'warn' : 'error',
        'initialize',
        needsManualIntervention
          ? `${message} Open Live Browser View to intervene, then click Resume Automation.`
          : message
      );
      if (needsManualIntervention) {
        return failedOrPaused;
      }
      throw err;
    }
  }

  async updateBasket(runId: string, items: BasketItem[]): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    let pricing = run.pricing;
    if (this.env.MOCK_MODE) {
      const recalc = await this.mockEngine.recalculatePricing(run, items);
      pricing = recalc.pricing;
    } else {
      const adapter = this.registry.getOrderWorkflow(run.adapterId);
      if (!adapter) {
        throw new AdapterError('INTERNAL_ERROR', `Adapter "${run.adapterId}" not found.`);
      }
      const ctx = await this.getLiveContext(run);
      await adapter.updateBasket(ctx, items);

      const restaurant = run.availableRestaurants.find((r) => r.id === run.restaurantId);
      const resolved = await this.voucherService.resolveAndPrice({
        items,
        deliveryFeeCents: restaurant?.deliveryFeeCents ?? run.pricing.deliveryFeeCents,
        serviceFeeCents: restaurant?.serviceFeeCents ?? run.pricing.serviceFeeCents,
        currency: run.pricing.currency,
        mode: run.voucherMode,
        voucherCode: run.voucherCode,
        voucherVaultId: run.voucherVaultId,
        poolVouchers: run.availablePoolVouchers
      });
      pricing = resolved.pricing;
    }

    const updated = await this.saveAndBroadcast({
      ...run,
      basket: items,
      pricing,
      handoff: null,
      state: 'review_ready',
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('update_basket', startedAtMs, 'success')
      ]
    });

    await this.logStep(runId, 'info', 'update_basket', `Updated basket (${items.length} line items).`);
    return updated;
  }

  async updateCutlery(runId: string, cutleryRequested: boolean): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    if (!this.env.MOCK_MODE) {
      const adapter = this.registry.getOrderWorkflow(run.adapterId);
      if (!adapter) {
        throw new AdapterError('INTERNAL_ERROR', `Adapter "${run.adapterId}" not found.`);
      }
      await adapter.toggleCutlery(await this.getLiveContext(run), cutleryRequested);
    }

    const updated = await this.saveAndBroadcast({
      ...run,
      cutleryRequested,
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('update_cutlery', startedAtMs, 'success')
      ]
    });

    await this.logStep(
      runId,
      'info',
      'update_cutlery',
      cutleryRequested ? 'Cutlery requested for order.' : 'Cutlery opted out.'
    );
    return updated;
  }

  async applyVoucher(runId: string, req: ApplyVoucherRequest): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    try {
      let pricing = run.pricing;
      let resolvedCode: string | null = req.voucherCode ?? null;
      let resolvedVaultId: string | null = req.voucherVaultId ?? null;

      if (this.env.MOCK_MODE) {
        const result = await this.mockEngine.recalculatePricing(run, run.basket, {
          mode: req.mode,
          voucherCode: req.voucherCode,
          voucherVaultId: req.voucherVaultId
        });
        pricing = result.pricing;
        resolvedCode = result.voucherCode;
        resolvedVaultId = result.voucherVaultId;
      } else {
        const adapter = this.registry.getOrderWorkflow(run.adapterId);
        if (!adapter) {
          throw new AdapterError('INTERNAL_ERROR', `Adapter "${run.adapterId}" not found.`);
        }
        const restaurant = run.availableRestaurants.find((r) => r.id === run.restaurantId);
        const resolved = await this.voucherService.resolveAndPrice({
          items: run.basket,
          deliveryFeeCents: restaurant?.deliveryFeeCents ?? run.pricing.deliveryFeeCents,
          serviceFeeCents: restaurant?.serviceFeeCents ?? run.pricing.serviceFeeCents,
          currency: run.pricing.currency,
          mode: req.mode,
          voucherCode: req.voucherCode,
          voucherVaultId: req.voucherVaultId,
          poolVouchers: run.availablePoolVouchers
        });

        await adapter.applyVoucher(
          await this.getLiveContext(run),
          resolved.appliedVoucher?.code ?? null
        );
        pricing = resolved.pricing;
        resolvedCode = resolved.appliedVoucher?.code ?? null;
        resolvedVaultId =
          resolved.appliedVoucher?.source === 'vault' ? resolved.appliedVoucher.id : null;
      }

      const updated = await this.saveAndBroadcast({
        ...run,
        voucherMode: req.mode,
        voucherCode: resolvedCode,
        voucherVaultId: resolvedVaultId,
        pricing,
        handoff: null,
        state: 'review_ready',
        errorCode: null,
        errorMessage: null,
        stepTimings: [
          ...run.stepTimings,
          this.completeTiming('apply_voucher', startedAtMs, 'success')
        ]
      });

      await this.logStep(
        runId,
        'success',
        'apply_voucher',
        req.mode === 'none'
          ? 'Cleared voucher selection.'
          : `Applied ${req.mode} voucher (${resolvedCode ?? 'selected'}).`
      );
      return updated;
    } catch (err) {
      const { code, message } = this.classifyError(err);
      await this.logStep(runId, 'warn', 'apply_voucher', message);
      throw new AdapterError(code, message, err);
    }
  }

  async changeRestaurant(runId: string, restaurantId: string): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    const selection = this.env.MOCK_MODE
      ? this.mockEngine.selectRestaurant(run, restaurantId)
      : await (async () => {
          const adapter = this.registry.getOrderWorkflow(run.adapterId);
          if (!adapter) {
            throw new AdapterError('INTERNAL_ERROR', `Adapter "${run.adapterId}" not found.`);
          }
          return adapter.selectRestaurant(await this.getLiveContext(run), restaurantId);
        })();

    const updated = await this.saveAndBroadcast({
      ...run,
      restaurantId: selection.restaurant.id,
      restaurantName: selection.restaurant.name,
      basket: selection.basket,
      pricing: selection.pricing,
      voucherMode: 'none',
      voucherCode: null,
      voucherVaultId: null,
      handoff: null,
      state: 'review_ready',
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('change_restaurant', startedAtMs, 'success')
      ]
    });

    await this.logStep(
      runId,
      'info',
      'change_restaurant',
      `Switched restaurant to ${selection.restaurant.name}.`
    );
    return updated;
  }

  async recheckOrder(
    runId: string
  ): Promise<{ run: OrderRunSnapshot; drifted: boolean; deltaCents: number }> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    const result = this.env.MOCK_MODE
      ? await this.mockEngine.recheckOrder(run)
      : await (async () => {
          const adapter = this.registry.getOrderWorkflow(run.adapterId);
          if (!adapter) {
            throw new AdapterError('INTERNAL_ERROR', `Adapter "${run.adapterId}" not found.`);
          }
          return adapter.recheckTotal(await this.getLiveContext(run), run.pricing.totalCents);
        })();

    const updated = await this.saveAndBroadcast({
      ...run,
      pricing: result.pricing,
      handoff: result.drifted ? null : run.handoff,
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('recheck_order', startedAtMs, 'success')
      ]
    });

    await this.logStep(
      runId,
      result.drifted ? 'warn' : 'success',
      'recheck_order',
      result.drifted
        ? `Checkout total drifted by ${result.deltaCents} minor units. Review updated total before paying.`
        : 'Checkout total verified with zero drift.'
    );

    return {
      run: updated,
      drifted: result.drifted,
      deltaCents: result.deltaCents
    };
  }

  async initiateApplePayHandoff(runId: string): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    const handoff = this.env.MOCK_MODE
      ? this.mockEngine.createApplePayHandoff(run)
      : await (async () => {
          const adapter = this.registry.getOrderWorkflow(run.adapterId);
          if (!adapter) {
            throw new AdapterError('INTERNAL_ERROR', `Adapter "${run.adapterId}" not found.`);
          }
          return adapter.prepareApplePayHandoff(
            await this.getLiveContext(run),
            run.pricing.totalCents
          );
        })();

    const updated = await this.saveAndBroadcast({
      ...run,
      state: 'awaiting_apple_pay',
      handoff,
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('apple_pay_handoff', startedAtMs, 'success')
      ]
    });

    await this.logStep(
      runId,
      'info',
      'apple_pay_handoff',
      'Apple Pay handoff ready. Awaiting owner payment confirmation.'
    );
    return updated;
  }

  async refreshApplePayHandoff(runId: string): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    const handoff = this.env.MOCK_MODE
      ? this.mockEngine.createApplePayHandoff(run)
      : await (async () => {
          const adapter = this.registry.getOrderWorkflow(run.adapterId);
          if (!adapter) {
            throw new AdapterError('INTERNAL_ERROR', `Adapter "${run.adapterId}" not found.`);
          }
          return adapter.prepareApplePayHandoff(
            await this.getLiveContext(run),
            run.pricing.totalCents
          );
        })();

    const updated = await this.saveAndBroadcast({
      ...run,
      state: 'awaiting_apple_pay',
      handoff,
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('apple_pay_refresh', startedAtMs, 'success')
      ]
    });

    await this.logStep(
      runId,
      'info',
      'apple_pay_refresh',
      'Refreshed Apple Pay handoff capture.'
    );
    return updated;
  }

  async confirmOrderPaid(runId: string): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    const cleanupMinutes = this.runCleanupMinutes.get(runId);
    let storageStateRef: string | null = run.storageStateRef ?? null;

    if (cleanupMinutes && cleanupMinutes > 0) {
      const persisted = await this.persistLiveStorageState(runId);
      if (persisted) {
        storageStateRef = persisted;
      }
    } else {
      await this.storageStateStore.delete(runId).catch(() => undefined);
      storageStateRef = null;
    }

    await this.sessionContext.closeRunContext(runId);
    this.livePages.delete(runId);
    this.runEmailAliases.delete(runId);

    const adapter = this.registry.getOrderWorkflow(run.adapterId);
    const cooldownSeconds = adapter?.descriptor.defaultCooldownSeconds ?? 180;
    const cooldownUntil = new Date(Date.now() + cooldownSeconds * 1000).toISOString();
    await this.repo.setModuleCooldown(run.adapterId, cooldownUntil);

    let cleanupJobId: string | null = run.cleanupJobId;
    let cleanupScheduledFor: string | null = run.cleanupScheduledFor;

    if (cleanupMinutes && cleanupMinutes > 0) {
      const scheduledJob = await this.scheduler.scheduleJob({
        type: 'post_order_cleanup',
        moduleId: run.adapterId,
        runId,
        runAt: new Date(Date.now() + cleanupMinutes * 60_000),
        payload: {
          proxySessionId: run.proxySessionId ?? runId,
          storageStateRef
        }
      });
      cleanupJobId = scheduledJob.id;
      cleanupScheduledFor = scheduledJob.runAt;
      this.runCleanupMinutes.delete(runId);
    }

    const updated = await this.saveAndBroadcast({
      ...run,
      state: 'completed',
      cleanupJobId,
      cleanupScheduledFor,
      storageStateRef,
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('confirm_paid', startedAtMs, 'success')
      ]
    });

    await this.logStep(
      runId,
      'success',
      'confirm_paid',
      `Order marked paid & completed. Cooldown active until ${cooldownUntil}.`
    );
    return updated;
  }

  async cancelOrderRun(runId: string): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    await this.sessionContext.closeRunContext(runId);
    this.livePages.delete(runId);
    this.runEmailAliases.delete(runId);
    this.runCleanupMinutes.delete(runId);
    await this.storageStateStore.delete(runId).catch(() => undefined);

    if (run.cleanupJobId) {
      await this.scheduler.cancelJob(run.cleanupJobId).catch(() => undefined);
    }

    const updated = await this.saveAndBroadcast({
      ...run,
      state: 'cancelled',
      handoff: null,
      storageStateRef: null,
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('cancel_run', startedAtMs, 'success')
      ]
    });

    await this.logStep(runId, 'warn', 'cancel_run', 'Order run cancelled by operator.');
    return updated;
  }

  async captureViewportFrame(runId: string): Promise<ViewportFrame> {
    const run = await this.requireRun(runId);
    if (this.env.MOCK_MODE) {
      return this.mockEngine.getViewportFrame(run);
    }

    const ctx = await this.getLiveContext(run);
    const buffer = await ctx.page.screenshot({ type: 'jpeg', quality: 65 });
    const size = ctx.page.viewportSize() ?? {
      width: this.env.PLAYWRIGHT_VIEWPORT_WIDTH,
      height: this.env.PLAYWRIGHT_VIEWPORT_HEIGHT
    };

    return {
      runId: run.runId,
      imageDataUri: `data:image/jpeg;base64,${buffer.toString('base64')}`,
      width: size.width,
      height: size.height,
      pageUrl: ctx.page.url(),
      capturedAt: new Date().toISOString(),
      mode: 'live',
      interactive: true
    };
  }

  async performViewportAction(runId: string, action: ViewportAction): Promise<ViewportFrame> {
    const run = await this.requireRun(runId);
    if (this.env.MOCK_MODE) {
      const frame = this.mockEngine.applyViewportAction(run, action);
      await this.logStep(runId, 'info', 'viewport', `Mock viewport action: ${action.type}.`);
      return frame;
    }

    const ctx = await this.getLiveContext(run);
    const size = ctx.page.viewportSize() ?? {
      width: this.env.PLAYWRIGHT_VIEWPORT_WIDTH,
      height: this.env.PLAYWRIGHT_VIEWPORT_HEIGHT
    };

    switch (action.type) {
      case 'click': {
        const { x, y } = mapNormalizedToViewportPixels(
          action.xRatio,
          action.yRatio,
          size.width,
          size.height
        );
        await ctx.page.mouse.click(x, y);
        break;
      }
      case 'type': {
        await ctx.page.keyboard.type(action.text);
        break;
      }
      case 'press': {
        await ctx.page.keyboard.press(action.key);
        break;
      }
      case 'scroll': {
        await ctx.page.mouse.wheel(0, action.deltaY);
        break;
      }
      case 'goto': {
        const parsed = new URL(action.url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new AdapterError('INTERNAL_ERROR', 'Only http/https navigation is allowed.');
        }
        await ctx.page.goto(parsed.toString(), {
          waitUntil: 'domcontentloaded',
          timeout: this.env.PLAYWRIGHT_TIMEOUT_MS
        });
        break;
      }
      case 'back': {
        await ctx.page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
        break;
      }
      case 'reload': {
        await ctx.page.reload({ waitUntil: 'domcontentloaded' });
        break;
      }
    }

    await this.persistLiveStorageState(runId).catch(() => undefined);
    await this.logStep(runId, 'info', 'viewport', `Executed manual viewport action: ${action.type}.`);
    return this.captureViewportFrame(runId);
  }

  async resumeOrderRun(runId: string): Promise<OrderRunSnapshot> {
    const run = await this.requireRun(runId);
    const startedAtMs = Date.now();

    if (!this.env.MOCK_MODE) {
      await this.persistLiveStorageState(runId).catch(() => undefined);
    }

    const updated = await this.saveAndBroadcast({
      ...run,
      state: 'review_ready',
      errorCode: null,
      errorMessage: null,
      stepTimings: [
        ...run.stepTimings,
        this.completeTiming('resume_manual', startedAtMs, 'success')
      ]
    });

    await this.logStep(
      runId,
      'success',
      'resume_manual',
      'Manual intervention completed. Automation resumed to review_ready.'
    );
    return updated;
  }

  async runCodeWorkflow(moduleId: string): Promise<GeneratedCodeRecord> {
    const workflow = this.registry.getCodeWorkflow(moduleId);
    if (!workflow) {
      throw new AdapterError('INTERNAL_ERROR', `Code workflow "${moduleId}" not found.`);
    }

    const generated = this.env.MOCK_MODE
      ? this.mockEngine.generateSingleUsePromoCode(moduleId)
      : await workflow.generateCode();

    const record: GeneratedCodeRecord = {
      id: `code_${crypto.randomBytes(6).toString('hex')}`,
      ...generated,
      savedToVaultId: null,
      createdAt: new Date().toISOString()
    };

    await this.repo.createGeneratedCode(record);

    const cooldownUntil = new Date(
      Date.now() + workflow.descriptor.defaultCooldownSeconds * 1000
    ).toISOString();
    await this.repo.setModuleCooldown(moduleId, cooldownUntil);

    return record;
  }

  async saveCodeToVault(codeId: string): Promise<VoucherRecord> {
    const codes = await this.repo.listGeneratedCodes(200);
    const codeRecord = codes.find((c) => c.id === codeId);
    if (!codeRecord) {
      throw new AdapterError('INTERNAL_ERROR', `Generated code "${codeId}" not found.`);
    }

    const voucher = await this.voucherService.createVoucher({
      code: codeRecord.code,
      label: `Generated: ${codeRecord.discountSummary}`,
      merchantTag: codeRecord.merchantTag,
      discountType: 'percentage',
      discountValue: 20,
      minOrderCents: 1200,
      maxDiscountCents: 800,
      expiryNote: 'Saved from Promo Code Generator',
      isActive: true
    });

    await this.repo.markGeneratedCodeSaved(codeId, voucher.id);
    return voucher;
  }

  async executePostOrderCleanup(
    runId: string,
    moduleId: string,
    payload?: Record<string, unknown>
  ): Promise<void> {
    if (this.env.MOCK_MODE) {
      await this.storageStateStore.delete(runId).catch(() => undefined);
      await this.logStep(
        runId,
        'info',
        'post_order_cleanup',
        `MOCK_MODE post-order cleanup executed for module ${moduleId}.`
      );
      return;
    }

    const adapter = this.registry.getOrderWorkflow(moduleId);
    if (!adapter) {
      throw new AdapterError('INTERNAL_ERROR', `Adapter "${moduleId}" not found for cleanup.`);
    }

    const run = await this.requireRun(runId);
    const runWithProxy: OrderRunSnapshot = {
      ...run,
      proxySessionId:
        typeof payload?.proxySessionId === 'string'
          ? payload.proxySessionId
          : (run.proxySessionId ?? runId)
    };

    try {
      const ctx = await this.getLiveContext(runWithProxy, { reloadSavedState: true });
      await adapter.runPostOrderCleanup(ctx);
      await this.storageStateStore.delete(runId).catch(() => undefined);
      await this.logStep(
        runId,
        'success',
        'post_order_cleanup',
        `Post-order cleanup completed for ${adapter.descriptor.name}.`
      );
    } finally {
      await this.sessionContext.closeRunContext(runId);
      this.livePages.delete(runId);
    }
  }

  async shutdown(): Promise<void> {
    this.livePages.clear();
    this.runEmailAliases.clear();
    await this.sessionContext.closeAll();
  }
}
