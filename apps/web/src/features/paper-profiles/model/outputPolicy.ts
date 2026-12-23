/**
 * Output-policy facts for the view-mode chrome.
 *
 * The policy selector must answer two questions next to the control: how much
 * the output is scaled, and how many design elements the policy changes or
 * clips. Both come from the one geometry model — this module only counts them.
 */

import { PAPER_OUTPUT_POLICIES, isPaperOutputPolicy, type PaperOutputPolicy } from '@printerops/domain';
import {
  applyMatrix,
  fieldContentCornersMm,
  normaliseFieldRotation,
  printableToDesignPoint,
  type LabelGeometry,
} from '@printerops/shared';
import {
  DEFAULT_BARCODE_HEIGHT_MM,
  DEFAULT_BARCODE_WIDTH_MM,
  DEFAULT_QR_SIZE_MM,
} from './defaults.js';
import type { DynamicField } from './types.js';

/** Every policy the output can follow, in the order the selector lists them. */
export const OUTPUT_POLICIES: readonly PaperOutputPolicy[] = PAPER_OUTPUT_POLICIES;

const POLICY_LABEL_KEYS: Record<PaperOutputPolicy, string> = {
  actual: 'studio.outputPolicy.actual',
  'rotate-media': 'studio.outputPolicy.rotateMedia',
  fit: 'studio.outputPolicy.fit',
  crop: 'studio.outputPolicy.crop',
};

/** The translated name of an output policy, shared by the selector and preview. */
export function outputPolicyLabel(t: (key: string) => string, policy: PaperOutputPolicy): string {
  return t(POLICY_LABEL_KEYS[policy]);
}

/** Narrows a control value to a policy; the selector is the only caller. */
export function isOutputPolicy(value: unknown): value is PaperOutputPolicy {
  return isPaperOutputPolicy(value);
}

/** 1 typographic point in millimetres — the height of one line of text. */
const MM_PER_POINT = 25.4 / 72;
/** A field counts as outside only once it clears the page edge visibly. */
const EDGE_TOLERANCE_MM = 0.01;

/** The scale the output prints at, as the whole percentage the UI states. */
export function effectiveScalePercent(geometry: LabelGeometry): number {
  return Math.round(geometry.fitScale * 100);
}

/**
 * The printed box of one field, in millimetres, as far as the design knows it.
 *
 * Text width is only knowable when the field sets `displayWidthMm`; without it
 * the anchor is all the geometry has. The count is therefore a floor for free
 * text, which is the honest answer: a field whose anchor is inside the sheet is
 * not reported as clipped just because its text might run long.
 */
export function fieldExtentMm(field: DynamicField): { widthMm: number; heightMm: number } {
  const lines = Math.max(1, field.maxLines ?? 1);
  switch (field.type) {
    case 'barcode':
      return {
        widthMm: field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM,
        heightMm: field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM,
      };
    case 'qrcode': {
      const sizeMm = field.qrSizeMm ?? DEFAULT_QR_SIZE_MM;
      return { widthMm: sizeMm, heightMm: sizeMm };
    }
    case 'shape':
    case 'image':
      return { widthMm: field.boxWidthMm ?? 0, heightMm: field.boxHeightMm ?? 0 };
    default:
      return {
        widthMm: field.displayWidthMm ?? 0,
        heightMm: field.fontSize * MM_PER_POINT * lines,
      };
  }
}

/**
 * How many design elements the current output policy changes or clips.
 *
 * `fit` is the only policy that changes an element's *size*, so a real fit
 * counts every field. Every other policy prints at 100%; the fields it affects
 * are the ones whose printed box leaves the page.
 */
export function countAffectedElements(geometry: LabelGeometry, fields: DynamicField[]): number {
  if (fields.length === 0) return 0;
  if (geometry.outputPolicy === 'fit' && geometry.fitScale < 1) return fields.length;

  const pageWidthMm = geometry.output.widthMm;
  const pageHeightMm = geometry.output.heightMm;
  let affected = 0;
  for (const field of fields) {
    const anchor = printableToDesignPoint(geometry, field.xMm, field.yMm);
    const box = fieldExtentMm(field);
    // The four corners come from the one shared footprint rule, so a field the
    // renderer turns is counted against the paper where it actually prints. Text
    // anchors can be centred or right-aligned and the box extends left of the
    // anchor for those; that rule lives in `fieldContentCornersMm`, not here.
    const corners = fieldContentCornersMm(
      {
        xMm: field.xMm,
        yMm: field.yMm,
        widthMm: box.widthMm,
        heightMm: box.heightMm,
        align: field.align,
        rotationDeg: normaliseFieldRotation(field.rotation),
      },
      anchor.xMm,
      anchor.yMm,
    );
    const outside = corners.some((corner) => {
      const point = applyMatrix(
        geometry.matrix,
        geometry.design.xMm + corner.xMm,
        geometry.design.yMm + corner.yMm,
      );
      return point.xMm < -EDGE_TOLERANCE_MM
        || point.xMm > pageWidthMm + EDGE_TOLERANCE_MM
        || point.yMm < -EDGE_TOLERANCE_MM
        || point.yMm > pageHeightMm + EDGE_TOLERANCE_MM;
    });
    if (outside) affected += 1;
  }
  return affected;
}
