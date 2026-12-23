import { fieldTransformCss, fieldTransformOrigin, normaliseFieldRotation, staticBoxMm } from '@printerops/shared';
import type { PaperGeometry } from '@printerops/shared';
import { DEFAULT_BARCODE_HEIGHT_MM, DEFAULT_BARCODE_WIDTH_MM, DEFAULT_QR_SIZE_MM } from './defaults.js';
import { clampFontSize, mapPrintablePointToVisual, mapVisualPointToPrintable } from './geometry.js';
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

/**
 * Which side of a field the resize handle sits on, and how a horizontal drag
 * changes the width: a left-anchored box grows by the drag, a centered one by
 * twice it (both sides move), a right-anchored one grows leftwards.
 */
export const RESIZE_HANDLE_WIDTH_FACTOR = { left: 1, center: 2, right: -1 } as const;

const clampMm = (value: number, max: number) => Math.round(Math.max(4, Math.min(max, value)) * 10) / 10;

/**
 * The patch a corner-handle drag of (dxMm, dyMm) applies to `start`, the field
 * as it was when the drag began. Barcodes resize freely, QR codes stay
 * square, and text scales its font size with the box height, as in Canva.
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
  return { fontSize: clampFontSize(start.fontSize * (startHeightMm + dyMm) / startHeightMm) };
}
