/**
 * The one geometry model for a label profile.
 *
 * Everything that draws or prints a label — the design canvas, the print
 * preview, the HTML print path (CUPS / Windows spooler), the raw-9100 bitmap
 * path and the printer calibration sheet — resolves its numbers through this
 * module, so the canvas cannot drift away from the paper.
 *
 * Coordinate model, in one place:
 *
 *   1. **Media** is the physical sheet as the printer feeds it, after
 *      `orientation` is applied (a portrait orientation on a landscape-sized
 *      profile swaps width and height, and rotates the margins with them).
 *      Media is the *print page*: output dots are always
 *      `round(mediaMm * dpi / 25.4)`.
 *   2. **Printable area** is the media minus its margins, and is the origin of
 *      field coordinates.
 *   3. **Design surface** is one label cell: the whole printable area for a
 *      single-column profile, or one column cell for a multi-column profile
 *      (every cell prints the same content, at the cell origin).
 *   4. **Transform** mirrors (`flipHorizontal`, `flipVertical`) and then rotates
 *      (`rotation`) the media frame about *the media's own centre*, and places
 *      that centre on the print page's centre. A half turn or a mirror keeps the
 *      frame's bounding box; a quarter turn swaps it, which cannot fit a
 *      non-square sheet, so the frame is then scaled down uniformly
 *      (`fitScale`) about the same centre — the only lossless placement.
 *      Nothing is ever clipped and no axis is ever scaled on its own.
 *   5. **Calibration** is an integer printer-dot offset applied last, after all
 *      of the above. It corrects where this printer puts the sheet; it never
 *      moves a design element and is stored apart from the profile geometry.
 *
 * Units: millimetres are canonical. Dots exist only at the output boundary, and
 * are always produced by `mmToDots` so a value can never be rounded twice with
 * different rules.
 */

import type { PaperOrientation } from './rendering.js';
import { isMultiColumnEnabled, LAYOUT_EPSILON_MM, MAX_LAYOUT_COLUMNS } from './paper-layout.js';

export const MM_PER_INCH = 25.4;

export type QuarterTurn = 0 | 90 | 180 | 270;

/**
 * What happens when the transformed page does not fit the media.
 *
 * - `actual` (default): print at 100%. Element sizes never change; anything that
 *   leaves the sheet is reported so the operator can decide.
 * - `rotate-media`: turn the document and swap the output page dimensions, which
 *   prints at 100% when the printer can be fed that way.
 * - `fit`: uniformly scale down (never up) so everything fits. Explicit opt-in.
 * - `crop`: keep 100% and clip to the sheet, with the clipped area reported.
 */
export type LabelOutputPolicy = 'actual' | 'rotate-media' | 'fit' | 'crop';

export const DEFAULT_LABEL_OUTPUT_POLICY: LabelOutputPolicy = 'actual';

export function toLabelOutputPolicy(value: unknown): LabelOutputPolicy {
  return value === 'rotate-media' || value === 'fit' || value === 'crop' ? value : DEFAULT_LABEL_OUTPUT_POLICY;
}

/** Integer dots for a physical length; the single rounding rule in the app. */
export function mmToDots(millimeters: number, dpi: number): number {
  if (!Number.isFinite(millimeters) || !Number.isFinite(dpi) || dpi <= 0) return 0;
  return Math.round((millimeters * dpi) / MM_PER_INCH);
}

/** Physical length for printer dots, the inverse of `mmToDots`. */
export function dotsToMm(dots: number, dpi: number): number {
  if (!Number.isFinite(dots) || !Number.isFinite(dpi) || dpi <= 0) return 0;
  return (dots * MM_PER_INCH) / dpi;
}

/** Normalise any angle to the quarter turns label printing supports. */
export function toQuarterTurn(value: unknown): QuarterTurn {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  const normalized = ((Math.round(numeric / 90) * 90) % 360 + 360) % 360;
  return normalized === 90 || normalized === 180 || normalized === 270 ? normalized : 0;
}

/**
 * The quarter turn stored on one *field*, from any loose value.
 *
 * A field rotation is a quarter-turn integer in the model (see `FieldRotation`
 * in @printerops/domain). An editor may let an operator type a free angle, but
 * it snaps here — to the nearest quarter turn — before any geometry or CSS is
 * produced, so the model, the canvas and the paper cannot disagree about what a
 * field's angle means. Every consumer (renderer, footprint maths, TSPL/DPL) calls
 * this one function; none re-derives the rule.
 */
export function normaliseFieldRotation(value: unknown): QuarterTurn {
  return toQuarterTurn(value);
}

/**
 * The orientation a width x height rectangle describes on its own.
 *
 * Orientation is a property of the media, so a rectangle that becomes its own
 * media (one cell of a multi-column tiling) has its own answer: a 47 x 71 mm
 * cell is portrait even when it was cut from a landscape 100 x 75 mm sheet.
 */
export function naturalOrientation(widthMm: number, heightMm: number): PaperOrientation {
  return widthMm > heightMm ? 'landscape' : 'portrait';
}

/**
 * The orientation the *printed page* of one tiling cell has.
 *
 * A tiling job prints one cell as its own page, and the design canvas draws
 * that page exactly as the cell appears on the oriented sheet: when the sheet
 * is turned for the printer, the cell is turned with it. The stored profile
 * orientation describes the sheet, not the cell, so it cannot be reused as-is;
 * doing that printed a 47 x 71 mm portrait cell as a transposed 71 x 47 mm page
 * (fields mapped through the wrong axis, content clipped at the right edge).
 *
 * `swapped` is chosen per cell by `resolveLabelGeometry` (natural orientation
 * vs the orientation passed here), so the answer is the orientation that makes
 * the cell's page swap iff the sheet swaps.
 */
export function pageOrientationForCell(input: {
  widthMm: number;
  heightMm: number;
  orientation: PaperOrientation;
  cellWidthMm: number;
  cellHeightMm: number;
}): PaperOrientation {
  const sheetRotated = naturalOrientation(input.widthMm, input.heightMm) !== input.orientation;
  const cellNatural = naturalOrientation(input.cellWidthMm, input.cellHeightMm);
  if (!sheetRotated) return cellNatural;
  return cellNatural === 'landscape' ? 'portrait' : 'landscape';
}

export interface LabelMarginsMm {
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
}

export interface LabelCellLayoutInput {
  columns: number;
  cellWidthMm: number;
  cellHeightMm: number;
  columnGapMm: number;
  rowPitchMm: number;
  /** Persisted multi-column switch; absent means the legacy `columns > 1` rule. */
  enabled?: boolean;
  /** Equal-width sizing option, carried but not used by the geometry. */
  sizing?: 'auto' | 'manual';
}

export interface LabelCalibrationDots {
  xOffsetDots: number;
  yOffsetDots: number;
}

export interface LabelGeometryInput {
  /** Stored media width, before orientation is applied. */
  widthMm: number;
  heightMm: number;
  /** Resolution the label is rasterised at. */
  dpi: number;
  orientation: PaperOrientation;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  /** Die-cut gap between labels; informational for most transports. */
  gapMm?: number;
  /** Multi-column repeat layout; omitted means one label per sheet. */
  layout?: LabelCellLayoutInput | undefined;
  rotation?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  calibration?: Partial<LabelCalibrationDots> | undefined;
  /** How an over-sized transform is resolved. Defaults to `actual` (100%). */
  outputPolicy?: LabelOutputPolicy | undefined;
}

/** An axis-aligned rectangle in millimetres, top-left origin. */
export interface LabelRectMm {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

export interface LabelCellLayout {
  columns: number;
  cellWidthMm: number;
  cellHeightMm: number;
  columnGapMm: number;
  rowPitchMm: number;
}

export interface LabelCell extends LabelRectMm {
  column: number;
  row: number;
  xDots: number;
  yDots: number;
  widthDots: number;
  heightDots: number;
}

export interface LabelTransform {
  rotation: QuarterTurn;
  flipHorizontal: boolean;
  flipVertical: boolean;
}

/** A 2D affine transform in millimetres: `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. */
export interface LabelMatrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export type LabelGeometryIssueCode =
  /** The profile has no positive media size. */
  | 'MEDIA_INVALID'
  /** The transformed page leaves the sheet and printing at 100% would clip it. */
  | 'OUTPUT_OVERFLOW'
  /** The operator chose to fit and the output is therefore scaled down. */
  | 'OUTPUT_FIT_SCALED'
  /** The operator chose to crop and part of the label is cut off. */
  | 'OUTPUT_CROP'
  /** A margin is negative or the margins leave no printable area. */
  | 'PRINTABLE_EMPTY'
  /** The cell layout does not fit the printable area. */
  | 'LAYOUT_OVERFLOW'
  /** A quarter turn forces the page to shrink on this non-square sheet. */
  | 'ROTATION_FIT_SCALED';

export interface LabelGeometryIssue {
  code: LabelGeometryIssueCode;
  /** Translation key the UI renders; the API returns it verbatim. */
  messageKey: string;
  /** Human-readable English sentence, for logs, API errors and diagnostics. */
  message: string;
  /** Actionable suggestion when one exists. */
  hintKey?: string;
  /** Values the message refers to, so the UI can format them in any locale. */
  detail?: Record<string, number | string>;
}

export interface LabelGeometry {
  dpi: number;
  orientation: PaperOrientation;
  /**
   * True when `orientation` swapped the stored width/height. Stored field
   * coordinates live in the *printable* space of the stored media, so a swap
   * also turns them into design space — see `printableToDesign`.
   */
  swapOrientation: boolean;
  /** Printable height in the stored (pre-orientation) space, for the mapping. */
  sourcePrintableHeightMm: number;
  /** Media as fed: the physical sheet, in millimetres and whole printer dots. */
  media: LabelRectMm & { widthDots: number; heightDots: number };
  /**
   * The page the renderer and the printer receive. Equals the media for every
   * policy except `rotate-media`, where a quarter turn swaps it.
   */
  page: LabelRectMm & { widthDots: number; heightDots: number };
  outputPolicy: LabelOutputPolicy;
  /** How far the transformed page leaves the print page, per side. */
  overflow: { leftMm: number; rightMm: number; topMm: number; bottomMm: number };
  /** Margins after orientation, in millimetres. */
  margins: LabelMarginsMm;
  /** Media minus margins: the origin of field coordinates. */
  printable: LabelRectMm & { widthDots: number; heightDots: number };
  /** One label cell: the surface the field editor designs on. */
  design: LabelRectMm & { widthDots: number; heightDots: number };
  layout: LabelCellLayout;
  cells: LabelCell[];
  transform: LabelTransform;
  /** Bounding box of the transformed page, before any policy is applied. */
  transformedBox: { widthMm: number; heightMm: number };
  /**
   * Uniform scale the output is printed at. Exactly 1 for every policy except
   * `fit`, where it is the explicit choice to shrink.
   */
  fitScale: number;
  calibration: LabelCalibrationDots;
  /** Design millimetres → output millimetres (already includes calibration). */
  matrix: LabelMatrix;
  /** The print page in dots. Always the media. */
  output: { widthMm: number; heightMm: number; widthDots: number; heightDots: number };
  /** Printable area of the output page, in dots, after transform + calibration. */
  outputPrintable: { xDots: number; yDots: number; widthDots: number; heightDots: number };
  issues: LabelGeometryIssue[];
}

const EPSILON_MM = 1e-6;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** Rounded to micrometres so floating-point noise never reaches a CSS string. */
function clean(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Resolve every number a label needs, once.
 *
 * This function never throws: an unusable profile resolves to zero sizes and
 * reports `issues`, so the editor can show an actionable message instead of a
 * blank canvas, and the API can refuse the job with the same wording.
 */
export function resolveLabelGeometry(input: LabelGeometryInput): LabelGeometry {
  const dpi = finiteOr(input.dpi, 0);
  const widthMm = finiteOr(input.widthMm, 0);
  const heightMm = finiteOr(input.heightMm, 0);
  const orientation: PaperOrientation = input.orientation === 'portrait' ? 'portrait' : 'landscape';
  const natural = naturalOrientation(widthMm, heightMm);
  // Orientation is a media swap, not a content transform: it also carries the
  // margins round with it, so "top" stays the physical top of the fed sheet.
  const swapped = natural !== orientation;
  const mediaWidthMm = Math.max(0, swapped ? heightMm : widthMm);
  const mediaHeightMm = Math.max(0, swapped ? widthMm : heightMm);
  // Stored margins, before the orientation swap, used for the printable-space
  // mapping that stored field coordinates depend on.
  const marginsRaw = {
    topMm: Math.max(0, finiteOr(input.marginTopMm, 0)),
    rightMm: Math.max(0, finiteOr(input.marginRightMm, 0)),
    bottomMm: Math.max(0, finiteOr(input.marginBottomMm, 0)),
    leftMm: Math.max(0, finiteOr(input.marginLeftMm, 0)),
  };
  const margins: LabelMarginsMm = {
    topMm: Math.max(0, finiteOr(swapped ? input.marginLeftMm : input.marginTopMm, 0)),
    rightMm: Math.max(0, finiteOr(swapped ? input.marginTopMm : input.marginRightMm, 0)),
    bottomMm: Math.max(0, finiteOr(swapped ? input.marginRightMm : input.marginBottomMm, 0)),
    leftMm: Math.max(0, finiteOr(swapped ? input.marginBottomMm : input.marginLeftMm, 0)),
  };
  const printableWidthMm = Math.max(0, mediaWidthMm - margins.leftMm - margins.rightMm);
  const printableHeightMm = Math.max(0, mediaHeightMm - margins.topMm - margins.bottomMm);

  const rawLayout = input.layout;
  const columns = Math.max(1, Math.min(
    MAX_LAYOUT_COLUMNS,
    Math.round(finiteOr(rawLayout?.columns ?? 1, 1)),
  ));
  // The persisted switch decides the mode (see isMultiColumnEnabled): OFF is the
  // single-label workflow even when the block still stores several columns, and
  // a legacy block with no switch is a tiling iff it has more than one column.
  const singleCell = columns <= 1 || !isMultiColumnEnabled(rawLayout);
  // A single label's cell is inert: the sheet is the label and the design
  // surface is already the printable area (see `design` below), so a stale
  // stored cell is normalised here instead of being allowed to fail the page.
  // A tiling keeps the operator's numbers; a legacy partial block is completed
  // with the printable-area defaults rather than producing `NaN`.
  const layout: LabelCellLayout = singleCell
    ? {
        columns: 1,
        cellWidthMm: printableWidthMm,
        cellHeightMm: printableHeightMm,
        columnGapMm: 0,
        rowPitchMm: printableHeightMm,
      }
    : {
        columns,
        cellWidthMm: Math.max(0, finiteOr(rawLayout?.cellWidthMm ?? printableWidthMm, printableWidthMm)),
        cellHeightMm: Math.max(0, finiteOr(rawLayout?.cellHeightMm ?? printableHeightMm, printableHeightMm)),
        columnGapMm: Math.max(0, finiteOr(rawLayout?.columnGapMm ?? 0, 0)),
        rowPitchMm: Math.max(0, finiteOr(rawLayout?.rowPitchMm ?? printableHeightMm, printableHeightMm)),
      };

  const cells: LabelCell[] = Array.from({ length: layout.columns }, (_, column) => {
    const xMm = margins.leftMm + column * (layout.cellWidthMm + layout.columnGapMm);
    const yMm = margins.topMm;
    return {
      column,
      row: 0,
      xMm: clean(xMm),
      yMm: clean(yMm),
      xDots: mmToDots(xMm, dpi),
      yDots: mmToDots(yMm, dpi),
      widthMm: clean(layout.cellWidthMm),
      heightMm: clean(layout.cellHeightMm),
      widthDots: mmToDots(layout.cellWidthMm, dpi),
      heightDots: mmToDots(layout.cellHeightMm, dpi),
    };
  });

  const design: LabelGeometry['design'] = singleCell
    ? {
        xMm: clean(margins.leftMm),
        yMm: clean(margins.topMm),
        widthMm: clean(printableWidthMm),
        heightMm: clean(printableHeightMm),
        widthDots: mmToDots(printableWidthMm, dpi),
        heightDots: mmToDots(printableHeightMm, dpi),
      }
    : {
        xMm: 0,
        yMm: 0,
        widthMm: clean(layout.cellWidthMm),
        heightMm: clean(layout.cellHeightMm),
        widthDots: mmToDots(layout.cellWidthMm, dpi),
        heightDots: mmToDots(layout.cellHeightMm, dpi),
      };

  const transform: LabelTransform = {
    rotation: toQuarterTurn(input.rotation ?? 0),
    flipHorizontal: Boolean(input.flipHorizontal),
    flipVertical: Boolean(input.flipVertical),
  };
  const quarterTurn = transform.rotation === 90 || transform.rotation === 270;
  const transformedBox = {
    widthMm: clean(quarterTurn ? mediaHeightMm : mediaWidthMm),
    heightMm: clean(quarterTurn ? mediaWidthMm : mediaHeightMm),
  };
  const outputPolicy = toLabelOutputPolicy(input.outputPolicy);
  const rotatesMedia = outputPolicy === 'rotate-media';
  // The print page is the sheet, except under `rotate-media` where the document
  // is turned and the page takes the turned dimensions.
  const pageWidthMm = rotatesMedia ? transformedBox.widthMm : mediaWidthMm;
  const pageHeightMm = rotatesMedia ? transformedBox.heightMm : mediaHeightMm;
  const fitScale = outputPolicy === 'fit' && transformedBox.widthMm > 0 && transformedBox.heightMm > 0
    ? clean(Math.min(1, pageWidthMm / transformedBox.widthMm, pageHeightMm / transformedBox.heightMm))
    : 1;

  const calibration: LabelCalibrationDots = {
    xOffsetDots: Math.round(finiteOr(input.calibration?.xOffsetDots ?? 0, 0)),
    yOffsetDots: Math.round(finiteOr(input.calibration?.yOffsetDots ?? 0, 0)),
  };

  const matrix = designToOutputMatrix(
    mediaWidthMm, mediaHeightMm, pageWidthMm, pageHeightMm, transform, fitScale, calibration, dpi,
  );
  // The fit check is about the page transform, not the printer correction that
  // is applied after it: a calibration offset deliberately moves the sheet, so
  // counting it here would report a 2 mm offset as "the label does not fit at
  // 100%" and tell an operator to change the profile when only the printer's
  // offsets are involved. `matrix` (with calibration) stays the printed truth.
  const overflow = overflowOfPageCorners(
    designToOutputMatrix(
      mediaWidthMm, mediaHeightMm, pageWidthMm, pageHeightMm, transform, fitScale,
      { xOffsetDots: 0, yOffsetDots: 0 }, dpi,
    ),
    mediaWidthMm, mediaHeightMm, pageWidthMm, pageHeightMm,
  );

  const outputDots = { widthDots: mmToDots(pageWidthMm, dpi), heightDots: mmToDots(pageHeightMm, dpi) };
  const printableCorner = applyMatrix(matrix, margins.leftMm, margins.topMm);
  const printableCornerEnd = applyMatrix(
    matrix,
    margins.leftMm + printableWidthMm,
    margins.topMm + printableHeightMm,
  );
  const outputPrintable = {
    xDots: Math.min(printableCorner.xMm, printableCornerEnd.xMm) === printableCorner.xMm
      ? mmToDots(printableCorner.xMm, dpi)
      : mmToDots(printableCornerEnd.xMm, dpi),
    yDots: mmToDots(Math.min(printableCorner.yMm, printableCornerEnd.yMm), dpi),
    widthDots: mmToDots(Math.abs(printableCornerEnd.xMm - printableCorner.xMm), dpi),
    heightDots: mmToDots(Math.abs(printableCornerEnd.yMm - printableCorner.yMm), dpi),
  };

  const issues: LabelGeometryIssue[] = [];
  if (!(mediaWidthMm > 0) || !(mediaHeightMm > 0) || !(dpi > 0)) {
    issues.push({
      code: 'MEDIA_INVALID',
      messageKey: 'geometry.issue.mediaInvalid',
      message: 'The paper size and DPI must be positive numbers before this label can be printed.',
    });
  }
  if (printableWidthMm <= EPSILON_MM || printableHeightMm <= EPSILON_MM) {
    issues.push({
      code: 'PRINTABLE_EMPTY',
      messageKey: 'geometry.issue.printableEmpty',
      message: `The margins leave no printable area on a ${clean(mediaWidthMm)} × ${clean(mediaHeightMm)} mm sheet.`,
      hintKey: 'geometry.fix.margins',
      detail: { widthMm: clean(mediaWidthMm), heightMm: clean(mediaHeightMm) },
    });
  }
  // The cell-fit rule is a *tiling* rule. With one column the page is the
  // sheet, so the stored cell is normalised above and cannot overflow.
  if (!singleCell) {
    const usedWidthMm = layout.columns * layout.cellWidthMm + (layout.columns - 1) * layout.columnGapMm;
    const widthOverflowMm = usedWidthMm - printableWidthMm;
    const heightOverflowMm = layout.cellHeightMm - printableHeightMm;
    if (widthOverflowMm > LAYOUT_EPSILON_MM || heightOverflowMm > LAYOUT_EPSILON_MM) {
      const widthOverflows = widthOverflowMm > LAYOUT_EPSILON_MM;
      const heightOverflows = heightOverflowMm > LAYOUT_EPSILON_MM;
      const axis = widthOverflows && heightOverflows ? 'both' : widthOverflows ? 'width' : 'height';
      issues.push({
        code: 'LAYOUT_OVERFLOW',
        messageKey: 'geometry.issue.layoutOverflow',
        message: axis === 'width'
          ? `${layout.columns} columns of ${clean(layout.cellWidthMm)} mm (${mmToDots(layout.cellWidthMm, dpi)} dots) with `
            + `${clean(layout.columnGapMm)} mm gaps need ${clean(usedWidthMm)} mm (${mmToDots(usedWidthMm, dpi)} dots), `
            + `but only ${clean(printableWidthMm)} mm (${mmToDots(printableWidthMm, dpi)} dots) of the `
            + `${clean(mediaWidthMm)} × ${clean(mediaHeightMm)} mm sheet is printable — `
            + `${clean(widthOverflowMm)} mm (${mmToDots(widthOverflowMm, dpi)} dots) too wide.`
          : axis === 'height'
            ? `The cell is ${clean(layout.cellHeightMm)} mm (${mmToDots(layout.cellHeightMm, dpi)} dots) tall, but only `
              + `${clean(printableHeightMm)} mm (${mmToDots(printableHeightMm, dpi)} dots) of the `
              + `${clean(mediaWidthMm)} × ${clean(mediaHeightMm)} mm sheet is printable — `
              + `${clean(heightOverflowMm)} mm (${mmToDots(heightOverflowMm, dpi)} dots) too tall.`
            : `The tiling needs ${clean(usedWidthMm)} × ${clean(layout.cellHeightMm)} mm `
              + `(${mmToDots(usedWidthMm, dpi)} × ${mmToDots(layout.cellHeightMm, dpi)} dots), but only `
              + `${clean(printableWidthMm)} × ${clean(printableHeightMm)} mm of the sheet is printable.`,
        hintKey: widthOverflows ? 'geometry.fix.columns' : 'geometry.fix.cellHeight',
        detail: {
          mode: 'tiling',
          axis,
          columns: layout.columns,
          cellWidthMm: clean(layout.cellWidthMm),
          cellHeightMm: clean(layout.cellHeightMm),
          columnGapMm: clean(layout.columnGapMm),
          usedWidthMm: clean(usedWidthMm),
          printableWidthMm: clean(printableWidthMm),
          printableHeightMm: clean(printableHeightMm),
          widthOverflowMm: clean(Math.max(0, widthOverflowMm)),
          widthOverflowDots: mmToDots(Math.max(0, widthOverflowMm), dpi),
          heightOverflowMm: clean(Math.max(0, heightOverflowMm)),
          heightOverflowDots: mmToDots(Math.max(0, heightOverflowMm), dpi),
        },
      });
    }
  }
  const overflowed = overflow.leftMm > EPSILON_MM || overflow.rightMm > EPSILON_MM
    || overflow.topMm > EPSILON_MM || overflow.bottomMm > EPSILON_MM;
  if (overflowed && outputPolicy !== 'rotate-media') {
    const overflows = [
      overflow.leftMm > EPSILON_MM ? `${clean(overflow.leftMm)} mm left` : undefined,
      overflow.rightMm > EPSILON_MM ? `${clean(overflow.rightMm)} mm right` : undefined,
      overflow.topMm > EPSILON_MM ? `${clean(overflow.topMm)} mm top` : undefined,
      overflow.bottomMm > EPSILON_MM ? `${clean(overflow.bottomMm)} mm bottom` : undefined,
    ].filter(Boolean).join(', ');
    issues.push({
      code: outputPolicy === 'crop' ? 'OUTPUT_CROP' : 'OUTPUT_OVERFLOW',
      messageKey: outputPolicy === 'crop' ? 'geometry.issue.outputCrop' : 'geometry.issue.outputOverflow',
      message: `A ${transform.rotation}° turn makes the label ${clean(transformedBox.widthMm)} × `
        + `${clean(transformedBox.heightMm)} mm, which does not fit the ${clean(pageWidthMm)} × `
        + `${clean(pageHeightMm)} mm page at 100% (${overflows}). `
        + (outputPolicy === 'crop'
          ? 'The cropped area will not print.'
          : 'Switch to Rotate media to print it at full size, or choose Fit explicitly.'),
      hintKey: outputPolicy === 'crop' ? 'geometry.fix.rotateMedia' : 'geometry.fix.rotateMedia',
      detail: {
        rotation: transform.rotation,
        widthMm: clean(pageWidthMm),
        heightMm: clean(pageHeightMm),
        transformedWidthMm: clean(transformedBox.widthMm),
        transformedHeightMm: clean(transformedBox.heightMm),
      },
    });
  }
  if (outputPolicy === 'fit' && fitScale < 1) {
    issues.push({
      code: 'OUTPUT_FIT_SCALED',
      messageKey: 'geometry.issue.outputFitScaled',
      message: `The label prints at ${Math.round(fitScale * 100)}% because the ${transform.rotation}° turn `
        + `needs ${clean(transformedBox.widthMm)} × ${clean(transformedBox.heightMm)} mm on a `
        + `${clean(pageWidthMm)} × ${clean(pageHeightMm)} mm page. Element sizes change at this scale.`,
      hintKey: 'geometry.fix.rotateMedia',
      detail: {
        rotation: transform.rotation,
        scalePercent: Math.round(fitScale * 100),
        widthMm: clean(pageWidthMm),
        heightMm: clean(pageHeightMm),
      },
    });
  }

  return {
    dpi,
    orientation,
    swapOrientation: swapped,
    outputPolicy,
    overflow,
    page: {
      xMm: 0,
      yMm: 0,
      widthMm: clean(pageWidthMm),
      heightMm: clean(pageHeightMm),
      widthDots: outputDots.widthDots,
      heightDots: outputDots.heightDots,
    },
    sourcePrintableHeightMm: clean(Math.max(0, heightMm - marginsRaw.bottomMm - marginsRaw.topMm)),
    media: {
      xMm: 0,
      yMm: 0,
      widthMm: clean(mediaWidthMm),
      heightMm: clean(mediaHeightMm),
      widthDots: outputDots.widthDots,
      heightDots: outputDots.heightDots,
    },
    margins,
    printable: {
      xMm: clean(margins.leftMm),
      yMm: clean(margins.topMm),
      widthMm: clean(printableWidthMm),
      heightMm: clean(printableHeightMm),
      widthDots: mmToDots(printableWidthMm, dpi),
      heightDots: mmToDots(printableHeightMm, dpi),
    },
    design,
    layout,
    cells,
    transform,
    transformedBox,
    fitScale,
    calibration,
    matrix,
    output: { widthMm: clean(pageWidthMm), heightMm: clean(pageHeightMm), ...outputDots },
    outputPrintable,
    issues,
  };
}

/**
 * Build the design-millimetres → output-millimetres matrix.
 *
 * Order, fixed here and nowhere else: mirror about the media centre, rotate
 * about the media centre, scale about the media centre, place that centre on
 * the print page's centre, then add the calibration offset.
 *
 * This is the composition `wrapInLabelPage` writes as CSS: the content layer is
 * the media frame, centred on the page, carrying
 * `translate(calibration) rotate(rotation) scaleX(...) scaleY(...)` about its
 * own centre. Changing one without the other is the bug
 * `label-composition-alignment.test.ts` exists to catch.
 */
function designToOutputMatrix(
  mediaWidthMm: number,
  mediaHeightMm: number,
  pageWidthMm: number,
  pageHeightMm: number,
  transform: LabelTransform,
  fitScale: number,
  calibration: LabelCalibrationDots,
  dpi: number,
): LabelMatrix {
  const cx = mediaWidthMm / 2;
  const cy = mediaHeightMm / 2;
  // The media frame's centre lands on the page centre: under `rotate-media` that
  // re-centres a quarter-turned frame on its own page, which is what lets the
  // turn print at 100% instead of clipping.
  const targetX = pageWidthMm / 2;
  const targetY = pageHeightMm / 2;
  const radians = (transform.rotation * Math.PI) / 180;
  const cos = clean(Math.cos(radians));
  const sin = clean(Math.sin(radians));
  const sx = (transform.flipHorizontal ? -1 : 1) * fitScale;
  const sy = (transform.flipVertical ? -1 : 1) * fitScale;

  // Mirror, then rotate: R · S.
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;
  // The transformed page is already centred by the rotation; `fitScale` shrinks
  // it about that same centre, so no extra translation is needed.
  const e = targetX - (a * cx + c * cy) + dotsToMm(calibration.xOffsetDots, dpi);
  const f = targetY - (b * cx + d * cy) + dotsToMm(calibration.yOffsetDots, dpi);
  return { a: clean(a), b: clean(b), c: clean(c), d: clean(d), e: clean(e), f: clean(f) };
}

export function applyMatrix(matrix: LabelMatrix, xMm: number, yMm: number): { xMm: number; yMm: number } {
  return {
    xMm: clean(matrix.a * xMm + matrix.c * yMm + matrix.e),
    yMm: clean(matrix.b * xMm + matrix.d * yMm + matrix.f),
  };
}

export function invertMatrix(matrix: LabelMatrix): LabelMatrix | undefined {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return undefined;
  const a = matrix.d / determinant;
  const b = -matrix.b / determinant;
  const c = -matrix.c / determinant;
  const d = matrix.a / determinant;
  return {
    a: clean(a),
    b: clean(b),
    c: clean(c),
    d: clean(d),
    e: clean(-(a * matrix.e + c * matrix.f)),
    f: clean(-(b * matrix.e + d * matrix.f)),
  };
}

/** A point inside the design surface, mapped to the printed sheet. */
export function designToOutputPoint(geometry: LabelGeometry, xMm: number, yMm: number) {
  return applyMatrix(geometry.matrix, geometry.design.xMm + xMm, geometry.design.yMm + yMm);
}

/** A point on the printed sheet, mapped back to the design surface. */
export function outputToDesignPoint(geometry: LabelGeometry, xMm: number, yMm: number) {
  const inverse = invertMatrix(geometry.matrix);
  if (!inverse) return { xMm: 0, yMm: 0 };
  const point = applyMatrix(inverse, xMm, yMm);
  return { xMm: clean(point.xMm - geometry.design.xMm), yMm: clean(point.yMm - geometry.design.yMm) };
}

/**
 * Design-space millimetres → whole output dots, for a transport that writes
 * coordinates instead of a rendered page (ZPL, TSPL, DPL).
 */
export function designToOutputDots(geometry: LabelGeometry, xMm: number, yMm: number) {
  const point = designToOutputPoint(geometry, xMm, yMm);
  return { xDots: mmToDots(point.xMm, geometry.dpi), yDots: mmToDots(point.yMm, geometry.dpi) };
}

/**
 * The CSS `transform` that reproduces `geometry.matrix` for a full-page layer.
 *
 * The layer is the page itself, positioned at the page centre, so the CSS chain
 * is: translate by the calibration offset, rotate, scale (uniform `fitScale`
 * plus the mirror signs). CSS applies the rightmost function first, which is
 * the order documented on `resolveLabelGeometry`.
 */
export function labelTransformCss(geometry: LabelGeometry): string {
  const { rotation, flipHorizontal, flipVertical } = geometry.transform;
  const scaleX = (flipHorizontal ? -1 : 1) * geometry.fitScale;
  const scaleY = (flipVertical ? -1 : 1) * geometry.fitScale;
  const parts: string[] = [];
  const calibrationMm = {
    x: dotsToMm(geometry.calibration.xOffsetDots, geometry.dpi),
    y: dotsToMm(geometry.calibration.yOffsetDots, geometry.dpi),
  };
  if (calibrationMm.x !== 0 || calibrationMm.y !== 0) {
    parts.push(`translate(${clean(calibrationMm.x)}mm, ${clean(calibrationMm.y)}mm)`);
  }
  if (rotation !== 0) parts.push(`rotate(${rotation}deg)`);
  if (scaleX !== 1) parts.push(`scaleX(${clean(scaleX)})`);
  if (scaleY !== 1) parts.push(`scaleY(${clean(scaleY)})`);
  return parts.length === 0 ? 'none' : parts.join(' ');
}

/** True when the design prints without any scale or mirror: a plain page. */
export function isIdentityLabelTransform(geometry: LabelGeometry): boolean {
  return labelTransformCss(geometry) === 'none';
}

export interface LabelOutputSummary {
  /** Media size the printer is fed, in millimetres. */
  widthMm: number;
  heightMm: number;
  widthDots: number;
  heightDots: number;
  dpi: number;
  rotation: QuarterTurn;
  fitScale: number;
  /** Effective DPI along each axis after fitting — the honest print resolution. */
  effectiveDpiX: number;
  effectiveDpiY: number;
  calibration: LabelCalibrationDots;
  /** `geometry.matrix` flattened for display/troubleshooting. */
  matrix: LabelMatrix;
}

/** Everything the print preview, the status bar and the diagnostics panel show. */
export function summarizeLabelOutput(geometry: LabelGeometry): LabelOutputSummary {
  return {
    widthMm: geometry.output.widthMm,
    heightMm: geometry.output.heightMm,
    widthDots: geometry.output.widthDots,
    heightDots: geometry.output.heightDots,
    dpi: geometry.dpi,
    rotation: geometry.transform.rotation,
    fitScale: geometry.fitScale,
    effectiveDpiX: clean(geometry.dpi * geometry.fitScale),
    effectiveDpiY: clean(geometry.dpi * geometry.fitScale),
    calibration: geometry.calibration,
    matrix: geometry.matrix,
  };
}

/**
 * Wrap already-positioned content in the print page and put the profile
 * transform on it, exactly once.
 *
 * This is the only place a print page is composed, so a caller cannot invent its
 * own frame. Two frames meet here and must not be confused:
 *
 *  - the **print page** is `geometry.page`: the sheet the printer receives.
 *    Under `rotate-media` a quarter turn swaps it (75 x 100 mm for a 100 x 75 mm
 *    label); for every other policy it is the media.
 *  - the **content frame** is the media (`geometry.media`), because fields and
 *    fidelity marks are authored in media/design millimetres — the only frame
 *    whose shape does not depend on the output policy.
 *
 * The layer is the content frame, centred on the print page, and carries
 * `translate(calibration) rotate(rotation) scaleX(...) scaleY(...)` about its
 * own centre — exactly the composition `designToOutputMatrix` describes.
 * Sizing that layer from the page instead rotates the content about the *page*
 * centre: under a `rotate-media` quarter turn the page is the swapped sheet, so
 * the content would turn about a point (page - media) / 2 away from its own
 * centre, shift by the same amount and print partly off the page. That is the
 * 12.5 mm disagreement a measured Chromium raster used to show between the
 * painted marks and `designToOutputPoint`.
 *
 * `innerHtml` must be authored in media millimetres with a top-left origin, e.g.
 * a field layer whose elements already carry `left/top` in mm.
 */
export function wrapInLabelPage(
  innerHtml: string,
  geometry: LabelGeometry,
  options: { className?: string; fontFamilyCss?: string; dataAttributes?: Record<string, string> } = {},
): string {
  const { widthMm, heightMm } = geometry.page;
  // The transform acts on the media frame, so that frame — not the page — is the
  // layer. When the policy keeps the page equal to the media (every case but a
  // `rotate-media` quarter turn) the two are identical.
  const contentWidthMm = geometry.media.widthMm;
  const contentHeightMm = geometry.media.heightMm;
  const transform = labelTransformCss(geometry);
  const layerTransform = transform === 'none'
    ? ''
    : `;transform:${transform};transform-origin:50% 50%`;
  const attributes = Object.entries(options.dataAttributes ?? {})
    .map(([name, value]) => ` data-printops-${name}="${escapeAttribute(value)}"`)
    .join('');
  return `<div data-printops-label-page="true"${attributes}`
    + ` class="${escapeAttribute(options.className ?? 'printops-label-page')}"`
    + ` style="position:relative;width:${cssLength(widthMm)};height:${cssLength(heightMm)};`
    + 'overflow:hidden;background:#fff;box-sizing:border-box;'
    + (options.fontFamilyCss ? `font-family:${escapeAttribute(options.fontFamilyCss)};` : '')
    + '">'
    + `<div data-printops-label-layer="true" style="position:absolute;left:50%;top:50%;`
    + `width:${cssLength(contentWidthMm)};height:${cssLength(contentHeightMm)};`
    + `margin-left:${cssLength(-contentWidthMm / 2)};margin-top:${cssLength(-contentHeightMm / 2)}`
    + `${layerTransform};">${innerHtml}</div>`
    + '</div>';
}

function cssLength(millimeters: number): string {
  return `${clean(millimeters)}mm`;
}

function escapeAttribute(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Stored printable-space millimetres to design-space millimetres.
 *
 * Stored field coordinates are relative to the printable area of the *stored*
 * media. When the profile declares the other orientation, the printed layout is
 * the stored one turned a quarter clockwise, which is exactly the mapping the
 * editor has always used - so existing profiles keep their print positions.
 */
export function printableToDesignPoint(
  geometry: Pick<LabelGeometry, 'swapOrientation' | 'sourcePrintableHeightMm'>,
  xMm: number,
  yMm: number,
): { xMm: number; yMm: number } {
  if (!geometry.swapOrientation) return { xMm: clean(xMm), yMm: clean(yMm) };
  return {
    xMm: clean(geometry.sourcePrintableHeightMm - yMm),
    yMm: clean(xMm),
  };
}

/**
 * How far the transformed sheet leaves the print page, per side.
 *
 * Every corner is mapped through the matrix; the extremes past each page edge
 * are the overflow. Positive numbers mean content is outside the page.
 */
function overflowOfPageCorners(
  matrix: LabelMatrix,
  mediaWidthMm: number,
  mediaHeightMm: number,
  pageWidthMm: number,
  pageHeightMm: number,
): { leftMm: number; rightMm: number; topMm: number; bottomMm: number } {
  const corners = [
    applyMatrix(matrix, 0, 0),
    applyMatrix(matrix, mediaWidthMm, 0),
    applyMatrix(matrix, 0, mediaHeightMm),
    applyMatrix(matrix, mediaWidthMm, mediaHeightMm),
  ];
  const minX = Math.min(...corners.map((point) => point.xMm));
  const maxX = Math.max(...corners.map((point) => point.xMm));
  const minY = Math.min(...corners.map((point) => point.yMm));
  const maxY = Math.max(...corners.map((point) => point.yMm));
  return {
    leftMm: clean(Math.max(0, -minX)),
    rightMm: clean(Math.max(0, maxX - pageWidthMm)),
    topMm: clean(Math.max(0, -minY)),
    bottomMm: clean(Math.max(0, maxY - pageHeightMm)),
  };
}
