import { z } from 'zod';

export const ViewportFrameSchema = z.object({
  runId: z.string().min(1),
  imageDataUri: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pageUrl: z.string(),
  capturedAt: z.string().datetime(),
  mode: z.enum(['mock', 'live']),
  interactive: z.boolean()
});
export type ViewportFrame = z.infer<typeof ViewportFrameSchema>;

export const ViewportKeySchema = z.enum([
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
  'ArrowDown',
  'ArrowUp',
  'Space'
]);
export type ViewportKey = z.infer<typeof ViewportKeySchema>;

export const ViewportActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('click'),
    xRatio: z.number().min(0).max(1),
    yRatio: z.number().min(0).max(1)
  }),
  z.object({
    type: z.literal('type'),
    text: z.string().min(1).max(500)
  }),
  z.object({
    type: z.literal('press'),
    key: ViewportKeySchema
  }),
  z.object({
    type: z.literal('scroll'),
    deltaY: z.number().min(-3000).max(3000)
  }),
  z.object({
    type: z.literal('goto'),
    url: z.string().url()
  }),
  z.object({
    type: z.literal('back')
  }),
  z.object({
    type: z.literal('reload')
  })
]);
export type ViewportAction = z.infer<typeof ViewportActionSchema>;

/**
 * Maps normalized [0, 1] pointer ratios to integer pixel coordinates within a viewport.
 */
export function mapNormalizedToViewportPixels(
  xRatio: number,
  yRatio: number,
  width: number,
  height: number
): { x: number; y: number } {
  const clampedX = Math.min(1, Math.max(0, xRatio));
  const clampedY = Math.min(1, Math.max(0, yRatio));
  const maxW = Math.max(1, width) - 1;
  const maxH = Math.max(1, height) - 1;

  return {
    x: Math.round(clampedX * maxW),
    y: Math.round(clampedY * maxH)
  };
}
