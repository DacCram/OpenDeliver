import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const SelectorMapSchema = z.object({
  urls: z.object({
    homePath: z.string().default('/'),
    checkoutPath: z.string().default('/checkout'),
    cleanupPath: z.string().default('/account/subscriptions')
  }),
  onboarding: z
    .object({
      triggerButton: z.string().optional(),
      identifierInput: z.string().optional(),
      submitButton: z.string().optional(),
      otpInput: z.string().optional(),
      otpSubmitButton: z.string().optional(),
      loggedInIndicator: z.string().optional()
    })
    .optional(),
  addressInput: z.string().min(1),
  addressSuggestionItem: z.string().optional(),
  addressConfirmButton: z.string().optional(),
  merchantSearchInput: z.string().optional(),
  restaurantCard: z.string().min(1),
  restaurantNameWithinCard: z.string().optional(),
  menuItemCard: z.string().optional(),
  menuItemAddButton: z.string().optional(),
  modifierOption: z.string().optional(),
  modifierConfirmButton: z.string().optional(),
  basketItem: z.string().min(1),
  basketItemRemoveButton: z.string().optional(),
  basketCheckoutButton: z.string().optional(),
  cutleryToggle: z.string().min(1),
  voucherInput: z.string().min(1),
  voucherApplyBtn: z.string().min(1),
  voucherRemoveBtn: z.string().optional(),
  voucherErrorBanner: z.string().min(1),
  subtotalPrice: z.string().optional(),
  deliveryFeePrice: z.string().optional(),
  serviceFeePrice: z.string().optional(),
  voucherDiscountPrice: z.string().optional(),
  totalPrice: z.string().min(1),
  applePayButton: z.string().min(1),
  paymentModal: z.string().min(1),
  paymentQrCanvas: z.string().min(1),
  paymentHandoffLink: z.string().optional(),
  challengeInterstitial: z.string().min(1),
  postOrderCancelLink: z.string().min(1),
  postOrderConfirmCancelButton: z.string().optional()
});

export type SelectorMap = z.infer<typeof SelectorMapSchema>;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveSelectorFilePath(adapterId: string): string {
  const fileName = `${adapterId}.selectors.json`;
  const candidates = [
    path.resolve(__dirname, '../../selectors', fileName),
    path.resolve(process.cwd(), 'selectors', fileName),
    path.resolve(process.cwd(), 'apps/backend/selectors', fileName)
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Selector map file not found for adapter "${adapterId}". Checked: ${candidates.join(', ')}`
  );
}

/**
 * Loads and validates an external JSON selector map for the given merchant adapter.
 */
export function loadSelectorMap(adapterId: string): SelectorMap {
  const filePath = resolveSelectorFilePath(adapterId);
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  return SelectorMapSchema.parse(parsed);
}

/**
 * Deep-merges DB selector overrides onto disk defaults and validates with SelectorMapSchema.
 */
export function mergeSelectorOverrides(
  defaults: SelectorMap,
  overrides: Record<string, unknown>
): SelectorMap {
  const overrideUrls =
    overrides.urls && typeof overrides.urls === 'object' && !Array.isArray(overrides.urls)
      ? (overrides.urls as Record<string, unknown>)
      : {};
  const overrideOnboarding =
    overrides.onboarding &&
    typeof overrides.onboarding === 'object' &&
    !Array.isArray(overrides.onboarding)
      ? (overrides.onboarding as Record<string, unknown>)
      : {};

  const merged: Record<string, unknown> = {
    ...defaults,
    ...overrides,
    urls: {
      ...defaults.urls,
      ...overrideUrls
    },
    ...(defaults.onboarding || Object.keys(overrideOnboarding).length > 0
      ? {
          onboarding: {
            ...(defaults.onboarding ?? {}),
            ...overrideOnboarding
          }
        }
      : {})
  };

  return SelectorMapSchema.parse(merged);
}
