/** Shared studio vocabulary, kept in one module so no component invents its own. */

export type StudioMode = 'design' | 'output' | 'split';

export const STUDIO_MODES: readonly StudioMode[] = ['design', 'output', 'split'];

/**
 * Panel width clamps, in pixels: the canvas keeps the remainder.
 *
 * The rail's minimum is set by the longest ordinary layer name a label carries:
 * "Specimen QR" is 100 px of text, and a layer row spends 34 px on its glyph, gap
 * and padding, so 136 px is the first width that shows it on one line (names up to
 * two lines then wrap instead of ellipsizing). The canvas only gives up 16 px, and
 * the fit fix hands it 79 px back.
 */
export const RAIL_MIN_PX = 136;
export const RAIL_MAX_PX = 280;
export const INSPECTOR_MIN_PX = 288;
export const INSPECTOR_MAX_PX = 440;
/** Split View divider position, as a fraction of the canvas area. */
export const SPLIT_MIN = 0.25;
export const SPLIT_MAX = 0.75;

export function clampPanelWidth(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function clampSplit(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, value));
}

export function nextStudioMode(mode: StudioMode): StudioMode {
  const index = STUDIO_MODES.indexOf(mode);
  return STUDIO_MODES[(index + 1) % STUDIO_MODES.length]!;
}
