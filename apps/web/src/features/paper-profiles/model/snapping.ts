/**
 * Smart alignment and snapping: one decision, in one place.
 *
 * Every pointer pipeline that can move a field — drag, resize, keyboard nudge
 * and the rotation grip — asks this module what the pointer *means*, so the six
 * toggles in the canvas options are honoured in exactly one implementation and
 * a disabled toggle can never leak a snap through a second path.
 *
 * Coordinates are design-canvas millimetres from the printable-area origin (the
 * same space the canvas draws in), and the footprint of the thing being moved is
 * the transformed box from `fieldFootprintMm` — a turned field snaps by the
 * rectangle it draws, not by its anchor. A snap always reports *why* it happened
 * (`SnapGuideMm[]`), and the canvas draws those guides instead of inventing a
 * line from the selection anchor.
 */

import type { QuarterTurn } from '@printerops/shared';
import { normaliseFieldRotation } from '@printerops/shared';
import type { PlacementRectMm } from './fieldPlacement.js';

/** How close a pointer has to be before a line captures it, in millimetres. */
export const SNAP_THRESHOLD_MM = 2;

/**
 * The six independent snap switches, persisted in the canvas options.
 *
 * `smartGuides` is the visible explanation: while it is on, every captured snap
 * draws the line it snapped to. Turning it off keeps the coordinates the same
 * and removes the guides, which is what "no guides" means to an operator.
 */
export interface SnapOptions {
  smartGuides: boolean;
  snapToPaper: boolean;
  snapToPrintable: boolean;
  snapToFields: boolean;
  snapToGrid: boolean;
  rotationSnapping: boolean;
}

/** Guides on, snapping to the printable area and to other fields: the useful default. */
export const DEFAULT_SNAP_OPTIONS: SnapOptions = {
  smartGuides: true,
  snapToPaper: true,
  snapToPrintable: true,
  snapToFields: true,
  snapToGrid: false,
  rotationSnapping: true,
};

/** Read a persisted options object (which may predate these switches). */
export function snapOptionsOf(options: Partial<SnapOptions> | undefined): SnapOptions {
  return {
    smartGuides: options?.smartGuides ?? DEFAULT_SNAP_OPTIONS.smartGuides,
    snapToPaper: options?.snapToPaper ?? DEFAULT_SNAP_OPTIONS.snapToPaper,
    snapToPrintable: options?.snapToPrintable ?? DEFAULT_SNAP_OPTIONS.snapToPrintable,
    snapToFields: options?.snapToFields ?? DEFAULT_SNAP_OPTIONS.snapToFields,
    snapToGrid: options?.snapToGrid ?? DEFAULT_SNAP_OPTIONS.snapToGrid,
    rotationSnapping: options?.rotationSnapping ?? DEFAULT_SNAP_OPTIONS.rotationSnapping,
  };
}

export type SnapKind = 'field' | 'printable' | 'paper' | 'grid';

/** A guide line, in design-canvas millimetres, with the span it was drawn over. */
export interface SnapGuideMm {
  axis: 'x' | 'y';
  /** The line the field snapped to. */
  positionMm: number;
  kind: SnapKind;
  /** Start of the span the guide covers on the other axis. */
  fromMm: number;
  toMm: number;
}

/** What the point is snapped against. Every target is optional so a caller can offer only what it has. */
export interface SnapContext {
  options: Partial<SnapOptions> | undefined;
  /** Distance that counts as "on the line"; defaults to `SNAP_THRESHOLD_MM`. */
  thresholdMm?: number;
  /**
   * Footprint of the moving content as an offset from the snapped point:
   * `xMm`/`yMm` are the footprint's left/top minus the point.
   */
  footprint?: PlacementRectMm;
  /** The whole sheet, relative to the printable-area origin. */
  paper?: PlacementRectMm;
  /** The printable area, relative to its own origin. */
  printable?: PlacementRectMm;
  /** Other fields' footprints, excluding everything being moved. */
  fields?: readonly { id: string; rect: PlacementRectMm }[];
  /** Grid line interval in millimetres; a non-positive value means no grid. */
  gridMm?: number;
}

export interface SnapResult {
  xMm: number;
  yMm: number;
  snappedX: boolean;
  snappedY: boolean;
  guides: SnapGuideMm[];
}

interface LineCandidate {
  kind: SnapKind;
  positionMm: number;
  fromMm: number;
  toMm: number;
}

interface AxisSnap {
  deltaMm: number;
  guide: Omit<SnapGuideMm, 'axis'>;
}

const EPSILON = 1e-9;

/** Candidate lines across the X axis, with the Y span each one covers. */
function xCandidates(context: SnapContext, options: SnapOptions): LineCandidate[] {
  const lines: LineCandidate[] = [];
  if (options.snapToFields && context.fields) {
    for (const field of context.fields) {
      const { rect } = field;
      const fromMm = rect.yMm;
      const toMm = rect.yMm + rect.heightMm;
      lines.push(
        { kind: 'field', positionMm: rect.xMm, fromMm, toMm },
        { kind: 'field', positionMm: rect.xMm + rect.widthMm / 2, fromMm, toMm },
        { kind: 'field', positionMm: rect.xMm + rect.widthMm, fromMm, toMm },
      );
    }
  }
  if (options.snapToPrintable && context.printable) {
    const rect = context.printable;
    lines.push(
      { kind: 'printable', positionMm: rect.xMm, fromMm: rect.yMm, toMm: rect.yMm + rect.heightMm },
      { kind: 'printable', positionMm: rect.xMm + rect.widthMm, fromMm: rect.yMm, toMm: rect.yMm + rect.heightMm },
    );
  }
  if (options.snapToPaper && context.paper) {
    const rect = context.paper;
    lines.push(
      { kind: 'paper', positionMm: rect.xMm, fromMm: rect.yMm, toMm: rect.yMm + rect.heightMm },
      { kind: 'paper', positionMm: rect.xMm + rect.widthMm, fromMm: rect.yMm, toMm: rect.yMm + rect.heightMm },
    );
  }
  if (options.snapToGrid && context.printable && (context.gridMm ?? 0) > 0) {
    const rect = context.printable;
    const step = context.gridMm as number;
    // Grid lines are anchored on the printable origin, the space fields live in.
    for (let index = 0; index * step <= rect.widthMm + EPSILON; index += 1) {
      lines.push({ kind: 'grid', positionMm: rect.xMm + index * step, fromMm: rect.yMm, toMm: rect.yMm + rect.heightMm });
    }
  }
  return lines;
}

/** Candidate lines across the Y axis, with the X span each one covers. */
function yCandidates(context: SnapContext, options: SnapOptions): LineCandidate[] {
  const lines: LineCandidate[] = [];
  if (options.snapToFields && context.fields) {
    for (const field of context.fields) {
      const { rect } = field;
      const fromMm = rect.xMm;
      const toMm = rect.xMm + rect.widthMm;
      lines.push(
        { kind: 'field', positionMm: rect.yMm, fromMm, toMm },
        { kind: 'field', positionMm: rect.yMm + rect.heightMm / 2, fromMm, toMm },
        { kind: 'field', positionMm: rect.yMm + rect.heightMm, fromMm, toMm },
      );
    }
  }
  if (options.snapToPrintable && context.printable) {
    const rect = context.printable;
    lines.push(
      { kind: 'printable', positionMm: rect.yMm, fromMm: rect.xMm, toMm: rect.xMm + rect.widthMm },
      { kind: 'printable', positionMm: rect.yMm + rect.heightMm, fromMm: rect.xMm, toMm: rect.xMm + rect.widthMm },
    );
  }
  if (options.snapToPaper && context.paper) {
    const rect = context.paper;
    lines.push(
      { kind: 'paper', positionMm: rect.yMm, fromMm: rect.xMm, toMm: rect.xMm + rect.widthMm },
      { kind: 'paper', positionMm: rect.yMm + rect.heightMm, fromMm: rect.xMm, toMm: rect.xMm + rect.widthMm },
    );
  }
  if (options.snapToGrid && context.printable && (context.gridMm ?? 0) > 0) {
    const rect = context.printable;
    const step = context.gridMm as number;
    for (let index = 0; index * step <= rect.heightMm + EPSILON; index += 1) {
      lines.push({ kind: 'grid', positionMm: rect.yMm + index * step, fromMm: rect.xMm, toMm: rect.xMm + rect.widthMm });
    }
  }
  return lines;
}

/**
 * The nearest line for one axis, or null when nothing is within the threshold.
 *
 * The three moving edges (start, centre, end) are all candidates, so a field
 * can align its left edge, its centre or its right edge with any line — the
 * behaviour every alignment tool has. Ties resolve in the order the candidates
 * are built (fields, printable, paper, grid): the most specific target wins.
 */
function nearestSnap(
  movingEdges: readonly number[],
  movingSpan: { fromMm: number; toMm: number },
  lines: readonly LineCandidate[],
  thresholdMm: number,
): AxisSnap | null {
  let best: AxisSnap | null = null;
  for (const line of lines) {
    for (const edge of movingEdges) {
      const deltaMm = line.positionMm - edge;
      if (Math.abs(deltaMm) > thresholdMm + EPSILON) continue;
      if (best !== null && Math.abs(deltaMm) >= Math.abs(best.deltaMm) - EPSILON) continue;
      best = {
        deltaMm,
        guide: {
          positionMm: line.positionMm,
          kind: line.kind,
          fromMm: Math.min(line.fromMm, movingSpan.fromMm),
          toMm: Math.max(line.toMm, movingSpan.toMm),
        },
      };
    }
  }
  return best;
}

/**
 * Resolve a pointer position against the enabled snap targets.
 *
 * With every target switched off the point comes back exactly as it went in —
 * the promise that a disabled snap never moves a field. Otherwise the nearest
 * line wins per axis, the point moves by that distance, and the guides that
 * explain both moves are returned (unless `smartGuides` is off, which is the
 * toggle for showing them).
 */
export function snapPoint(
  point: { xMm: number; yMm: number },
  context: SnapContext,
): SnapResult {
  const options = snapOptionsOf(context.options);
  const thresholdMm = context.thresholdMm ?? SNAP_THRESHOLD_MM;
  const footprint = context.footprint ?? { xMm: 0, yMm: 0, widthMm: 0, heightMm: 0 };
  const left = point.xMm + footprint.xMm;
  const top = point.yMm + footprint.yMm;
  const movingX = [left, left + footprint.widthMm / 2, left + footprint.widthMm];
  const movingY = [top, top + footprint.heightMm / 2, top + footprint.heightMm];
  const xSnap = nearestSnap(
    movingX,
    { fromMm: top, toMm: top + footprint.heightMm },
    xCandidates(context, options),
    thresholdMm,
  );
  const ySnap = nearestSnap(
    movingY,
    { fromMm: left, toMm: left + footprint.widthMm },
    yCandidates(context, options),
    thresholdMm,
  );
  // Only a guide that describes a snap that actually happened is drawn; the
  // smartGuides switch is what an operator turns off to stop seeing them.
  const guides: SnapGuideMm[] = options.smartGuides
    ? [
        ...(xSnap ? [{ axis: 'x' as const, ...xSnap.guide }] : []),
        ...(ySnap ? [{ axis: 'y' as const, ...ySnap.guide }] : []),
      ]
    : [];
  return {
    xMm: xSnap ? point.xMm + xSnap.deltaMm : point.xMm,
    yMm: ySnap ? point.yMm + ySnap.deltaMm : point.yMm,
    snappedX: xSnap !== null,
    snappedY: ySnap !== null,
    guides,
  };
}

/**
 * The footprint offset of a measured box around the anchor it is dragged by.
 *
 * A group drag carries one union box, so the whole selection snaps as one piece
 * rather than each field fighting for its own line.
 */
export function snapFootprintForBoxes(
  boxes: readonly PlacementRectMm[],
  anchorVisualMm: { xMm: number; yMm: number },
): PlacementRectMm {
  if (boxes.length === 0) return { xMm: 0, yMm: 0, widthMm: 0, heightMm: 0 };
  const left = Math.min(...boxes.map((box) => box.xMm));
  const top = Math.min(...boxes.map((box) => box.yMm));
  const right = Math.max(...boxes.map((box) => box.xMm + box.widthMm));
  const bottom = Math.max(...boxes.map((box) => box.yMm + box.heightMm));
  return {
    xMm: left - anchorVisualMm.xMm,
    yMm: top - anchorVisualMm.yMm,
    widthMm: right - left,
    heightMm: bottom - top,
  };
}

/** An angle folded into [0, 360). */
export function normaliseAngleDegrees(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return ((value % 360) + 360) % 360;
}

export interface RotationDragResult {
  /**
   * The angle the canvas should draw while the drag lasts. With rotation
   * snapping on this is a quarter turn; with it off it follows the pointer.
   */
  previewDegrees: number;
  /** The value the drag would store: always a quarter turn (the model's vocabulary). */
  rotation: QuarterTurn;
  /** True when the pointer position was not already exactly on a quarter turn. */
  snapped: boolean;
}

/**
 * The quarter turn (or free preview angle) a rotation drag has reached.
 *
 * `FieldRotation` in @printerops/domain stores quarter turns only, because that
 * is all a thermal transport can print. Rotation snapping is therefore about the
 * *drag*: on, the preview detents at 0/90/180/270; off, the preview follows the
 * pointer and the released angle is normalised to the nearest quarter turn, which
 * the inspector already states in words.
 */
export function rotationDragResult(
  startRotation: unknown,
  startAngleDeg: number,
  angleDeg: number,
  snap: boolean,
): RotationDragResult {
  const previewDegrees = normaliseAngleDegrees(
    normaliseFieldRotation(startRotation) + (angleDeg - startAngleDeg),
  );
  const rotation = normaliseFieldRotation(previewDegrees);
  if (snap) {
    return {
      previewDegrees: rotation,
      rotation,
      snapped: Math.abs(previewDegrees - rotation) > EPSILON,
    };
  }
  return {
    previewDegrees,
    rotation,
    snapped: Math.abs(previewDegrees - rotation) > EPSILON,
  };
}

/**
 * The coordinate a pointer drag commits, in millimetres.
 *
 * A pointer is analog: hundredths of a millimetre are kept so a disabled snap
 * leaves exactly the coordinate the pointer dictates (a drag to 10.37 mm stores
 * 10.37 mm, not the nearest tenth). Two decimals is still a document precision -
 * it removes the float noise of px ÷ scale without quantising the move. Keyboard
 * nudges keep their own 0.1 mm step, which is a key repeat, not a pointer.
 */
export function commitDragCoord(valueMm: number): number {
  if (!Number.isFinite(valueMm)) return 0;
  return Number(valueMm.toFixed(2));
}

/** The switches, in the order the inspector shows them. */
export const SNAP_KEYS: readonly (keyof SnapOptions)[] = [
  'smartGuides', 'snapToPaper', 'snapToPrintable', 'snapToFields', 'snapToGrid', 'rotationSnapping',
];

const SNAP_STORAGE_KEY = 'printops.paperStudio.snapOptions';

/**
 * The snap switches the operator last chose.
 *
 * Persisted next to the rest of the canvas options so a reload does not silently
 * re-enable snapping somebody turned off. Storage is optional: a blocked
 * localStorage must never break the editor, so every failure is "use defaults".
 */
export function loadSnapOptions(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Partial<SnapOptions> {
  try {
    const raw = storage?.getItem(SNAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const loaded: Partial<SnapOptions> = {};
    for (const key of SNAP_KEYS) {
      if (typeof parsed[key] === 'boolean') loaded[key] = parsed[key] as boolean;
    }
    return loaded;
  } catch {
    return {};
  }
}

/** Store the six switches; anything unreadable keeps the current session's values. */
export function saveSnapOptions(
  options: Partial<SnapOptions> | undefined,
  storage?: Pick<Storage, 'setItem'>,
): void {
  try {
    const resolved = snapOptionsOf(options);
    const stored: Partial<SnapOptions> = {};
    for (const key of SNAP_KEYS) stored[key] = resolved[key];
    (storage ?? globalThis.localStorage).setItem(SNAP_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage is optional: a blocked localStorage must not break the editor.
  }
}
