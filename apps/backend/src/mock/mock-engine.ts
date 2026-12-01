import crypto from 'node:crypto';
import {
  calculatePricingBreakdown,
  detectTotalDrift,
  mapNormalizedToViewportPixels,
  type ApplePayHandoffPayload,
  type BasketItem,
  type GeneratedCodeRecord,
  type OrderRunSnapshot,
  type PricingBreakdown,
  type RestaurantOption,
  type ViewportAction,
  type ViewportFrame,
  type VoucherMode,
  type VoucherRecord
} from '@opendeliver/shared';
import { AdapterError } from '../adapters/merchant-adapter.js';
import type { VoucherService } from '../services/voucher-service.js';

interface MockCatalog {
  adapterName: string;
  restaurants: RestaurantOption[];
  poolVouchers: VoucherRecord[];
}

function buildMockCatalog(adapterId: string): MockCatalog {
  const now = new Date().toISOString();

  if (adapterId === 'delivery-beta') {
    return {
      adapterName: 'Delivery Beta',
      restaurants: [
        {
          id: 'beta-burger-co',
          name: 'Beta Smash Burger Co.',
          cuisine: 'Burgers',
          etaMinutes: 22,
          deliveryFeeCents: 199,
          serviceFeeCents: 125,
          menu: [
            {
              id: 'beta-item-1',
              name: 'Double Smash Cheeseburger',
              quantity: 1,
              unitPriceCents: 1150,
              modifiers: [
                { id: 'mod-bacon', name: 'Crispy Beef Bacon', priceCents: 180, selected: false },
                { id: 'mod-jalapeno', name: 'Pickled Jalapenos', priceCents: 60, selected: true }
              ],
              notes: null
            },
            {
              id: 'beta-item-2',
              name: 'Truffle Rosemary Fries',
              quantity: 1,
              unitPriceCents: 450,
              modifiers: [
                { id: 'mod-parmesan', name: 'Aged Parmesan Dust', priceCents: 90, selected: false }
              ],
              notes: null
            }
          ]
        },
        {
          id: 'beta-sushi-studio',
          name: 'Beta Sushi Studio',
          cuisine: 'Japanese',
          etaMinutes: 30,
          deliveryFeeCents: 299,
          serviceFeeCents: 149,
          menu: [
            {
              id: 'beta-sushi-1',
              name: 'Salmon Dragon Roll (8pc)',
              quantity: 1,
              unitPriceCents: 1390,
              modifiers: [
                { id: 'mod-ginger', name: 'Extra Pickled Ginger', priceCents: 50, selected: false }
              ],
              notes: null
            },
            {
              id: 'beta-sushi-2',
              name: 'Miso Soup',
              quantity: 1,
              unitPriceCents: 350,
              modifiers: [],
              notes: null
            }
          ]
        }
      ],
      poolVouchers: [
        {
          id: 'pool-beta-15',
          code: 'BETA15',
          label: '15% Off Beta Orders',
          merchantTag: 'delivery-beta',
          discountType: 'percentage',
          discountValue: 15,
          minOrderCents: 1000,
          maxDiscountCents: 600,
          expiryNote: 'Mock pool promo for Delivery Beta',
          isActive: true,
          source: 'pool',
          createdAt: now,
          updatedAt: now
        },
        {
          id: 'pool-beta-400',
          code: 'BETA400',
          label: '£4.00 Off £16+',
          merchantTag: 'delivery-beta',
          discountType: 'fixed',
          discountValue: 400,
          minOrderCents: 1600,
          maxDiscountCents: null,
          expiryNote: 'Mock fixed pool promo',
          isActive: true,
          source: 'pool',
          createdAt: now,
          updatedAt: now
        }
      ]
    };
  }

  return {
    adapterName: 'Delivery Alpha',
    restaurants: [
      {
        id: 'alpha-kebab-house',
        name: 'Alpha Charcoal Grill',
        cuisine: 'Mediterranean',
        etaMinutes: 25,
        deliveryFeeCents: 249,
        serviceFeeCents: 99,
        menu: [
          {
            id: 'alpha-item-1',
            name: 'Grilled Chicken Wrap',
            quantity: 1,
            unitPriceCents: 950,
            modifiers: [
              { id: 'mod-garlic', name: 'Extra Garlic Sauce', priceCents: 75, selected: true },
              { id: 'mod-halloumi', name: 'Add Halloumi', priceCents: 225, selected: false }
            ],
            notes: null
          },
          {
            id: 'alpha-item-2',
            name: 'Seasoned Fries',
            quantity: 1,
            unitPriceCents: 395,
            modifiers: [],
            notes: null
          }
        ]
      },
      {
        id: 'alpha-ramen-bar',
        name: 'Alpha Tonkotsu Ramen',
        cuisine: 'Ramen',
        etaMinutes: 28,
        deliveryFeeCents: 199,
        serviceFeeCents: 110,
        menu: [
          {
            id: 'alpha-ramen-1',
            name: 'Rich Pork Tonkotsu',
            quantity: 1,
            unitPriceCents: 1420,
            modifiers: [
              { id: 'mod-egg', name: 'Marinated Ramen Egg', priceCents: 150, selected: true },
              { id: 'mod-nori', name: 'Extra Nori Sheets', priceCents: 80, selected: false }
            ],
            notes: null
          }
        ]
      },
      {
        id: 'alpha-drift-bistro',
        name: 'Alpha Drift Bistro (Surge Test)',
        cuisine: 'Bistro',
        etaMinutes: 35,
        deliveryFeeCents: 250,
        serviceFeeCents: 120,
        menu: [
          {
            id: 'alpha-drift-1',
            name: 'Steak Frites Box',
            quantity: 1,
            unitPriceCents: 1650,
            modifiers: [
              { id: 'mod-peppercorn', name: 'Peppercorn Sauce', priceCents: 150, selected: true }
            ],
            notes: null
          }
        ]
      }
    ],
    poolVouchers: [
      {
        id: 'pool-alpha-20',
        code: 'ALPHA20',
        label: '20% Off Orders £12+',
        merchantTag: 'delivery-alpha',
        discountType: 'percentage',
        discountValue: 20,
        minOrderCents: 1200,
        maxDiscountCents: 800,
        expiryNote: 'Mock pool promo for Delivery Alpha',
        isActive: true,
        source: 'pool',
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'pool-alpha-500',
        code: 'ALPHA500',
        label: '£5.00 Off £18+',
        merchantTag: 'delivery-alpha',
        discountType: 'fixed',
        discountValue: 500,
        minOrderCents: 1800,
        maxDiscountCents: null,
        expiryNote: 'Mock fixed pool promo',
        isActive: true,
        source: 'pool',
        createdAt: now,
        updatedAt: now
      }
    ]
  };
}

interface MockViewportState {
  pageUrl: string;
  scrollY: number;
  lastActionLabel: string;
  lastClick: { x: number; y: number } | null;
  typedText: string;
}

/**
 * Deterministic MOCK_MODE simulation engine.
 * Strictly isolated from browser-driver.ts and SessionContextService.
 */
export class MockEngine {
  private readonly voucherService: VoucherService;
  private readonly driftSimulatedRuns = new Set<string>();
  private readonly viewportStates = new Map<string, MockViewportState>();

  constructor(voucherService: VoucherService) {
    this.voucherService = voucherService;
  }

  private getOrInitViewportState(run: OrderRunSnapshot): MockViewportState {
    const existing = this.viewportStates.get(run.runId);
    if (existing) {
      return existing;
    }
    const created: MockViewportState = {
      pageUrl: `https://mock-merchant.opendeliver.local/${run.adapterId}/checkout?run=${run.runId}`,
      scrollY: 0,
      lastActionLabel: 'Initial mock checkout viewport ready',
      lastClick: null,
      typedText: ''
    };
    this.viewportStates.set(run.runId, created);
    return created;
  }

  getViewportFrame(run: OrderRunSnapshot): ViewportFrame {
    const state = this.getOrInitViewportState(run);
    const width = 960;
    const height = 600;
    const clickCircle = state.lastClick
      ? `<circle cx="${state.lastClick.x}" cy="${state.lastClick.y}" r="14" fill="none" stroke="#34d399" stroke-width="3"/><circle cx="${state.lastClick.x}" cy="${state.lastClick.y}" r="4" fill="#34d399"/>`
      : '';
    const safeUrl = state.pageUrl.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeAction = state.lastActionLabel.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeTyped = state.typedText.slice(0, 48).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#0b1220"/>
  <rect x="24" y="20" width="912" height="44" rx="10" fill="#111827" stroke="#1f2937"/>
  <text x="44" y="47" fill="#38bdf8" font-family="monospace" font-size="15">${safeUrl}</text>
  <rect x="24" y="84" width="912" height="492" rx="14" fill="#0f172a" stroke="#1e293b"/>
  <text x="52" y="132" fill="#f8fafc" font-family="sans-serif" font-size="24" font-weight="bold">${run.adapterName} — Interactive Mock Viewport</text>
  <text x="52" y="166" fill="#94a3b8" font-family="sans-serif" font-size="16">Restaurant: ${run.restaurantName} | Scroll Y: ${state.scrollY}px</text>
  <rect x="52" y="196" width="856" height="90" rx="10" fill="#111827" stroke="#334155"/>
  <text x="72" y="232" fill="#34d399" font-family="monospace" font-size="15">Last Action: ${safeAction}</text>
  <text x="72" y="262" fill="#cbd5e1" font-family="monospace" font-size="14">Input Buffer: ${safeTyped || '(empty)'}</text>
  <rect x="52" y="316" width="260" height="54" rx="10" fill="#10b981"/>
  <text x="96" y="349" fill="#022c22" font-family="sans-serif" font-size="16" font-weight="bold">Continue Checkout</text>
  ${clickCircle}
</svg>`;

    return {
      runId: run.runId,
      imageDataUri: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
      width,
      height,
      pageUrl: state.pageUrl,
      capturedAt: new Date().toISOString(),
      mode: 'mock',
      interactive: true
    };
  }

  applyViewportAction(run: OrderRunSnapshot, action: ViewportAction): ViewportFrame {
    const state = this.getOrInitViewportState(run);
    switch (action.type) {
      case 'click': {
        const coords = mapNormalizedToViewportPixels(action.xRatio, action.yRatio, 960, 600);
        state.lastClick = coords;
        state.lastActionLabel = `Click at (${coords.x}, ${coords.y})`;
        break;
      }
      case 'type': {
        state.typedText = action.text;
        state.lastActionLabel = `Typed "${action.text.slice(0, 24)}"`;
        break;
      }
      case 'press': {
        state.lastActionLabel = `Pressed key ${action.key}`;
        break;
      }
      case 'scroll': {
        state.scrollY = Math.max(0, state.scrollY + Math.round(action.deltaY));
        state.lastActionLabel = `Scrolled deltaY=${action.deltaY}`;
        break;
      }
      case 'goto': {
        state.pageUrl = action.url;
        state.scrollY = 0;
        state.lastActionLabel = `Navigated to ${action.url}`;
        break;
      }
      case 'back': {
        state.lastActionLabel = 'Navigated back';
        break;
      }
      case 'reload': {
        state.lastActionLabel = 'Reloaded mock viewport';
        break;
      }
    }
    return this.getViewportFrame(run);
  }

  initializeRun(params: {
    adapterId: string;
    restaurantId?: string;
    currency: string;
  }): {
    adapterName: string;
    restaurants: RestaurantOption[];
    selectedRestaurant: RestaurantOption;
    poolVouchers: VoucherRecord[];
    basket: BasketItem[];
    pricing: PricingBreakdown;
  } {
    const catalog = buildMockCatalog(params.adapterId);
    const selectedRestaurant =
      (params.restaurantId
        ? catalog.restaurants.find((r) => r.id === params.restaurantId)
        : undefined) ?? catalog.restaurants[0];

    if (!selectedRestaurant) {
      throw new AdapterError('ADAPTER_SELECTOR_MISMATCH', `No mock restaurants for ${params.adapterId}.`);
    }

    const basket = selectedRestaurant.menu.map((item) => ({
      ...item,
      modifiers: item.modifiers.map((m) => ({ ...m }))
    }));

    const pricing = calculatePricingBreakdown(
      basket,
      selectedRestaurant.deliveryFeeCents,
      selectedRestaurant.serviceFeeCents,
      null,
      params.currency
    ).breakdown;

    return {
      adapterName: catalog.adapterName,
      restaurants: catalog.restaurants,
      selectedRestaurant,
      poolVouchers: catalog.poolVouchers,
      basket,
      pricing
    };
  }

  selectRestaurant(
    run: OrderRunSnapshot,
    restaurantId: string
  ): {
    restaurant: RestaurantOption;
    basket: BasketItem[];
    pricing: PricingBreakdown;
  } {
    const restaurant = run.availableRestaurants.find((r) => r.id === restaurantId);
    if (!restaurant) {
      throw new AdapterError(
        'ADAPTER_SELECTOR_MISMATCH',
        `Restaurant "${restaurantId}" not found in mock catalog.`
      );
    }

    this.driftSimulatedRuns.delete(run.runId);
    const basket = restaurant.menu.map((item) => ({
      ...item,
      modifiers: item.modifiers.map((m) => ({ ...m }))
    }));

    const pricing = calculatePricingBreakdown(
      basket,
      restaurant.deliveryFeeCents,
      restaurant.serviceFeeCents,
      null,
      run.pricing.currency
    ).breakdown;

    return { restaurant, basket, pricing };
  }

  async recalculatePricing(
    run: OrderRunSnapshot,
    items: BasketItem[],
    voucherOverride?: {
      mode: VoucherMode;
      voucherCode?: string | null;
      voucherVaultId?: string | null;
    }
  ): Promise<{
    pricing: PricingBreakdown;
    voucherMode: VoucherMode;
    voucherCode: string | null;
    voucherVaultId: string | null;
  }> {
    const restaurant =
      run.availableRestaurants.find((r) => r.id === run.restaurantId) ??
      run.availableRestaurants[0];
    const deliveryFeeCents = restaurant?.deliveryFeeCents ?? run.pricing.deliveryFeeCents;
    const serviceFeeCents = restaurant?.serviceFeeCents ?? run.pricing.serviceFeeCents;

    const mode = voucherOverride ? voucherOverride.mode : run.voucherMode;
    const voucherCode = voucherOverride ? (voucherOverride.voucherCode ?? null) : run.voucherCode;
    const voucherVaultId = voucherOverride
      ? (voucherOverride.voucherVaultId ?? null)
      : run.voucherVaultId;

    const resolved = await this.voucherService.resolveAndPrice({
      items,
      deliveryFeeCents,
      serviceFeeCents,
      currency: run.pricing.currency,
      mode,
      voucherCode,
      voucherVaultId,
      poolVouchers: run.availablePoolVouchers
    });

    return {
      pricing: resolved.pricing,
      voucherMode: mode,
      voucherCode: resolved.appliedVoucher?.code ?? (mode === 'none' ? null : voucherCode),
      voucherVaultId:
        resolved.appliedVoucher?.source === 'vault'
          ? resolved.appliedVoucher.id
          : mode === 'none'
            ? null
            : voucherVaultId
    };
  }

  async recheckOrder(
    run: OrderRunSnapshot
  ): Promise<{ pricing: PricingBreakdown; drifted: boolean; deltaCents: number }> {
    const previousTotal = run.pricing.totalCents;

    if (run.restaurantId === 'alpha-drift-bistro' && !this.driftSimulatedRuns.has(run.runId)) {
      this.driftSimulatedRuns.add(run.runId);
      const surgeDeltaCents = 150;
      const newDeliveryFee = run.pricing.deliveryFeeCents + surgeDeltaCents;
      const resolved = await this.voucherService.resolveAndPrice({
        items: run.basket,
        deliveryFeeCents: newDeliveryFee,
        serviceFeeCents: run.pricing.serviceFeeCents,
        currency: run.pricing.currency,
        mode: run.voucherMode,
        voucherCode: run.voucherCode,
        voucherVaultId: run.voucherVaultId,
        poolVouchers: run.availablePoolVouchers
      });
      const drift = detectTotalDrift(previousTotal, resolved.pricing.totalCents);
      return { pricing: resolved.pricing, ...drift };
    }

    const drift = detectTotalDrift(previousTotal, run.pricing.totalCents);
    return { pricing: run.pricing, ...drift };
  }

  createApplePayHandoff(run: OrderRunSnapshot): ApplePayHandoffPayload {
    return {
      handoffToken: `mock_ap_${crypto.randomBytes(6).toString('hex')}`,
      checkoutUrl: `https://mock-checkout.opendeliver.local/apple-pay/${run.runId}`,
      totalCents: run.pricing.totalCents,
      currency: run.pricing.currency,
      merchantName: run.adapterName,
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      instructions:
        'MOCK_MODE Apple Pay handoff ready. Open the simulated Apple Pay sheet or confirm payment directly.',
      qrImageDataUri: null,
      capturedAt: new Date().toISOString()
    };
  }

  generateSingleUsePromoCode(moduleId: string): Omit<GeneratedCodeRecord, 'id' | 'savedToVaultId' | 'createdAt'> {
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    return {
      moduleId,
      code: `OD-ALPHA-${suffix}`,
      merchantTag: 'delivery-alpha',
      discountSummary: '20% Off (up to £8.00, min £12.00)'
    };
  }
}
