import type { Orientation, PaperOutputPolicy, PaperProfile, PaperProfileLayout } from './template.js';
import {
  isMultiColumnEnabled,
  isTilingPaperLayout,
  toPaperOutputPolicy,
} from './template.js';

const MILLIMETERS_PER_INCH = 25.4;
/**
 * The single layout-fit epsilon, in millimetres. It absorbs floating-point
 * noise only; the same value is used by the shared diagnostics, the editor and
 * the API validator so a profile cannot save in one layer and fail in another.
 */
const FIT_EPSILON_MM = 1e-6;

export interface PaperCellOrigin {
  column: number;
  row: number;
  xMm: number;
  yMm: number;
  xDots: number;
  yDots: number;
}

export interface ResolvedPaperProfileGeometry {
  widthMm: number;
  heightMm: number;
  dpi: number;
  widthDots: number;
  heightDots: number;
  printableWidthMm: number;
  printableHeightMm: number;
  /**
   * The profile's output policy, resolved (`actual` when the profile does not
   * store one). Carried in the job snapshot so every transport prints the same
   * page the profile chose, and an over-sized output is reported rather than
   * silently shrunk.
   */
  outputPolicy: PaperOutputPolicy;
  layout: PaperProfileLayout;
  cells: PaperCellOrigin[];
}

type GeometryInput = Pick<
  PaperProfile,
  'widthMm' | 'heightMm' | 'marginTopMm' | 'marginRightMm' | 'marginBottomMm' | 'marginLeftMm' | 'gapMm' | 'dpi' | 'layout' | 'outputPolicy'
>;

function assertFinite(name: string, value: number, minimum: number, inclusive = true): void {
  if (!Number.isFinite(value) || (inclusive ? value < minimum : value <= minimum)) {
    throw new RangeError(`${name} must be a finite number ${inclusive ? 'at least' : 'greater than'} ${minimum}`);
  }
}

/** Two decimals, so a diagnostic never prints floating-point noise. */
function formatMillimeters(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : String(value);
}

/** Convert millimetres once at the physical boundary, rounding to printer dots. */
export function millimetersToIntegerDots(millimeters: number, dpi: number): number {
  assertFinite('millimeters', millimeters, 0);
  assertFinite('dpi', dpi, 0, false);
  return Math.round((millimeters * dpi) / MILLIMETERS_PER_INCH);
}

export function resolvePaperProfileLayout(profile: GeometryInput): PaperProfileLayout {
  const printableWidthMm = profile.widthMm - profile.marginLeftMm - profile.marginRightMm;
  const printableHeightMm = profile.heightMm - profile.marginTopMm - profile.marginBottomMm;
  // A single label's cell is inert: the media is the label and the printable
  // area is only the field design surface. `enabled: false` on the resolved copy
  // states the mode, so a snapshot never has to re-read the switch.
  const singleLabel: PaperProfileLayout = {
    columns: 1,
    cellWidthMm: printableWidthMm,
    cellHeightMm: printableHeightMm,
    columnGapMm: 0,
    rowPitchMm: printableHeightMm + (profile.gapMm ?? 0),
    enabled: false,
  };
  const stored = profile.layout;
  if (!stored) return singleLabel;
  // The persisted switch decides the mode (see isMultiColumnEnabled). OFF keeps
  // the stored JSON untouched but resolves to the single-label surface; a
  // legacy block with no switch is a tiling iff it has more than one column.
  if (!isTilingPaperLayout(stored)) return singleLabel;
  // A legacy partial block (columns/cellWidthMm/cellHeightMm only) is completed
  // with the printable-area defaults instead of producing NaN.
  const cellHeightMm = Number.isFinite(stored.cellHeightMm) ? stored.cellHeightMm : printableHeightMm;
  return {
    columns: stored.columns,
    cellWidthMm: Number.isFinite(stored.cellWidthMm) ? stored.cellWidthMm : printableWidthMm,
    cellHeightMm,
    columnGapMm: Number.isFinite(stored.columnGapMm) ? stored.columnGapMm : 0,
    rowPitchMm: Number.isFinite(stored.rowPitchMm) ? stored.rowPitchMm : cellHeightMm,
    enabled: true,
    ...(stored.sizing ? { sizing: stored.sizing } : {}),
  };
}

/** Resolve and validate media/cell geometry without talking to a printer. */
export function resolvePaperProfileGeometry(profile: GeometryInput): ResolvedPaperProfileGeometry {
  assertFinite('widthMm', profile.widthMm, 0, false);
  assertFinite('heightMm', profile.heightMm, 0, false);
  assertFinite('dpi', profile.dpi, 0, false);
  assertFinite('marginTopMm', profile.marginTopMm, 0);
  assertFinite('marginRightMm', profile.marginRightMm, 0);
  assertFinite('marginBottomMm', profile.marginBottomMm, 0);
  assertFinite('marginLeftMm', profile.marginLeftMm, 0);
  const printableWidthMm = profile.widthMm - profile.marginLeftMm - profile.marginRightMm;
  const printableHeightMm = profile.heightMm - profile.marginTopMm - profile.marginBottomMm;
  assertFinite('printableWidthMm', printableWidthMm, 0, false);
  assertFinite('printableHeightMm', printableHeightMm, 0, false);

  // An inert block (switch OFF, or a legacy single label) cannot fail a print:
  // only an active multi-column profile needs a usable column count.
  if (profile.layout && isMultiColumnEnabled(profile.layout)
    && (!Number.isInteger(profile.layout.columns) || profile.layout.columns < 1)) {
    throw new RangeError('layout.columns must be an integer of at least 1');
  }
  const layout = resolvePaperProfileLayout(profile);
  assertFinite('layout.columns', layout.columns, 1);
  assertFinite('layout.cellWidthMm', layout.cellWidthMm, 0, false);
  assertFinite('layout.cellHeightMm', layout.cellHeightMm, 0, false);
  assertFinite('layout.columnGapMm', layout.columnGapMm, 0);
  assertFinite('layout.rowPitchMm', layout.rowPitchMm, 0, false);
  // The fit rules describe a *tiling*: cells repeated across the sheet. With the
  // switch off (or one column) the normalised layout is the printable area, so
  // there is nothing to fit and the inert stored cell never throws.
  if (layout.enabled) {
    const usedWidthMm = layout.columns * layout.cellWidthMm + (layout.columns - 1) * layout.columnGapMm;
    if (layout.rowPitchMm + FIT_EPSILON_MM < layout.cellHeightMm) {
      throw new RangeError(
        'layout.rowPitchMm must be at least layout.cellHeightMm: '
        + `${formatMillimeters(layout.rowPitchMm)} mm (${millimetersToIntegerDots(layout.rowPitchMm, profile.dpi)} dots) `
        + `is smaller than the ${formatMillimeters(layout.cellHeightMm)} mm `
        + `(${millimetersToIntegerDots(layout.cellHeightMm, profile.dpi)} dots) cell height`,
      );
    }
    if (usedWidthMm > printableWidthMm + FIT_EPSILON_MM) {
      throw new RangeError(
        'layout cells and column gaps must fit the printable width: '
        + `${layout.columns} × ${formatMillimeters(layout.cellWidthMm)} mm cells and gaps need `
        + `${formatMillimeters(usedWidthMm)} mm (${millimetersToIntegerDots(usedWidthMm, profile.dpi)} dots), `
        + `but the printable width is ${formatMillimeters(printableWidthMm)} mm `
        + `(${millimetersToIntegerDots(printableWidthMm, profile.dpi)} dots) — `
        + `${formatMillimeters(usedWidthMm - printableWidthMm)} mm too wide`,
      );
    }
    if (layout.cellHeightMm > printableHeightMm + FIT_EPSILON_MM) {
      throw new RangeError(
        'layout.cellHeightMm must fit the printable height: '
        + `the cell is ${formatMillimeters(layout.cellHeightMm)} mm `
        + `(${millimetersToIntegerDots(layout.cellHeightMm, profile.dpi)} dots) tall, `
        + `but the printable height is ${formatMillimeters(printableHeightMm)} mm `
        + `(${millimetersToIntegerDots(printableHeightMm, profile.dpi)} dots) — `
        + `${formatMillimeters(layout.cellHeightMm - printableHeightMm)} mm too tall`,
      );
    }
  }

  const cells = Array.from({ length: layout.columns }, (_, column) => {
    const xMm = profile.marginLeftMm + column * (layout.cellWidthMm + layout.columnGapMm);
    const yMm = profile.marginTopMm;
    return { column, row: 0, xMm, yMm, xDots: millimetersToIntegerDots(xMm, profile.dpi), yDots: millimetersToIntegerDots(yMm, profile.dpi) };
  });
  return {
    widthMm: profile.widthMm,
    heightMm: profile.heightMm,
    dpi: profile.dpi,
    widthDots: millimetersToIntegerDots(profile.widthMm, profile.dpi),
    heightDots: millimetersToIntegerDots(profile.heightMm, profile.dpi),
    printableWidthMm,
    printableHeightMm,
    outputPolicy: toPaperOutputPolicy(profile.outputPolicy),
    layout: { ...layout },
    cells,
  };
}

/** Derive a row/column origin without accumulating earlier rounded values. */
export function derivePaperCellOrigin(profile: GeometryInput, column: number, row = 0): PaperCellOrigin {
  const geometry = resolvePaperProfileGeometry(profile);
  if (!Number.isInteger(column) || column < 0 || column >= geometry.layout.columns) {
    throw new RangeError(`column must be an integer from 0 to ${geometry.layout.columns - 1}`);
  }
  if (!Number.isInteger(row) || row < 0) throw new RangeError('row must be a non-negative integer');
  const xMm = profile.marginLeftMm + column * (geometry.layout.cellWidthMm + geometry.layout.columnGapMm);
  const yMm = profile.marginTopMm + row * geometry.layout.rowPitchMm;
  return { column, row, xMm, yMm, xDots: millimetersToIntegerDots(xMm, profile.dpi), yDots: millimetersToIntegerDots(yMm, profile.dpi) };
}

/** Serializable, adapter-agnostic job metadata snapshot. */
export function snapshotPaperProfileGeometry(profile: GeometryInput): ResolvedPaperProfileGeometry {
  return resolvePaperProfileGeometry(profile);
}

/**
 * Render one logical item for a repeated-label profile. The physical sheet
 * keeps the full profile geometry; the template renderer receives one cell so
 * its root box and barcode coordinates cannot spill into the neighbouring
 * columns.
 */
/** The orientation a width x height rectangle describes on its own. */
function naturalOrientation(widthMm: number, heightMm: number): Orientation {
  return widthMm > heightMm ? 'landscape' : 'portrait';
}

/**
 * The printed page orientation of one tiling cell.
 *
 * A cell is its own media, so its orientation is a property of the cell, not
 * of the sheet it was cut from. It must also follow the sheet's turn, because
 * the design canvas draws the cell as it appears on the oriented sheet: the
 * same rule as `pageOrientationForCell` in @printerops/shared, which the
 * renderer and the editor use.
 */
function pageOrientationForCell(profile: PaperProfile, cellWidthMm: number, cellHeightMm: number): Orientation {
  const sheetRotated = naturalOrientation(profile.widthMm, profile.heightMm) !== profile.orientation;
  const cellNatural = naturalOrientation(cellWidthMm, cellHeightMm);
  if (!sheetRotated) return cellNatural;
  return cellNatural === 'landscape' ? 'portrait' : 'landscape';
}

export function paperProfileForCell(profile: PaperProfile): PaperProfile {
  const geometry = resolvePaperProfileGeometry(profile);
  // The resolved mode, not the stored column count: a profile switched off keeps
  // its columns but prints the whole printable area.
  if (!geometry.layout.enabled) return profile;
  return {
    ...profile,
    widthMm: geometry.layout.cellWidthMm,
    heightMm: geometry.layout.cellHeightMm,
    // The cell page must be the cell the canvas draws: the stored sheet
    // orientation describes the sheet, and reusing it transposed a portrait
    // cell (47 x 71) into a landscape page (71 x 47) — the printed label came
    // out with every field mapped through the wrong axis and clipped.
    orientation: pageOrientationForCell(profile, geometry.layout.cellWidthMm, geometry.layout.cellHeightMm),
    marginTopMm: 0,
    marginRightMm: 0,
    marginBottomMm: 0,
    marginLeftMm: 0,
    gapMm: 0,
    layout: undefined,
  };
}
