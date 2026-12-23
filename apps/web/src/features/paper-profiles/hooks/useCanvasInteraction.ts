import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { normaliseFieldRotation, type QuarterTurn } from '@printerops/shared';
import { perfBeginCycle } from '../model/perfTrace.js';
import { measureFieldBoxes } from '../model/canvasFieldDom.js';
import { clampGroupDelta, getDesignPaperGeometry, mapPrintablePointToVisual, mapVisualPointToPrintable, nudgePrintablePoint } from '../model/geometry.js';
import { fieldLocalDelta, resizeFieldPatch } from '../model/fieldGeometry.js';
import { paperRectMm, type PlacementRectMm } from '../model/fieldPlacement.js';
import {
  commitDragCoord,
  rotationDragResult,
  SNAP_THRESHOLD_MM,
  snapFootprintForBoxes,
  snapPoint,
  type SnapGuideMm,
  type SnapOptions,
} from '../model/snapping.js';
import type { DynamicField, PaperForm } from '../model/types.js';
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
}

const clampMm = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * The snap targets on the design canvas for a gesture that starts now.
 *
 * Other fields' *measured* footprints are the field-to-field targets, so a
 * turned field offers the rectangle it draws. The sheet and the printable area
 * are the two boundary targets, and the grid is the canvas grid interval. All
 * of them are captured at pointer-down: the targets must not move under the
 * pointer mid-drag.
 */
function snapTargetsFor(
  form: PaperForm,
  sheet: HTMLElement | null,
  scale: number,
  excludeIds: ReadonlySet<string>,
  snap: SnapGestureOptions | undefined,
): SnapTargets {
  const geometry = getDesignPaperGeometry(form);
  const ids = sheet
    ? Array.from(sheet.querySelectorAll<HTMLElement>('[data-field-id]'))
      .map((element) => element.dataset['fieldId'])
      .filter((id): id is string => Boolean(id))
    : [];
  const boxes = measureFieldBoxes(sheet, scale, geometry, ids);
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

export function useCanvasInteraction(editor: PaperProfileEditor) {
  const [draggingFieldId, setDraggingFieldId] = useState<string | null>(null);
  const activeSheetRef = useRef<HTMLDivElement | null>(null);
  const activeScaleRef = useRef(1);
  const dragOffsetRef = useRef({ xMm: 0, yMm: 0 });
  const dragSnapRef = useRef<DragSnapPlan | null>(null);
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
    setDraggingFieldId(null);
    activeSheetRef.current = null;
    dragSnapRef.current = null;
    publishGuides([]);
    breakHistoryRef.current(); // one drag = one undo step
  }, [publishGuides]);

  useEffect(() => {
    if (!draggingFieldId) return;
    // One update per animation frame: a pointer fires 120+ events per second and
    // every dispatch re-renders the document, so the reducer would run twice per
    // painted frame for no visible benefit. The latest event is kept, so the last
    // frame always commits the exact final geometry.
    let frame: number | null = null;
    let pending: PointerEvent | null = null;
    const onPointerMove = (event: PointerEvent) => {
      const sheet = activeSheetRef.current;
      const { form, ux } = stateRef.current;
      if (!sheet) return;
      const rect = sheet.getBoundingClientRect();
      const geometry = getDesignPaperGeometry(form);
      // The design canvas is upright (no print transform), so screen = paper.
      const pointerX = (event.clientX - rect.left) / activeScaleRef.current - dragOffsetRef.current.xMm - geometry.marginLeftMm;
      const pointerY = (event.clientY - rect.top) / activeScaleRef.current - dragOffsetRef.current.yMm - geometry.marginTopMm;
      let visualX = clampMm(pointerX, 0, geometry.printableWidthMm);
      let visualY = clampMm(pointerY, 0, geometry.printableHeightMm);
      // One snapping decision, here, in the same space the operator sees. A
      // disabled toggle contributes no candidates, so the pointer position is
      // what gets committed - sub-millimetre offsets included.
      const plan = dragSnapRef.current;
      if (plan) {
        const snapped = snapPoint({ xMm: visualX, yMm: visualY }, plan);
        visualX = clampMm(snapped.xMm, 0, geometry.printableWidthMm);
        visualY = clampMm(snapped.yMm, 0, geometry.printableHeightMm);
        publishGuides(snapped.guides);
      }
      const printable = mapVisualPointToPrintable(visualX, visualY, geometry);
      const xMm = Math.min(geometry.sourcePrintableWidthMm, Math.max(0, printable.xMm));
      const yMm = Math.min(geometry.sourcePrintableHeightMm, Math.max(0, printable.yMm));
      const group = groupStartRef.current;
      const start = group.find((field) => field.id === draggingFieldId);
      if (group.length > 1 && start) {
        // Same visual delta for the whole group, clamped so it stops at the edge as one piece.
        const from = mapPrintablePointToVisual(start.xMm, start.yMm, geometry);
        const { dxMm, dyMm } = clampGroupDelta(group, visualX - from.xMm, visualY - from.yMm, geometry);
        updateFieldsRef.current(group.map((field) => ({
          id: field.id,
          patch: nudgePrintablePoint(field.xMm, field.yMm, dxMm, dyMm, geometry),
        })));
        return;
      }
      updateFieldRef.current(draggingFieldId, {
        xMm: commitDragCoord(xMm),
        yMm: commitDragCoord(yMm),
      });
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
    const commitAndStop = () => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
      }
      const latest = pending;
      pending = null;
      if (latest) onPointerMove(latest);
      endDrag();
    };
    return registerPointerDragListeners(document, schedule, commitAndStop);
  }, [draggingFieldId, endDrag, publishGuides]);

  const startDrag = useCallback((
    event: ReactPointerEvent<HTMLButtonElement>,
    id: string,
    sheet: HTMLDivElement | null,
    scale: number,
    snap?: SnapGestureOptions,
  ) => {
    perfBeginCycle();
    event.currentTarget.focus();
    event.preventDefault();
    // Shift/Cmd/Ctrl-click edits the selection, like Figma; it does not drag.
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      toggleSelectionRef.current(id);
      return;
    }
    const { form, ux, selectedFieldIds } = stateRef.current;
    const groupIds = selectedFieldIds.length > 1 && selectedFieldIds.includes(id) ? selectedFieldIds : [id];
    groupStartRef.current = ux.dynamicFields.filter((candidate) => groupIds.includes(candidate.id));
    if (groupStartRef.current.some((candidate) => candidate.locked)) {
      // Locked: clicking still selects, it never moves.
      if (groupIds.length === 1) selectFieldRef.current(id);
      return;
    }
    const field = ux.dynamicFields.find((candidate) => candidate.id === id);
    if (sheet && field) {
      const geometry = getDesignPaperGeometry(form);
      const rect = sheet.getBoundingClientRect();
      const point = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
      dragOffsetRef.current = {
        xMm: (event.clientX - rect.left) / scale - (geometry.marginLeftMm + point.xMm),
        yMm: (event.clientY - rect.top) / scale - (geometry.marginTopMm + point.yMm),
      };
      const groupSet = new Set(groupIds);
      const targets = snapTargetsFor(form, sheet, scale, groupSet, snap);
      const groupBoxes = measureFieldBoxes(sheet, scale, geometry, groupIds);
      dragSnapRef.current = {
        ...targets,
        // A group drags by its union box and snaps as one piece; a single field
        // snaps by its own (possibly rotated) footprint.
        footprint: snapFootprintForBoxes(
          groupBoxes.map((box) => ({ xMm: box.left, yMm: box.top, widthMm: box.width, heightMm: box.height })),
          point,
        ),
      };
    } else {
      dragSnapRef.current = null;
    }
    activeSheetRef.current = sheet;
    activeScaleRef.current = scale;
    if (groupIds.length === 1) selectFieldRef.current(id);
    setDraggingFieldId(id);
  }, []);

  const [resizingFieldId, setResizingFieldId] = useState<string | null>(null);
  const resizeStartRef = useRef<{ field: DynamicField; clientX: number; clientY: number; scale: number; heightMm: number } | null>(null);
  const resizeSnapRef = useRef<ResizeSnapPlan | null>(null);

  useEffect(() => {
    if (!resizingFieldId) return;
    const onPointerMove = (event: PointerEvent) => {
      const start = resizeStartRef.current;
      if (!start) return;
      const plan = resizeSnapRef.current;
      let dxMm = (event.clientX - start.clientX) / start.scale;
      let dyMm = (event.clientY - start.clientY) / start.scale;
      if (plan) {
        // The grip is snapped as a point: whatever the pointer is about to make
        // the field's corner land on, the resize stops on that line.
        const pointerMm = {
          xMm: (event.clientX - plan.sheetLeft) / start.scale - plan.marginLeftMm,
          yMm: (event.clientY - plan.sheetTop) / start.scale - plan.marginTopMm,
        };
        const snapped = snapPoint(pointerMm, plan);
        publishGuides(snapped.guides);
        dxMm = snapped.xMm - plan.startXMm;
        dyMm = snapped.yMm - plan.startYMm;
      }
      // The grip is drawn inside the turned layer, so the pointer travels along the
      // *turned* box. Map the drag back into the field's own axes first: a resize
      // must edit the physical width/height it always did, never quietly rescale a
      // turned field by the wrong axis.
      const delta = fieldLocalDelta(start.field.rotation, dxMm, dyMm);
      updateFieldRef.current(resizingFieldId, resizeFieldPatch(start.field, delta.dxMm, delta.dyMm, start.heightMm));
    };
    return registerPointerDragListeners(document, onPointerMove, () => {
      setResizingFieldId(null);
      resizeSnapRef.current = null;
      publishGuides([]);
      breakHistoryRef.current();
    });
  }, [resizingFieldId, publishGuides]);

  /** Corner-handle resize; the handle sits inside the field's printed layer. */
  const startResize = useCallback((
    event: ReactPointerEvent<HTMLElement>,
    id: string,
    scale: number,
    sheet?: HTMLDivElement | null,
    snap?: SnapGestureOptions,
  ) => {
    event.stopPropagation();
    event.preventDefault();
    const field = stateRef.current.ux.dynamicFields.find((candidate) => candidate.id === id);
    // The wrapper is unturned, so its rect is the field's *physical* box - the
    // height a font-size resize is measured against, whatever the field's turn.
    const box = event.currentTarget.closest('.pp-canvas-field')?.getBoundingClientRect();
    if (!field || !box) return;
    resizeStartRef.current = { field, clientX: event.clientX, clientY: event.clientY, scale, heightMm: box.height / scale };
    const geometry = getDesignPaperGeometry(stateRef.current.form);
    if (sheet) {
      const rect = sheet.getBoundingClientRect();
      resizeSnapRef.current = {
        ...snapTargetsFor(stateRef.current.form, sheet, scale, new Set([id]), snap),
        startXMm: (event.clientX - rect.left) / scale - geometry.marginLeftMm,
        startYMm: (event.clientY - rect.top) / scale - geometry.marginTopMm,
        sheetLeft: rect.left,
        sheetTop: rect.top,
        marginLeftMm: geometry.marginLeftMm,
        marginTopMm: geometry.marginTopMm,
      };
    } else {
      resizeSnapRef.current = null;
    }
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
  const rotateStartRef = useRef<{ id: string; rotation: QuarterTurn; startAngleDeg: number; pivotX: number; pivotY: number; snapping: boolean } | null>(null);

  const finishRotation = useCallback(() => {
    const start = rotateStartRef.current;
    const preview = rotationPreviewRef.current;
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
    rotateStartRef.current = null;
    setRotationPreview(null);
  }, []);

  const rotatingFieldId = rotationPreview?.id ?? null;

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
    const schedule = (event: PointerEvent) => {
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
      if (latest) apply(latest);
      finishRotation();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
      }
      pending = null;
      cancelRotation();
    };
    // Escape has to win even while the pointer is captured by the grip, so the
    // listener is on the capture phase.
    window.addEventListener('keydown', onKeyDown, true);
    const stop = registerPointerDragListeners(document, schedule, release);
    return () => {
      stop();
      window.removeEventListener('keydown', onKeyDown, true);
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
  ) => {
    event.stopPropagation();
    event.preventDefault();
    const { form, ux } = stateRef.current;
    const field = ux.dynamicFields.find((candidate) => candidate.id === id);
    if (!field || field.locked || !sheet || !(scale > 0)) return;
    const geometry = getDesignPaperGeometry(form);
    const rect = sheet.getBoundingClientRect();
    const point = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
    const pivotX = rect.left + (geometry.marginLeftMm + point.xMm) * scale;
    const pivotY = rect.top + (geometry.marginTopMm + point.yMm) * scale;
    const rotation = normaliseFieldRotation(field.rotation);
    rotateStartRef.current = {
      id,
      rotation,
      startAngleDeg: pointerAngleDeg(event.clientX, event.clientY, pivotX, pivotY),
      pivotX,
      pivotY,
      // Default on: a rotation that detents at the four storable angles is the
      // honest default, and the inspector owns the switch that changes it.
      snapping: snap?.options?.rotationSnapping ?? true,
    };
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
