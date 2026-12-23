/**
 * The one layout-fit rule for a paper profile.
 *
 * A layout cell is a **tiling** descriptor: it says how many labels are
 * repeated across the sheet and how much room one of them takes. It is
 * constrained by the printable area **only when there is more than one
 * column**. With `columns <= 1` the profile is a single label — the media is
 * the label, the printable area is only the field design surface, and a stored
 * cell that does not equal the printable area is inert data that every
 * consumer normalises at resolve time. It must never block a save or a print.
 *
 * Every layer that asks "does this layout fit?" (the studio validator, the
 * diagnostics card, the API create/patch validator, the import validator, the
 * shared label model and the render path) calls this module, so the answer,
 * the epsilon and the numbers cannot disagree.
 *
 * Frames: the comparison happens where the cells are placed — the stored
 * (pre-orientation) frame, because that is the frame the domain's cell origins
 * and `paperProfileForCell` use. The numbers are then *reported* in the
 * oriented frame (`getOrientedPaperGeometry`), which is a pure quarter turn of
 * the stored frame, so the axis named in a message is the axis the operator
 * sees on the printed page: a `portrait` profile on a landscape-sized sheet
 * reports "too wide" where the stored frame says "too tall".
 */

import { fieldContentCornersMm } from './field-limits.js';
import { millimetersToSafeRoundedDots } from './physical-units.js';
import { getOrientedPaperGeometry, type PaperOrientation } from './rendering.js';

/**
 * The single epsilon for every layout comparison, in millimetres.
 *
 * It absorbs floating-point noise only: it is far below what the printer can
 * address (at 203 dpi one dot is 0.125 mm) and far below anything an operator
 * can type, so it never turns a real overflow into a pass.
 */
export const LAYOUT_EPSILON_MM = 1e-6;

/** Largest column count the editor, the API and the layout model all accept. */
export const MAX_LAYOUT_COLUMNS = 50;

export type PaperLayoutMode = 'single' | 'tiling';

export type PaperLayoutAxis = 'width' | 'height' | 'both' | 'none';

/** Typed setting key a diagnostic blames and a fix writes. */
export type PaperLayoutSetting =
  | 'widthMm'
  | 'heightMm'
  | 'marginTopMm'
  | 'marginRightMm'
  | 'marginBottomMm'
  | 'marginLeftMm'
  | 'layout'
  | 'layout.columns'
  | 'layout.cellWidthMm'
  | 'layout.cellHeightMm'
  | 'layout.columnGapMm'
  | 'layout.rowPitchMm'
  /** The persisted multi-column switch itself. */
  | 'layout.enabled'
  /** The fields themselves: a fix that focuses one, never one that moves it. */
  | 'fields';

export type PaperLayoutCategory =
  /** The tiling is larger than the printable area but fits the sheet: margins or layout can fix it. */
  | 'layout-overflow'
  /** A field's transformed footprint leaves cell 1, so the printed cell clips it. */
  | 'field-outside-cell'
  /** The tiling is larger than the sheet itself: no margin change can make it fit. */
  | 'physical-limit'
  /** A stored value cannot describe a layout (columns, cell size, gap or pitch). */
  | 'invalid-setting'
  /** The calculation itself produced a non-finite number: report it, do not guess. */
  | 'internal-calculation-error'
  /** Multi-column printing is switched off: the stored tiling is inert, not broken. */
  | 'layout-disabled';

export interface PaperCellLayoutShape {
  columns: number;
  cellWidthMm: number;
  cellHeightMm: number;
  columnGapMm: number;
  rowPitchMm: number;
  /**
   * The persisted multi-column switch. Absent means "legacy": multi-column is
   * on iff `columns > 1` (see `isMultiColumnEnabled`). Stored inside the layout
   * block so the switch and the cell numbers it governs are always saved,
   * imported, exported, duplicated and snapshotted together.
   */
  enabled?: boolean;
  /**
   * How the cell width is derived. `auto` keeps it equal to
   * `(printable − gaps) / columns`; `manual` lets the operator type it.
   * Absent means it is inferred from whether the stored width is the equal
   * width (see the editor's `resolveLayoutSizing`).
   */
  sizing?: 'auto' | 'manual';
}

/**
 * MULTI-COLUMN REPRESENTATION — the one rule every layer reads.
 *
 * The setting is the optional boolean `layout.enabled`, stored inside the
 * layout block so it travels with the numbers it governs.
 *
 * Migration for profiles written before the switch existed:
 *  - `enabled` absent  → multi-column is ON iff `columns > 1`. That is what
 *    keeps a legacy 2-up/3-up profile printing exactly as it always did, while
 *    a single-label profile stays single even though it stores an inert cell.
 *  - `enabled: false` → OFF. The single-label workflow prints one label across
 *    the sheet; cells, gaps and row pitch are preserved untouched for a later
 *    reactivation and are not validated while the switch is off.
 *  - `enabled: true`  → ON. The column/row controls stay visible even while
 *    `columns` is 1, so the operator can add columns.
 *
 * Mode: a tiling really tiles only when the switch is ON *and* there is more
 * than one column; `resolvePaperLayoutMode` is the single place that decides.
 */
export function isMultiColumnEnabled(
  layout: Partial<Pick<PaperCellLayoutShape, 'enabled' | 'columns'>> | null | undefined,
): boolean {
  if (typeof layout?.enabled === 'boolean') return layout.enabled;
  return finiteOr(layout?.columns, 1) > 1;
}

/** `tiling` only when the switch is ON and there is more than one column. */
export function resolvePaperLayoutMode(
  layout: Partial<Pick<PaperCellLayoutShape, 'enabled' | 'columns'>> | null | undefined,
): PaperLayoutMode {
  return isMultiColumnEnabled(layout) && finiteOr(layout?.columns, 1) > 1 ? 'tiling' : 'single';
}

/**
 * One field's physical box, as the layout diagnostic sees it.
 *
 * Coordinates are the profile's stored printable millimetres - the same frame
 * cell 1 starts at - so a field inside cell 1 has `0 <= xMm < cellWidthMm` and
 * `0 <= yMm < cellHeightMm`. The caller (the editor, the API validator) owns
 * measuring the box; this module only compares it against the cell.
 */
export interface PaperLayoutFieldBox {
  id: string;
  /** Operator-facing name, so the diagnostic can name the field it reports. */
  name: string;
  /** Anchor on the box's top edge, in stored printable millimetres. */
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  align?: 'left' | 'center' | 'right';
  /** The field's own quarter turn about its anchor, in degrees. */
  rotationDeg?: number;
}

export type PaperFieldOverflowSide = 'left' | 'right' | 'top' | 'bottom';

/** How far one field's transformed footprint leaves cell 1, per side. */
export interface PaperFieldCellOverflow {
  fieldId: string;
  fieldName: string;
  /** Sides the footprint leaves cell 1 on, in left/right/top/bottom order. */
  sides: PaperFieldOverflowSide[];
  leftMm: number;
  leftDots: number;
  rightMm: number;
  rightDots: number;
  topMm: number;
  topDots: number;
  bottomMm: number;
  bottomDots: number;
  /** Worst per-side overflow, the number the card and the canvas name. */
  maxMm: number;
  maxDots: number;
  /** Footprint bounds in the stored printable frame, for the canvas overlay. */
  bounds: { minXMm: number; minYMm: number; maxXMm: number; maxYMm: number };
}

export interface PaperLayoutDiagnosticInput {
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  orientation: PaperOrientation;
  dpi: number;
  /** Die-cut gap between labels; part of the default row pitch only. */
  gapMm?: number | undefined;
  /**
   * The profile's field boxes, in stored printable millimetres. When the
   * tiling is active, any field whose transformed footprint leaves cell 1 is
   * reported: the printed cell clips it, and nothing on the canvas said so.
   * Omitted means "no field geometry to check" (a save validator that only
   * needs the layout rule).
   */
  fields?: readonly PaperLayoutFieldBox[] | undefined;
  /**
   * The stored tiling descriptor. Omitted means "no layout": a single label,
   * which this module never reports. A partially filled legacy block is
   * accepted and completed with the printable-area defaults.
   */
  layout?: Partial<PaperCellLayoutShape> | null | undefined;
}

export interface PaperLayoutSize {
  widthMm: number;
  heightMm: number;
  widthDots: number;
  heightDots: number;
}

export interface PaperLayoutMargins {
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
  topDots: number;
  rightDots: number;
  bottomDots: number;
  leftDots: number;
}

/** What the layout reserves, in the stored frame and along the printed axes. */
export interface PaperLayoutRequired {
  columns: number;
  cellWidthMm: number;
  cellWidthDots: number;
  cellHeightMm: number;
  cellHeightDots: number;
  columnGapMm: number;
  columnGapDots: number;
  usedWidthMm: number;
  usedWidthDots: number;
  /** The size the cells take along the printed page width (oriented frame). */
  widthMm: number;
  widthDots: number;
  /** The size the cells take along the printed page height (oriented frame). */
  heightMm: number;
  heightDots: number;
}

/** Overflow past the printable area, per axis and per side that can overflow. */
export interface PaperLayoutOverflow {
  widthMm: number;
  widthDots: number;
  heightMm: number;
  heightDots: number;
  /** Width overflow always leaves the sheet on the right. */
  rightMm: number;
  rightDots: number;
  /** Height overflow always leaves the sheet at the bottom. */
  bottomMm: number;
  bottomDots: number;
}

export type PaperLayoutFixAction =
  | 'set-cell-width'
  | 'set-cell-height'
  | 'set-columns'
  | 'set-column-gap'
  | 'set-row-pitch'
  | 'set-margins'
  | 'reset-cell'
  | 'enable-multi-column'
  | 'remove-layout'
  /** Select the field so the operator can move it; never moves it for them. */
  | 'focus-field';

/**
 * An offered fix with an explicit action: the label a button shows, the
 * setting(s) it writes and the value(s) it writes. Applying one is a normal
 * editor patch, so it is undoable and never happens by itself.
 */
export interface PaperLayoutFix {
  action: PaperLayoutFixAction;
  /** Primary setting the fix writes (the field the UI focuses on offer). */
  setting: PaperLayoutSetting;
  /** Every setting the fix writes, for multi-field fixes such as both vertical margins. */
  settings?: PaperLayoutSetting[];
  valueMm?: number;
  valueDots?: number;
  /** Second value for `reset-cell` (cell width × cell height). */
  value2Mm?: number;
  value2Dots?: number;
  /** Column count for `set-columns` / `enable multi-column`. */
  columns?: number;
  /** The field a `focus-field` fix navigates to (never moves). */
  fieldId?: string;
  labelKey: string;
  params: Record<string, string | number>;
}

export interface PaperLayoutDiagnostic {
  severity: 'error' | 'info';
  category: PaperLayoutCategory;
  mode: PaperLayoutMode;
  axis: PaperLayoutAxis;
  /** Media as printed, in the oriented frame. */
  sheet: PaperLayoutSize;
  /** Media minus margins, in the oriented frame. */
  printable: PaperLayoutSize;
  /** Margins after orientation. */
  margins: PaperLayoutMargins;
  /** What the layout asks for. */
  required: PaperLayoutRequired;
  overflow: PaperLayoutOverflow;
  /**
   * Active tiling only: every field whose transformed footprint leaves cell 1.
   * Empty when every field fits the cell (or when no field geometry was given).
   */
  fieldOverflows: PaperFieldCellOverflow[];
  /** Widest single cell the stored printable area allows, in the stored cell frame. */
  maxCellWidthMm: number;
  maxCellWidthDots: number;
  /**
   * Largest cell the equal-width tiling equation allows, in the stored cell
   * frame: `(printable − gaps) / columns`. This is the number the
   * `set-cell-width` fix writes, so the diagnostics card quotes it and the two
   * cannot disagree. For a single label it equals the printable width.
   */
  largestCellWidthMm: number;
  largestCellWidthDots: number;
  maxCellHeightMm: number;
  maxCellHeightDots: number;
  /** The setting a fix should focus first. */
  responsibleSetting: PaperLayoutSetting;
  /** The arithmetic, with both units: `75.00 mm (599 dots) > 75.00 − 1.00 − 1.00 = 73.00 mm (583 dots)`. */
  calculation: string;
  /** English sentence with every number in it, for logs, API errors and tooltips. */
  message: string;
  /** Translation key the UI renders, plus its parameters. */
  messageKey: string;
  messageParams: Record<string, string | number>;
  fixes: PaperLayoutFix[];
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Rounded to micrometres so floating-point noise never reaches a message. */
function clean(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function mmText(value: number): string {
  return clean(value).toFixed(2);
}

function dotsOf(millimeters: number, dpi: number): number {
  return millimetersToSafeRoundedDots(millimeters, dpi);
}

function marginOf(value: unknown): number {
  return Math.max(0, finiteOr(value, 0));
}

function sizeOf(widthMm: number, heightMm: number, dpi: number): PaperLayoutSize {
  return {
    widthMm: clean(widthMm),
    heightMm: clean(heightMm),
    widthDots: dotsOf(widthMm, dpi),
    heightDots: dotsOf(heightMm, dpi),
  };
}

/** The oriented printable dimensions of a profile, as the stored-frame pair. */
export interface PaperLayoutFrame {
  rotated: boolean;
  storedMediaWidthMm: number;
  storedMediaHeightMm: number;
  storedPrintableWidthMm: number;
  storedPrintableHeightMm: number;
  oriented: ReturnType<typeof getOrientedPaperGeometry>;
}

function frameOf(input: PaperLayoutDiagnosticInput): PaperLayoutFrame {
  const oriented = getOrientedPaperGeometry({
    widthMm: finiteOr(input.widthMm, 0),
    heightMm: finiteOr(input.heightMm, 0),
    marginTopMm: finiteOr(input.marginTopMm, 0),
    marginRightMm: finiteOr(input.marginRightMm, 0),
    marginBottomMm: finiteOr(input.marginBottomMm, 0),
    marginLeftMm: finiteOr(input.marginLeftMm, 0),
    orientation: input.orientation,
  });
  return {
    rotated: oriented.rotated,
    storedMediaWidthMm: Math.max(0, finiteOr(input.widthMm, 0)),
    storedMediaHeightMm: Math.max(0, finiteOr(input.heightMm, 0)),
    storedPrintableWidthMm: oriented.sourcePrintableWidthMm,
    storedPrintableHeightMm: oriented.sourcePrintableHeightMm,
    oriented,
  };
}

function normaliseColumns(value: unknown): number {
  const numeric = finiteOr(value, 1);
  return Math.max(1, Math.min(MAX_LAYOUT_COLUMNS, Math.round(numeric)));
}

/**
 * The layout as every consumer should use it.
 *
 * A single label normalises its cell to the printable area (exactly what the
 * domain already synthesised when the block was absent), so a stale stored
 * cell can never leak into geometry, rendering or validation. A tiling keeps
 * the operator's numbers; a legacy partial block is completed with the
 * printable-area defaults instead of producing `NaN`.
 */
export function normalisePaperCellLayout(input: PaperLayoutDiagnosticInput): PaperCellLayoutShape {
  const frame = frameOf(input);
  const raw = input.layout ?? {};
  const columns = normaliseColumns(raw.columns);
  const printableWidthMm = Math.max(0, frame.storedPrintableWidthMm);
  const printableHeightMm = Math.max(0, frame.storedPrintableHeightMm);
  const gapMm = Math.max(0, finiteOr(input.gapMm, 0));
  // OFF (or a one-column block) is the single-label workflow: the stored cell,
  // gap and pitch are inert and normalise to the printable area. ON keeps the
  // operator's numbers; a legacy partial block is completed with defaults.
  if (!isMultiColumnEnabled(raw) || columns <= 1) {
    return {
      columns: 1,
      cellWidthMm: printableWidthMm,
      cellHeightMm: printableHeightMm,
      columnGapMm: 0,
      rowPitchMm: printableHeightMm + gapMm,
    };
  }
  const cellWidthMm = finiteOr(raw.cellWidthMm, printableWidthMm);
  const cellHeightMm = finiteOr(raw.cellHeightMm, printableHeightMm);
  return {
    columns,
    cellWidthMm,
    cellHeightMm,
    columnGapMm: Math.max(0, finiteOr(raw.columnGapMm, 0)),
    rowPitchMm: finiteOr(raw.rowPitchMm, Math.max(0, cellHeightMm)),
  };
}

/**
 * True when the stored layout is an active tiling: multi-column ON and
 * `columns > 1`. A legacy block with no switch keeps its old answer
 * (`columns > 1`); a block explicitly switched off is a single label.
 */
export function isTilingLayout(value: unknown): value is PaperCellLayoutShape {
  const layout = value as Partial<PaperCellLayoutShape> | null | undefined;
  if (layout === null || layout === undefined) return false;
  return resolvePaperLayoutMode(layout) === 'tiling';
}

interface DiagnosticParts {
  severity: 'error' | 'info';
  category: PaperLayoutCategory;
  mode: PaperLayoutMode;
  axis: PaperLayoutAxis;
  frame: PaperLayoutFrame;
  dpi: number;
  responsibleSetting: PaperLayoutSetting;
  calculation: string;
  message: string;
  messageKey: string;
  messageParams: Record<string, string | number>;
  fixes: PaperLayoutFix[];
  /** Field-overflow rows for a tiling diagnostic; omitted means none. */
  fieldOverflows?: PaperFieldCellOverflow[] | undefined;
  /** Equal-width largest cell override for a tiling; omitted means the printable width. */
  largestCell?: { widthMm: number } | undefined;
  required: {
    columns: number;
    cellWidthMm: number;
    cellHeightMm: number;
    columnGapMm: number;
    usedWidthMm: number;
    widthMm: number;
    heightMm: number;
  };
}

function buildDiagnostic(parts: DiagnosticParts): PaperLayoutDiagnostic {
  const { frame, dpi, required } = parts;
  const printable = frame.oriented;
  const overflowWidthMm = Math.max(0, clean(required.widthMm - printable.printableWidthMm));
  const overflowHeightMm = Math.max(0, clean(required.heightMm - printable.printableHeightMm));
  const maxCellWidthMm = Math.max(0, frame.storedPrintableWidthMm);
  const maxCellHeightMm = Math.max(0, frame.storedPrintableHeightMm);
  const largestCellWidthMm = Math.max(0, parts.largestCell?.widthMm ?? frame.storedPrintableWidthMm);
  return {
    severity: parts.severity,
    category: parts.category,
    mode: parts.mode,
    axis: parts.axis,
    sheet: sizeOf(printable.widthMm, printable.heightMm, dpi),
    printable: sizeOf(printable.printableWidthMm, printable.printableHeightMm, dpi),
    margins: {
      topMm: clean(printable.marginTopMm),
      rightMm: clean(printable.marginRightMm),
      bottomMm: clean(printable.marginBottomMm),
      leftMm: clean(printable.marginLeftMm),
      topDots: dotsOf(printable.marginTopMm, dpi),
      rightDots: dotsOf(printable.marginRightMm, dpi),
      bottomDots: dotsOf(printable.marginBottomMm, dpi),
      leftDots: dotsOf(printable.marginLeftMm, dpi),
    },
    required: {
      columns: required.columns,
      cellWidthMm: clean(required.cellWidthMm),
      cellWidthDots: dotsOf(required.cellWidthMm, dpi),
      cellHeightMm: clean(required.cellHeightMm),
      cellHeightDots: dotsOf(required.cellHeightMm, dpi),
      columnGapMm: clean(required.columnGapMm),
      columnGapDots: dotsOf(required.columnGapMm, dpi),
      usedWidthMm: clean(required.usedWidthMm),
      usedWidthDots: dotsOf(required.usedWidthMm, dpi),
      widthMm: clean(required.widthMm),
      widthDots: dotsOf(required.widthMm, dpi),
      heightMm: clean(required.heightMm),
      heightDots: dotsOf(required.heightMm, dpi),
    },
    overflow: {
      widthMm: overflowWidthMm,
      widthDots: dotsOf(overflowWidthMm, dpi),
      heightMm: overflowHeightMm,
      heightDots: dotsOf(overflowHeightMm, dpi),
      rightMm: overflowWidthMm,
      rightDots: dotsOf(overflowWidthMm, dpi),
      bottomMm: overflowHeightMm,
      bottomDots: dotsOf(overflowHeightMm, dpi),
    },
    fieldOverflows: parts.fieldOverflows ?? [],
    maxCellWidthMm: clean(maxCellWidthMm),
    maxCellWidthDots: dotsOf(maxCellWidthMm, dpi),
    largestCellWidthMm: clean(largestCellWidthMm),
    largestCellWidthDots: dotsOf(largestCellWidthMm, dpi),
    maxCellHeightMm: clean(maxCellHeightMm),
    maxCellHeightDots: dotsOf(maxCellHeightMm, dpi),
    responsibleSetting: parts.responsibleSetting,
    calculation: parts.calculation,
    message: parts.message,
    messageKey: parts.messageKey,
    messageParams: parts.messageParams,
    fixes: parts.fixes,
  };
}

/**
 * How far each field's transformed footprint leaves cell 1 of the tiling.
 *
 * The canvas draws every field once on the sheet, so with a tiling active a
 * field beyond cell 1's edge is visible inside cell 2 while the printed cell
 * clips it. The comparison is made where the cells start - the stored
 * printable frame - and uses the same corner maths as the renderer's field
 * transform (`fieldContentCornersMm`), so a turned field reports its turned
 * footprint, never its upright box.
 */
function fieldCellOverflows(
  fields: readonly PaperLayoutFieldBox[] | undefined,
  cellWidthMm: number,
  cellHeightMm: number,
  dpi: number,
): PaperFieldCellOverflow[] {
  if (!fields || fields.length === 0) return [];
  if (!(cellWidthMm > 0) || !(cellHeightMm > 0)) return [];
  const overflows: PaperFieldCellOverflow[] = [];
  for (const field of fields) {
    const xMm = finiteOr(field.xMm, 0);
    const yMm = finiteOr(field.yMm, 0);
    const corners = fieldContentCornersMm(
      {
        xMm,
        yMm,
        widthMm: Math.max(0, finiteOr(field.widthMm, 0)),
        heightMm: Math.max(0, finiteOr(field.heightMm, 0)),
        align: field.align === 'center' || field.align === 'right' ? field.align : 'left',
        ...(field.rotationDeg !== undefined ? { rotationDeg: field.rotationDeg } : {}),
      },
      xMm,
      yMm,
    );
    const minXMm = Math.min(...corners.map((corner) => corner.xMm));
    const minYMm = Math.min(...corners.map((corner) => corner.yMm));
    const maxXMm = Math.max(...corners.map((corner) => corner.xMm));
    const maxYMm = Math.max(...corners.map((corner) => corner.yMm));
    const leftMm = Math.max(0, -minXMm);
    const rightMm = Math.max(0, maxXMm - cellWidthMm);
    const topMm = Math.max(0, -minYMm);
    const bottomMm = Math.max(0, maxYMm - cellHeightMm);
    if (leftMm <= LAYOUT_EPSILON_MM && rightMm <= LAYOUT_EPSILON_MM
      && topMm <= LAYOUT_EPSILON_MM && bottomMm <= LAYOUT_EPSILON_MM) continue;
    const sides: PaperFieldOverflowSide[] = [];
    if (leftMm > LAYOUT_EPSILON_MM) sides.push('left');
    if (rightMm > LAYOUT_EPSILON_MM) sides.push('right');
    if (topMm > LAYOUT_EPSILON_MM) sides.push('top');
    if (bottomMm > LAYOUT_EPSILON_MM) sides.push('bottom');
    const maxMm = Math.max(leftMm, rightMm, topMm, bottomMm);
    overflows.push({
      fieldId: field.id,
      fieldName: field.name,
      sides,
      leftMm: clean(leftMm),
      leftDots: dotsOf(leftMm, dpi),
      rightMm: clean(rightMm),
      rightDots: dotsOf(rightMm, dpi),
      topMm: clean(topMm),
      topDots: dotsOf(topMm, dpi),
      bottomMm: clean(bottomMm),
      bottomDots: dotsOf(bottomMm, dpi),
      maxMm: clean(maxMm),
      maxDots: dotsOf(maxMm, dpi),
      bounds: { minXMm: clean(minXMm), minYMm: clean(minYMm), maxXMm: clean(maxXMm), maxYMm: clean(maxYMm) },
    });
  }
  return overflows;
}

/**
 * The diagnostic for "the tiling fits, but these fields do not fit the cell".
 *
 * It is a genuine print defect (the page is clipped to one cell), so it is an
 * error; the offered fixes only navigate to the field - nothing may move a
 * field on its own.
 */
function fieldOutsideCellDiagnostic(input: {
  frame: PaperLayoutFrame;
  dpi: number;
  columns: number;
  cellWidthMm: number;
  cellHeightMm: number;
  columnGapMm: number;
  usedWidthMm: number;
  largestCellWidthMm: number;
  fieldOverflows: PaperFieldCellOverflow[];
}): PaperLayoutDiagnostic {
  const { frame, dpi, fieldOverflows } = input;
  const worst = fieldOverflows.reduce((a, b) => (b.maxMm > a.maxMm ? b : a));
  const sideSet = new Set<PaperFieldOverflowSide>();
  for (const overflow of fieldOverflows) for (const side of overflow.sides) sideSet.add(side);
  const horizontal = sideSet.has('left') || sideSet.has('right');
  const vertical = sideSet.has('top') || sideSet.has('bottom');
  const axis: PaperLayoutAxis = horizontal ? (vertical ? 'both' : 'width') : 'height';
  const names = fieldOverflows.map((overflow) => overflow.fieldName).join(', ');
  return buildDiagnostic({
    severity: 'error',
    category: 'field-outside-cell',
    mode: 'tiling',
    axis,
    frame,
    dpi,
    responsibleSetting: 'fields',
    calculation: `cell ${mmText(input.cellWidthMm)} × ${mmText(input.cellHeightMm)} mm · `
      + `${fieldOverflows.length} outside · worst ${mmText(worst.maxMm)} mm (${dotsOf(worst.maxMm, dpi)} dots) `
      + `${worst.sides.join(' + ')}`,
    message: (fieldOverflows.length === 1
      ? '1 field is outside cell 1'
      : `${fieldOverflows.length} fields are outside cell 1`)
      + ` of the ${input.columns}-column tiling (${mmText(input.cellWidthMm)} × ${mmText(input.cellHeightMm)} mm): `
      + `${names}. The printed cell clips them; select a field to move it back into the cell.`,
    messageKey: 'layout.diagnostic.fieldOutsideCell',
    messageParams: {
      count: fieldOverflows.length,
      fields: names,
      columns: input.columns,
      cellWidthMm: mmText(input.cellWidthMm),
      cellHeightMm: mmText(input.cellHeightMm),
      fieldName: worst.fieldName,
      maxMm: mmText(worst.maxMm),
      maxDots: dotsOf(worst.maxMm, dpi),
      maxSide: worst.sides.join(', '),
    },
    fixes: fieldOverflows.map((overflow) => ({
      action: 'focus-field' as const,
      setting: 'fields' as const,
      fieldId: overflow.fieldId,
      labelKey: 'layout.diagnostic.fix.focusField',
      params: { field: overflow.fieldName },
    })),
    fieldOverflows,
    largestCell: { widthMm: input.largestCellWidthMm },
    required: {
      columns: input.columns,
      cellWidthMm: input.cellWidthMm,
      cellHeightMm: input.cellHeightMm,
      columnGapMm: input.columnGapMm,
      usedWidthMm: input.usedWidthMm,
      widthMm: frame.rotated ? input.cellHeightMm : input.usedWidthMm,
      heightMm: frame.rotated ? input.usedWidthMm : input.cellHeightMm,
    },
  });
}

/** `75.00 mm (599 dots) > 75.00 − 1.00 − 1.00 = 73.00 mm (583 dots)` */
export function formatLayoutCalculation(
  valueMm: number,
  baseMm: number,
  firstMarginMm: number,
  secondMarginMm: number,
  limitMm: number,
  dpi: number,
): string {
  return `${mmText(valueMm)} mm (${dotsOf(valueMm, dpi)} dots) > `
    + `${mmText(baseMm)} − ${mmText(firstMarginMm)} − ${mmText(secondMarginMm)} = `
    + `${mmText(limitMm)} mm (${dotsOf(limitMm, dpi)} dots)`;
}

function invalidDiagnostic(
  frame: PaperLayoutFrame,
  dpi: number,
  layout: Partial<PaperCellLayoutShape>,
  mode: PaperLayoutMode,
  setting: PaperLayoutSetting,
  messageKey: string,
  message: string,
  messageParams: Record<string, string | number>,
): PaperLayoutDiagnostic {
  const cellWidthMm = finiteOr(layout.cellWidthMm, frame.storedPrintableWidthMm);
  const cellHeightMm = finiteOr(layout.cellHeightMm, frame.storedPrintableHeightMm);
  const columnGapMm = finiteOr(layout.columnGapMm, 0);
  const columns = normaliseColumns(layout.columns);
  const usedWidthMm = columns * cellWidthMm + Math.max(0, columns - 1) * columnGapMm;
  const rotated = frame.rotated;
  return buildDiagnostic({
    severity: 'error',
    category: 'invalid-setting',
    mode,
    axis: 'none',
    frame,
    dpi,
    responsibleSetting: setting,
    calculation: '',
    message,
    messageKey,
    messageParams,
    fixes: [
      {
        action: 'remove-layout',
        setting: 'layout',
        labelKey: 'layout.diagnostic.fix.removeLayout',
        params: {},
      },
    ],
    required: {
      columns,
      cellWidthMm,
      cellHeightMm,
      columnGapMm,
      usedWidthMm,
      widthMm: rotated ? cellHeightMm : usedWidthMm,
      heightMm: rotated ? usedWidthMm : cellHeightMm,
    },
  });
}

/**
 * Diagnose a stored layout, or `null` when there is nothing to report.
 *
 * Returns `null` for:
 *  - a profile with no layout block (a single label, the normal case);
 *  - a single label whose stored cell already equals the printable area;
 *  - a tiling that fits the printable area, with enough row pitch.
 *
 * Never throws. A single label reports `severity: 'info'` at most: it is
 * valid by definition, and the card exists to explain why the stored cell is
 * ignored, not to block anything.
 */
export function resolvePaperLayoutDiagnostic(
  input: PaperLayoutDiagnosticInput,
): PaperLayoutDiagnostic | null {
  const layout = input.layout;
  if (!layout) return null;
  const frame = frameOf(input);
  const dpi = finiteOr(input.dpi, 0);
  const columnsRaw = layout.columns;
  const columnsInvalid = typeof columnsRaw !== 'number' || !Number.isFinite(columnsRaw)
    || !Number.isInteger(columnsRaw) || columnsRaw < 1 || columnsRaw > MAX_LAYOUT_COLUMNS;
  // The mode comes from the persisted switch, not from `columns` alone: a
  // profile switched off with 3 stored columns is a single label.
  const mode: PaperLayoutMode = columnsInvalid ? 'single' : resolvePaperLayoutMode(layout);

  if (columnsInvalid) {
    return invalidDiagnostic(
      frame, dpi, layout, mode, 'layout.columns',
      'layout.diagnostic.invalid.columns',
      `layout.columns must be a whole number from 1 to ${MAX_LAYOUT_COLUMNS}; `
        + `the stored value ${String(columnsRaw)} cannot describe a layout.`,
      { value: String(columnsRaw ?? ''), max: MAX_LAYOUT_COLUMNS },
    );
  }
  const columns = columnsRaw as number;
  const multiColumnEnabled = isMultiColumnEnabled(layout);
  /** OFF with stored columns: the tiling is preserved, not used. */
  const disabledTiling = !multiColumnEnabled && columns > 1;

  if (mode === 'single') {
    const normalised = normalisePaperCellLayout({ ...input, layout });
    const storedWidth = finiteOr(layout.cellWidthMm, frame.storedPrintableWidthMm);
    const storedHeight = finiteOr(layout.cellHeightMm, frame.storedPrintableHeightMm);
    const storedGap = finiteOr(layout.columnGapMm, 0);
    const storedPitch = finiteOr(layout.rowPitchMm, storedHeight);
    const sameCell = Math.abs(storedWidth - normalised.cellWidthMm) <= LAYOUT_EPSILON_MM
      && Math.abs(storedHeight - normalised.cellHeightMm) <= LAYOUT_EPSILON_MM
      && Math.abs(storedGap) <= LAYOUT_EPSILON_MM
      && Math.abs(storedPitch - normalised.rowPitchMm) <= LAYOUT_EPSILON_MM;
    if (sameCell) return null;
    const rotated = frame.rotated;
    const requiredWidthMm = rotated ? storedHeight : storedWidth;
    const requiredHeightMm = rotated ? storedWidth : storedHeight;
    const fixes: PaperLayoutFix[] = [];
    if (layout.enabled !== false && (storedWidth !== normalised.cellWidthMm
      || storedHeight !== normalised.cellHeightMm || storedGap !== 0
      || storedPitch !== normalised.rowPitchMm)) {
      fixes.push({
        action: 'reset-cell',
        setting: 'layout.cellWidthMm',
        settings: ['layout.cellWidthMm', 'layout.cellHeightMm', 'layout.columnGapMm', 'layout.rowPitchMm'],
        valueMm: normalised.cellWidthMm,
        valueDots: dotsOf(normalised.cellWidthMm, dpi),
        value2Mm: normalised.cellHeightMm,
        value2Dots: dotsOf(normalised.cellHeightMm, dpi),
        labelKey: 'layout.diagnostic.fix.resetCell',
        params: {
          widthMm: mmText(normalised.cellWidthMm),
          heightMm: mmText(normalised.cellHeightMm),
        },
      });
    }
    // A single label is valid. If the stored cell could repeat across the sheet
    // without overflow, "use N columns" is the honest fix for an operator who
    // wanted tiling — offer it, never apply it.
    const perColumn = storedWidth + storedGap;
    const possibleColumns = perColumn > 0
      ? Math.floor((frame.storedPrintableWidthMm + storedGap + LAYOUT_EPSILON_MM) / perColumn)
      : 1;
    if (disabledTiling) {
      // The numbers are already there: the honest fix is to switch the setting
      // back on (the reducer writes `enabled: true`), never to delete them.
      fixes.unshift({
        action: 'enable-multi-column',
        setting: 'layout.enabled',
        columns,
        labelKey: 'layout.diagnostic.fix.turnOnMultiColumn',
        params: { count: columns },
      });
    } else if (possibleColumns >= 2) {
      fixes.push({
        action: 'enable-multi-column',
        setting: 'layout.enabled',
        columns: possibleColumns,
        labelKey: 'layout.diagnostic.fix.enableMultiColumn',
        params: { count: possibleColumns },
      });
    }
    fixes.push({
      action: 'remove-layout',
      setting: 'layout',
      labelKey: 'layout.diagnostic.fix.removeLayout',
      params: {},
    });
    return buildDiagnostic({
      severity: 'info',
      category: disabledTiling ? 'layout-disabled' : 'layout-overflow',
      mode: 'single',
      axis: requiredWidthMm > frame.oriented.printableWidthMm + LAYOUT_EPSILON_MM
        ? 'width'
        : requiredHeightMm > frame.oriented.printableHeightMm + LAYOUT_EPSILON_MM ? 'height' : 'none',
      frame,
      dpi,
      responsibleSetting: disabledTiling ? 'layout.enabled' : 'layout.cellHeightMm',
      calculation: `${mmText(storedHeight)} mm (${dotsOf(storedHeight, dpi)} dots) vs printable `
        + `${mmText(frame.storedPrintableHeightMm)} mm (${dotsOf(frame.storedPrintableHeightMm, dpi)} dots)`,
      message: disabledTiling
        ? `Multi-column printing is switched off, so this profile prints one label across the whole `
          + `${mmText(frame.oriented.printableWidthMm)} × ${mmText(frame.oriented.printableHeightMm)} mm sheet. `
          + `The stored ${columns}-column tiling (${mmText(storedWidth)} × ${mmText(storedHeight)} mm cells, `
          + `${mmText(storedGap)} mm gaps) is kept for a later reactivation and is not validated while the switch is off.`
        : `This is a single label: the sheet is the label and the design surface is the `
          + `${mmText(frame.oriented.printableWidthMm)} × ${mmText(frame.oriented.printableHeightMm)} mm printable area. `
          + `The stored cell (${mmText(storedWidth)} × ${mmText(storedHeight)} mm) is not used, `
          + `so it cannot block saving or printing.`,
      messageKey: disabledTiling
        ? 'layout.diagnostic.multiColumnDisabled'
        : 'layout.diagnostic.singleLabelInert',
      messageParams: {
        columns,
        cellWidthMm: mmText(storedWidth),
        cellHeightMm: mmText(storedHeight),
        columnGapMm: mmText(storedGap),
        printableWidthMm: mmText(frame.oriented.printableWidthMm),
        printableHeightMm: mmText(frame.oriented.printableHeightMm),
      },
      fixes,
      required: {
        columns: 1,
        cellWidthMm: storedWidth,
        cellHeightMm: storedHeight,
        columnGapMm: storedGap,
        usedWidthMm: storedWidth,
        widthMm: requiredWidthMm,
        heightMm: requiredHeightMm,
      },
    });
  }

  // ---- tiling -----------------------------------------------------------
  const invalidFields: Array<[PaperLayoutSetting, string]> = [];
  const cellWidthRaw = layout.cellWidthMm;
  const cellHeightRaw = layout.cellHeightMm;
  const gapRaw = layout.columnGapMm;
  const pitchRaw = layout.rowPitchMm;
  if (cellWidthRaw !== undefined && (!Number.isFinite(cellWidthRaw) || cellWidthRaw <= 0)) {
    invalidFields.push(['layout.cellWidthMm', 'cellWidthMm']);
  }
  if (cellHeightRaw !== undefined && (!Number.isFinite(cellHeightRaw) || cellHeightRaw <= 0)) {
    invalidFields.push(['layout.cellHeightMm', 'cellHeightMm']);
  }
  if (gapRaw !== undefined && (!Number.isFinite(gapRaw) || gapRaw < 0)) {
    invalidFields.push(['layout.columnGapMm', 'columnGapMm']);
  }
  if (pitchRaw !== undefined && (!Number.isFinite(pitchRaw) || pitchRaw <= 0)) {
    invalidFields.push(['layout.rowPitchMm', 'rowPitchMm']);
  }
  if (invalidFields.length > 0) {
    const [setting, name] = invalidFields[0]!;
    return invalidDiagnostic(
      frame, dpi, layout, 'tiling', setting,
      'layout.diagnostic.invalid.cell',
      `layout.${name} must be a positive number, but the stored layout has `
        + `${String((layout as Record<string, unknown>)[name])}.`,
      { field: name, value: String((layout as Record<string, unknown>)[name] ?? '') },
    );
  }

  const cellWidthMm = finiteOr(cellWidthRaw, frame.storedPrintableWidthMm);
  const cellHeightMm = finiteOr(cellHeightRaw, frame.storedPrintableHeightMm);
  const columnGapMm = Math.max(0, finiteOr(gapRaw, 0));
  const rowPitchMm = finiteOr(pitchRaw, cellHeightMm);
  const usedWidthMm = columns * cellWidthMm + Math.max(0, columns - 1) * columnGapMm;
  // "Largest cell" and the "reduce cell width" fix must be the same equation:
  // equal-width tiling, (printable − gaps) / columns. Quoting the printable area
  // there contradicted a fix that named a per-column width.
  const largestCellWidthMm = Math.max(
    0,
    Math.floor(((frame.storedPrintableWidthMm - Math.max(0, columns - 1) * columnGapMm) / columns) * 1e6) / 1e6,
  );
  const fieldOverflows = fieldCellOverflows(input.fields, cellWidthMm, cellHeightMm, dpi);
  const computed = [cellWidthMm, cellHeightMm, columnGapMm, rowPitchMm, usedWidthMm];
  if (!computed.every(Number.isFinite)) {
    return buildDiagnostic({
      severity: 'error',
      category: 'internal-calculation-error',
      mode: 'tiling',
      axis: 'none',
      frame,
      dpi,
      responsibleSetting: 'layout',
      calculation: '',
      message: 'The layout fit could not be calculated because a stored value is not a number. '
        + 'Nothing has been guessed or changed.',
      messageKey: 'layout.diagnostic.internal',
      messageParams: {},
      fixes: [{
        action: 'remove-layout', setting: 'layout', labelKey: 'layout.diagnostic.fix.removeLayout', params: {},
      }],
      fieldOverflows,
      largestCell: { widthMm: largestCellWidthMm },
      required: {
        columns,
        cellWidthMm,
        cellHeightMm,
        columnGapMm,
        usedWidthMm,
        widthMm: frame.rotated ? cellHeightMm : usedWidthMm,
        heightMm: frame.rotated ? usedWidthMm : cellHeightMm,
      },
    });
  }

  const widthOverflowMm = usedWidthMm - frame.storedPrintableWidthMm;
  const heightOverflowMm = cellHeightMm - frame.storedPrintableHeightMm;
  const pitchGapMm = cellHeightMm - rowPitchMm;
  const rotated = frame.rotated;

  // The row-pitch rule only matters for tiling: rows are placed `rowPitch`
  // apart, so a pitch shorter than the cell makes consecutive rows overlap.
  if (pitchRaw !== undefined && rowPitchMm + LAYOUT_EPSILON_MM < cellHeightMm) {
    return buildDiagnostic({
      severity: 'error',
      category: 'invalid-setting',
      mode: 'tiling',
      axis: 'none',
      frame,
      dpi,
      responsibleSetting: 'layout.rowPitchMm',
      calculation: `row pitch ${mmText(rowPitchMm)} mm (${dotsOf(rowPitchMm, dpi)} dots) < `
        + `cell height ${mmText(cellHeightMm)} mm (${dotsOf(cellHeightMm, dpi)} dots)`,
      message: `The row pitch is ${mmText(rowPitchMm)} mm (${dotsOf(rowPitchMm, dpi)} dots) but each cell is `
        + `${mmText(cellHeightMm)} mm (${dotsOf(cellHeightMm, dpi)} dots) tall, so consecutive rows overlap by `
        + `${mmText(pitchGapMm)} mm (${dotsOf(pitchGapMm, dpi)} dots).`,
      messageKey: 'layout.diagnostic.pitch',
      messageParams: {
        pitchMm: mmText(rowPitchMm),
        pitchDots: dotsOf(rowPitchMm, dpi),
        cellHeightMm: mmText(cellHeightMm),
        cellHeightDots: dotsOf(cellHeightMm, dpi),
        overlapMm: mmText(Math.max(0, pitchGapMm)),
        overlapDots: dotsOf(Math.max(0, pitchGapMm), dpi),
      },
      fixes: [
        {
          action: 'set-row-pitch',
          setting: 'layout.rowPitchMm',
          valueMm: cellHeightMm,
          valueDots: dotsOf(cellHeightMm, dpi),
          labelKey: 'layout.diagnostic.fix.rowPitch',
          params: { mm: mmText(cellHeightMm), dots: dotsOf(cellHeightMm, dpi) },
        },
        ...(rowPitchMm > 0 ? [{
          action: 'set-cell-height' as const,
          setting: 'layout.cellHeightMm' as const,
          valueMm: rowPitchMm,
          valueDots: dotsOf(rowPitchMm, dpi),
          labelKey: 'layout.diagnostic.fix.cellHeight',
          params: { mm: mmText(rowPitchMm) },
        }] : []),
      ],
      fieldOverflows,
      largestCell: { widthMm: largestCellWidthMm },
      required: {
        columns,
        cellWidthMm,
        cellHeightMm,
        columnGapMm,
        usedWidthMm,
        widthMm: rotated ? cellHeightMm : usedWidthMm,
        heightMm: rotated ? usedWidthMm : cellHeightMm,
      },
    });
  }

  if (widthOverflowMm <= LAYOUT_EPSILON_MM && heightOverflowMm <= LAYOUT_EPSILON_MM) {
    if (fieldOverflows.length === 0) return null;
    return fieldOutsideCellDiagnostic({
      frame,
      dpi,
      columns,
      cellWidthMm,
      cellHeightMm,
      columnGapMm,
      usedWidthMm,
      largestCellWidthMm,
      fieldOverflows,
    });
  }

  const beyondSheet = usedWidthMm > frame.storedMediaWidthMm + LAYOUT_EPSILON_MM
    || cellHeightMm > frame.storedMediaHeightMm + LAYOUT_EPSILON_MM;
  const category: PaperLayoutCategory = beyondSheet ? 'physical-limit' : 'layout-overflow';
  const widthOverflows = widthOverflowMm > LAYOUT_EPSILON_MM;
  const heightOverflows = heightOverflowMm > LAYOUT_EPSILON_MM;
  // In the oriented frame a quarter turn swaps the two stored axes.
  const axis: PaperLayoutAxis = rotated
    ? (heightOverflows && widthOverflows ? 'both' : widthOverflows ? 'height' : heightOverflows ? 'width' : 'none')
    : (widthOverflows && heightOverflows ? 'both' : widthOverflows ? 'width' : heightOverflows ? 'height' : 'none');

  const fixes: PaperLayoutFix[] = [];
  const maxCellWidthForColumns = largestCellWidthMm;
  if (widthOverflows) {
    const maxColumns = columnGapMm > 0 || cellWidthMm > 0
      ? Math.floor((frame.storedPrintableWidthMm + columnGapMm + LAYOUT_EPSILON_MM) / (cellWidthMm + columnGapMm))
      : 1;
    if (maxColumns >= 1 && maxColumns < columns) {
      fixes.push({
        action: 'set-columns',
        setting: 'layout.columns',
        columns: maxColumns,
        labelKey: 'layout.diagnostic.fix.columns',
        params: { count: maxColumns },
      });
    }
    if (maxCellWidthForColumns > 0 && maxCellWidthForColumns < cellWidthMm) {
      fixes.push({
        action: 'set-cell-width',
        setting: 'layout.cellWidthMm',
        valueMm: maxCellWidthForColumns,
        valueDots: dotsOf(maxCellWidthForColumns, dpi),
        labelKey: 'layout.diagnostic.fix.cellWidth',
        params: { mm: mmText(maxCellWidthForColumns) },
      });
    }
    if (columnGapMm > LAYOUT_EPSILON_MM) {
      fixes.push({
        action: 'set-column-gap',
        setting: 'layout.columnGapMm',
        valueMm: 0,
        valueDots: 0,
        labelKey: 'layout.diagnostic.fix.columnGap',
        params: {},
      });
    }
  }
  if (heightOverflows) {
    fixes.push({
      action: 'set-cell-height',
      setting: 'layout.cellHeightMm',
      valueMm: frame.storedPrintableHeightMm,
      valueDots: dotsOf(frame.storedPrintableHeightMm, dpi),
      labelKey: 'layout.diagnostic.fix.cellHeight',
      params: { mm: mmText(frame.storedPrintableHeightMm) },
    });
    const verticalMarginsMm = marginOf(input.marginTopMm) + marginOf(input.marginBottomMm);
    if (verticalMarginsMm > LAYOUT_EPSILON_MM && cellHeightMm <= frame.storedMediaHeightMm + LAYOUT_EPSILON_MM) {
      fixes.push({
        action: 'set-margins',
        setting: 'marginTopMm',
        settings: ['marginTopMm', 'marginBottomMm'],
        valueMm: 0,
        valueDots: 0,
        labelKey: 'layout.diagnostic.fix.verticalMargins',
        params: {
          marginsMm: mmText(verticalMarginsMm),
          heightMm: mmText(frame.storedMediaHeightMm),
        },
      });
    }
  }
  // A single label is always valid, so dropping the tiling is a real fix when
  // the layout cannot physically fit; it is offered, never applied silently.
  if (category === 'physical-limit') {
    fixes.push({
      action: 'remove-layout',
      setting: 'layout',
      labelKey: 'layout.diagnostic.fix.removeLayout',
      params: {},
    });
  }

  // Which stored axis is responsible for the overflow the operator sees on
  // the page. A quarter turn swaps them, so the cell height can be the reason
  // the printed page is too *wide*.
  const orientedWidthBroken = rotated ? heightOverflows : widthOverflows;
  const orientedHeightBroken = rotated ? widthOverflows : heightOverflows;
  const widthCulprit: PaperLayoutSetting = usedWidthMm - (columns - 1) * columnGapMm
    <= frame.storedPrintableWidthMm + LAYOUT_EPSILON_MM
    ? 'layout.columns'
    : 'layout.cellWidthMm';
  const heightCulprit: PaperLayoutSetting = 'layout.cellHeightMm';
  const responsibleSetting: PaperLayoutSetting = orientedWidthBroken
    ? (rotated ? heightCulprit : widthCulprit)
    : orientedHeightBroken ? (rotated ? widthCulprit : heightCulprit) : heightCulprit;

  const calculations: string[] = [];
  if (widthOverflows) {
    calculations.push(formatLayoutCalculation(
      usedWidthMm, frame.storedMediaWidthMm, marginOf(input.marginLeftMm), marginOf(input.marginRightMm),
      frame.storedPrintableWidthMm, dpi,
    ));
  }
  if (heightOverflows) {
    calculations.push(formatLayoutCalculation(
      cellHeightMm, frame.storedMediaHeightMm, marginOf(input.marginTopMm), marginOf(input.marginBottomMm),
      frame.storedPrintableHeightMm, dpi,
    ));
  }

  const messageParams: Record<string, string | number> = {
    columns,
    axis: axis === 'both' ? 'width and height' : axis,
    cellWidthMm: mmText(cellWidthMm),
    cellHeightMm: mmText(cellHeightMm),
    usedWidthMm: mmText(usedWidthMm),
    usedWidthDots: dotsOf(usedWidthMm, dpi),
    widthOverflowMm: mmText(Math.max(0, widthOverflowMm)),
    widthOverflowDots: dotsOf(Math.max(0, widthOverflowMm), dpi),
    heightOverflowMm: mmText(Math.max(0, heightOverflowMm)),
    heightOverflowDots: dotsOf(Math.max(0, heightOverflowMm), dpi),
    printableWidthMm: mmText(frame.storedPrintableWidthMm),
    printableHeightMm: mmText(frame.storedPrintableHeightMm),
    sheetWidthMm: mmText(frame.oriented.widthMm),
    sheetHeightMm: mmText(frame.oriented.heightMm),
    sheetWidthDots: dotsOf(frame.oriented.widthMm, dpi),
    sheetHeightDots: dotsOf(frame.oriented.heightMm, dpi),
    maxCellWidthMm: mmText(maxCellWidthForColumns),
    maxCellHeightMm: mmText(frame.storedPrintableHeightMm),
  };

  const widthSentence = `The ${columns} × ${mmText(cellWidthMm)} mm cells and gaps need `
    + `${mmText(usedWidthMm)} mm (${dotsOf(usedWidthMm, dpi)} dots), but only `
    + `${mmText(frame.storedPrintableWidthMm)} mm (${dotsOf(frame.storedPrintableWidthMm, dpi)} dots) of the `
    + `${mmText(frame.oriented.widthMm)} × ${mmText(frame.oriented.heightMm)} mm sheet is printable — `
    + `${mmText(widthOverflowMm)} mm (${dotsOf(widthOverflowMm, dpi)} dots) too wide.`;
  const heightSentence = `The label cell is ${mmText(cellHeightMm)} mm (${dotsOf(cellHeightMm, dpi)} dots) tall but only `
    + `${mmText(frame.storedPrintableHeightMm)} mm (${dotsOf(frame.storedPrintableHeightMm, dpi)} dots) of the `
    + `${mmText(frame.oriented.widthMm)} × ${mmText(frame.oriented.heightMm)} mm sheet is printable — `
    + `${mmText(heightOverflowMm)} mm (${dotsOf(heightOverflowMm, dpi)} dots) too tall.`;
  const message = [widthOverflows ? widthSentence : '', heightOverflows ? heightSentence : '']
    .filter(Boolean).join(' ');
  return buildDiagnostic({
    severity: 'error',
    category,
    mode: 'tiling',
    axis,
    frame,
    dpi,
    responsibleSetting,
    calculation: calculations.join('\n'),
    message,
    messageKey: 'layout.diagnostic.overflow',
    messageParams,
    fixes,
    fieldOverflows,
    largestCell: { widthMm: maxCellWidthForColumns },
    required: {
      columns,
      cellWidthMm,
      cellHeightMm,
      columnGapMm,
      usedWidthMm,
      widthMm: rotated ? cellHeightMm : usedWidthMm,
      heightMm: rotated ? usedWidthMm : cellHeightMm,
    },
  });
}
