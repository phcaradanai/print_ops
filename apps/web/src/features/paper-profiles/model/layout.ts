/**
 * The editor's multi-column helpers.
 *
 * The persisted representation is `layout.enabled` inside the layout block, and
 * `isMultiColumnEnabled` / `isTilingLayout` in @printerops/shared are the one
 * rule the domain resolver, the API validator and the render path also read.
 * This module adds only what the editor needs on top of that rule: the
 * equal-width calculation, the totals the inspector shows, and the cell/gap
 * rectangles the canvas draws. It never re-implements the rule.
 */

import {
  isMultiColumnEnabled,
  isTilingLayout,
  resolvePaperLayoutMode,
  type PaperLayoutMode,
} from '@printerops/shared';
import { getVisualPaperGeometry, mapPrintablePointToVisual } from './geometry.js';
import type { PaperForm, PaperProfileLayout } from './types.js';

export { isMultiColumnEnabled, isTilingLayout, resolvePaperLayoutMode };
export type { PaperLayoutMode };

type FormSides = Pick<PaperForm, 'widthMm' | 'heightMm' | 'marginTopMm' | 'marginRightMm' | 'marginBottomMm' | 'marginLeftMm'>;

/** The printable width a tiling has to share between columns, in millimetres. */
export function printableWidthMm(form: FormSides): number {
  return Math.max(0, form.widthMm - form.marginLeftMm - form.marginRightMm);
}

/** The printable height one cell has to fit, in millimetres. */
export function printableHeightMm(form: FormSides): number {
  return Math.max(0, form.heightMm - form.marginTopMm - form.marginBottomMm);
}

/**
 * The equal-width cell: the printable width minus every gap, split evenly.
 * This is the only automatic sizing rule in the editor; it never touches the
 * row pitch, which belongs to the feed direction, not to the sheet width.
 */
export function equalWidthCellWidthMm(printableMm: number, columns: number, gapMm: number): number {
  const count = Math.max(1, Math.round(columns));
  const gap = Math.max(0, gapMm);
  const widthMm = (printableMm - (count - 1) * gap) / count;
  return Math.max(0, Math.round(widthMm * 1e6) / 1e6);
}

/**
 * Which sizing option a stored block was written with.
 *
 * The option is persisted (`layout.sizing`); when it is absent the editor infers
 * it from the numbers, so a profile written before the option existed still
 * opens with the right control selected instead of silently relabelling it.
 */
export function resolveLayoutSizing(form: PaperForm): 'auto' | 'manual' {
  const layout = form.layout;
  if (layout?.sizing === 'auto' || layout?.sizing === 'manual') return layout.sizing;
  if (!layout) return 'auto';
  const equalWidth = equalWidthCellWidthMm(printableWidthMm(form), layout.columns, layout.columnGapMm);
  return Math.abs(layout.cellWidthMm - equalWidth) <= 0.01 ? 'auto' : 'manual';
}

/** Total width the active tiling's cells and gaps occupy, in millimetres. */
export function layoutTotalWidthMm(layout: Pick<PaperProfileLayout, 'columns' | 'cellWidthMm' | 'columnGapMm'>): number {
  const columns = Math.max(1, Math.round(layout.columns));
  return columns * layout.cellWidthMm + Math.max(0, columns - 1) * Math.max(0, layout.columnGapMm);
}

/** Printable width left after the cells and gaps: negative means overflow. */
export function layoutRemainingWidthMm(form: PaperForm, layout: PaperProfileLayout): number {
  return printableWidthMm(form) - layoutTotalWidthMm(layout);
}

/**
 * Re-apply the equal width to a layout being edited. Called by the reducer's
 * layout patch path and by the inspector, so an auto-sized tiling can never drift
 * away from the printable width as columns or the gap change.
 */
export function layoutWithAutoWidth(
  form: PaperForm,
  layout: PaperProfileLayout | undefined,
): PaperProfileLayout | undefined {
  if (!layout) return undefined;
  // The option is read from the block BEFORE the edit (`form.layout`): a legacy
  // tiling whose width happens to be equal is auto-sized even though it stores no
  // option, and editing its columns must keep it auto-sized rather than silently
  // demoting it to manual because the old width no longer matches the new columns.
  if (resolveLayoutSizing(form) !== 'auto') return layout;
  return { ...layout, cellWidthMm: equalWidthCellWidthMm(printableWidthMm(form), layout.columns, layout.columnGapMm) };
}

/**
 * Switch multi-column ON. Existing numbers are preserved; only a block that is
 * still one column wide is given a real tiling (2 columns by default, equal
 * width) because a one-column block has no tiling to show. The write is a normal
 * reducer patch, so it is undoable.
 */
export function enableMultiColumnLayout(form: PaperForm, columns = 2): PaperProfileLayout {
  const layout = form.layout;
  const widthMm = printableWidthMm(form);
  const heightMm = printableHeightMm(form);
  const requested = Math.max(2, Math.round(columns));
  if (!layout) {
    return {
      columns: requested,
      cellWidthMm: equalWidthCellWidthMm(widthMm, requested, 0),
      cellHeightMm: heightMm,
      columnGapMm: 0,
      rowPitchMm: heightMm + Math.max(0, form.gapMm ?? 0),
      enabled: true,
      sizing: 'auto',
    };
  }
  if (layout.columns <= 1) {
    const gapMm = Math.max(0, layout.columnGapMm);
    const cellHeightMm = Math.min(
      Number.isFinite(layout.cellHeightMm) && layout.cellHeightMm > 0 ? layout.cellHeightMm : heightMm,
      heightMm,
    );
    return {
      ...layout,
      columns: requested,
      cellWidthMm: equalWidthCellWidthMm(widthMm, requested, gapMm),
      cellHeightMm,
      enabled: true,
      sizing: layout.sizing ?? 'auto',
    };
  }
  // The operator already has a real tiling: re-activating it is a flag write.
  return { ...layout, enabled: true };
}

/** Switch multi-column OFF, preserving every stored number for reactivation. */
export function disableMultiColumnLayout(
  layout: PaperProfileLayout | undefined,
): PaperProfileLayout | undefined {
  return layout ? { ...layout, enabled: false } : undefined;
}

/** Select the sizing option, applying the equal width immediately when chosen. */
export function layoutWithSizing(
  form: PaperForm,
  sizing: 'auto' | 'manual',
): PaperProfileLayout | undefined {
  const layout = form.layout;
  if (!layout) return undefined;
  if (sizing === 'manual') return { ...layout, sizing: 'manual' };
  return { ...layout, sizing: 'auto', cellWidthMm: equalWidthCellWidthMm(printableWidthMm(form), layout.columns, layout.columnGapMm) };
}

/** A rectangle on the design canvas, in sheet millimetres from its top-left. */
export interface LayoutRect {
  /** Column the rectangle belongs to; for a gap, the column before it. */
  column: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

/**
 * A stored-frame rectangle expressed on the upright sheet.
 *
 * Cells and gaps live in the stored printable frame; the canvas draws the
 * oriented sheet. The shared point map is the same quarter turn the fields are
 * placed with, so a rotated profile's cells and fields cannot disagree.
 */
function storedRectOnSheet(
  form: PaperForm,
  x0: number,
  y0: number,
  widthMm: number,
  heightMm: number,
): Omit<LayoutRect, 'column'> {
  const sheet = getVisualPaperGeometry(form);
  const first = mapPrintablePointToVisual(x0, y0, sheet);
  const opposite = mapPrintablePointToVisual(x0 + widthMm, y0 + heightMm, sheet);
  return {
    xMm: sheet.marginLeftMm + Math.min(first.xMm, opposite.xMm),
    yMm: sheet.marginTopMm + Math.min(first.yMm, opposite.yMm),
    widthMm: Math.abs(opposite.xMm - first.xMm),
    heightMm: Math.abs(opposite.yMm - first.yMm),
  };
}

/** One rectangle per label cell across the sheet, only while the tiling is ON. */
export function layoutCellRectsMm(form: PaperForm): LayoutRect[] {
  const layout = form.layout;
  if (!isTilingLayout(layout)) return [];
  const gapMm = Math.max(0, layout.columnGapMm);
  return Array.from({ length: layout.columns }, (_, column) => ({
    column,
    ...storedRectOnSheet(form, column * (layout.cellWidthMm + gapMm), 0, layout.cellWidthMm, layout.cellHeightMm),
  }));
}

/** The die-cut gap bands between the cells, only while the tiling is ON. */
export function layoutGapRectsMm(form: PaperForm): LayoutRect[] {
  const layout = form.layout;
  if (!isTilingLayout(layout) || !(layout.columnGapMm > 0)) return [];
  return Array.from({ length: layout.columns - 1 }, (_, index) => ({
    column: index,
    ...storedRectOnSheet(
      form,
      (index + 1) * layout.cellWidthMm + index * layout.columnGapMm,
      0,
      layout.columnGapMm,
      layout.cellHeightMm,
    ),
  }));
}
