import {
  calculatePricingBreakdown,
  type BasketItem,
  type CreateVoucherInput,
  type PricingBreakdown,
  type UpdateVoucherInput,
  type VoucherMode,
  type VoucherRecord
} from '@opendeliver/shared';
import { AdapterError } from '../adapters/merchant-adapter.js';
import type { OpenDeliverRepository } from '../db/repositories.js';

export interface ResolveAndPriceParams {
  items: BasketItem[];
  deliveryFeeCents: number;
  serviceFeeCents: number;
  currency: string;
  mode: VoucherMode;
  voucherCode?: string | null;
  voucherVaultId?: string | null;
  poolVouchers?: VoucherRecord[];
}

export interface ResolveAndPriceResult {
  pricing: PricingBreakdown;
  appliedVoucher: VoucherRecord | null;
  voucherApplied: boolean;
  rejectionReason: string | null;
}

/**
 * Manages Voucher Vault CRUD operations and deterministic basket + voucher pricing.
 */
export class VoucherService {
  private readonly repo: OpenDeliverRepository;

  constructor(repo: OpenDeliverRepository) {
    this.repo = repo;
  }

  async listVouchers(): Promise<VoucherRecord[]> {
    return this.repo.listVouchers();
  }

  async getVoucher(id: string): Promise<VoucherRecord | null> {
    return this.repo.getVoucherById(id);
  }

  async createVoucher(input: CreateVoucherInput): Promise<VoucherRecord> {
    return this.repo.createVoucher(input);
  }

  async updateVoucher(id: string, input: UpdateVoucherInput): Promise<VoucherRecord | null> {
    return this.repo.updateVoucher(id, input);
  }

  async deleteVoucher(id: string): Promise<boolean> {
    return this.repo.deleteVoucher(id);
  }

  async resolveAndPrice(params: ResolveAndPriceParams): Promise<ResolveAndPriceResult> {
    let appliedVoucher: VoucherRecord | null = null;

    if (params.mode === 'pool') {
      const pool = params.poolVouchers ?? [];
      if (params.voucherVaultId) {
        appliedVoucher = pool.find((v) => v.id === params.voucherVaultId) ?? null;
      } else if (params.voucherCode) {
        const normalized = params.voucherCode.trim().toUpperCase();
        appliedVoucher = pool.find((v) => v.code.toUpperCase() === normalized) ?? null;
      } else {
        appliedVoucher = pool.find((v) => v.isActive) ?? null;
      }

      if (!appliedVoucher) {
        throw new AdapterError(
          'INVALID_VOUCHER',
          'Selected pool voucher is unavailable or does not exist.'
        );
      }
    } else if (params.mode === 'custom') {
      const vaultId = params.voucherVaultId?.trim();
      const rawCode = params.voucherCode?.trim();

      if (vaultId) {
        appliedVoucher = await this.repo.getVoucherById(vaultId);
        if (!appliedVoucher) {
          throw new AdapterError(
            'INVALID_VOUCHER',
            `Voucher Vault entry "${vaultId}" was not found.`
          );
        }
      } else {
        if (!rawCode || rawCode.toUpperCase() === 'INVALID_TEST') {
          throw new AdapterError(
            'INVALID_VOUCHER',
            rawCode
              ? `Voucher code "${rawCode}" was rejected by merchant validation.`
              : 'A voucher code is required in custom voucher mode.'
          );
        }

        const allVouchers = await this.repo.listVouchers();
        const normalized = rawCode.toUpperCase();
        const vaultMatch = allVouchers.find((v) => v.code.toUpperCase() === normalized);

        if (vaultMatch) {
          appliedVoucher = vaultMatch;
        } else {
          const now = new Date().toISOString();
          appliedVoucher = {
            id: `inline-${normalized}`,
            code: normalized,
            label: `Inline Code (${normalized})`,
            merchantTag: 'inline',
            discountType: 'percentage',
            discountValue: 15,
            minOrderCents: 0,
            maxDiscountCents: 1000,
            expiryNote: 'Ad-hoc inline voucher',
            isActive: true,
            source: 'inline',
            createdAt: now,
            updatedAt: now
          };
        }
      }
    }

    const result = calculatePricingBreakdown(
      params.items,
      params.deliveryFeeCents,
      params.serviceFeeCents,
      appliedVoucher,
      params.currency
    );

    if (appliedVoucher && result.rejectionReason) {
      throw new AdapterError('INVALID_VOUCHER', result.rejectionReason);
    }

    return {
      pricing: result.breakdown,
      appliedVoucher,
      voucherApplied: result.voucherApplied,
      rejectionReason: result.rejectionReason
    };
  }
}
