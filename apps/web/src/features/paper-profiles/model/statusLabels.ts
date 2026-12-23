/**
 * The physical facts a status bar states, resolved through the shared model.
 *
 * The studio status bar and the classic workspace status bar are two renderings
 * of the same numbers. Keeping the strings here (rather than formatting them at
 * each call site) is what stopped the status bar from reporting the cell
 * quarter-turned: both now read `resolveFormGeometry`, whose page is the cell
 * the canvas draws.
 */

import type { LabelGeometry } from '@printerops/shared';

/** "47 × 71 mm": the printed page (one cell for a tiling), to one decimal. */
export function statusSizeLabel(geometry: Pick<LabelGeometry, 'output'>): string {
  return `${Number(geometry.output.widthMm.toFixed(1))} × ${Number(geometry.output.heightMm.toFixed(1))} mm`;
}

/** "203 DPI · 376 × 567": the same page, in whole printer dots. */
export function statusDotsLabel(geometry: Pick<LabelGeometry, 'output' | 'dpi'>): string {
  return `${geometry.dpi} DPI · ${geometry.output.widthDots} × ${geometry.output.heightDots}`;
}
