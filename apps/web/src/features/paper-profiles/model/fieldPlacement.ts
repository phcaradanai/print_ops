/**
 * Field placement: the nine-position pad, and the persistent anchoring that
 * keeps one of those nine relationships when the paper or cell changes size.
 *
 * One rule decides where a field's *footprint* is. The footprint is the box the
 * printer carries — the shared `fieldContentCornersMm` turn about the anchor on
 * the box's top edge — so a turned field is placed by the rotated rectangle it
 * draws, never by its unturned anchor. The design canvas is upright, so the
 * footprint is expressed in visual millimetres from the printable-area origin;
 * the reducer converts a visual position back to the stored printable frame
 * through the shared point map, exactly as dragging does.
 *
 * Nothing here re-implements a transform: the corners, the paper geometry and
 * the cell rectangles all come from the shared model.
 */

import { fieldContentCornersMm } from '@printerops/shared';
import type { FieldBox, FieldMove } from './align.js';
import type { FieldAlign } from './fieldGeometry.js';
import { getVisualPaperGeometry, mapPrintablePointToVisual, mapVisualPointToPrintable } from './geometry.js';
import { isTilingLayout, layoutCellRectsMm } from './layout.js';
import type {
  DynamicField,
  FieldAnchor,
  FieldPositionPreset,
  FieldPositionTarget,
  PaperForm,
} from './types.js';

/** A rectangle on the upright design canvas, in mm from the printable-area origin. */
export interface PlacementRectMm {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

/** The nine presets, in reading order, so a 3 × 3 pad can be built from one list. */
export const POSITION_PRESETS: readonly FieldPositionPreset[] = [
  'top-left', 'top', 'top-right',
  'left', 'center', 'right',
  'bottom-left', 'bottom', 'bottom-right',
];

/** `x`/`y` fractions of the target: 0 = start edge, 0.5 = centre, 1 = end edge. */
export const POSITION_PRESET_FRACTIONS: Readonly<
  Record<FieldPositionPreset, { xMm: number; yMm: number }>
> = {
  'top-left': { xMm: 0, yMm: 0 },
  top: { xMm: 0.5, yMm: 0 },
  'top-right': { xMm: 1, yMm: 0 },
  left: { xMm: 0, yMm: 0.5 },
  center: { xMm: 0.5, yMm: 0.5 },
  right: { xMm: 1, yMm: 0.5 },
  'bottom-left': { xMm: 0, yMm: 1 },
  bottom: { xMm: 0.5, yMm: 1 },
  'bottom-right': { xMm: 1, yMm: 1 },
};

/**
 * Whether a stored value really is a usable anchor.
 *
 * Profiles can arrive from an import or a version snapshot, and an anchor with a
 * missing offset would turn every resize into a NaN position. Anything malformed
 * is treated as "no anchor": the field stays free rather than being moved by a
 * number nobody can trust.
 */
export function isUsableFieldAnchor(value: unknown): value is FieldAnchor {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<FieldAnchor>;
  return typeof candidate.preset === 'string'
    && (POSITION_PRESETS as readonly string[]).includes(candidate.preset)
    && (candidate.target === 'printable' || candidate.target === 'cell')
    && Number.isFinite(candidate.offsetXMm)
    && Number.isFinite(candidate.offsetYMm);
}

/** The point of a rectangle a preset names, in the same coordinates as the rectangle. */
export function presetPointMm(
  rect: PlacementRectMm,
  preset: FieldPositionPreset,
): { xMm: number; yMm: number } {
  const fractions = POSITION_PRESET_FRACTIONS[preset];
  return {
    xMm: rect.xMm + fractions.xMm * rect.widthMm,
    yMm: rect.yMm + fractions.yMm * rect.heightMm,
  };
}

/** A field's own geometry, as the placement maths needs it. */
export interface FieldFootprintInput {
  xMm: number;
  yMm: number;
  /** The printed content box before its own turn, in millimetres. */
  widthMm: number;
  heightMm: number;
  align: FieldAlign;
  rotation?: number | undefined;
}

/**
 * A field's footprint on the upright canvas: the transformed (turned) content
 * box, in mm from the printable-area origin.
 *
 * This is the same rectangle `measureFieldBoxes` reads off the rendered field,
 * computed from the shared corners instead of the DOM, so a test (or a caller
 * without a canvas) places a field by exactly the box the operator sees.
 */
export function fieldFootprintMm(input: FieldFootprintInput, form: PaperForm): PlacementRectMm {
  const geometry = getVisualPaperGeometry(form);
  const anchor = mapPrintablePointToVisual(input.xMm, input.yMm, geometry);
  const corners = fieldContentCornersMm(
    {
      xMm: input.xMm,
      yMm: input.yMm,
      widthMm: Math.max(0, input.widthMm),
      heightMm: Math.max(0, input.heightMm),
      align: input.align,
      rotationDeg: input.rotation,
    },
    anchor.xMm,
    anchor.yMm,
  );
  const xs = corners.map((corner) => corner.xMm);
  const ys = corners.map((corner) => corner.yMm);
  return {
    xMm: Math.min(...xs),
    yMm: Math.min(...ys),
    widthMm: Math.max(...xs) - Math.min(...xs),
    heightMm: Math.max(...ys) - Math.min(...ys),
  };
}

/** The printable area on the upright canvas, relative to its own origin. */
export function printableRectMm(form: PaperForm): PlacementRectMm {
  const geometry = getVisualPaperGeometry(form);
  return { xMm: 0, yMm: 0, widthMm: geometry.printableWidthMm, heightMm: geometry.printableHeightMm };
}

/** The whole sheet on the upright canvas, relative to the printable-area origin. */
export function paperRectMm(form: PaperForm): PlacementRectMm {
  const geometry = getVisualPaperGeometry(form);
  return {
    xMm: -geometry.marginLeftMm,
    yMm: -geometry.marginTopMm,
    widthMm: geometry.widthMm,
    heightMm: geometry.heightMm,
  };
}

/**
 * The rectangle a preset measured against, in mm from the printable-area origin.
 *
 * `cell` exists only while the tiling is on: the design surface of a
 * multi-column profile is one label cell, and its first cell starts at the
 * printable origin. A single-label profile has no cell to offer, so it returns
 * null and the inspector hides that choice instead of offering a duplicate.
 */
export function positionTargetRectMm(
  form: PaperForm,
  target: FieldPositionTarget,
): PlacementRectMm | null {
  if (target === 'printable') return printableRectMm(form);
  if (!isTilingLayout(form.layout)) return null;
  const cell = layoutCellRectsMm(form)[0];
  if (!cell) return null;
  const geometry = getVisualPaperGeometry(form);
  return {
    xMm: cell.xMm - geometry.marginLeftMm,
    yMm: cell.yMm - geometry.marginTopMm,
    widthMm: cell.widthMm,
    heightMm: cell.heightMm,
  };
}

/** A measured canvas box in the placement coordinate space. */
function boxRect(box: FieldBox): PlacementRectMm {
  return { xMm: box.left, yMm: box.top, widthMm: box.width, heightMm: box.height };
}

/** Union of rectangles; null for none, so callers can say "nothing measured". */
export function unionRectMm(rects: readonly PlacementRectMm[]): PlacementRectMm | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((rect) => rect.xMm));
  const top = Math.min(...rects.map((rect) => rect.yMm));
  const right = Math.max(...rects.map((rect) => rect.xMm + rect.widthMm));
  const bottom = Math.max(...rects.map((rect) => rect.yMm + rect.heightMm));
  return { xMm: left, yMm: top, widthMm: right - left, heightMm: bottom - top };
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Where a rectangle has to move so a preset point of it lands on the same
 * preset point of the target.
 *
 * A target smaller than the rectangle cannot hold it without leaving the
 * surface, so the start edge wins: the move stops at the target's origin and
 * the overflow is reported by the normal validation instead of being hidden.
 */
export function presetMoveMm(
  rect: PlacementRectMm,
  target: PlacementRectMm,
  preset: FieldPositionPreset,
): { dxMm: number; dyMm: number } {
  const fractions = POSITION_PRESET_FRACTIONS[preset];
  const desiredX = target.xMm + fractions.xMm * (target.widthMm - rect.widthMm);
  const desiredY = target.yMm + fractions.yMm * (target.heightMm - rect.heightMm);
  return {
    dxMm: clamp(
      Number((desiredX - rect.xMm).toFixed(6)),
      target.xMm - rect.xMm,
      target.xMm + Math.max(0, target.widthMm - rect.widthMm) - rect.xMm,
    ),
    dyMm: clamp(
      Number((desiredY - rect.yMm).toFixed(6)),
      target.yMm - rect.yMm,
      target.yMm + Math.max(0, target.heightMm - rect.heightMm) - rect.yMm,
    ),
  };
}

/**
 * One preset action for a selection: the whole selection moves as one piece so
 * its combined footprint takes the requested position. This is the nine-square
 * counterpart of `alignBoxes`, and it is a one-time move — the reducer records
 * it as one undo step, like any other drag.
 */
export function presetMovesForBoxes(
  boxes: readonly FieldBox[],
  target: PlacementRectMm,
  preset: FieldPositionPreset,
): FieldMove[] {
  const union = unionRectMm(boxes.map(boxRect));
  if (!union) return [];
  const { dxMm, dyMm } = presetMoveMm(union, target, preset);
  return boxes.map((box) => ({ id: box.id, dxMm, dyMm }));
}

/**
 * The persistent anchor for one field, captured from its measured footprint.
 *
 * The offset is the preset point of the footprint minus the field's own anchor,
 * so re-projecting is `target preset point − offset`: a pure calculation the
 * reducer can run on a paper resize without a DOM measurement.
 */
export function captureFieldAnchor(
  box: FieldBox,
  anchorVisualMm: { xMm: number; yMm: number },
  preset: FieldPositionPreset,
  target: FieldPositionTarget,
): FieldAnchor {
  const pinned = presetPointMm(boxRect(box), preset);
  return {
    preset,
    target,
    offsetXMm: Number((pinned.xMm - anchorVisualMm.xMm).toFixed(6)),
    offsetYMm: Number((pinned.yMm - anchorVisualMm.yMm).toFixed(6)),
  };
}

const clampFraction = (value: number) => Math.max(0, Math.min(1, value));

/**
 * The preset whose point a rectangle currently sits nearest to inside `target`.
 *
 * Dragging a field that carries an anchor cannot preserve that anchor by
 * translation: the offset describes a fixed corner relationship, so a field
 * dragged to the centre would jump back to its pinned corner on the next paper
 * or cell resize. Re-capturing means choosing the relationship the field is
 * actually in now — centre, say — and measuring its offset against that, which
 * is what this decides.
 */
export function nearestPositionPreset(
  rect: PlacementRectMm,
  target: PlacementRectMm,
): FieldPositionPreset {
  const fraction = (start: number, size: number, targetStart: number, targetSize: number): number => {
    const span = targetSize - size;
    if (span > 1e-6) return clampFraction((start - targetStart) / span);
    // A rectangle wider than its target has no room to slide: its nearer edge wins.
    return start + size / 2 < targetStart + targetSize / 2 ? 0 : 1;
  };
  const nearest = (value: number): 0 | 0.5 | 1 => (value < 0.25 ? 0 : value < 0.75 ? 0.5 : 1);
  const x = nearest(fraction(rect.xMm, rect.widthMm, target.xMm, target.widthMm));
  const y = nearest(fraction(rect.yMm, rect.heightMm, target.yMm, target.heightMm));
  return POSITION_PRESETS.find((preset) => {
    const fractions = POSITION_PRESET_FRACTIONS[preset];
    return fractions.xMm === x && fractions.yMm === y;
  }) ?? 'top-left';
}

export interface AnchorRebaseInput {
  anchor: FieldAnchor;
  /** The field's footprint when the manual move began, in design-canvas millimetres. */
  footprintMm: PlacementRectMm;
  /** The field's own anchor point when the move began. */
  anchorVisualBefore: { xMm: number; yMm: number };
  /** The field's own anchor point after the move. */
  anchorVisualAfter: { xMm: number; yMm: number };
  form: PaperForm;
}

/**
 * An anchor re-captured after the operator moved its field by hand.
 *
 * A drag translates the field and its footprint by the same delta, so the
 * stored offset is invariant under a move — which is exactly why a manual move
 * used to be thrown away by the next resize. Re-capturing therefore re-picks the
 * preset the footprint now sits at (see `nearestPositionPreset`) and stores the
 * offset against it, so the next paper or cell resize keeps the field where the
 * operator put it instead of pulling it back to the old corner.
 */
export function rebaseAnchorAfterMove(input: AnchorRebaseInput): FieldAnchor {
  const { anchor, footprintMm, anchorVisualBefore, anchorVisualAfter, form } = input;
  const moved: PlacementRectMm = {
    xMm: footprintMm.xMm + (anchorVisualAfter.xMm - anchorVisualBefore.xMm),
    yMm: footprintMm.yMm + (anchorVisualAfter.yMm - anchorVisualBefore.yMm),
    widthMm: footprintMm.widthMm,
    heightMm: footprintMm.heightMm,
  };
  const target = positionTargetRectMm(form, anchor.target) ?? printableRectMm(form);
  const preset = nearestPositionPreset(moved, target);
  const pinned = presetPointMm(moved, preset);
  return {
    preset,
    target: anchor.target,
    offsetXMm: Number((pinned.xMm - anchorVisualAfter.xMm).toFixed(6)),
    offsetYMm: Number((pinned.yMm - anchorVisualAfter.yMm).toFixed(6)),
  };
}

/** The anchor's position on the upright canvas that preserves `anchor` on `form`. */export function anchoredVisualPointMm(
  anchor: FieldAnchor,
  form: PaperForm,
): { xMm: number; yMm: number } {
  // A cell anchor on a profile whose tiling was switched off falls back to the
  // printable area: the relationship is kept against the surface that still
  // exists, rather than freezing the field where the cell used to be.
  const target = positionTargetRectMm(form, anchor.target) ?? printableRectMm(form);
  const pinned = presetPointMm(target, anchor.preset);
  const printable = printableRectMm(form);
  return {
    xMm: clamp(pinned.xMm - anchor.offsetXMm, printable.xMm, printable.xMm + printable.widthMm),
    yMm: clamp(pinned.yMm - anchor.offsetYMm, printable.yMm, printable.yMm + printable.heightMm),
  };
}

/**
 * The stored printable position that keeps `anchor`'s relationship on `form`.
 *
 * Rounded to the editor's 0.1 mm resolution, like every other committed move,
 * so a resize cannot leave sub-visible float noise in the profile.
 */
export function anchoredPrintablePosition(
  anchor: FieldAnchor,
  form: PaperForm,
): { xMm: number; yMm: number } {
  const geometry = getVisualPaperGeometry(form);
  const visual = anchoredVisualPointMm(anchor, form);
  const printable = mapVisualPointToPrintable(visual.xMm, visual.yMm, geometry);
  return {
    xMm: Number(Math.max(0, Math.min(geometry.sourcePrintableWidthMm, printable.xMm)).toFixed(1)),
    yMm: Number(Math.max(0, Math.min(geometry.sourcePrintableHeightMm, printable.yMm)).toFixed(1)),
  };
}

/**
 * Re-project every anchored field of `fields` for a new paper/cell geometry.
 *
 * Fields without an anchor are returned untouched: free positioning is the
 * promise that a resize never rewrites saved coordinates.
 */
export function anchoredFieldPatches(
  fields: readonly Pick<DynamicField, 'id' | 'anchor'>[],
  form: PaperForm,
): { id: string; patch: Pick<DynamicField, 'xMm' | 'yMm'> }[] {
  return fields.flatMap((field) => (
    isUsableFieldAnchor(field.anchor)
      ? [{ id: field.id, patch: anchoredPrintablePosition(field.anchor, form) }]
      : []
  ));
}
