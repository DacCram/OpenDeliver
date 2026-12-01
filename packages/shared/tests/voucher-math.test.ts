import { describe, expect, it } from 'vitest';
import {
  calculateItemTotalCents,
  calculatePricingBreakdown,
  detectTotalDrift,
  formatCurrency,
  type BasketItem
} from '../src/index.js';

const sampleItems: BasketItem[] = [
  {
    id: 'item-1',
    name: 'Margherita Pizza',
    quantity: 2,
    unitPriceCents: 1200,
    modifiers: [
      { id: 'mod-1', name: 'Extra Basil', priceCents: 100, selected: true },
      { id: 'mod-2', name: 'Chili Oil', priceCents: 150, selected: false }
    ],
    notes: null
  },
  {
    id: 'item-2',
    name: 'Sparkling Water',
    quantity: 1,
    unitPriceCents: 250,
    modifiers: [],
    notes: null
  }
];

describe('calculateItemTotalCents', () => {
  it('sums unit price and selected modifiers multiplied by quantity', () => {
    const firstItem = sampleItems[0];
    expect(firstItem).toBeDefined();
    expect(calculateItemTotalCents(firstItem!)).toBe((1200 + 100) * 2);
  });

  it('ignores unselected modifiers and clamps negative modifier prices to zero', () => {
    const item: BasketItem = {
      id: 'item-neg',
      name: 'Test Item',
      quantity: 3,
      unitPriceCents: 500,
      modifiers: [
        { id: 'm1', name: 'Discounted', priceCents: -100, selected: true },
        { id: 'm2', name: 'Unselected', priceCents: 400, selected: false }
      ],
      notes: null
    };
    expect(calculateItemTotalCents(item)).toBe(1500);
  });
});

describe('calculatePricingBreakdown', () => {
  it('computes totals without a voucher', () => {
    const result = calculatePricingBreakdown(sampleItems, 299, 99, null, 'GBP');
    expect(result.voucherApplied).toBe(false);
    expect(result.rejectionReason).toBeNull();
    expect(result.breakdown).toEqual({
      currency: 'GBP',
      subtotalCents: 2850,
      deliveryFeeCents: 299,
      serviceFeeCents: 99,
      voucherDiscountCents: 0,
      totalCents: 3248
    });
  });

  it('applies a fixed discount voucher', () => {
    const result = calculatePricingBreakdown(
      sampleItems,
      299,
      99,
      {
        discountType: 'fixed',
        discountValue: 500,
        minOrderCents: 1500,
        maxDiscountCents: null,
        isActive: true
      },
      'GBP'
    );
    expect(result.voucherApplied).toBe(true);
    expect(result.rejectionReason).toBeNull();
    expect(result.breakdown.voucherDiscountCents).toBe(500);
    expect(result.breakdown.totalCents).toBe(2748);
  });

  it('applies a percentage discount voucher and enforces maxDiscountCents', () => {
    const result = calculatePricingBreakdown(
      sampleItems,
      299,
      99,
      {
        discountType: 'percentage',
        discountValue: 50,
        minOrderCents: 1000,
        maxDiscountCents: 800,
        isActive: true
      },
      'GBP'
    );
    // 50% of 2850 = 1425, capped at 800
    expect(result.voucherApplied).toBe(true);
    expect(result.rejectionReason).toBeNull();
    expect(result.breakdown.voucherDiscountCents).toBe(800);
    expect(result.breakdown.totalCents).toBe(3248 - 800);
  });

  it('rejects a voucher when subtotal is below minOrderCents', () => {
    const result = calculatePricingBreakdown(
      sampleItems,
      200,
      50,
      {
        discountType: 'fixed',
        discountValue: 500,
        minOrderCents: 5000,
        maxDiscountCents: null,
        isActive: true
      },
      'GBP'
    );
    expect(result.voucherApplied).toBe(false);
    expect(result.rejectionReason).toContain('£50.00');
    expect(result.breakdown.voucherDiscountCents).toBe(0);
    expect(result.breakdown.totalCents).toBe(3100);
  });

  it('rejects an inactive voucher', () => {
    const result = calculatePricingBreakdown(
      sampleItems,
      200,
      50,
      {
        discountType: 'percentage',
        discountValue: 20,
        minOrderCents: 0,
        maxDiscountCents: null,
        isActive: false
      },
      'GBP'
    );
    expect(result.voucherApplied).toBe(false);
    expect(result.rejectionReason).toBe('Voucher is inactive or expired.');
    expect(result.breakdown.voucherDiscountCents).toBe(0);
    expect(result.breakdown.totalCents).toBe(3100);
  });

  it('floors totalCents at zero when fixed discount exceeds pre-discount total', () => {
    const result = calculatePricingBreakdown(
      [
        {
          id: 'cheap',
          name: 'Snack',
          quantity: 1,
          unitPriceCents: 400,
          modifiers: [],
          notes: null
        }
      ],
      100,
      50,
      {
        discountType: 'fixed',
        discountValue: 2000,
        minOrderCents: 0,
        maxDiscountCents: null,
        isActive: true
      },
      'GBP'
    );
    expect(result.voucherApplied).toBe(true);
    expect(result.breakdown.voucherDiscountCents).toBe(550);
    expect(result.breakdown.totalCents).toBe(0);
  });
});

describe('detectTotalDrift', () => {
  it('reports no drift when totals match', () => {
    expect(detectTotalDrift(2500, 2500)).toEqual({ drifted: false, deltaCents: 0 });
  });

  it('reports positive and negative drift deltas', () => {
    expect(detectTotalDrift(2500, 2650)).toEqual({ drifted: true, deltaCents: 150 });
    expect(detectTotalDrift(2500, 2300)).toEqual({ drifted: true, deltaCents: -200 });
  });
});

describe('formatCurrency', () => {
  it('formats GBP, USD, EUR, and fallback currencies', () => {
    expect(formatCurrency(1250, 'GBP')).toBe('£12.50');
    expect(formatCurrency(99, 'USD')).toBe('$0.99');
    expect(formatCurrency(-450, 'EUR')).toBe('-€4.50');
    expect(formatCurrency(1000, 'CAD')).toBe('CAD 10.00');
  });
});
