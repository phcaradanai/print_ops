import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { normaliseFieldRotation, type PaperGeometry, type QuarterTurn } from '@printerops/shared';
import { perfBeginCycle } from '../model/perfTrace.js';
import { measureFieldBoxesOnSheet } from '../model/canvasFieldDom.js';
import { exceedsDragThreshold, isResizeGrip, legacyResizeGrip, resizeGripIntent, type ResizeGrip } from '../model/gesture.js';
import { clampGroupDelta, getDesignPaperGeometry, getVisualPaperGeometry, mapPrintablePointToVisual, mapVisualPointToPrintable, nudgePrintablePoint } from '../model/geometry.js';
import {
  canResizeFieldWidth,
  docMmToScreenSheetPoint,
  fieldLocalDelta,
  localToVisualDelta,
  resizeGripPatch,
  resizeShiftKeys,
  screenDeltaToDocDelta,
  screenSheetPointToDocMm,
  visualToPrintableDelta,
} from '../model/fieldGeometry.js';
import { isUsableFieldAnchor, paperRectMm, rebaseAnchorAfterMove, type PlacementRectMm } from '../model/fieldPlacement.js';
import {
  commitDragCoord,
  rotationDragResult,
  SNAP_THRESHOLD_MM,
  snapFootprintForBoxes,
  snapPoint,
  type SnapGuideMm,
  type SnapOptions,
} from '../model/snapping.js';
import type { DynamicField, FieldAnchor, PaperForm } from '../model/types.js';
import type { PaperProfileEditor } from './usePaperProfileEditor.js';

/** The canvas switches a pointer drag needs: the six snap toggles and the grid interval. */
export interface SnapGestureOptions {
  options?: Partial<SnapOptions> | undefined;
  gridMm?: number | undefined;
}

const DEFAULT_GRID_MM = 10;

/** Everything a drag snaps against, captured once when the pointer goes down. */
interface SnapTargets {
  options: Partial<SnapOptions> | undefined;
  paper: PlacementRectMm;
  printable: PlacementRectMm;
  fields: { id: string; rect: PlacementRectMm }[];
  gridMm: number;
}

interface DragSnapPlan extends SnapTargets {
  /** The moving content's footprint, as an offset from the point being dragged. */
  footprint: PlacementRectMm;
}

interface ResizeSnapPlan extends SnapTargets {
  /** The pointer's design-canvas position when the resize began. */
  startXMm: number;
  startYMm: number;
  sheetLeft: number;
  sheetTop: number;
  marginLeftMm: number;
  marginTopMm: number;
  viewRotation: number;
  docWidthMm: number;
  docHeightMm: number;
}

/** One resize drag as it was when the pointer went down. */
interface ResizeStart {
  field: DynamicField;
  /** Which of the eight grips started it; decides which edges the drag moves. */
  grip: ResizeGrip;
  clientX: number;
  clientY: number;
  scale: number;
  /** The printed box height in mm when the drag began (a font-size resize measures against it). */
  heightMm: number;
  sheet: HTMLDivElement | null;
  snap: SnapGestureOptions | undefined;
  captureTarget: Element | null;
  pointerId: number | undefined;
  /** The frame the stored X/Y live in, captured once so every frame converts alike. */
  geometry: PaperGeometry;
  /** The stored keys this drag has written, so Escape can put exactly those back. */
  touched: Set<string>;
  /** Display-only viewport turn when the gesture began. */
  viewRotation: number;
}

/**
 * One pointer gesture's integrity record.
 *
 * The capture target is the element that received `pointerdown`; the pointer is
 * captured on it so a release outside the window still ends the gesture, and the
 * pointer id keeps a second finger from steering the first one. `armed` is the
 * drag threshold: until it turns true the document is not touched at all.
 */
interface GestureHold {
  kind: 'move' | 'resize' | 'rotate';
  pointerId: number | undefined;
  startClientX: number;
  startClientY: number;
  captureTarget: Element | null;
  armed: boolean;
  /**
   * Resize only: which axes this gesture may change once it has started. `both`
   * for a corner of a box that has a width, `width` for a text box's `e`/`w`
   * grip, `height` for every other edge grip. (`move` never reaches here: that
   * drag is promoted before the gesture is armed.)
   */
  axis: 'both' | 'width' | 'height';
}

interface AnchorRebasePlan {
  anchor: FieldAnchor;
  /** The field's footprint when the drag began, design-canvas millimetres. */
  footprintMm: PlacementRectMm;
  /** The field's own anchor point when the drag began. */
  visualBefore: { xMm: number; yMm: number };
}

const clampMm = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// ── Pointer → document conversion ────────────────────────────────────
//
// ONE conversion turns a pointer sample into sheet millimetres, for every
// gesture (drag, resize, rotate) and every device:
//
//     Δmm = Δpx / (baseScale × zoom)        (`data-canvas-scale`)
//
// Mouse, pen and touch all report the same `clientX` / `clientY` pair in CSS
// pixels, and the sheet's own `getBoundingClientRect()` already carries the
// viewport's pan and zoom, so dividing the screen delta by that one effective
// scale is the whole conversion. It reads nothing else — not `pointerType`, not
// `pageX`, not `movementX` — so a swipe of N pixels commits the same millimetres
// whichever device produced it, at 25%, 100%, 400%, and under a flipped or turned
// sheet. `canvasPxToMm` / `sheetPointToClient` below are that one conversion; the
// drag, the resize delta and the rotation pivot all call them, and
// `__tests__/canvasPointerConversion.test.tsx` pins the formula at zoom 1.0,
// 1.404938 (the embedded 141 % fit), 2.14 (the old fullscreen fit) and 4.0.
//
// A drag can still land up to `SNAP_THRESHOLD_MM` away from the pointer: that is
// the smart-guide snap committing a document coordinate, not a conversion error.
// At 141 % a 34 px drag moves the field 6.403 mm and a guide within 2 mm captures
// it (measured: 7.222 mm = the neighbour's centre line at 11.22 mm, 0.819 mm from
// where the pointer lands). The same 34 px at 214 % is only 4.198 mm of document
// travel, which is why the same rows were green at the old fullscreen fit.

/** The part of a `PointerEvent` the document maths needs. */
export interface CanvasPointerSample {
  clientX: number;
  clientY: number;
}

/** The part of the sheet's `getBoundingClientRect()` the document maths needs. */
export interface CanvasSheetScreenBox {
  left: number;
  top: number;
}

/** A point in sheet millimetres from the sheet's top-left corner. */
export interface CanvasPointMm {
  xMm: number;
  yMm: number;
}

/** The scale a screen pixel is divided by; a zero or NaN scale never divides by zero. */
function safePxScale(scale: number): number {
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/**
 * The one screen-px → millimetre conversion: `mm = px / (baseScale × zoom)`.
 *
 * `scale` is always the canvas's effective scale (the `data-canvas-scale` the
 * canvas publishes, i.e. base fit scale × viewport zoom). Drag, resize and
 * rotate all convert through here — a second conversion anywhere is how the
 * same gesture ends up committing two different millimetres.
 */
export function canvasPxToMm(px: number, scale: number): number {
  return px / safePxScale(scale);
}

/** The inverse of `canvasPxToMm`, for the screen positions a gesture pivots on. */
export function canvasMmToPx(mm: number, scale: number): number {
  return mm * safePxScale(scale);
}

/** The sheet point a pointer sample is over, in millimetres from its top-left. */
export function pointerSheetPointMm(
  pointer: CanvasPointerSample,
  sheet: CanvasSheetScreenBox,
  scale: number,
  viewRotation = 0,
  docWidthMm?: number,
  docHeightMm?: number,
): CanvasPointMm {
  const screenPoint = {
    xMm: canvasPxToMm(pointer.clientX - sheet.left, scale),
    yMm: canvasPxToMm(pointer.clientY - sheet.top, scale),
  };
  const rotation = normaliseFieldRotation(viewRotation);
  if (rotation !== 0 && docWidthMm !== undefined && docHeightMm !== undefined) {
    const doc = screenSheetPointToDocMm(screenPoint.xMm, screenPoint.yMm, docWidthMm, docHeightMm, rotation);
    return { xMm: doc.xMm, yMm: doc.yMm };
  }
  return {
    xMm: screenPoint.xMm,
    yMm: screenPoint.yMm,
  };
}

/**
 * The screen point a sheet millimetre lands on (the inverse of
 * `pointerSheetPointMm`): the rotation grip's pivot, so the angle it sweeps is
 * measured against the same scale the drag commits with.
 */
export function sheetPointToClient(
  sheet: CanvasSheetScreenBox,
  scale: number,
  xMm: number,
  yMm: number,
  viewRotation = 0,
  docWidthMm?: number,
  docHeightMm?: number,
): CanvasPointerSample {
  const rotation = normaliseFieldRotation(viewRotation);
  const viewPoint = rotation !== 0 && docWidthMm !== undefined && docHeightMm !== undefined
    ? docMmToScreenSheetPoint(xMm, yMm, docWidthMm, docHeightMm, rotation)
    : { sxMm: xMm, syMm: yMm };
  return {
    clientX: sheet.left + canvasMmToPx(viewPoint.sxMm, scale),
    clientY: sheet.top + canvasMmToPx(viewPoint.syMm, scale),
  };
}

/**
 * The distance from the pointer to the point it grabbed, captured at
 * pointerdown so the field keeps that point under the finger.
 */
export function pointerGrabOffsetMm(
  pointer: CanvasPointerSample,
  sheet: CanvasSheetScreenBox,
  scale: number,
  grabbedMm: CanvasPointMm,
  viewRotation = 0,
  docWidthMm?: number,
  docHeightMm?: number,
): CanvasPointMm {
  const point = pointerSheetPointMm(pointer, sheet, scale, viewRotation, docWidthMm, docHeightMm);
  return { xMm: point.xMm - grabbedMm.xMm, yMm: point.yMm - grabbedMm.yMm };
}

/** The grabbed point's current position, given the offset captured at pointerdown. */
export function pointerGrabbedPointMm(
  pointer: CanvasPointerSample,
  sheet: CanvasSheetScreenBox,
  scale: number,
  grabMm: CanvasPointMm,
  viewRotation = 0,
  docWidthMm?: number,
  docHeightMm?: number,
): CanvasPointMm {
  const point = pointerSheetPointMm(pointer, sheet, scale, viewRotation, docWidthMm, docHeightMm);
  return { xMm: point.xMm - grabMm.xMm, yMm: point.yMm - grabMm.yMm };
}

/**
 * The single-pointer gesture a two-finger touch has to abort.
 *
 * The viewport owns panning and this hook owns the field gesture; a second
 * touch pointer therefore asks the hook to drop whatever is in flight, so the
 * field is not left moving under a gesture that became a pan. One slot only: a
 * stale gesture can never cancel a later, unrelated one.
 */
let cancelActivePointerGesture: (() => void) | null = null;

/** Abort the field gesture in flight; true when there was one. */
export function cancelCanvasPointerGesture(): boolean {
  const cancel = cancelActivePointerGesture;
  if (!cancel) return false;
  cancelActivePointerGesture = null;
  cancel();
  return true;
}

function takePointerCapture(target: EventTarget | null, pointerId: number | undefined): void {
  const element = target as Element | null;
  if (!element || typeof element.setPointerCapture !== 'function') return;
  if (typeof pointerId !== 'number' || !Number.isInteger(pointerId)) return;
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // A pointer that has already been released cannot be captured; the
    // document listeners still carry the gesture, so nothing is stranded.
  }
}

function releasePointerCapture(hold: GestureHold | null): void {
  const element = hold?.captureTarget as Element | null;
  if (!element || typeof element.releasePointerCapture !== 'function') return;
  const pointerId = hold?.pointerId;
  if (typeof pointerId !== 'number' || !Number.isInteger(pointerId)) return;
  try {
    if (typeof element.hasPointerCapture === 'function' && !element.hasPointerCapture(pointerId)) return;
    element.releasePointerCapture(pointerId);
  } catch {
    // Already released (or the node is gone): capture is best effort.
  }
}

/**
 * The resize grip a pressed element stands for, or `null` when it is not a grip.
 *
 * The canvas renders eight grips per selected field, each carrying its name in
 * `data-grip`, so the press handler and the gesture agree on which edge moves
 * without a second callback prop being threaded through every preview surface.
 */
function gripFromElement(target: Element | null): ResizeGrip | null {
  const value = target?.getAttribute?.('data-grip');
  return isResizeGrip(value) ? value : null;
}

/**
 * The snap targets on the design canvas for a gesture that starts now.
 *
 * Other fields' *measured* footprints are the field-to-field targets, so a
 * turned field offers the rectangle it draws. The sheet and the printable area
 * are the two boundary targets, and the grid is the canvas grid interval. All
 * of them are captured at pointer-down: the targets must not move under the
 * pointer mid-drag.
 *
 * The measured boxes are read from the sheet element, so they are converted with
 * the *visual* sheet's margins. In a tiled profile the design surface is one
 * cell whose own geometry has no margins, and passing those zero margins made
 * every measured box (and therefore every snap and every align/distribute)
 * offset by the sheet margin.
 */
function snapTargetsFor(
  form: PaperForm,
  sheet: HTMLElement | null,
  scale: number,
  excludeIds: ReadonlySet<string>,
  snap: SnapGestureOptions | undefined,
  viewRotation = 0,
): SnapTargets {
  const geometry = getDesignPaperGeometry(form);
  const ids = sheet
    ? Array.from(sheet.querySelectorAll<HTMLElement>('[data-field-id]'))
      .map((element) => element.dataset['fieldId'])
      .filter((id): id is string => Boolean(id))
    : [];
  const boxes = measureFieldBoxesOnSheet(sheet, scale, form, ids, viewRotation);
  return {
    options: snap?.options,
    paper: paperRectMm(form),
    printable: { xMm: 0, yMm: 0, widthMm: geometry.printableWidthMm, heightMm: geometry.printableHeightMm },
    fields: boxes
      .filter((box) => !excludeIds.has(box.id))
      .map((box) => ({
        id: box.id,
        rect: { xMm: box.left, yMm: box.top, widthMm: box.width, heightMm: box.height },
      })),
    gridMm: snap?.gridMm ?? DEFAULT_GRID_MM,
  };
}

export function registerPointerDragListeners(
  target: Pick<Document, 'addEventListener' | 'removeEventListener'>,
  onMove: (event: PointerEvent) => void,
  onEnd: () => void,
) {
  target.addEventListener('pointermove', onMove as EventListener);
  target.addEventListener('pointerup', onEnd);
  target.addEventListener('pointercancel', onEnd);
  return () => {
    target.removeEventListener('pointermove', onMove as EventListener);
    target.removeEventListener('pointerup', onEnd);
    target.removeEventListener('pointercancel', onEnd);
  };
}

/**
 * Ends a gesture when the browser stops talking to us.
 *
 * Escape releases the capture and ends the gesture; a window blur, a hidden tab
 * (alt-tab, a native dialog, a remote-desktop switch) or a lost pointer capture
 * does the same. Without this, a release that never reached the document left
 * the field glued to the pointer and the next stray move kept dragging it.
 * `onEscape` is the cancel path for a gesture that writes as it goes: Escape puts
 * the document back the way the gesture found it, while an interruption simply
 * ends the gesture where it stands.
 */
function useGestureAbort(
  active: boolean,
  abort: () => void,
  currentCaptureTarget: () => Element | null,
  onEscape: () => void = abort,
) {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    };
    const onInterrupt = () => abort();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') abort();
    };
    // Capture is per element: ignore the lost-capture notice of a *previous*
    // gesture (a resize grip handing over to a move, say), which is queued and
    // can arrive after the next gesture has taken capture.
    const onLostCapture = (event: Event) => {
      const target = currentCaptureTarget();
      if (target && event.target !== target) return;
      abort();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onInterrupt);
    window.addEventListener('pagehide', onInterrupt);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('lostpointercapture', onLostCapture, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onInterrupt);
      window.removeEventListener('pagehide', onInterrupt);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('lostpointercapture', onLostCapture, true);
    };
  }, [active, abort, currentCaptureTarget, onEscape]);
}

/** Bearing of a pointer from the field's anchor, in degrees clockwise from +x. */
export function pointerAngleDeg(clientX: number, clientY: number, pivotX: number, pivotY: number): number {
  return Math.atan2(clientY - pivotY, clientX - pivotX) * (180 / Math.PI);
}

/**
 * The quarter turn a rotation drag has reached, with the drag snapping to the
 * four storable angles.
 *
 * @deprecated Prefer `rotationDragResult` from `model/snapping.js`, which also
 * reports the free preview angle used while rotation snapping is off. Kept for
 * callers that only need the committed value.
 */
export function rotationAfterDrag(startRotation: unknown, startAngleDeg: number, angleDeg: number): QuarterTurn {
  return rotationDragResult(startRotation, startAngleDeg, angleDeg, true).rotation;
}

interface MoveGestureStart {
  id: string;
  clientX: number;
  clientY: number;
  sheet: HTMLDivElement | null;
  scale: number;
  snap?: SnapGestureOptions | undefined;
  captureTarget: Element | null;
  pointerId: number | undefined;
  viewRotation?: number | undefined;
}

export function useCanvasInteraction(editor: PaperProfileEditor) {
  const [draggingFieldId, setDraggingFieldId] = useState<string | null>(null);
  const activeSheetRef = useRef<HTMLDivElement | null>(null);
  const activeScaleRef = useRef(1);
  const activeViewRotationRef = useRef(0);
  const dragGeometryRef = useRef<{ design: PaperGeometry; visual: PaperGeometry } | null>(null);
  const dragOffsetRef = useRef({ xMm: 0, yMm: 0 });
  const dragSnapRef = useRef<DragSnapPlan | null>(null);
  const anchorRebaseRef = useRef(new Map<string, AnchorRebasePlan>());
  const stateRef = useRef(editor.state);
  const updateFieldRef = useRef(editor.updateField);
  const updateFieldsRef = useRef(editor.updateFields);
  updateFieldsRef.current = editor.updateFields;
  /** Every dragged field as it was when the drag began; more than one = group drag. */
  const groupStartRef = useRef<DynamicField[]>([]);
  const selectFieldRef = useRef(editor.selectField);
  const toggleSelectionRef = useRef(editor.toggleFieldSelection);
  toggleSelectionRef.current = editor.toggleFieldSelection;
  const breakHistoryRef = useRef(editor.breakHistory);
  breakHistoryRef.current = editor.breakHistory;
  stateRef.current = editor.state;
  updateFieldRef.current = editor.updateField;
  selectFieldRef.current = editor.selectField;
  /** The one live gesture; null when no pointer is manipulating the canvas. */
  const gestureRef = useRef<GestureHold | null>(null);
  const currentCaptureTarget = useCallback(() => gestureRef.current?.captureTarget ?? null, []);

  /**
   * The guides of the current gesture.
   *
   * They come from `snapPoint`'s result - never from the selection anchor - so a
   * line is only ever drawn where a snap actually happened, and the canvas can
   * say which boundary captured the field.
   */
  const [snapGuides, setSnapGuides] = useState<SnapGuideMm[]>([]);
  const snapGuidesRef = useRef<SnapGuideMm[]>([]);
  const publishGuides = useCallback((next: SnapGuideMm[]) => {
    const current = snapGuidesRef.current;
    const same = current.length === next.length && next.every((guide, index) => {
      const other = current[index]!;
      return guide.axis === other.axis && guide.kind === other.kind && guide.positionMm === other.positionMm
        && guide.fromMm === other.fromMm && guide.toMm === other.toMm;
    });
    if (same) return;
    snapGuidesRef.current = next;
    setSnapGuides(next);
  }, []);

  const endDrag = useCallback(() => {
    releasePointerCapture(gestureRef.current);
    gestureRef.current = null;
    setDraggingFieldId(null);
    activeSheetRef.current = null;
    activeViewRotationRef.current = 0;
    dragGeometryRef.current = null;
    dragSnapRef.current = null;
    anchorRebaseRef.current.clear();
    publishGuides([]);
    breakHistoryRef.current(); // one drag = one undo step
  }, [publishGuides]);

  useGestureAbort(Boolean(draggingFieldId), endDrag, currentCaptureTarget);

  useEffect(() => {
    if (!draggingFieldId) return;
    // One update per animation frame: a pointer fires 120+ events per second and
    // every dispatch re-renders the document, so the reducer would run twice per
    // painted frame for no visible benefit. The latest event is kept, so the last
    // frame always commits the exact final geometry.
    let frame: number | null = null;
    let pending: PointerEvent | null = null;

    /** Commit the pointer position; the caller has already passed the drag threshold. */
    const commit = (event: PointerEvent) => {
      const sheet = activeSheetRef.current;
      const geometry = dragGeometryRef.current;
      const { form } = stateRef.current;
      if (!sheet || !geometry) return;
      const { design, visual } = geometry;
      const rect = sheet.getBoundingClientRect();
      const scale = activeScaleRef.current;
      // The sheet is the media; the field is drawn at the visual printable
      // origin. A tiled profile's sheet still carries its margins, so the
      // pointer is converted through the *visual* margins, never the cell's 0.
      // The conversion is shared with every other pointer device (see
      // `pointerGrabbedPointMm`): touch, pen and mouse cannot drift apart.
      const grabbed = pointerGrabbedPointMm(
        event,
        rect,
        scale,
        dragOffsetRef.current,
        activeViewRotationRef.current,
        visual.widthMm,
        visual.heightMm,
      );
      const pointerX = grabbed.xMm - visual.marginLeftMm;
      const pointerY = grabbed.yMm - visual.marginTopMm;
      let visualX = clampMm(pointerX, 0, design.printableWidthMm);
      let visualY = clampMm(pointerY, 0, design.printableHeightMm);
      // One snapping decision, here, in the same space the operator sees. A
      // disabled toggle contributes no candidates, so the pointer position is
      // what gets committed - sub-millimetre offsets included.
      const plan = dragSnapRef.current;
      if (plan) {
        const snapped = snapPoint({ xMm: visualX, yMm: visualY }, plan);
        visualX = clampMm(snapped.xMm, 0, design.printableWidthMm);
        visualY = clampMm(snapped.yMm, 0, design.printableHeightMm);
        publishGuides(snapped.guides);
      }
      const printable = mapVisualPointToPrintable(visualX, visualY, design);
      const xMm = Math.min(design.sourcePrintableWidthMm, Math.max(0, printable.xMm));
      const yMm = Math.min(design.sourcePrintableHeightMm, Math.max(0, printable.yMm));
      const group = groupStartRef.current;
      const start = group.find((field) => field.id === draggingFieldId);
      const rebase = anchorRebaseRef.current;
      // A manual move wins over a stored anchor: re-capture the anchor the field
      // is in now, in the same patch as the position, so one drag is still one
      // undo step and the next paper/cell resize does not throw the move away.
      const anchorPatch = (field: DynamicField, visualNext: { xMm: number; yMm: number }) => {
        const entry = rebase.get(field.id);
        if (!entry) return {};
        return {
          anchor: rebaseAnchorAfterMove({
            anchor: entry.anchor,
            footprintMm: entry.footprintMm,
            anchorVisualBefore: entry.visualBefore,
            anchorVisualAfter: visualNext,
            form,
          }),
        };
      };
      if (group.length > 1 && start) {
        // Same visual delta for the whole group, clamped so it stops at the edge as one piece.
        const from = mapPrintablePointToVisual(start.xMm, start.yMm, design);
        const { dxMm, dyMm } = clampGroupDelta(group, visualX - from.xMm, visualY - from.yMm, design);
        updateFieldsRef.current(group.map((field) => {
          const next = nudgePrintablePoint(field.xMm, field.yMm, dxMm, dyMm, design);
          return {
            id: field.id,
            patch: {
              ...next,
              ...anchorPatch(field, { xMm: from.xMm + dxMm, yMm: from.yMm + dyMm }),
            },
          };
        }));
        return;
      }
      const committed = { xMm: commitDragCoord(xMm), yMm: commitDragCoord(yMm) };
      updateFieldRef.current(draggingFieldId, {
        ...committed,
        ...(start ? anchorPatch(start, { xMm: visualX, yMm: visualY }) : {}),
      });
    };

    const onPointerMove = (event: PointerEvent) => {
      const hold = gestureRef.current;
      if (!hold || hold.kind !== 'move') return;
      if (hold.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== hold.pointerId) return;
      // No button is down: the release happened where the document could not
      // hear it (outside the window, over an OS dialog). End the gesture here
      // instead of gluing the field to a pointer with no button pressed.
      if (event.buttons === 0) {
        commitAndStop(event);
        return;
      }
      if (!hold.armed) {
        if (!exceedsDragThreshold(
          { clientX: hold.startClientX, clientY: hold.startClientY },
          { clientX: event.clientX, clientY: event.clientY },
        )) return;
        hold.armed = true;
      }
      commit(event);
    };
    const schedule = (event: PointerEvent) => {
      pending = event;
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const latest = pending;
        pending = null;
        if (latest) onPointerMove(latest);
      });
    };
    const commitAndStop = (event?: PointerEvent) => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
      }
      const latest = event ?? pending;
      pending = null;
      const hold = gestureRef.current;
      if (latest && hold?.kind === 'move') {
        // A quick flick can release before the next animation frame, so the last
        // move is judged against the threshold here instead of being dropped.
        if (!hold.armed && exceedsDragThreshold(
          { clientX: hold.startClientX, clientY: hold.startClientY },
          { clientX: latest.clientX, clientY: latest.clientY },
        )) hold.armed = true;
        if (hold.armed) commit(latest);
      }
      endDrag();
    };
    const stop = registerPointerDragListeners(document, schedule, () => commitAndStop());

    /**
     * Put the dragged fields back where the drag found them.
     *
     * A second touch pointer turns the gesture into a pan; a move that lasted
     * one or two frames must not leave the field nudged, so the captured start
     * positions (and their anchors) are restored as one patch. Fields that were
     * not touched are left out, so a pinch that starts on a click adds no undo
     * entry at all.
     */
    const restoreDraggedFields = () => {
      const group = groupStartRef.current;
      if (group.length === 0) return;
      const live = stateRef.current.ux.dynamicFields;
      const patches = group.flatMap((field) => {
        const current = live.find((candidate) => candidate.id === field.id);
        if (current && current.xMm === field.xMm && current.yMm === field.yMm) return [];
        return [{
          id: field.id,
          patch: {
            xMm: field.xMm,
            yMm: field.yMm,
            ...(field.anchor === undefined ? {} : { anchor: field.anchor }),
          } as Partial<DynamicField>,
        }];
      });
      if (patches.length > 0) updateFieldsRef.current(patches);
      groupStartRef.current = [];
    };
    const cancelDrag = () => {
      restoreDraggedFields();
      endDrag();
    };
    cancelActivePointerGesture = cancelDrag;

    return () => {
      stop();
      if (cancelActivePointerGesture === cancelDrag) cancelActivePointerGesture = null;
    };
  }, [draggingFieldId, endDrag, publishGuides]);

  /**
   * Start a move from a press point.
   *
   * Shared by the field's own press and by a horizontal drag on a text field's
   * resize handle: text without a box width has nothing to resize horizontally,
   * so that drag becomes a move instead of doing nothing at all.
   */
  const beginMoveGesture = useCallback(({
    id, clientX, clientY, sheet, scale, snap, captureTarget, pointerId, viewRotation: viewRotationInput,
  }: MoveGestureStart) => {
    const { form, ux, selectedFieldIds } = stateRef.current;
    const viewRotation = normaliseFieldRotation(viewRotationInput);
    activeViewRotationRef.current = viewRotation;
    const groupIds = selectedFieldIds.length > 1 && selectedFieldIds.includes(id) ? selectedFieldIds : [id];
    const group = ux.dynamicFields.filter((candidate) => groupIds.includes(candidate.id));
    if (group.some((candidate) => candidate.locked)) {
      // Locked: clicking still selects, it never moves.
      if (groupIds.length === 1) selectFieldRef.current(id);
      return;
    }
    const field = group.find((candidate) => candidate.id === id);
    groupStartRef.current = group;
    const design = getDesignPaperGeometry(form);
    const visual = getVisualPaperGeometry(form);
    anchorRebaseRef.current.clear();
    if (sheet && field) {
      const rect = sheet.getBoundingClientRect();
      // The canvas draws fields through the visual sheet geometry (margins and
      // orientation included), so the press offset must be measured with it —
      // through the same pure conversion the move uses, so mouse, pen and touch
      // resolve the grab point identically.
      const point = mapPrintablePointToVisual(field.xMm, field.yMm, visual);
      dragOffsetRef.current = pointerGrabOffsetMm(
        { clientX, clientY },
        rect,
        scale,
        { xMm: visual.marginLeftMm + point.xMm, yMm: visual.marginTopMm + point.yMm },
        viewRotation,
        visual.widthMm,
        visual.heightMm,
      );
      const groupSet = new Set(groupIds);
      const targets = snapTargetsFor(form, sheet, scale, groupSet, snap, viewRotation);
      // The measured boxes are design-canvas millimetres: the visual sheet's
      // margins turn the rendered rectangle into that space, cell frame included.
      const groupBoxes = measureFieldBoxesOnSheet(sheet, scale, form, groupIds, viewRotation);
      dragSnapRef.current = {
        ...targets,
        // A group drags by its union box and snaps as one piece; a single field
        // snaps by its own (possibly rotated) footprint.
        footprint: snapFootprintForBoxes(
          groupBoxes.map((box) => ({ xMm: box.left, yMm: box.top, widthMm: box.width, heightMm: box.height })),
          mapPrintablePointToVisual(field.xMm, field.yMm, design),
        ),
      };
      // Every anchored field's footprint is captured now: a drag translates it,
      // and the re-capture at move time needs the box it started from.
      const footprints = new Map(groupBoxes.map((box) => [box.id, {
        xMm: box.left, yMm: box.top, widthMm: box.width, heightMm: box.height,
      }]));
      for (const candidate of group) {
        if (!isUsableFieldAnchor(candidate.anchor)) continue;
        const before = mapPrintablePointToVisual(candidate.xMm, candidate.yMm, design);
        anchorRebaseRef.current.set(candidate.id, {
          anchor: candidate.anchor,
          footprintMm: footprints.get(candidate.id) ?? {
            xMm: before.xMm, yMm: before.yMm, widthMm: 0, heightMm: 0,
          },
          visualBefore: before,
        });
      }
    } else {
      dragSnapRef.current = null;
    }
    activeSheetRef.current = sheet;
    activeScaleRef.current = scale;
    dragGeometryRef.current = { design, visual };
    gestureRef.current = {
      kind: 'move',
      pointerId,
      startClientX: clientX,
      startClientY: clientY,
      captureTarget,
      armed: false,
      axis: 'both',
    };
    takePointerCapture(captureTarget, pointerId);
    if (groupIds.length === 1) selectFieldRef.current(id);
    setDraggingFieldId(id);
  }, []);

  const startDrag = useCallback((
    event: ReactPointerEvent<HTMLButtonElement>,
    id: string,
    sheet: HTMLDivElement | null,
    scale: number,
    snap?: SnapGestureOptions,
    viewRotation = 0,
  ) => {
    perfBeginCycle();
    // `preventScroll`: focusing the pressed field must never scroll the canvas
    // out from under the press before the drag offset has been measured.
    event.currentTarget.focus({ preventScroll: true });
    event.preventDefault();
    // Shift/Cmd/Ctrl-click edits the selection, like Figma; it does not drag.
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      toggleSelectionRef.current(id);
      return;
    }
    beginMoveGesture({
      id,
      clientX: event.clientX,
      clientY: event.clientY,
      sheet,
      scale,
      snap,
      captureTarget: event.currentTarget,
      pointerId: event.pointerId,
      viewRotation,
    });
  }, [beginMoveGesture]);

  const [resizingFieldId, setResizingFieldId] = useState<string | null>(null);
  const resizeStartRef = useRef<ResizeStart | null>(null);
  const resizeSnapRef = useRef<ResizeSnapPlan | null>(null);

  const finishResize = useCallback(() => {
    releasePointerCapture(gestureRef.current);
    gestureRef.current = null;
    setResizingFieldId(null);
    resizeStartRef.current = null;
    resizeSnapRef.current = null;
    publishGuides([]);
    breakHistoryRef.current();
  }, [publishGuides]);

  /**
   * Escape: put the field back exactly as the drag found it.
   *
   * A resize writes every frame (so the operator sees the millimetres they are
   * about to commit), which is why it also has to be able to take the edit back:
   * the keys this gesture touched are restored to their captured values through
   * the same `updateField` action and the history step is closed, so Escape leaves
   * no partial resize behind. Blur and a two-finger pinch only *end* the gesture;
   * the operator's alt-tab must not silently undo a deliberate drag.
   */
  const cancelResize = useCallback(() => {
    const start = resizeStartRef.current;
    releasePointerCapture(gestureRef.current);
    gestureRef.current = null;
    setResizingFieldId(null);
    resizeStartRef.current = null;
    resizeSnapRef.current = null;
    publishGuides([]);
    if (!start || start.touched.size === 0) {
      breakHistoryRef.current();
      return;
    }
    const live = stateRef.current.ux.dynamicFields.find((candidate) => candidate.id === start.field.id);
    if (!live) {
      breakHistoryRef.current();
      return;
    }
    // Every key this gesture wrote is restored, even the ones that happen to match
    // already: the history entry a gesture opens is keyed by the *set* of keys it
    // edits, so restoring a subset would open a second entry — and an aborted drag
    // must not leave two.
    const restore: Record<string, unknown> = {};
    let changed = false;
    for (const key of start.touched) {
      const before = (start.field as unknown as Record<string, unknown>)[key];
      restore[key] = before;
      if ((live as unknown as Record<string, unknown>)[key] !== before) changed = true;
    }
    if (!changed) {
      breakHistoryRef.current();
      return;
    }
    updateFieldRef.current(live.id, restore as Partial<DynamicField>);
    breakHistoryRef.current();
  }, [publishGuides]);

  useGestureAbort(Boolean(resizingFieldId), finishResize, currentCaptureTarget, cancelResize);

  /**
   * A horizontal-first drag of a text grip that cannot resize width is a move.
   *
   * The grips sit outside the field, so the press point stays valid as a grab
   * point; only the gesture changes. Without this, the gesture committed nothing
   * (a text field has no width to resize) and the field simply ignored the
   * operator. The same promotion covers a corner whose drag is horizontal-first
   * and an `e`/`w` grip, whose only axis the model cannot change.
   */
  const promoteResizeToMove = useCallback(() => {
    const start = resizeStartRef.current;
    if (!start) return;
    const captureTarget = (start.captureTarget as Element | null)?.closest?.('.pp-canvas-field') ?? null;
    releasePointerCapture(gestureRef.current);
    gestureRef.current = null;
    setResizingFieldId(null);
    resizeStartRef.current = null;
    resizeSnapRef.current = null;
    publishGuides([]);
    beginMoveGesture({
      id: start.field.id,
      clientX: start.clientX,
      clientY: start.clientY,
      sheet: start.sheet,
      scale: start.scale,
      snap: start.snap,
      captureTarget,
      pointerId: start.pointerId,
      viewRotation: start.viewRotation,
    });
  }, [beginMoveGesture, publishGuides]);

  useEffect(() => {
    if (!resizingFieldId) return;
    const onPointerMove = (event: PointerEvent) => {
      const start = resizeStartRef.current;
      const hold = gestureRef.current;
      if (!start || !hold || hold.kind !== 'resize') return;
      if (hold.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== hold.pointerId) return;
      if (event.buttons === 0) {
        finishResize();
        return;
      }
      const dxPx = event.clientX - start.clientX;
      const dyPx = event.clientY - start.clientY;
      if (!hold.armed) {
        if (!exceedsDragThreshold(
          { clientX: start.clientX, clientY: start.clientY },
          { clientX: event.clientX, clientY: event.clientY },
        )) return;
        // Axis intent is decided once, on the first real movement, from the grip
        // itself: a corner edits both axes, an edge midpoint one, and a grip whose
        // axis the model cannot change (a text field without a box width) hands the
        // drag to the move surface rather than silently doing nothing.
        const intent = resizeGripIntent(start.grip, canResizeFieldWidth(start.field), dxPx, dyPx);
        if (intent === 'move') {
          promoteResizeToMove();
          return;
        }
        hold.armed = true;
        hold.axis = intent;
      }
      const plan = resizeSnapRef.current;
      // The same one conversion the drag uses: this delta is screen px ÷ the
      // canvas's effective scale, never a second scale picked up elsewhere.
      const screenDelta = screenDeltaToDocDelta(
        canvasPxToMm(dxPx, start.scale),
        canvasPxToMm(dyPx, start.scale),
        start.viewRotation,
      );
      let dxMm = screenDelta.dxMm;
      let dyMm = screenDelta.dyMm;
      if (plan) {
        // The grip is snapped as a point: whatever the pointer is about to make
        // the field's corner land on, the resize stops on that line.
        const pointerDoc = pointerSheetPointMm(
          event,
          { left: plan.sheetLeft, top: plan.sheetTop },
          start.scale,
          start.viewRotation,
          plan.docWidthMm,
          plan.docHeightMm,
        );
        const pointerMm = {
          xMm: pointerDoc.xMm - plan.marginLeftMm,
          yMm: pointerDoc.yMm - plan.marginTopMm,
        };
        const snapped = snapPoint(pointerMm, plan);
        publishGuides(snapped.guides);
        dxMm = snapped.xMm - plan.startXMm;
        dyMm = snapped.yMm - plan.startYMm;
      }
      // The grips are drawn inside the turned layer, so the pointer travels along
      // the *turned* box. Map the drag back into the field's own axes first: a
      // resize must edit the physical width/height it always did, never quietly
      // rescale a turned field by the wrong axis.
      const delta = fieldLocalDelta(start.field.rotation, dxMm, dyMm);
      // An axis the grip does not drag is dropped *in the field's own frame*, after
      // the projection: at 90° the pointer's horizontal travel is exactly what edits
      // the field's height, so zeroing the screen axis instead would throw the edit
      // away and leave the grip dead.
      if (hold.axis === 'height') delta.dxMm = 0;
      if (hold.axis === 'width') delta.dyMm = 0;
      const result = resizeGripPatch(start.field, start.grip, delta.dxMm, delta.dyMm, start.heightMm);
      // The opposite edge has to stay on the paper, so the anchor travels with the
      // dragged edge. That shift is born in the field's own axes (local → visual →
      // the stored printable frame), which is the same path the pointer took.
      const shiftedVisual = localToVisualDelta(
        start.field.rotation,
        result.anchorShiftLocalMm.dxMm,
        result.anchorShiftLocalMm.dyMm,
      );
      const shiftedPrintable = visualToPrintableDelta(start.geometry, shiftedVisual.dxMm, shiftedVisual.dyMm);
      // Which stored keys that shift lands on is fixed for the whole drag: on a turned
      // field the local Y shift reaches the stored X, so the key set cannot be read
      // off the grip's own axes (nor change frame to frame, or one drag would become
      // several undo entries).
      const shiftKeys = resizeShiftKeys(
        start.field.rotation,
        start.geometry.rotated,
        result.shiftsXMm,
        result.shiftsYMm,
      );
      const moved: Partial<DynamicField> = {};
      if (shiftKeys.xMm) moved.xMm = commitDragCoord(start.field.xMm + shiftedPrintable.dxMm);
      if (shiftKeys.yMm) moved.yMm = commitDragCoord(start.field.yMm + shiftedPrintable.dyMm);
      updateFieldRef.current(resizingFieldId, { ...result.patch, ...moved });
      for (const key of Object.keys(result.patch)) start.touched.add(key);
      for (const key of Object.keys(moved)) start.touched.add(key);
    };
    const stop = registerPointerDragListeners(document, onPointerMove, finishResize);
    // A two-finger touch mid-resize ends it where it stands: the resize grip is
    // a discrete edit, unlike a move that would otherwise leave the field
    // nudged under a gesture that became a pan.
    cancelActivePointerGesture = finishResize;
    return () => {
      stop();
      if (cancelActivePointerGesture === finishResize) cancelActivePointerGesture = null;
    };
  }, [resizingFieldId, finishResize, promoteResizeToMove, publishGuides]);

  /**
   * Resize grip press; every grip sits outside the field's printed content box.
   *
   * The grip is read from the pressed element's `data-grip`, so the design canvas,
   * the Studio preview and the expanded dialog all reach the right edge without a
   * second handler prop; a press on anything else falls back to the corner the
   * single-grip canvas drew, which is what keeps older callers working.
   */
  const startResize = useCallback((
    event: ReactPointerEvent<HTMLElement>,
    id: string,
    scale: number,
    sheet?: HTMLDivElement | null,
    snap?: SnapGestureOptions,
    viewRotation = 0,
  ) => {
    event.stopPropagation();
    event.preventDefault();
    const normalizedViewRotation = normaliseFieldRotation(viewRotation);
    const field = stateRef.current.ux.dynamicFields.find((candidate) => candidate.id === id);
    if (!field || field.locked) return;
    const grip = gripFromElement(event.currentTarget as Element | null) ?? legacyResizeGrip(field.align);
    // The wrapper is unturned, so its rect is the field's *physical* box - the
    // height a font-size resize is measured against, whatever the field's turn.
    // A zero rect (no layout yet: a headless test, a first frame) is measured from
    // the model instead, so a drag there is not a silent no-op.
    const box = (event.currentTarget as Element).closest?.('.pp-canvas-field')?.getBoundingClientRect();
    if (!box) return;
    resizeStartRef.current = {
      field,
      grip,
      clientX: event.clientX,
      clientY: event.clientY,
      scale,
      // A display-rotated view swaps the wrapper's screen width/height; undo
      // that swap before reading the field's physical (document) height.
      heightMm: (normalizedViewRotation % 180 !== 0 ? box.width : box.height) > 0
        ? (normalizedViewRotation % 180 !== 0 ? box.width : box.height) / scale
        : 0,
      sheet: sheet ?? null,
      snap,
      captureTarget: event.currentTarget,
      pointerId: event.pointerId,
      geometry: getDesignPaperGeometry(stateRef.current.form),
      touched: new Set<string>(),
      viewRotation: normalizedViewRotation,
    };
    const form = stateRef.current.form;
    const visual = getVisualPaperGeometry(form);
    if (sheet) {
      const rect = sheet.getBoundingClientRect();
      const pointerDoc = pointerSheetPointMm(
        { clientX: event.clientX, clientY: event.clientY },
        rect,
        scale,
        normalizedViewRotation,
        visual.widthMm,
        visual.heightMm,
      );
      resizeSnapRef.current = {
        ...snapTargetsFor(form, sheet, scale, new Set([id]), snap, normalizedViewRotation),
        startXMm: pointerDoc.xMm - visual.marginLeftMm,
        startYMm: pointerDoc.yMm - visual.marginTopMm,
        sheetLeft: rect.left,
        sheetTop: rect.top,
        marginLeftMm: visual.marginLeftMm,
        marginTopMm: visual.marginTopMm,
        viewRotation: normalizedViewRotation,
        docWidthMm: visual.widthMm,
        docHeightMm: visual.heightMm,
      };
    } else {
      resizeSnapRef.current = null;
    }
    gestureRef.current = {
      kind: 'resize',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      captureTarget: event.currentTarget,
      armed: false,
      axis: 'both',
    };
    takePointerCapture(event.currentTarget, event.pointerId);
    setResizingFieldId(id);
  }, []);

  /**
   * Angle being dragged on the rotation grip.
   *
   * The preview is *not* written to the document: the field renders the previewed
   * angle for the length of the drag, so Escape can drop it without a reducer
   * round-trip and without an empty undo step, and one patch on release is the
   * whole rotation - one undo entry, exactly like a completed move. With rotation
   * snapping off the preview follows the pointer; the release still stores the
   * nearest quarter turn, the only angle the model and the transports have.
   */
  const [rotationPreview, setRotationPreview] = useState<{ id: string; degrees: number } | null>(null);
  const rotationPreviewRef = useRef(rotationPreview);
  rotationPreviewRef.current = rotationPreview;
  const rotateStartRef = useRef<{
    id: string;
    rotation: QuarterTurn;
    startAngleDeg: number;
    pivotX: number;
    pivotY: number;
    snapping: boolean;
  } | null>(null);

  const finishRotation = useCallback(() => {
    const start = rotateStartRef.current;
    const preview = rotationPreviewRef.current;
    releasePointerCapture(gestureRef.current);
    gestureRef.current = null;
    rotateStartRef.current = null;
    setRotationPreview(null);
    if (!start || !preview || preview.id !== start.id) return;
    const rotation = normaliseFieldRotation(preview.degrees);
    // Nothing turned: no patch, so nothing to undo.
    if (rotation === start.rotation) return;
    updateFieldRef.current(start.id, { rotation });
    breakHistoryRef.current(); // one rotation drag = one undo step
  }, []);

  const cancelRotation = useCallback(() => {
    // Escape: the document was never touched, so there is nothing to revert.
    releasePointerCapture(gestureRef.current);
    gestureRef.current = null;
    rotateStartRef.current = null;
    setRotationPreview(null);
  }, []);

  const rotatingFieldId = rotationPreview?.id ?? null;

  useGestureAbort(Boolean(rotatingFieldId), cancelRotation, currentCaptureTarget);

  useEffect(() => {
    if (!rotatingFieldId) return;
    let frame: number | null = null;
    let pending: PointerEvent | null = null;
    const apply = (event: PointerEvent) => {
      const start = rotateStartRef.current;
      if (!start) return;
      const result = rotationDragResult(
        start.rotation,
        start.startAngleDeg,
        pointerAngleDeg(event.clientX, event.clientY, start.pivotX, start.pivotY),
        start.snapping,
      );
      setRotationPreview((current) => (
        current && current.id === start.id && current.degrees === result.previewDegrees
          ? current
          : { id: start.id, degrees: result.previewDegrees }
      ));
    };
    // Same rAF coalescing as a drag: the document does not change, but the canvas
    // re-renders, and a pointer can fire 120+ events per second.
    const onPointerMove = (event: PointerEvent) => {
      const hold = gestureRef.current;
      if (!hold || hold.kind !== 'rotate') return;
      if (hold.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== hold.pointerId) return;
      if (event.buttons === 0) {
        // Released where the document could not hear it: end without inventing
        // motion from a pointer that is no longer down.
        pending = null;
        finishRotation();
        return;
      }
      if (!hold.armed) {
        if (!exceedsDragThreshold(
          { clientX: hold.startClientX, clientY: hold.startClientY },
          { clientX: event.clientX, clientY: event.clientY },
        )) return;
        hold.armed = true;
      }
      pending = event;
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const latest = pending;
        pending = null;
        if (latest) apply(latest);
      });
    };
    const release = () => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
      }
      const latest = pending;
      pending = null;
      const hold = gestureRef.current;
      if (latest && hold?.kind === 'rotate') {
        // Same threshold rule as a move: a release that never crossed it leaves
        // the field's angle alone.
        if (!hold.armed && !exceedsDragThreshold(
          { clientX: hold.startClientX, clientY: hold.startClientY },
          { clientX: latest.clientX, clientY: latest.clientY },
        )) {
          finishRotation();
          return;
        }
        hold.armed = true;
        apply(latest);
      }
      finishRotation();
    };
    const stop = registerPointerDragListeners(document, onPointerMove, release);
    // The rotation preview lives outside the document, so a pinch simply drops
    // it: nothing was written, nothing has to be reverted.
    cancelActivePointerGesture = cancelRotation;
    return () => {
      stop();
      if (cancelActivePointerGesture === cancelRotation) cancelActivePointerGesture = null;
    };
  }, [rotatingFieldId, finishRotation, cancelRotation]);

  /**
   * Rotation grip: the pointer orbits the field's anchor, and the angle it sweeps
   * picks the quarter turn. The pivot is the field's own anchor - the point the
   * printer positions the field at and the point `fieldTransformOrigin` names - so
   * what the operator sees turning is what the paper will turn.
   */
  const startRotate = useCallback((
    event: ReactPointerEvent<HTMLElement>,
    id: string,
    sheet: HTMLDivElement | null,
    scale: number,
    snap?: SnapGestureOptions,
    viewRotation = 0,
  ) => {
    event.stopPropagation();
    event.preventDefault();
    const { form, ux } = stateRef.current;
    const field = ux.dynamicFields.find((candidate) => candidate.id === id);
    if (!field || field.locked || !sheet || !(scale > 0)) return;
    // The pivot is a screen point on the field as drawn, so it comes from the
    // visual sheet geometry (media margins included), like the drag offset does.
    const geometry = getVisualPaperGeometry(form);
    const rect = sheet.getBoundingClientRect();
    const point = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
    // The pivot goes through the same conversion the drag commits with, so a turn
    // measured on screen and a move measured on screen agree on the millimetre.
    const pivot = sheetPointToClient(
      rect,
      scale,
      geometry.marginLeftMm + point.xMm,
      geometry.marginTopMm + point.yMm,
      viewRotation,
      geometry.widthMm,
      geometry.heightMm,
    );
    const rotation = normaliseFieldRotation(field.rotation);
    rotateStartRef.current = {
      id,
      rotation,
      startAngleDeg: pointerAngleDeg(event.clientX, event.clientY, pivot.clientX, pivot.clientY),
      pivotX: pivot.clientX,
      pivotY: pivot.clientY,
      // Default on: a rotation that detents at the four storable angles is the
      // honest default, and the inspector owns the switch that changes it.
      snapping: snap?.options?.rotationSnapping ?? true,
    };
    gestureRef.current = {
      kind: 'rotate',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      captureTarget: event.currentTarget,
      armed: false,
      axis: 'both',
    };
    takePointerCapture(event.currentTarget, event.pointerId);
    selectFieldRef.current(id);
    setRotationPreview({ id, degrees: rotation });
  }, []);

  return {
    draggingFieldId,
    startDrag,
    endDrag,
    resizingFieldId,
    startResize,
    /** Quarter turn (or free preview angle) being dragged on the rotation grip, for the canvas to draw. */
    rotationPreview,
    startRotate,
    /** Guides explaining the last snap of the current gesture; empty when nothing snapped. */
    snapGuides,
  };
}

export { SNAP_THRESHOLD_MM };
