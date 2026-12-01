import type { ModuleDescriptor } from '@opendeliver/shared';

export const loyaltyPassesPoolDescriptor: ModuleDescriptor = {
  id: 'loyalty-passes-pool',
  name: 'Loyalty Passes Pool',
  archetype: 'resource-pool',
  description: 'Shared pool of merchant loyalty passes with integrated OTP inbox viewer.',
  merchantTag: 'delivery-alpha',
  defaultCooldownSeconds: 60,
  supportsCustomVouchers: false,
  supportsInboxViewer: true,
  enabled: true
};

export const perkAccountsPoolDescriptor: ModuleDescriptor = {
  id: 'perk-accounts-pool',
  name: 'Perk Accounts Pool',
  archetype: 'resource-pool',
  description: 'Claimable perk account credentials with automatic stock tracking.',
  merchantTag: 'delivery-beta',
  defaultCooldownSeconds: 60,
  supportsCustomVouchers: false,
  supportsInboxViewer: false,
  enabled: true
};

export const defaultResourcePoolDescriptors: ModuleDescriptor[] = [
  loyaltyPassesPoolDescriptor,
  perkAccountsPoolDescriptor
];
