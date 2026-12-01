import type { ModuleDescriptor, RestaurantOption, VoucherRecord } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import { BasePlaywrightAdapter } from './merchant-adapter.js';
import { loadSelectorMap, type SelectorMap } from './selector-loader.js';

/**
 * Playwright merchant adapter for Delivery Beta.
 */
export class DeliveryBetaAdapter extends BasePlaywrightAdapter {
  readonly descriptor: ModuleDescriptor = {
    id: 'delivery-beta',
    name: 'Delivery Beta',
    archetype: 'order-workflow',
    description: 'Secondary merchant workflow with utensil toggle, voucher verification, and Apple Pay handoff.',
    merchantTag: 'delivery-beta',
    defaultCooldownSeconds: 240,
    supportsCustomVouchers: true,
    supportsInboxViewer: false,
    enabled: true
  };

  protected readonly baseUrl: string;
  protected readonly selectors: SelectorMap;

  constructor(env: EnvConfig) {
    super();
    this.baseUrl = env.DELIVERY_BETA_BASE_URL ?? 'https://delivery-beta.example.local';
    this.selectors = loadSelectorMap('delivery-beta');
  }

  protected getFallbackRestaurants(): RestaurantOption[] {
    return [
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
          }
        ]
      }
    ];
  }

  protected getPoolVouchers(): VoucherRecord[] {
    const now = new Date().toISOString();
    return [
      {
        id: 'pool-beta-15',
        code: 'BETA15',
        label: '15% Off Beta Orders',
        merchantTag: 'delivery-beta',
        discountType: 'percentage',
        discountValue: 15,
        minOrderCents: 1000,
        maxDiscountCents: 600,
        expiryNote: 'Pool promo for Delivery Beta',
        isActive: true,
        source: 'pool',
        createdAt: now,
        updatedAt: now
      }
    ];
  }
}
