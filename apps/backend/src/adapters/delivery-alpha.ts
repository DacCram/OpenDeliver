import type { ModuleDescriptor, RestaurantOption, VoucherRecord } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import { BasePlaywrightAdapter } from './merchant-adapter.js';
import { loadSelectorMap, type SelectorMap } from './selector-loader.js';

/**
 * Playwright merchant adapter for Delivery Alpha.
 */
export class DeliveryAlphaAdapter extends BasePlaywrightAdapter {
  protected readonly defaultDisplayName = 'Delivery Alpha';
  protected readonly defaultBaseUrl: string;
  protected readonly defaultSelectors: SelectorMap;

  descriptor: ModuleDescriptor = {
    id: 'delivery-alpha',
    name: 'Delivery Alpha',
    archetype: 'order-workflow',
    description: 'Primary merchant workflow with pool & custom voucher support and Apple Pay handoff.',
    merchantTag: 'delivery-alpha',
    defaultCooldownSeconds: 180,
    supportsCustomVouchers: true,
    supportsInboxViewer: false,
    enabled: true
  };

  protected baseUrl: string;
  protected selectors: SelectorMap;

  constructor(env: EnvConfig) {
    super();
    this.defaultBaseUrl = env.DELIVERY_ALPHA_BASE_URL ?? 'https://alpha-delivery.example.invalid';
    this.defaultSelectors = loadSelectorMap('delivery-alpha');
    this.baseUrl = this.defaultBaseUrl;
    this.selectors = this.defaultSelectors;
  }

  protected getFallbackRestaurants(): RestaurantOption[] {
    return [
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
      }
    ];
  }

  protected getPoolVouchers(): VoucherRecord[] {
    const now = new Date().toISOString();
    return [
      {
        id: 'pool-alpha-20',
        code: 'ALPHA20',
        label: '20% Off Orders £12+',
        merchantTag: 'delivery-alpha',
        discountType: 'percentage',
        discountValue: 20,
        minOrderCents: 1200,
        maxDiscountCents: 800,
        expiryNote: 'Pool promo for Delivery Alpha',
        isActive: true,
        source: 'pool',
        createdAt: now,
        updatedAt: now
      }
    ];
  }
}
