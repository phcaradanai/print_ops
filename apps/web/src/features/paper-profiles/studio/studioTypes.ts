/** Shared studio vocabulary, kept in one module so no component invents its own. */

export type StudioMode = 'design' | 'output' | 'split';

export const STUDIO_MODES: readonly StudioMode[] = ['design', 'output', 'split'];

/** Panel width clamps, in pixels: the canvas keeps the remainder. */
export const RAIL_MIN_PX = 136;
export const RAIL_MAX_PX = 300;
export const INSPECTOR_MIN_PX = 264;
export const INSPECTOR_MAX_PX = 420;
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
