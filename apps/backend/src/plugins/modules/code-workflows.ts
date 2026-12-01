import crypto from 'node:crypto';
import type { GeneratedCodeRecord, ModuleDescriptor } from '@opendeliver/shared';

export interface ICodeWorkflowModule {
  readonly descriptor: ModuleDescriptor;
  generateCode(): Promise<Omit<GeneratedCodeRecord, 'id' | 'savedToVaultId' | 'createdAt'>>;
}

/**
 * Generates single-use promotional voucher codes for Delivery Alpha.
 */
export class PromoCodeGeneratorWorkflow implements ICodeWorkflowModule {
  readonly descriptor: ModuleDescriptor = {
    id: 'promo-code-generator',
    name: 'Promo Code Generator',
    archetype: 'code-workflow',
    description: 'Generates single-use promotional codes ready to apply or save to Voucher Vault.',
    merchantTag: 'delivery-alpha',
    defaultCooldownSeconds: 30,
    supportsCustomVouchers: false,
    supportsInboxViewer: false,
    enabled: true
  };

  async generateCode(): Promise<Omit<GeneratedCodeRecord, 'id' | 'savedToVaultId' | 'createdAt'>> {
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    return {
      moduleId: this.descriptor.id,
      code: `OD-ALPHA-${suffix}`,
      merchantTag: this.descriptor.merchantTag,
      discountSummary: '20% Off (up to £8.00, min £12.00)'
    };
  }
}
