import { fieldTransformCss, fieldTransformOrigin, normaliseFieldRotation, PRINT_LINE_HEIGHT, staticBoxMm, type QuarterTurn } from '@printerops/shared';
import type { PaperGeometry } from '@printerops/shared';
import { DEFAULT_BARCODE_HEIGHT_MM, DEFAULT_BARCODE_WIDTH_MM, DEFAULT_QR_SIZE_MM } from './defaults.js';
import { clampFontSize, mapPrintablePointToVisual, mapVisualPointToPrintable } from './geometry.js';
import { resizeGripAxes, type ResizeGrip } from './gesture.js';
import type { DynamicField } from './types.js';

export function resolveSelectionAfterDelete(
  fields: { id: string }[],
  deletedId: string,
  currentSelectedId: string | null,
): string | null {
  if (currentSelectedId !== deletedId) return currentSelectedId;
  const remaining = fields.filter((field) => field.id !== deletedId);
  return remaining.length > 0 ? remaining[0].id : null;
}

export function centerFieldAnchorHorizontal(
  field: { xMm: number; yMm: number },
  geometry: PaperGeometry,
): { xMm: number; yMm: number } {
  const visualPoint = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
  const visualCenterX = Number((geometry.printableWidthMm / 2).toFixed(1));
  return mapVisualPointToPrintable(visualCenterX, visualPoint.yMm, geometry);
}

export function centerFieldAnchorVertical(
  field: { xMm: number; yMm: number },
  geometry: PaperGeometry,
): { xMm: number; yMm: number } {
  const visualPoint = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
  const visualCenterY = Number((geometry.printableHeightMm / 2).toFixed(1));
  return mapVisualPointToPrintable(visualPoint.xMm, visualCenterY, geometry);
}

/** A stored alignment: the one vocabulary the editor, the model and the canvas share. */
export type FieldAlign = DynamicField['align'];

/**
 * @deprecated Kept for the legacy page barrel (`pages/PaperProfiles.tsx`). The
 * alignment half of a field's transform now comes from `fieldTransformCss`,
 * which emits it together with the field's own quarter turn; this alias only
 * exists so older imports keep resolving.
 */
export function anchorTransform(align: FieldAlign, _rotated?: boolean): string | undefined {
  return fieldTransformCss({ align });
}

/**
 * @deprecated Use `fieldTransformOrigin`, the pivot that pairs with
 * `fieldTransformCss`. The returned value is now the renderer's (`center top`,
 * not `center center`): the field turns about its anchor on the box's top edge.
 */
export function anchorTransformOrigin(align: FieldAlign): string | undefined {
  return fieldTransformOrigin({ align });
}

/**
 * How far a field's content box extends to the left of its anchor, as a
 * fraction of its width: left anchors on its own left edge, centre on the
 * middle, right on its right edge.
 *
 * One rule, imported by the geometry model, the output-policy count and the
 * canvas, so the alignment half of a field's placement cannot be re-derived
 * three ways. The turn and the CSS that carries it come from the shared
 * `fieldTransformCss` / `fieldTransformOrigin` pair, never from here.
 */
export function alignAnchorFraction(align: FieldAlign): number {
  if (align === 'center') return 0.5;
  if (align === 'right') return 1;
  return 0;
}

/**
 * Where a field's printed element itself starts, as a percentage of the content
 * box: the renderer positions the element at the anchor and then translates it
 * by its alignment (see `fieldTransformCss`), so the canvas puts its inner
 * content layer at the anchor first and applies that same pair to it.
 */
export function alignAnchorOffsetPercent(align: FieldAlign): number {
  return alignAnchorFraction(align) * 100;
}

/**
 * A drag delta expressed in a turned field's own axes.
 *
 * The resize grip is drawn inside the turned element, so the pointer travels
 * along the *turned* box while a resize must still edit the field's physical
 * width and height. These are the exact inverse axis swaps of the one quarter
 * turn the shared helpers apply - no trigonometry and no floating-point angle -
 * and `fieldRotation.test.ts` pins them to `fieldContentCornersMm`.
 */
export function fieldLocalDelta(
  rotation: unknown,
  dxMm: number,
  dyMm: number,
): { dxMm: number; dyMm: number } {
  switch (normaliseFieldRotation(rotation)) {
    case 90: return { dxMm: dyMm, dyMm: -dxMm };
    case 180: return { dxMm: -dxMm, dyMm: -dyMm };
    case 270: return { dxMm: -dyMm, dyMm: dxMm };
    default: return { dxMm, dyMm };
  }
}

// ── Display-only canvas view rotation ───────────────────────────────
//
// The operator can turn the viewport a quarter at a time to make a tall or
// sideways label easier to lay out. This is a pure screen-space view choice:
// the document millimetres, field rotation and print output never change.

/** CSS transform that rotates a widthMm × heightMm sheet clockwise into its view frame. */
export function canvasViewTransformCss(viewRotation?: number): string | undefined {
  const rotation: QuarterTurn = normaliseFieldRotation(viewRotation);
  if (rotation === 90) return 'rotate(90deg) translateY(-100%)';
  if (rotation === 180) return 'rotate(180deg) translate(-100%, -100%)';
  if (rotation === 270) return 'rotate(270deg) translateX(-100%)';
  return undefined;
}

/** Bounding size (millimetres) of the sheet after the display-only view turn. */
export function canvasViewSizeMm(
  widthMm: number,
  heightMm: number,
  viewRotation?: number,
): { widthMm: number; heightMm: number } {
  return normaliseFieldRotation(viewRotation) % 180 !== 0
    ? { widthMm: heightMm, heightMm: widthMm }
    : { widthMm, heightMm };
}

/** Forward map: a document-relative sheet point -> its position in the rotated view frame. */
export function docMmToScreenSheetPoint(
  xMm: number,
  yMm: number,
  docWidthMm: number,
  docHeightMm: number,
  viewRotation?: number,
): { sxMm: number; syMm: number } {
  const rotation = normaliseFieldRotation(viewRotation);
  if (rotation === 90) return { sxMm: docHeightMm - yMm, syMm: xMm };
  if (rotation === 180) return { sxMm: docWidthMm - xMm, syMm: docHeightMm - yMm };
  if (rotation === 270) return { sxMm: yMm, syMm: docWidthMm - xMm };
  return { sxMm: xMm, syMm: yMm };
}

/** Inverse map: a point in the rotated view frame -> document millimetres. */
export function screenSheetPointToDocMm(
  sxMm: number,
  syMm: number,
  docWidthMm: number,
  docHeightMm: number,
  viewRotation?: number,
): { xMm: number; yMm: number } {
  const rotation = normaliseFieldRotation(viewRotation);
  if (rotation === 90) return { xMm: syMm, yMm: docHeightMm - sxMm };
  if (rotation === 180) return { xMm: docWidthMm - sxMm, yMm: docHeightMm - syMm };
  if (rotation === 270) return { xMm: docWidthMm - syMm, yMm: sxMm };
  return { xMm: sxMm, yMm: syMm };
}

/** Convert an on-screen pointer delta to a delta in the unrotated document. */
export function screenDeltaToDocDelta(
  dxMm: number,
  dyMm: number,
  viewRotation?: number,
): { dxMm: number; dyMm: number } {
  return fieldLocalDelta(viewRotation, dxMm, dyMm);
}

/** Map a document-space bounds rectangle into the rotated viewport's coordinates for fit commands. */
export function docBoundsToViewBounds(
  bounds: { xMm: number; yMm: number; widthMm: number; heightMm: number },
  docWidthMm: number,
  docHeightMm: number,
  viewRotation?: number,
): { xMm: number; yMm: number; widthMm: number; heightMm: number } {
  const rotation = normaliseFieldRotation(viewRotation);
  if (rotation === 90) {
    return { xMm: docHeightMm - bounds.yMm - bounds.heightMm, yMm: bounds.xMm, widthMm: bounds.heightMm, heightMm: bounds.widthMm };
  }
  if (rotation === 180) {
    return { xMm: docWidthMm - bounds.xMm - bounds.widthMm, yMm: docHeightMm - bounds.yMm - bounds.heightMm, widthMm: bounds.widthMm, heightMm: bounds.heightMm };
  }
  if (rotation === 270) {
    return { xMm: bounds.yMm, yMm: docWidthMm - bounds.xMm - bounds.widthMm, widthMm: bounds.heightMm, heightMm: bounds.widthMm };
  }
  return bounds;
}

/**
 * Which side of a field the resize handle sits on, and how a horizontal drag
 * changes the width: a left-anchored box grows by the drag, a centered one by
 * twice it (both sides move), a right-anchored one grows leftwards.
 */
export const RESIZE_HANDLE_WIDTH_FACTOR = { left: 1, center: 2, right: -1 } as const;

const clampMm = (value: number, max: number) => Math.round(Math.max(4, Math.min(max, value)) * 10) / 10;

/** The narrowest box a text field can be resized to, in millimetres. */
export const MIN_TEXT_BOX_WIDTH_MM = 1;

/**
 * Whether the corner handle has a box width to change.
 *
 * Symbols always do. Text only does when the field carries an explicit
 * `displayWidthMm` box; without one the handle cannot resize horizontally, so
 * the gesture hands a horizontal drag to the move surface instead of doing
 * nothing (see `resizeIntent`).
 */
export function canResizeFieldWidth(field: DynamicField): boolean {
  if (field.type === 'barcode' || field.type === 'shape' || field.type === 'image' || field.type === 'qrcode') {
    return true;
  }
  return typeof field.displayWidthMm === 'number' && field.displayWidthMm > 0;
}

/**
 * The patch a corner-handle drag of (dxMm, dyMm) applies to `start`, the field
 * as it was when the drag began. Barcodes resize freely, QR codes stay
 * square, and text scales its font size with the box height, as in Canva. A
 * text field that has a box width resizes that box on the horizontal axis too,
 * so neither axis of the handle's drag can be a no-op.
 *
 * @deprecated Kept for the *fixed-anchor* convention the single-grip canvas
 * shipped (a centred box grows by twice the drag because both sides move about
 * its anchor). The eight grips use `resizeGripPatch`, which anchors the edge the
 * operator is not dragging instead — see `__tests__/canvasResizeGrips.test.tsx`.
 */
export function resizeFieldPatch(
  start: DynamicField,
  dxMm: number,
  dyMm: number,
  startHeightMm: number,
): Partial<DynamicField> {
  const dwMm = dxMm * RESIZE_HANDLE_WIDTH_FACTOR[start.align];
  if (start.type === 'barcode') {
    return {
      barcodeWidthMm: clampMm((start.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM) + dwMm, 100),
      barcodeHeightMm: clampMm((start.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM) + dyMm, 60),
    };
  }
  if (start.type === 'shape' || start.type === 'image') {
    // Thin lines are shapes too, so the floor is 0.2 mm, not the 4 mm symbol minimum.
    const box = staticBoxMm(start);
    const clampBox = (value: number) => Math.round(Math.max(0.2, Math.min(500, value)) * 10) / 10;
    return { boxWidthMm: clampBox(box.widthMm + dwMm), boxHeightMm: clampBox(box.heightMm + dyMm) };
  }
  if (start.type === 'qrcode') {
    return { qrSizeMm: clampMm((start.qrSizeMm ?? DEFAULT_QR_SIZE_MM) + Math.max(dwMm, dyMm), 100) };
  }
  if (startHeightMm <= 0) return {};
  const patch: Partial<DynamicField> = {
    fontSize: clampFontSize(start.fontSize * (startHeightMm + dyMm) / startHeightMm),
  };
  if (canResizeFieldWidth(start)) {
    const startWidthMm = start.displayWidthMm ?? MIN_TEXT_BOX_WIDTH_MM;
    patch.displayWidthMm = Math.round(
      Math.max(MIN_TEXT_BOX_WIDTH_MM, Math.min(500, startWidthMm + dwMm)) * 10,
    ) / 10;
  }
  return patch;
}

// ── The eight-grip resize maths ──────────────────────────────────────
//
// One pure function turns "this grip moved by (dx, dy) in the field's own axes"
// into "these stored millimetres change", plus the small anchor shift that keeps
// the *opposite* edge exactly where it was. Nothing here re-derives a transform:
// the caller commits the returned patch through the ordinary `updateField`
// action, so a resize is one document edit like every other gesture.

/** The smallest box a static symbol (shape/image) may be resized to, in mm. */
export const MIN_STATIC_BOX_MM = 0.2;
/** The smallest/largest size a barcode or QR symbol may be resized to, in mm. */
export const MIN_SYMBOL_SIZE_MM = 4;
export const MAX_SYMBOL_SIZE_MM = 100;
/** The tallest barcode the model allows, in mm (unchanged from the single grip). */
export const MAX_BARCODE_HEIGHT_MM = 60;
/** The largest width/height a text box may be resized to, in mm. */
export const MAX_TEXT_BOX_MM = 500;

const clampRange = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const roundTenth = (value: number) => Math.round(value * 10) / 10;

/**
 * The size a resize drag edits, and whether the width is part of the model.
 *
 * Symbols carry their own box. Text carries a width only when it has an explicit
 * `displayWidthMm`, and its height is a rendering consequence of the font size.
 * `measuredHeightMm` is the printed box as the canvas measured it; when a caller
 * has no layout (a headless test, a first frame) the line box the renderer would
 * emit stands in, so the maths is never silently a no-op.
 */
export interface FieldSizeBasis {
  widthMm: number;
  heightMm: number;
  /** True when the stored model has a width a drag may change. */
  widthEditable: boolean;
}

/** The printed line box of a text-like field in mm: `fontSize` × CSS line height. */
export function textBoxHeightMm(field: DynamicField): number {
  const lines = field.displayWidthMm && field.maxLines && field.maxLines > 1 ? field.maxLines : 1;
  return (field.fontSize * 25.4 / 72) * PRINT_LINE_HEIGHT * lines;
}

/** The size basis for a drag of `field`, from a measured box when one exists. */
export function fieldSizeBasis(field: DynamicField, measuredHeightMm = 0): FieldSizeBasis {
  if (field.type === 'barcode') {
    return {
      widthMm: field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM,
      heightMm: field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM,
      widthEditable: true,
    };
  }
  if (field.type === 'qrcode') {
    const sizeMm = field.qrSizeMm ?? DEFAULT_QR_SIZE_MM;
    return { widthMm: sizeMm, heightMm: sizeMm, widthEditable: true };
  }
  if (field.type === 'shape' || field.type === 'image') {
    const box = staticBoxMm(field);
    return { widthMm: box.widthMm, heightMm: box.heightMm, widthEditable: true };
  }
  return {
    widthMm: field.displayWidthMm ?? 0,
    heightMm: measuredHeightMm > 0 ? measuredHeightMm : textBoxHeightMm(field),
    widthEditable: canResizeFieldWidth(field),
  };
}

/**
 * A field-local delta expressed in the design canvas's own (visual) axes.
 *
 * The exact inverse of `fieldLocalDelta`: the grip reports pointer travel in the
 * turned layer, the document stores the field's own axes, and the anchor shift a
 * resize needs has to travel back the same way.
 */
export function localToVisualDelta(
  rotation: unknown,
  dxMm: number,
  dyMm: number,
): { dxMm: number; dyMm: number } {
  switch (normaliseFieldRotation(rotation)) {
    case 90: return { dxMm: -dyMm, dyMm: dxMm };
    case 180: return { dxMm: -dxMm, dyMm: -dyMm };
    case 270: return { dxMm: dyMm, dyMm: -dxMm };
    default: return { dxMm, dyMm };
  }
}

/**
 * A visual-canvas delta in the stored printable frame.
 *
 * A field's X/Y are stored in the paper's source printable frame, while a drag is
 * measured on the oriented sheet; `mapVisualPointToPrintable` is that quarter
 * turn, so its linear part is the delta mapping used here.
 */
export function visualToPrintableDelta(
  geometry: Pick<PaperGeometry, 'rotated' | 'sourcePrintableHeightMm'>,
  dxMm: number,
  dyMm: number,
): { dxMm: number; dyMm: number } {
  if (!geometry.rotated) return { dxMm, dyMm };
  return { dxMm: dyMm, dyMm: -dxMm };
}

/**
 * Which stored X/Y keys an anchor shift can reach, once it is projected onto the
 * canvas.
 *
 * A grip's shift is born in the field's own axes (`resizeGripPatch`), but the
 * document stores X/Y in the printable frame. On a turned field the local Y shift
 * of an `n` drag lands on the stored *X*, and on a turned sheet the two swap again,
 * so a hook that wrote only the keys its local axes name would drop the shift and
 * let the opposite edge drift. The set is a constant for one drag, which is what
 * keeps one gesture in one undo entry.
 */
export function resizeShiftKeys(
  rotation: unknown,
  sheetRotated: boolean,
  shiftsXMm: boolean,
  shiftsYMm: boolean,
): { xMm: boolean; yMm: boolean } {
  const quarter = normaliseFieldRotation(rotation);
  const swaps = quarter === 90 || quarter === 270;
  const visualX = swaps ? shiftsYMm : shiftsXMm;
  const visualY = swaps ? shiftsXMm : shiftsYMm;
  return sheetRotated
    ? { xMm: visualY, yMm: visualX }
    : { xMm: visualX, yMm: visualY };
}

export interface ResizeGripPatchResult {  /** The stored millimetres this drag edits; commit it through `updateField`. */
  patch: Partial<DynamicField>;
  /**
   * How far the field's anchor has to travel, in the field's own axes, so the
   * edge opposite the dragged one stays put. Zero for the grips whose dragged
   * edge is already the anchored one.
   */
  anchorShiftLocalMm: { dxMm: number; dyMm: number };
  /** Whether `anchorShiftLocalMm.dxMm`/`dyMm` can be non-zero for this drag (stable key set). */
  shiftsXMm: boolean;
  shiftsYMm: boolean;
}

/**
 * The patch one grip drag applies to a field.
 *
 * `dxMm`/`dyMm` are the drag in the field's own axes (see `fieldLocalDelta`), and
 * every grip drags *its* edge: `n` moves the top edge and keeps the bottom one
 * fixed, `e` moves the right edge and keeps the left one, a corner does both.
 * That anchoring is what the returned anchor shift encodes — the stored X/Y move
 * by whatever it takes for the opposite edge to stay on the paper.
 *
 * Per field type:
 * - barcode: width and height independently (corners both, edges one);
 * - qrcode: one stored side, because the model has no non-square QR; a corner
 *   follows the larger of its two deltas, an edge its own axis;
 * - shape/image: box width/height independently (corners both, edges one);
 * - text: box height is the font size, so `n`/`s` scale the font; `e`/`w` resize
 *   the box width when the field has a `displayWidthMm`. A text field with no
 *   box width has no horizontal dimension at all, so that gesture is handed to
 *   the move surface by `resizeGripIntent` instead of arriving here.
 */
export function resizeGripPatch(
  start: DynamicField,
  grip: ResizeGrip,
  dxMm: number,
  dyMm: number,
  measuredHeightMm = 0,
): ResizeGripPatchResult {
  const axes = resizeGripAxes(grip);
  const basis = fieldSizeBasis(start, measuredHeightMm);
  const anchorFraction = alignAnchorFraction(start.align);
  let patch: Partial<DynamicField> = {};
  let widthMm = basis.widthMm;
  let heightMm = basis.heightMm;
  let heightChanged = false;

  if (start.type === 'barcode') {
    widthMm = axes.xMm === 0
      ? basis.widthMm
      : roundTenth(clampRange(basis.widthMm + axes.xMm * dxMm, MIN_SYMBOL_SIZE_MM, MAX_SYMBOL_SIZE_MM));
    heightMm = axes.yMm === 0
      ? basis.heightMm
      : roundTenth(clampRange(basis.heightMm + axes.yMm * dyMm, MIN_SYMBOL_SIZE_MM, MAX_BARCODE_HEIGHT_MM));
    heightChanged = axes.yMm !== 0;
    patch = { barcodeWidthMm: widthMm, barcodeHeightMm: heightMm };
  } else if (start.type === 'shape' || start.type === 'image') {
    widthMm = axes.xMm === 0
      ? basis.widthMm
      : roundTenth(clampRange(basis.widthMm + axes.xMm * dxMm, MIN_STATIC_BOX_MM, MAX_TEXT_BOX_MM));
    heightMm = axes.yMm === 0
      ? basis.heightMm
      : roundTenth(clampRange(basis.heightMm + axes.yMm * dyMm, MIN_STATIC_BOX_MM, MAX_TEXT_BOX_MM));
    heightChanged = axes.yMm !== 0;
    patch = { boxWidthMm: widthMm, boxHeightMm: heightMm };
  } else if (start.type === 'qrcode') {
    // A QR symbol is square in the model: whichever axis the grip drags, the one
    // stored side changes and the symbol stays square. A corner follows the larger
    // of its two deltas, exactly as the single-grip canvas did.
    const dragX = axes.xMm * dxMm;
    const dragY = axes.yMm * dyMm;
    const delta = axes.xMm !== 0 && axes.yMm !== 0
      ? Math.max(dragX, dragY)
      : axes.xMm !== 0 ? dragX : dragY;
    widthMm = roundTenth(clampRange(basis.widthMm + delta, MIN_SYMBOL_SIZE_MM, MAX_SYMBOL_SIZE_MM));
    heightMm = widthMm;
    heightChanged = axes.yMm !== 0;
    patch = { qrSizeMm: widthMm };
  } else {
    const widthEditable = basis.widthEditable;
    let nextFontSize = start.fontSize;
    let nextWidth = basis.widthMm;
    if (widthEditable && axes.xMm !== 0) {
      nextWidth = roundTenth(clampRange(
        basis.widthMm + axes.xMm * dxMm, MIN_TEXT_BOX_WIDTH_MM, MAX_TEXT_BOX_MM,
      ));
    }
    if (axes.yMm !== 0 && basis.heightMm > 0) {
      const ratio = (basis.heightMm + axes.yMm * dyMm) / basis.heightMm;
      const requested = start.fontSize * ratio;
      nextFontSize = clampFontSize(requested);
      // `clampFontSize` rounds (and clamps at 6 pt), so the height that actually
      // lands is the one the new font prints: the anchor shift must use that, not
      // the pointer's request, or the opposite edge would drift by the rounding.
      heightMm = basis.heightMm * (nextFontSize / start.fontSize);
      heightChanged = true;
      patch.fontSize = nextFontSize;
    }
    widthMm = widthEditable ? nextWidth : basis.widthMm;
    if (widthEditable && axes.xMm !== 0) patch.displayWidthMm = nextWidth;
  }

  const dWidthMm = widthMm - basis.widthMm;
  const dHeightMm = heightMm - basis.heightMm;
  // The pivot follows the grip's own edge: a left-edge drag (x = -1) carries the
  // anchor with it, a right-edge drag only moves the anchor when the box is
  // anchored on its right edge or its centre instead of its left edge. A grip
  // that changes the size but drags no horizontal edge (a QR's `n`) leaves the
  // pivot alone and grows the box the way its alignment already grows it.
  const anchorShiftX = axes.xMm === -1
    ? (anchorFraction - 1) * dWidthMm
    : axes.xMm === 1 ? anchorFraction * dWidthMm : 0;
  const anchorShiftY = axes.yMm === -1 && heightChanged ? -dHeightMm : 0;
  const shiftsXMm = basis.widthEditable
    && (axes.xMm === -1 ? anchorFraction !== 1 : axes.xMm === 1 ? anchorFraction !== 0 : false);
  return {
    patch,
    anchorShiftLocalMm: { dxMm: anchorShiftX, dyMm: anchorShiftY },
    shiftsXMm,
    shiftsYMm: axes.yMm === -1 && heightChanged,
  };
}
