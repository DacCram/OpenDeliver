import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const SelectorMapSchema = z.object({
  addressInput: z.string().min(1),
  restaurantCard: z.string().min(1),
  basketItem: z.string().min(1),
  cutleryToggle: z.string().min(1),
  voucherInput: z.string().min(1),
  voucherApplyBtn: z.string().min(1),
  voucherErrorBanner: z.string().min(1),
  totalPrice: z.string().min(1),
  applePayButton: z.string().min(1),
  challengeInterstitial: z.string().min(1),
  postOrderCancelLink: z.string().min(1)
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

  throw new Error(`Selector map file not found for adapter "${adapterId}". Checked: ${candidates.join(', ')}`);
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
