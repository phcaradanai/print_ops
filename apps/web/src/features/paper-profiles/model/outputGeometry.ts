/**
 * One field's place on the paper.
 *
 * The geometry inspector has to explain a single field, but its numbers must be
 * the numbers the print path uses. There is exactly one model for those numbers
 * - `resolveLabelGeometry` in @printerops/shared, reached through the feature's
 * own `resolveFormGeometry` adapter - so this module resolves the form through
 * it and maps the field's box through its matrix. It does not re-derive the
 * transform, and it keeps three coordinate spaces apart:
 *
 *   - **design** - the profile's stored printable millimetres, which is what the
 *     editor saves: `field.xMm`/`yMm` are relative to the printable area of the
 *     stored sheet;
 *   - **output** - paper millimetres after orientation, mirror, rotation, fit
 *     scale and calibration, i.e. where the box actually lands on the sheet;
 *   - **dots** - the output box in whole printer dots, rounded exactly once by
 *     `mmToDots`.
 *
 * The field box is measured the way the shared print renderer draws it: a
 * barcode, QR code, shape or image uses its declared physical box, while text
 * uses the declared display width or the embedded print font's measured width,
 * with the same shrink-to-fit rule the printer applies.
 */

import {
  DEFAULT_STATIC_BOX_MM,
  MM_PER_INCH,
  PRINT_LINE_HEIGHT,
  designToOutputDots,
  designToOutputPoint,
  dotsToMm,
  fieldContentCornersMm,
  fitFontSizePt,
  formatFieldValue,
  isStaticFieldType,
  isTilingLayout,
  mmToDots,
  normaliseFieldRotation,
  printableToDesignPoint,
  printTextWidthMm,
  staticBoxMm,
  type LabelCalibrationDots,
  type LabelGeometry,
  type LabelOutputPolicy,
  type QuarterTurn,
} from '@printerops/shared';
import {
  DEFAULT_BARCODE_HEIGHT_MM,
  DEFAULT_BARCODE_WIDTH_MM,
  DEFAULT_QR_SIZE_MM,
} from './defaults.js';
import { alignAnchorFraction } from './fieldGeometry.js';
import { resolveFormGeometry } from './labelGeometry.js';
import type { DynamicField, PaperForm } from './types.js';

/** An edge of the output page that cuts the field's printed box off. */
export type ClipSide = 'left' | 'right' | 'top' | 'bottom';

/** Where the field's printed box sits relative to the paper, not the design. */
export type FieldPrintableStatus = 'inside' | 'outside-printable' | 'outside-page';

/**
 * Machine-readable codes explaining how the numbers were produced.
 *
 * They are stable identifiers: the inspector renders them as badges and future
 * diagnostics, tests and log lines can key on them without parsing copy.
 */
export type FieldGeometryNote =
  | 'media-invalid'
  | 'printable-empty'
  | 'orientation-swapped'
  | 'multi-column-cell'
  | 'identity-transform'
  | 'quarter-turn'
  | 'half-turn'
  | 'flip-horizontal'
  | 'flip-vertical'
  | 'scale-applied'
  | 'calibration-applied'
  | 'field-turn'
  | 'size-from-display-width'
  | 'size-from-measured-text'
  | 'size-from-default-box'
  | 'outside-page'
  | 'outside-printable'
  | 'overflows-left'
  | 'overflows-right'
  | 'overflows-top'
  | 'overflows-bottom';

/** The field's printed box in the profile's stored printable coordinates. */
export interface FieldDesignBox {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  /** The stored anchor (`field.xMm`/`yMm`) the box extends from, before alignment. */
  anchorMm: { xMm: number; yMm: number };
}

/** The field's box in output paper millimetres, after the full transform. */
export interface FieldOutputRect {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

/** The output box in whole printer dots. */
export interface FieldPrinterDots {
  xDots: number;
  yDots: number;
  widthDots: number;
  heightDots: number;
}

export interface FieldClipping {
  clipped: boolean;
  /** Page edges the box extends past, in a fixed left/right/top/bottom order. */
  sides: ClipSide[];
  /** Worst per-side overflow in millimetres; exactly 0 when nothing is clipped. */
  overflowMm: number;
}

/** How the printed box size was derived, so the inspector can say why. */
export type FieldBoxSource = 'declared' | 'display-width' | 'measured-text' | 'default-box';

export interface FieldBoxMeasurement {
  widthMm: number;
  heightMm: number;
  source: FieldBoxSource;
}

/** Everything an inspector shows for one field, and the reasons behind it. */
export interface FieldOutputGeometry {
  design: FieldDesignBox;
  output: FieldOutputRect;
  dots: FieldPrinterDots;
  transform: {
    rotation: QuarterTurn;
    flipHorizontal: boolean;
    flipVertical: boolean;
  };
  /**
   * The field's own quarter turn, independent of the paper transform above: the
   * reason a 20 x 5 mm content box can report a 5 x 20 mm output footprint.
   */
  fieldRotation: QuarterTurn;
  /** Uniform print scale; exactly 1 for every policy except `fit` when needed. */
  effectiveScale: number;
  policy: LabelOutputPolicy;
  clipping: FieldClipping;
  printableStatus: FieldPrintableStatus;
  notes: FieldGeometryNote[];
}

export interface FieldOutputGeometryOptions {
  /** Printer calibration in dots; applied last, exactly as the print path does. */
  calibration?: Partial<LabelCalibrationDots> | undefined;
  /** What happens when the transformed page does not fit the media. */
  policy?: LabelOutputPolicy | undefined;
}

const EPSILON_MM = 1e-6;

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function positiveOr(value: unknown, fallback: number): number {
  return isPositive(value) ? value : fallback;
}

/** Rounded to micrometres so floating-point noise never reaches the UI. */
function clean(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** The text the field prints when the job supplies no value, as the renderer samples it. */
function fieldTextSample(field: DynamicField): string {
  return formatFieldValue(field, field.defaultValue || field.label || field.key || 'field');
}

function textLineCount(field: DynamicField): number {
  return isPositive(field.displayWidthMm) && field.maxLines && field.maxLines > 1 ? field.maxLines : 1;
}

function textFontSizePt(field: DynamicField, lines: number): number {
  const fontSize = finiteNumber(field.fontSize);
  return field.shrinkToFit && isPositive(field.displayWidthMm) && lines === 1
    ? fitFontSizePt(fieldTextSample(field), fontSize, field.bold, field.displayWidthMm)
    : fontSize;
}

/**
 * The physical box the renderer gives a field, in design millimetres.
 *
 * Barcode and QR symbols keep their declared size, shapes and images their box,
 * and text its declared display width or measured print width. A field that
 * declares no usable size falls back to the editor default and says so in
 * `source`, which becomes a machine-readable note.
 */
export function measureFieldBoxMm(field: DynamicField): FieldBoxMeasurement {
  if (isStaticFieldType(field.type)) {
    const box = staticBoxMm(field);
    const declared = isPositive(field.boxWidthMm) && isPositive(field.boxHeightMm);
    return {
      widthMm: positiveOr(box.widthMm, DEFAULT_STATIC_BOX_MM.widthMm),
      heightMm: positiveOr(box.heightMm, DEFAULT_STATIC_BOX_MM.heightMm),
      source: declared ? 'declared' : 'default-box',
    };
  }
  if (field.type === 'barcode') {
    return {
      widthMm: positiveOr(field.barcodeWidthMm, DEFAULT_BARCODE_WIDTH_MM),
      heightMm: positiveOr(field.barcodeHeightMm, DEFAULT_BARCODE_HEIGHT_MM),
      source: isPositive(field.barcodeWidthMm) && isPositive(field.barcodeHeightMm) ? 'declared' : 'default-box',
    };
  }
  if (field.type === 'qrcode') {
    const sizeMm = positiveOr(field.qrSizeMm, DEFAULT_QR_SIZE_MM);
    return {
      widthMm: sizeMm,
      heightMm: sizeMm,
      source: isPositive(field.qrSizeMm) ? 'declared' : 'default-box',
    };
  }
  const lines = textLineCount(field);
  const fontSizePt = textFontSizePt(field, lines);
  const displayWidthMm = isPositive(field.displayWidthMm) ? field.displayWidthMm : undefined;
  return {
    widthMm: displayWidthMm ?? printTextWidthMm(fieldTextSample(field), fontSizePt, field.bold),
    // One CSS line box is PRINT_LINE_HEIGHT × the font size.
    heightMm: lines * PRINT_LINE_HEIGHT * fontSizePt * (MM_PER_INCH / 72),
    source: displayWidthMm !== undefined ? 'display-width' : 'measured-text',
  };
}

/** The printable area of the output page, in output millimetres. */
function printableOutputMm(geometry: LabelGeometry): FieldOutputRect {
  return {
    xMm: dotsToMm(geometry.outputPrintable.xDots, geometry.dpi),
    yMm: dotsToMm(geometry.outputPrintable.yDots, geometry.dpi),
    widthMm: dotsToMm(geometry.outputPrintable.widthDots, geometry.dpi),
    heightMm: dotsToMm(geometry.outputPrintable.heightDots, geometry.dpi),
  };
}

function resolveClipping(output: FieldOutputRect, pageWidthMm: number, pageHeightMm: number): FieldClipping {
  const left = Math.max(0, -output.xMm);
  const right = Math.max(0, output.xMm + output.widthMm - pageWidthMm);
  const top = Math.max(0, -output.yMm);
  const bottom = Math.max(0, output.yMm + output.heightMm - pageHeightMm);
  const sides: ClipSide[] = [];
  if (left > EPSILON_MM) sides.push('left');
  if (right > EPSILON_MM) sides.push('right');
  if (top > EPSILON_MM) sides.push('top');
  if (bottom > EPSILON_MM) sides.push('bottom');
  return {
    clipped: sides.length > 0,
    sides,
    overflowMm: sides.length > 0 ? clean(Math.max(left, right, top, bottom)) : 0,
  };
}

function resolvePrintableStatus(
  geometry: LabelGeometry,
  output: FieldOutputRect,
  clipped: boolean,
): FieldPrintableStatus {
  if (!(geometry.output.widthMm > 0) || !(geometry.output.heightMm > 0) || !(geometry.dpi > 0)) {
    return 'outside-page';
  }
  if (clipped) return 'outside-page';
  const printable = printableOutputMm(geometry);
  // One printer dot of slack: the printable rectangle was rounded from
  // millimetres to whole dots on the way out, and is rounded back on the way in.
  const toleranceMm = MM_PER_INCH / geometry.dpi;
  const inside = output.xMm >= printable.xMm - toleranceMm
    && output.yMm >= printable.yMm - toleranceMm
    && output.xMm + output.widthMm <= printable.xMm + printable.widthMm + toleranceMm
    && output.yMm + output.heightMm <= printable.yMm + printable.heightMm + toleranceMm;
  return inside ? 'inside' : 'outside-printable';
}

function resolveNotes(
  geometry: LabelGeometry,
  box: FieldBoxMeasurement,
  clipping: FieldClipping,
  printableStatus: FieldPrintableStatus,
  columns: number,
  fieldRotation: QuarterTurn,
): FieldGeometryNote[] {
  const notes: FieldGeometryNote[] = [];
  if (!(geometry.media.widthMm > 0) || !(geometry.media.heightMm > 0) || !(geometry.dpi > 0)) {
    notes.push('media-invalid');
  } else if (!(geometry.printable.widthMm > 0) || !(geometry.printable.heightMm > 0)) {
    notes.push('printable-empty');
  }
  if (geometry.swapOrientation) notes.push('orientation-swapped');
  // The adapter resolves the cell as a whole page, so the column count only
  // survives on the form; it still decides what surface was designed on.
  if (columns > 1) notes.push('multi-column-cell');
  if (geometry.transform.rotation === 90 || geometry.transform.rotation === 270) {
    notes.push('quarter-turn');
  } else if (geometry.transform.rotation === 180) {
    notes.push('half-turn');
  } else if (!geometry.transform.flipHorizontal && !geometry.transform.flipVertical && geometry.fitScale === 1) {
    notes.push('identity-transform');
  }
  if (geometry.transform.flipHorizontal) notes.push('flip-horizontal');
  if (geometry.transform.flipVertical) notes.push('flip-vertical');
  if (geometry.fitScale < 1) notes.push('scale-applied');
  if (geometry.calibration.xOffsetDots !== 0 || geometry.calibration.yOffsetDots !== 0) {
    notes.push('calibration-applied');
  }
  // The field's own turn is independent of the paper transform above it: it is
  // why a 20 x 5 mm box reports a 5 x 20 mm footprint on the paper.
  if (fieldRotation !== 0) notes.push('field-turn');
  if (box.source === 'display-width') notes.push('size-from-display-width');
  else if (box.source === 'measured-text') notes.push('size-from-measured-text');
  else if (box.source === 'default-box') notes.push('size-from-default-box');
  if (printableStatus === 'outside-page') notes.push('outside-page');
  else if (printableStatus === 'outside-printable') notes.push('outside-printable');
  const overflowNote: Record<ClipSide, FieldGeometryNote> = {
    left: 'overflows-left',
    right: 'overflows-right',
    top: 'overflows-top',
    bottom: 'overflows-bottom',
  };
  for (const side of clipping.sides) notes.push(overflowNote[side]);
  return notes;
}

/**
 * Resolve one field's design, output and printer-dot geometry.
 *
 * Pure: the form and field are read, never written, and the returned object is
 * new on every call. Pass a policy to preview another output; omitted, the
 * profile's stored policy decides, which is `actual` when it stores none.
 */
export function resolveFieldOutputGeometry(
  form: PaperForm,
  field: DynamicField,
  options: FieldOutputGeometryOptions = {},
): FieldOutputGeometry {
  // One adapter, one model: the same cell reduction and output policy the
  // canvas, the preview and every transport resolve through.
  const geometry = resolveFormGeometry(form, {
    calibration: options.calibration,
    outputPolicy: options.policy,
  });
  const box = measureFieldBoxMm(field);
  const anchorMm = { xMm: finiteNumber(field.xMm), yMm: finiteNumber(field.yMm) };
  const alignOffsetMm = alignAnchorFraction(field.align) * box.widthMm;
  const fieldRotation = normaliseFieldRotation(field.rotation);

  // Design: what the profile stores, in printable millimetres of the stored
  // sheet - the anchor and the box the field's own physical size gives it before
  // any turn. The turned footprint is what `output` reports below.
  const design: FieldDesignBox = {
    xMm: clean(anchorMm.xMm - alignOffsetMm),
    yMm: clean(anchorMm.yMm),
    widthMm: clean(box.widthMm),
    heightMm: clean(box.heightMm),
    anchorMm: { xMm: clean(anchorMm.xMm), yMm: clean(anchorMm.yMm) },
  };

  // Output: the stored anchor mapped into the design surface (a declarative
  // orientation swap turns it a quarter clockwise), the field's own quarter turn
  // applied about that anchor, then the four corners through the print matrix -
  // the same matrix every transport uses. The field turn happens *inside* the
  // page transform, exactly as the per-field CSS does (see
  // `fieldContentCornersMm`); mapping the unrotated rectangle instead would report
  // a footprint that is too small on one axis and too large on the other.
  const surfaceAnchor = printableToDesignPoint(geometry, anchorMm.xMm, anchorMm.yMm);
  const surfaceCorners = fieldContentCornersMm(
    {
      xMm: anchorMm.xMm,
      yMm: anchorMm.yMm,
      widthMm: box.widthMm,
      heightMm: box.heightMm,
      align: field.align,
      rotationDeg: fieldRotation,
    },
    surfaceAnchor.xMm,
    surfaceAnchor.yMm,
  );
  const corners = surfaceCorners.map((corner) => designToOutputPoint(geometry, corner.xMm, corner.yMm));
  const xMm = clean(Math.min(...corners.map((corner) => corner.xMm)));
  const yMm = clean(Math.min(...corners.map((corner) => corner.yMm)));
  const widthMm = clean(Math.max(...corners.map((corner) => corner.xMm)) - xMm);
  const heightMm = clean(Math.max(...corners.map((corner) => corner.yMm)) - yMm);
  const output: FieldOutputRect = { xMm, yMm, widthMm, heightMm };

  // Dots: the box origin is the minimum corner (rounding is monotonic, so the
  // minimum of the mapped corners is the mapped minimum), and each side is
  // rounded once from the output millimetres - never from a rounded corner.
  const cornerDots = surfaceCorners.map((corner) => designToOutputDots(geometry, corner.xMm, corner.yMm));
  const dots: FieldPrinterDots = {
    xDots: clean(Math.min(...cornerDots.map((corner) => corner.xDots))),
    yDots: clean(Math.min(...cornerDots.map((corner) => corner.yDots))),
    widthDots: mmToDots(widthMm, geometry.dpi),
    heightDots: mmToDots(heightMm, geometry.dpi),
  };

  const clipping = resolveClipping(output, geometry.output.widthMm, geometry.output.heightMm);
  const printableStatus = resolvePrintableStatus(geometry, output, clipping.clipped);
  // The job prints one cell only while multi-column is switched on.
  const columns = isTilingLayout(form.layout)
    ? Math.max(1, Math.round(finiteNumber(form.layout?.columns, 1)))
    : 1;

  return {
    design,
    output,
    dots,
    transform: {
      rotation: geometry.transform.rotation,
      flipHorizontal: geometry.transform.flipHorizontal,
      flipVertical: geometry.transform.flipVertical,
    },
    fieldRotation,
    effectiveScale: geometry.fitScale,
    policy: geometry.outputPolicy,
    clipping,
    printableStatus,
    notes: resolveNotes(geometry, box, clipping, printableStatus, columns, fieldRotation),
  };
}
