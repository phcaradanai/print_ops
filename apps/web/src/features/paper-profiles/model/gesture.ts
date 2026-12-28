/**
 * Direct-manipulation gesture rules for the paper canvas.
 *
 * One place decides what a press *means*: a press inside a field is a move, a
 * press on one of the eight grips drawn outside the field is a resize, a press
 * on the rotation grip is a rotation, and nothing at all reaches the document
 * until the pointer has travelled past the drag threshold. The canvas reads the
 * same constants for the grip geometry it renders, and the interaction hooks
 * read the same predicates, so the DOM and the state machine cannot drift apart:
 * a grip that sat over the field (the old 22 px / 6 px negative-inset defect) is
 * impossible to reintroduce without failing the gesture tests.
 *
 * Everything here is pure and layout-free, so the gesture state machine can be
 * unit-tested without a browser: `getBoundingClientRect` only supplies boxes to
 * these functions.
 */

import { normaliseFieldRotation } from '@printerops/shared';

/** Pointer travel, in screen px, before a press becomes a document edit. */
export const DRAG_THRESHOLD_PX = 3;

/** Side of the square corner handle, in screen px (the whole hit area). */
export const GRIP_HIT_PX = 12;

/** Gap between the field's content box and the nearest grip edge, in screen px. */
export const GRIP_GAP_PX = 6;

/**
 * A press this far inside the content box is always a move, never a grip.
 *
 * The grips are drawn entirely outside the content box, so this guard is the
 * belt-and-braces half of "the field interior wins over any grip": even if a
 * stylesheet or a rotated bounding box ever overlaps them again, a press on the
 * field itself can never start a resize or a rotation.
 */
export const FIELD_INTERIOR_INSET_PX = 1;

export interface ClientPoint {
  clientX: number;
  clientY: number;
}

/** A screen-space rectangle, as `getBoundingClientRect` reports it. */
export interface BoxPx {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A corner a pointer grip is drawn at, in the field layer's own frame. */
export type GripCorner = 'bottom-left' | 'bottom-right' | 'top-right';

/** Which corner the resize handle uses: the side the box grows away from its anchor. */
export function resizeHandleCorner(field: { align: 'left' | 'center' | 'right' }): 'bottom-left' | 'bottom-right' {
  return field.align === 'right' ? 'bottom-left' : 'bottom-right';
}

/** The rotation grip sits on the top-right corner, clear of the text. */
export const ROTATE_GRIP_CORNER: GripCorner = 'top-right';

/** True when `point` lies inside `box` (edges included). */
export function pointInBox(point: ClientPoint, box: BoxPx): boolean {
  return point.clientX >= box.left
    && point.clientX <= box.left + box.width
    && point.clientY >= box.top
    && point.clientY <= box.top + box.height;
}

export interface GripStyle {
  position: 'absolute';
  width: number;
  height: number;
  touchAction: 'none';
  borderWidth?: number;
  borderRadius?: number;
  /** Numbers are percentages-of-nothing px; a string is a CSS length such as `50%`. */
  left?: number | string;
  right?: number | string;
  top?: number | string;
  bottom?: number | string;
  transform: string;
}

/**
 * The inline geometry of one grip, relative to the content box it belongs to.
 *
 * The handle is placed wholly outside the box: `GRIP_GAP_PX` of air between the
 * box edge and the nearest handle edge, so the interior is never covered — a
 * press on the first glyph, or on the lower-left corner of a short label, is a
 * move. `transform` percentages are the handle's own size, which is why the
 * inline style, not a stylesheet, owns the geometry.
 */
export function gripStyle(corner: GripCorner): GripStyle {
  const base: GripStyle = {
    position: 'absolute',
    width: GRIP_HIT_PX,
    height: GRIP_HIT_PX,
    touchAction: 'none',
    transform: '',
  };
  if (corner === 'bottom-left') {
    return { ...base, left: 0, bottom: 0, transform: `translate(calc(-100% - ${GRIP_GAP_PX}px), 50%)` };
  }
  if (corner === 'bottom-right') {
    return { ...base, right: 0, bottom: 0, transform: `translate(calc(100% + ${GRIP_GAP_PX}px), 50%)` };
  }
  return { ...base, top: 0, right: 0, transform: `translate(calc(100% + ${GRIP_GAP_PX}px), -50%)` };
}

/**
 * Constant screen-size rotation grip scaled inversely with viewport zoom.
 * Falls back to legacy `gripStyle` when `zoom` is omitted (for unit contracts).
 */
export function scaledRotateGripStyle(corner: GripCorner, zoom?: number): GripStyle {
  if (zoom === undefined) return gripStyle(corner);
  const z = zoom > 0 ? zoom : 1;
  const size = 14 / z;
  const gap = 15 / z;
  const base: GripStyle = {
    position: 'absolute',
    width: size,
    height: size,
    touchAction: 'none',
    borderWidth: 1.5 / z,
    transform: '',
  };
  if (corner === 'bottom-left') {
    return { ...base, left: 0, bottom: 0, transform: `translate(calc(-100% - ${gap}px), 50%)` };
  }
  if (corner === 'bottom-right') {
    return { ...base, right: 0, bottom: 0, transform: `translate(calc(100% + ${gap}px), 50%)` };
  }
  return { ...base, top: 0, right: 0, transform: `translate(calc(100% + ${gap}px), -50%)` };
}

/**
 * Where a grip's box lands, in px from the content box's top-left corner.
 *
 * Mirrors `gripStyle` exactly; the geometry test asserts the result never
 * covers the content box interior (`overlapPx` stays 0).
 */
export function gripBoxPx(corner: GripCorner, boxWidthPx: number, boxHeightPx: number): BoxPx {
  const width = GRIP_HIT_PX;
  const height = GRIP_HIT_PX;
  if (corner === 'bottom-left') {
    return {
      left: -GRIP_GAP_PX - width,
      top: boxHeightPx - height / 2,
      width,
      height,
    };
  }
  if (corner === 'bottom-right') {
    return {
      left: boxWidthPx + GRIP_GAP_PX,
      top: boxHeightPx - height / 2,
      width,
      height,
    };
  }
  return {
    left: boxWidthPx + GRIP_GAP_PX,
    top: -height / 2,
    width,
    height,
  };
}

/**
 * Area of the content box a grip covers, in px².
 *
 * Zero with the shipped geometry; the threshold in the test is 4 px of overlap
 * on either axis (the brief's "not overlapping more than ~4 px").
 */
export function gripInteriorOverlapPx(corner: GripCorner, boxWidthPx: number, boxHeightPx: number): number {
  const grip = gripBoxPx(corner, boxWidthPx, boxHeightPx);
  const overlapX = Math.min(grip.left + grip.width, boxWidthPx) - Math.max(grip.left, 0);
  const overlapY = Math.min(grip.top + grip.height, boxHeightPx) - Math.max(grip.top, 0);
  if (overlapX <= 0 || overlapY <= 0) return 0;
  return overlapX * overlapY;
}

/**
 * True when a press is on the field itself rather than on a grip that happens
 * to sit over it: the grip handlers defer to the field's move surface then.
 */
export function pressIsFieldInterior(
  point: ClientPoint,
  contentBox: BoxPx,
  insetPx = FIELD_INTERIOR_INSET_PX,
): boolean {
  return pointInBox(point, {
    left: contentBox.left + insetPx,
    top: contentBox.top + insetPx,
    width: Math.max(0, contentBox.width - insetPx * 2),
    height: Math.max(0, contentBox.height - insetPx * 2),
  });
}

/**
 * Whether the pointer has travelled far enough to start editing the document.
 *
 * Below this a press-and-release (or trackpad jitter) must leave the document —
 * and the undo stack — untouched; with snapping on, it also keeps a click from
 * teleporting a field by up to the 2 mm snap distance.
 */
export function exceedsDragThreshold(
  from: { clientX: number; clientY: number },
  to: { clientX: number; clientY: number },
  thresholdPx = DRAG_THRESHOLD_PX,
): boolean {
  return Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY) >= thresholdPx;
}

/**
 * What a corner-handle drag may change once it starts.
 *
 * Symbols (and text that has an explicit box width) resize on both axes. Text
 * without a box has no width to resize, so a horizontal-first drag becomes a
 * move instead of a silent no-op: the handle is outside the box, and dragging
 * it sideways moves the field like any other press on it. Vertical-first drags
 * keep scaling the font size.
 */
export type ResizeIntent = 'both' | 'height' | 'move';

export function resizeIntent(dxPx: number, dyPx: number, canResizeWidth: boolean): ResizeIntent {
  if (canResizeWidth) return 'both';
  return Math.abs(dxPx) > Math.abs(dyPx) ? 'move' : 'height';
}

// ── The eight resize grips ───────────────────────────────────────────
//
// A selected field carries eight pointer grips: four corners and four edge
// midpoints, each named after the edge it drags (`nw`, `n`, `ne`, `e`, `se`, `s`,
// `sw`, `w`). The names are the field's own axes, not the screen's: the whole
// grip layer sits inside the turned field content (`pp-canvas-field__content`),
// so on a 90°-turned field the `n` grip is *drawn* on the right while it still
// edits the field's height. Only the cursor has to be turned by hand
// (`resizeGripCursor`), because a CSS transform does not rotate the pointer
// cursor the browser resolves for an element.
//
// Every grip is 12 px and sits wholly outside the printed box, keeping the
// original `GRIP_GAP_PX` of air: the handle's nearest edge is 6 px from the box,
// and its centre is therefore `GRIP_GAP_PX + GRIP_HIT_PX / 2` outside. The
// content is never covered, so a press on the field is always a move (see
// `pressIsFieldInterior`), and `resizeGripBoxPx` is the arithmetic twin of
// `resizeGripStyle` so the geometry test can prove that without a browser.

/**
 * A pointer resize grip, named for the edge of the field's own box it drags.
 *
 * The eight names are also the DOM order the canvas renders them in (clockwise
 * from the top-left corner), so a test can compare `[data-grip]` values against
 * `RESIZE_GRIPS` directly.
 */
export type ResizeGrip = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** The eight resize grips, clockwise from the top-left corner. */
export const RESIZE_GRIPS: readonly ResizeGrip[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** True for one of the eight resize grips (as stored in a grip's `data-grip`). */
export function isResizeGrip(value: unknown): value is ResizeGrip {
  return typeof value === 'string' && (RESIZE_GRIPS as readonly string[]).includes(value);
}

/** Which edge of the box a grip drags, in the field's own axes. */
export interface ResizeGripAxes {
  /** -1 = the leading (left) edge, 0 = neither, +1 = the trailing (right) edge. */
  xMm: -1 | 0 | 1;
  /** -1 = the top edge, 0 = neither, +1 = the bottom edge. */
  yMm: -1 | 0 | 1;
}

const RESIZE_GRIP_AXES: Record<ResizeGrip, ResizeGripAxes> = {
  nw: { xMm: -1, yMm: -1 },
  n: { xMm: 0, yMm: -1 },
  ne: { xMm: 1, yMm: -1 },
  e: { xMm: 1, yMm: 0 },
  se: { xMm: 1, yMm: 1 },
  s: { xMm: 0, yMm: 1 },
  sw: { xMm: -1, yMm: 1 },
  w: { xMm: -1, yMm: 0 },
};

/** The edges a grip drags: a corner drags two, an edge midpoint one. */
export function resizeGripAxes(grip: ResizeGrip): ResizeGripAxes {
  return RESIZE_GRIP_AXES[grip];
}

/** The grip the pre-eight-grip canvas drew: the corner opposite the anchor. */
export function legacyResizeGrip(align: 'left' | 'center' | 'right'): ResizeGrip {
  return align === 'right' ? 'sw' : 'se';
}

type ResizeCursor = 'ns-resize' | 'ew-resize' | 'nwse-resize' | 'nesw-resize';

/** The cursor a grip shows when the field is upright. */
const RESIZE_GRIP_CURSOR: Record<ResizeGrip, ResizeCursor> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
};

/** The grip one quarter turn further clockwise in the field's drawn frame. */
const RESIZE_GRIP_CLOCKWISE: Record<ResizeGrip, ResizeGrip> = {
  nw: 'ne',
  n: 'e',
  ne: 'se',
  e: 's',
  se: 'sw',
  s: 'w',
  sw: 'nw',
  w: 'n',
};

/**
 * The grip a turned field actually draws at that side.
 *
 * The layer rotates, so `n` on a field turned 90° clockwise appears on the
 * right: `ne` in screen terms. Used only to pick the cursor, which the browser
 * resolves in screen space and does not rotate with the element.
 */
export function rotateResizeGrip(grip: ResizeGrip, rotation?: unknown): ResizeGrip {
  const turns = Math.round(normaliseFieldRotation(rotation) / 90) % 4;
  let current = grip;
  for (let index = 0; index < turns; index += 1) current = RESIZE_GRIP_CLOCKWISE[current];
  return current;
}

/** The cursor a grip shows for a field in this rotation: `ns`/`ew` swap at 90°. */
export function resizeGripCursor(grip: ResizeGrip, rotation?: unknown): string {
  return RESIZE_GRIP_CURSOR[rotateResizeGrip(grip, rotation)];
}

/** Where a resize grip hangs off the printed box, as a CSS position fragment. */
const RESIZE_GRIP_POSITION: Record<
  ResizeGrip,
  { x: 'leading' | 'centre' | 'trailing'; y: 'leading' | 'centre' | 'trailing' }
> = {
  nw: { x: 'leading', y: 'leading' },
  n: { x: 'centre', y: 'leading' },
  ne: { x: 'trailing', y: 'leading' },
  e: { x: 'trailing', y: 'centre' },
  se: { x: 'trailing', y: 'trailing' },
  s: { x: 'centre', y: 'trailing' },
  sw: { x: 'leading', y: 'trailing' },
  w: { x: 'leading', y: 'centre' },
};

/** Offsets that push a grip wholly outside the box, `GRIP_GAP_PX` clear of it. */
const GRIP_OUTSIDE_PX = GRIP_GAP_PX;
const GRIP_BEYOND_PX = GRIP_GAP_PX + GRIP_HIT_PX;

/**
 * The inline geometry of one resize grip, relative to the printed box.
 *
 * The grip is centred along its edge and pushed out along the edge's normal, so
 * it never overlaps the content: each grip's nearest box-facing edge keeps
 * `GRIP_GAP_PX` of air (well over the 2 px floor), and its centre sits
 * `GRIP_GAP_PX + GRIP_HIT_PX / 2` outside the box. Because the grips live inside
 * the field's own (turned) layer, this local placement is carried by the
 * field's rotation for free.
 */
export function resizeGripStyle(grip: ResizeGrip): GripStyle {
  const base: GripStyle = {
    position: 'absolute',
    width: GRIP_HIT_PX,
    height: GRIP_HIT_PX,
    touchAction: 'none',
    transform: '',
  };
  const beyond = `calc(100% + ${GRIP_OUTSIDE_PX}px)`;
  const behind = `calc(-100% - ${GRIP_OUTSIDE_PX}px)`;
  const position = RESIZE_GRIP_POSITION[grip];
  const style: GripStyle = { ...base };
  if (position.x === 'leading') style.left = 0;
  else if (position.x === 'trailing') style.right = 0;
  else style.left = '50%';
  if (position.y === 'leading') style.top = 0;
  else if (position.y === 'trailing') style.bottom = 0;
  else style.top = '50%';
  const x = position.x === 'leading' ? behind : position.x === 'trailing' ? beyond : '-50%';
  const y = position.y === 'leading' ? behind : position.y === 'trailing' ? beyond : '-50%';
  style.transform = `translate(${x}, ${y})`;
  return style;
}

/**
 * Constant screen-size resize grips scaled inversely with viewport zoom.
 * Uses square 9px corners and sleek 15x6mm edge pills like Figma/Canva, staying
 * strictly outside the field box. Falls back to `resizeGripStyle` when `zoom` is omitted.
 */
export function scaledResizeGripStyle(grip: ResizeGrip, zoom?: number): GripStyle {
  if (zoom === undefined) return resizeGripStyle(grip);
  const z = zoom > 0 ? zoom : 1;
  const position = RESIZE_GRIP_POSITION[grip];
  const isCorner = position.x !== 'centre' && position.y !== 'centre';
  const isHorizontalEdge = position.x === 'centre';
  const width = (isCorner ? 9 : isHorizontalEdge ? 15 : 6) / z;
  const height = (isCorner ? 9 : isHorizontalEdge ? 6 : 15) / z;
  const gap = 3 / z;
  const style: GripStyle = {
    position: 'absolute',
    width,
    height,
    touchAction: 'none',
    borderWidth: 1.5 / z,
    borderRadius: (isCorner ? 2 : 999) / z,
    transform: '',
  };
  const beyond = `calc(100% + ${gap}px)`;
  const behind = `calc(-100% - ${gap}px)`;
  if (position.x === 'leading') style.left = 0;
  else if (position.x === 'trailing') style.right = 0;
  else style.left = '50%';
  if (position.y === 'leading') style.top = 0;
  else if (position.y === 'trailing') style.bottom = 0;
  else style.top = '50%';
  const x = position.x === 'leading' ? behind : position.x === 'trailing' ? beyond : '-50%';
  const y = position.y === 'leading' ? behind : position.y === 'trailing' ? beyond : '-50%';
  style.transform = `translate(${x}, ${y})`;
  return style;
}

/**
 * Where a resize grip's box lands, in px from the printed box's top-left corner.
 *
 * Mirrors `resizeGripStyle` exactly; the geometry test asserts every grip's
 * centre is outside the box and its nearest edge keeps `GRIP_GAP_PX` of air.
 */
export function resizeGripBoxPx(grip: ResizeGrip, boxWidthPx: number, boxHeightPx: number): BoxPx {
  const position = RESIZE_GRIP_POSITION[grip];
  const left = position.x === 'leading'
    ? -GRIP_BEYOND_PX
    : position.x === 'trailing' ? boxWidthPx + GRIP_OUTSIDE_PX : (boxWidthPx - GRIP_HIT_PX) / 2;
  const top = position.y === 'leading'
    ? -GRIP_BEYOND_PX
    : position.y === 'trailing' ? boxHeightPx + GRIP_OUTSIDE_PX : (boxHeightPx - GRIP_HIT_PX) / 2;
  return { left, top, width: GRIP_HIT_PX, height: GRIP_HIT_PX };
}

/** Whether a resize grip's centre is outside the box it belongs to. */
export function resizeGripCentreIsOutside(grip: ResizeGrip, boxWidthPx: number, boxHeightPx: number): boolean {
  const box = resizeGripBoxPx(grip, boxWidthPx, boxHeightPx);
  const centreX = box.left + box.width / 2;
  const centreY = box.top + box.height / 2;
  return centreX < 0 || centreX > boxWidthPx || centreY < 0 || centreY > boxHeightPx;
}

/**
 * Area of the printed box a resize grip covers, in px².
 *
 * Zero for all eight handles with the shipped geometry; the test's threshold is
 * the brief's "not overlapping more than ~4 px" on either axis.
 */
export function resizeGripInteriorOverlapPx(grip: ResizeGrip, boxWidthPx: number, boxHeightPx: number): number {
  const box = resizeGripBoxPx(grip, boxWidthPx, boxHeightPx);
  const overlapX = Math.min(box.left + box.width, boxWidthPx) - Math.max(box.left, 0);
  const overlapY = Math.min(box.top + box.height, boxHeightPx) - Math.max(box.top, 0);
  if (overlapX <= 0 || overlapY <= 0) return 0;
  return overlapX * overlapY;
}

/** What one grip drag may change once it starts. `move` is the no-op guard. */
export type ResizeGripIntent = 'both' | 'width' | 'height' | 'move';

/**
 * The axes a grip drag edits, decided once when the drag passes the threshold.
 *
 * A corner edits both axes; an edge midpoint one. A text field without a box
 * width has no horizontal dimension in the model at all, so:
 * - its `e`/`w` grips hand the gesture to the move surface (a predictable move,
 *   never a silent no-op), and
 * - a corner whose drag is horizontal-first does the same, exactly as the
 *   pre-eight-grip corner did (`resizeIntent`); a vertical-first corner still
 *   scales the font size.
 */
export function resizeGripIntent(
  grip: ResizeGrip,
  canResizeWidth: boolean,
  dxPx: number,
  dyPx: number,
): ResizeGripIntent {
  const { xMm, yMm } = resizeGripAxes(grip);
  if (xMm !== 0 && yMm !== 0) {
    if (canResizeWidth) return 'both';
    return Math.abs(dxPx) > Math.abs(dyPx) ? 'move' : 'height';
  }
  if (xMm !== 0) return canResizeWidth ? 'width' : 'move';
  return 'height';
}
