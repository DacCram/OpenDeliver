import type { BasketItem, PricingBreakdown, VoucherRecord } from './vouchers.js';

export interface PricingCalculationResult {
  breakdown: PricingBreakdown;
  voucherApplied: boolean;
  rejectionReason: string | null;
}

/**
 * Computes the total price in minor units (cents/pence) for a single basket line,
 * including all selected item modifiers multiplied by item quantity.
 */
export function calculateItemTotalCents(item: BasketItem): number {
  const modifierSum = item.modifiers
    .filter((mod) => mod.selected)
    .reduce((sum, mod) => sum + Math.max(0, mod.priceCents), 0);

  return Math.max(0, (item.unitPriceCents + modifierSum) * Math.max(1, item.quantity));
}

/**
 * Computes deterministic basket & voucher pricing breakdown.
 * Ensures totals never drop below zero and enforces minimum spend, max cap, and active status.
 */
export function calculatePricingBreakdown(
  items: BasketItem[],
  deliveryFeeCents: number,
  serviceFeeCents: number,
  voucher: Pick<
    VoucherRecord,
    'discountType' | 'discountValue' | 'minOrderCents' | 'maxDiscountCents' | 'isActive'
  > | null,
  currency = 'GBP'
): PricingCalculationResult {
  const subtotalCents = items.reduce((sum, item) => sum + calculateItemTotalCents(item), 0);
  const safeDeliveryFee = Math.max(0, deliveryFeeCents);
  const safeServiceFee = Math.max(0, serviceFeeCents);
  const preDiscountTotal = subtotalCents + safeDeliveryFee + safeServiceFee;

  let voucherDiscountCents = 0;
  let voucherApplied = false;
  let rejectionReason: string | null = null;

  if (voucher) {
    if (!voucher.isActive) {
      rejectionReason = 'Voucher is inactive or expired.';
    } else if (subtotalCents < voucher.minOrderCents) {
      rejectionReason = `Minimum order of ${formatCurrency(voucher.minOrderCents, currency)} not met.`;
    } else {
      if (voucher.discountType === 'percentage') {
        const clampedPct = Math.min(100, Math.max(0, voucher.discountValue));
        voucherDiscountCents = Math.round((subtotalCents * clampedPct) / 100);
      } else {
        voucherDiscountCents = Math.max(0, voucher.discountValue);
      }

      if (voucher.maxDiscountCents !== null && voucher.maxDiscountCents > 0) {
        voucherDiscountCents = Math.min(voucherDiscountCents, voucher.maxDiscountCents);
      }

      voucherDiscountCents = Math.min(voucherDiscountCents, preDiscountTotal);
      voucherApplied = voucherDiscountCents > 0;
    }
  }

  const totalCents = Math.max(0, preDiscountTotal - voucherDiscountCents);

  return {
    breakdown: {
      currency,
      subtotalCents,
      deliveryFeeCents: safeDeliveryFee,
      serviceFeeCents: safeServiceFee,
      voucherDiscountCents,
      totalCents
    },
    voucherApplied,
    rejectionReason
  };
}

/**
 * Detects whether a rechecked checkout total differs from the previously recorded total.
 */
export function detectTotalDrift(
  previousTotalCents: number,
  newTotalCents: number
): { drifted: boolean; deltaCents: number } {
  const deltaCents = newTotalCents - previousTotalCents;
  return {
    drifted: deltaCents !== 0,
    deltaCents
  };
}

/**
 * Formats minor units into a currency string (e.g. 1250, 'GBP' -> '£12.50').
 */
export function formatCurrency(cents: number, currency = 'GBP'): string {
  const symbolMap: Record<string, string> = {
    GBP: '£',
    USD: '$',
    EUR: '€'
  };
  const symbol = symbolMap[currency.toUpperCase()] ?? `${currency.toUpperCase()} `;
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${symbol}${(abs / 100).toFixed(2)}`;
}
