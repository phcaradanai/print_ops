/**
 * Canvas viewport navigation for the paper-profile sheet: zoom and pan.
 *
 * The editor renders the sheet at its own fit scale (`scale` px per mm, chosen
 * by PreviewPanel so the paper is never drawn larger than life) and this hook
 * layers a *viewport* transform on top:
 *
 *     screen = viewportOrigin + pan + sheetOffset + documentMm * scale * zoom
 *
 * The sheet is wrapped in a `transform: translate(pan) scale(zoom)` container
 * with `transform-origin: 0 0`, so no document geometry changes: every field
 * keeps its `left/top` in millimetres and the mm -> px scale used for its box
 * stays the editor's fit scale. Only the CSS transform magnifies the result.
 *
 * Because the transform is a CSS scale, `getBoundingClientRect()` of the sheet
 * already reflects it, which is why a drag needs nothing more than the
 * effective scale (`scale * zoom`): the same document-space delta always lands
 * on the same millimetre, at 25%, 100% or 400%.
 *
 * The ruler strip lives inside the transformed container and cancels the
 * scale for its own thickness and labels (`24px / zoom` in content pixels),
 * so it keeps a constant on-screen size while its tick positions follow the
 * paper. `sheetOffsetPx` below is therefore the *screen* distance from the
 * viewport origin to the sheet origin (0 when rulers are hidden, 24 when
 * they are shown), independent of zoom.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { normaliseFieldRotation, type QuarterTurn } from '@printerops/shared';
import { cancelCanvasPointerGesture } from './useCanvasInteraction.js';

/** Zoom multiplier limits, on top of the editor's own fit scale. */
export const CANVAS_ZOOM_MIN = 0.25;
export const CANVAS_ZOOM_MAX = 8;
/** One zoom button press or keyboard `+`/`-` step. */
export const CANVAS_ZOOM_STEP = 1.25;
/** One ctrl/cmd + wheel notch. */
export const CANVAS_WHEEL_ZOOM_FACTOR = 1.1;
/**
 * Breathing room kept around a fitted page or selection, in screen px.
 *
 * One number for both fits: the design viewport (whole page, selection, and the
 * fit the canvas applies when it first lays out) and the production preview's
 * own fit (`PrintPreview`). Sixteen px per side of dead space held the sheet at
 * 46.7 % of the design pane's area at 1280 and 22.9 % at 1024; eight is the same
 * optical gutter the studio's own stage padding uses (`--spacing-sm`), so the
 * sheet dominates the pane it lives in without touching its edge.
 */
export const CANVAS_FIT_PADDING_PX = 8;

/** A point in some canvas space (screen px, or millimetres from the sheet's top-left). */
export interface CanvasViewportPoint {
  x: number;
  y: number;
}

/** The viewport's screen rectangle (a DOMRect's useful half). */
export interface CanvasViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A region of the sheet, in millimetres from its top-left corner. */
export interface CanvasViewportBounds {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

/** A point on the sheet, in millimetres from its top-left corner. */
export interface CanvasDocumentPoint {
  xMm: number;
  yMm: number;
}

/** A screen position, matching `PointerEvent`/`MouseEvent` client coordinates. */
export interface CanvasScreenPoint {
  clientX: number;
  clientY: number;
}

/** The minimal pointer event a pan gesture needs; React and native events both satisfy it. */
export interface CanvasPanGesture {
  button: number;
  clientX: number;
  clientY: number;
  preventDefault?: () => void;
}

export interface CanvasViewportOptions {
  /** The editor's fit scale in px per millimetre, before the viewport multiplier. */
  baseScale: number;
  /** Sheet size in millimetres (`getDesignPaperGeometry`). */
  widthMm: number;
  heightMm: number;
  /** The clipping element: its box is the visible viewport. */
  viewportRef: RefObject<HTMLElement | null>;
  /**
   * Screen px between the viewport origin and the sheet origin (the ruler
   * thickness when rulers are visible, 0 otherwise). Constant across zoom
   * because the ruler cancels the scale for its own chrome.
   */
  sheetOffsetPx?: number;
  /** Selection bounds in sheet mm, used by `Shift+2` / `zoomToSelection()`. */
  getSelectionBounds?: () => CanvasViewportBounds | null;
  /** When false, no wheel/pointer/keyboard listeners are attached. */
  enabled?: boolean;
  /** Publish the zoom percentage to the studio status bar. */
  reportReadout?: boolean;
  /**
   * Display-only viewport rotation. Callers pass the already-swapped effective
   * view size in `widthMm` / `heightMm`; this value makes a turn re-centre the
   * sheet just like a paper-size change, without touching document geometry.
   */
  viewRotation?: QuarterTurn | number;
}

export interface CanvasViewport {
  /** Viewport multiplier on top of the editor's fit scale (0.25 – 8). */
  zoom: number;
  /** Pan in screen px, from the viewport origin to the transformed content origin. */
  pan: CanvasViewportPoint;
  /** `zoom` as a whole percentage, the number the status bar states. */
  zoomPercent: number;
  /** `baseScale * zoom`: the px-per-mm a pointer drag has to divide by. */
  effectiveScale: number;
  /** Space is held: the pointer becomes a pan hand. */
  spaceDown: boolean;
  /** A pan gesture is in progress. */
  isPanning: boolean;
  /**
   * Forget a held pan modifier.
   *
   * Space is a *latched* modifier here, so anything that can make the keyup
   * unreachable (focus loss, a hidden tab, an OS dialog) has to be able to drop
   * it; a latched modifier would otherwise turn every later field press into a
   * pan and make the whole canvas look undraggable.
   */
  releasePanModifier: () => void;
  setZoom: (zoom: number) => void;
  zoomBy: (factor: number) => void;
  /** Zoom by `factor`, keeping the document point under the cursor fixed. */
  zoomToPoint: (clientX: number, clientY: number, factor: number) => void;
  zoomToFit: (bounds?: CanvasViewportBounds) => void;
  zoomToSelection: (bounds?: CanvasViewportBounds) => void;
  panBy: (dx: number, dy: number) => void;
  reset: () => void;
  /** Begin a pan from a pointerdown; true when the gesture was claimed. */
  startPan: (event: CanvasPanGesture | ReactPointerEvent<HTMLElement>) => boolean;
  /** Screen client point -> sheet millimetres (inverse viewport transform). */
  screenToDocument: (clientX: number, clientY: number) => CanvasDocumentPoint;
  /** Sheet millimetres -> screen client point. */
  documentToScreen: (xMm: number, yMm: number) => CanvasScreenPoint;
}

/** Zoom limits for the viewport multiplier (distinct from the full-preview zoom). */
export function clampCanvasZoom(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(CANVAS_ZOOM_MIN, Math.min(CANVAS_ZOOM_MAX, Math.round(value * 1000) / 1000));
}

export function canvasZoomPercent(zoom: number): number {
  return Math.round(clampCanvasZoom(zoom) * 100);
}

/** The zoom limits as the percentages the status bar states (25 – 800). */
export const CANVAS_ZOOM_MIN_PERCENT = canvasZoomPercent(CANVAS_ZOOM_MIN);
export const CANVAS_ZOOM_MAX_PERCENT = canvasZoomPercent(CANVAS_ZOOM_MAX);

/**
 * What one Zoom in / Zoom out press does to the multiplier.
 *
 * `zoomBy` takes a *factor*, not a direction: passing the direction (`-1`) made
 * "Zoom out" a negative multiplier, which `clampCanvasZoom` pinned to 1.0 — a
 * 256.6% canvas jumped to 100% and at 100% both buttons were dead. The step is
 * converted here, in one place, and a press at a clamp returns the clamp
 * itself: a limit must never teleport the canvas to another zoom.
 *
 * Exactly one step per call, at any starting zoom, and never a value outside
 * the supported range.
 */
export function zoomAfterStep(current: number, direction: 1 | -1, step = CANVAS_ZOOM_STEP): number {
  const from = clampCanvasZoom(current);
  const safeStep = Number.isFinite(step) && step > 1 ? step : CANVAS_ZOOM_STEP;
  const next = direction > 0 ? from * safeStep : from / safeStep;
  if (next >= CANVAS_ZOOM_MAX) return CANVAS_ZOOM_MAX;
  if (next <= CANVAS_ZOOM_MIN) return CANVAS_ZOOM_MIN;
  return clampCanvasZoom(next);
}

/** Whether each zoom direction can still move the canvas, for a disabled state. */
export function canvasZoomLimits(zoom: number): { canZoomIn: boolean; canZoomOut: boolean } {
  const current = clampCanvasZoom(zoom);
  return {
    canZoomIn: current < CANVAS_ZOOM_MAX,
    canZoomOut: current > CANVAS_ZOOM_MIN,
  };
}

/**
 * The target multiplier of one status-bar zoom command.
 *
 * Pure, so the command contract is testable without a DOM: `actualSize` is
 * exactly 100%, and a step command is exactly one `CANVAS_ZOOM_STEP` from the
 * current zoom, clamped. `fitPage`/`fitSelection` need the viewport rectangle,
 * so they stay on the viewport object; they are not part of this table.
 */
export function studioZoomTarget(command: 'zoomIn' | 'zoomOut' | 'actualSize', current: number): number {
  if (command === 'actualSize') return 1;
  return zoomAfterStep(current, command === 'zoomIn' ? 1 : -1);
}

/**
 * The pan that keeps the point under `cursor` (viewport-local screen px) on
 * the same document millimetre while the zoom changes.
 *
 * `sheetOffsetPx` is the constant screen offset of the paper inside the
 * viewport (the ruler strip); without it a zoom about the paper would drift by
 * the ruler thickness on every step.
 */
export function zoomPanAboutPoint(
  pan: CanvasViewportPoint,
  cursor: CanvasViewportPoint,
  fromZoom: number,
  toZoom: number,
  sheetOffsetPx = 0,
): CanvasViewportPoint {
  if (!(fromZoom > 0) || !(toZoom > 0)) return { x: pan.x, y: pan.y };
  const ratio = toZoom / fromZoom;
  return {
    x: cursor.x - sheetOffsetPx - (cursor.x - sheetOffsetPx - pan.x) * ratio,
    y: cursor.y - sheetOffsetPx - (cursor.y - sheetOffsetPx - pan.y) * ratio,
  };
}

/**
 * Zoom and pan that place `bounds` in the middle of the viewport with a little
 * breathing room. Pure so the Fit commands are testable without a DOM.
 */
export function fitCanvasView(
  bounds: CanvasViewportBounds,
  viewport: { width: number; height: number },
  baseScale: number,
  sheetOffsetPx = 0,
  paddingPx = CANVAS_FIT_PADDING_PX,
): { zoom: number; pan: CanvasViewportPoint } {
  const widthPx = Math.max(1, bounds.widthMm * baseScale);
  const heightPx = Math.max(1, bounds.heightMm * baseScale);
  const usableWidth = Math.max(1, viewport.width - paddingPx * 2);
  const usableHeight = Math.max(1, viewport.height - paddingPx * 2);
  const zoom = clampCanvasZoom(Math.min(usableWidth / widthPx, usableHeight / heightPx));
  return {
    zoom,
    pan: {
      x: viewport.width / 2 - sheetOffsetPx - (bounds.xMm + bounds.widthMm / 2) * baseScale * zoom,
      y: viewport.height / 2 - sheetOffsetPx - (bounds.yMm + bounds.heightMm / 2) * baseScale * zoom,
    },
  };
}

/** Pan that centres the given sheet size in the viewport at `zoom`. */
export function centerCanvasView(
  zoom: number,
  widthMm: number,
  heightMm: number,
  viewport: { width: number; height: number },
  baseScale: number,
  sheetOffsetPx = 0,
): CanvasViewportPoint {
  return {
    x: viewport.width / 2 - sheetOffsetPx - (widthMm * baseScale * zoom) / 2,
    y: viewport.height / 2 - sheetOffsetPx - (heightMm * baseScale * zoom) / 2,
  };
}

/** Screen client point -> sheet millimetres through the inverse viewport transform. */
export function screenToDocumentMm(
  clientX: number,
  clientY: number,
  viewportRect: CanvasViewportRect,
  pan: CanvasViewportPoint,
  zoom: number,
  baseScale: number,
  sheetOffsetPx = 0,
): CanvasDocumentPoint {
  const safeZoom = zoom > 0 ? zoom : 1;
  const safeScale = baseScale > 0 ? baseScale : 1;
  return {
    xMm: (clientX - viewportRect.left - pan.x - sheetOffsetPx) / safeZoom / safeScale,
    yMm: (clientY - viewportRect.top - pan.y - sheetOffsetPx) / safeZoom / safeScale,
  };
}

/** Sheet millimetres -> screen client point (the forward viewport transform). */
export function documentMmToScreen(
  xMm: number,
  yMm: number,
  viewportRect: CanvasViewportRect,
  pan: CanvasViewportPoint,
  zoom: number,
  baseScale: number,
  sheetOffsetPx = 0,
): CanvasScreenPoint {
  const safeZoom = zoom > 0 ? zoom : 1;
  const safeScale = baseScale > 0 ? baseScale : 1;
  return {
    clientX: viewportRect.left + pan.x + sheetOffsetPx + xMm * safeScale * safeZoom,
    clientY: viewportRect.top + pan.y + sheetOffsetPx + yMm * safeScale * safeZoom,
  };
}

/**
 * Zoom percentage of the canvas, published for chrome outside the canvas
 * (the Studio status bar) without prop-drilling through the workspace.
 * `useSyncExternalStore` keeps it a single source of truth; the viewport hook
 * writes it and resets it when the canvas unmounts.
 */
let studioZoomReadout = 100;
const zoomReadoutListeners = new Set<() => void>();

export function setZoomReadout(percent: number): void {
  const next = Number.isFinite(percent) && percent > 0 ? Math.round(percent) : 100;
  if (next === studioZoomReadout) return;
  studioZoomReadout = next;
  for (const listener of zoomReadoutListeners) listener();
}

export function getZoomReadout(): number {
  return studioZoomReadout;
}

/** Commands the status bar can drive; the mounted canvas registers them. */
export interface StudioZoomCommands {
  zoomIn: () => void;
  zoomOut: () => void;
  fitPage: () => void;
  actualSize: () => void;
}

let studioZoomCommands: StudioZoomCommands | null = null;

export function registerStudioZoomCommands(commands: StudioZoomCommands | null): void {
  studioZoomCommands = commands;
}

export function getStudioZoomCommands(): StudioZoomCommands | null {
  return studioZoomCommands;
}

function subscribeZoomReadout(listener: () => void): () => void {
  zoomReadoutListeners.add(listener);
  return () => { zoomReadoutListeners.delete(listener); };
}

export function useStudioZoomReadout(): number {
  return useSyncExternalStore(subscribeZoomReadout, getZoomReadout, getZoomReadout);
}

const ZERO_RECT: CanvasViewportRect = { left: 0, top: 0, width: 0, height: 0 };

export function useCanvasViewport(options: CanvasViewportOptions): CanvasViewport {
  const { viewportRef, enabled = true, reportReadout = true } = options;
  const viewRotation = normaliseFieldRotation(options.viewRotation);
  const [zoom, setZoomState] = useState(1);
  const [pan, setPanState] = useState<CanvasViewportPoint>({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  // Refs mirror the committed state so listeners (wheel, pointer, keys) read
  // the current value without re-subscribing on every frame.
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const spaceRef = useRef(false);
  const gestureRef = useRef<{ startPan: CanvasViewportPoint; startX: number; startY: number } | null>(null);
  const centeredRef = useRef(false);
  const signatureRef = useRef('');
  const lastViewRotationRef = useRef<QuarterTurn>(viewRotation);
  /**
   * True while the view is still the automatic whole-page fit.
   *
   * An embedded pane is laid out in stages: the shell settles the editor's
   * content region one frame after mount, and the first fit then measures a
   * transient box (563 x 626 at 1280 while the real one is 642 x 674). Re-fitting
   * on the settled box is what makes the paper fill the pane it actually lives
   * in. Any operator view command (zoom, pan, Actual size) clears this, so a
   * deliberate view is never yanked back to a fit.
   */
  const autoFitRef = useRef(true);
  /** The viewport box the current automatic fit was computed for. */
  const fittedBoxRef = useRef('');

  const baseScaleRef = useRef(options.baseScale);
  baseScaleRef.current = options.baseScale;
  const widthRef = useRef(options.widthMm);
  widthRef.current = options.widthMm;
  const heightRef = useRef(options.heightMm);
  heightRef.current = options.heightMm;
  const offsetRef = useRef(options.sheetOffsetPx ?? 0);
  offsetRef.current = options.sheetOffsetPx ?? 0;
  const selectionRef = useRef(options.getSelectionBounds);
  selectionRef.current = options.getSelectionBounds;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const viewportRect = useCallback((): CanvasViewportRect => {
    const element = viewportRef.current;
    if (!element) return ZERO_RECT;
    const rect = element.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }, [viewportRef]);

  const commitView = useCallback((nextZoom: number, nextPan: CanvasViewportPoint): void => {
    zoomRef.current = nextZoom;
    panRef.current = nextPan;
    setZoomState(nextZoom);
    setPanState(nextPan);
  }, []);

  const setZoom = useCallback((next: number): void => {
    const target = clampCanvasZoom(next);
    const rect = viewportRect();
    const cursor = { x: rect.width / 2, y: rect.height / 2 };
    autoFitRef.current = false;
    commitView(target, zoomPanAboutPoint(panRef.current, cursor, zoomRef.current, target, offsetRef.current));
  }, [commitView, viewportRect]);

  const zoomBy = useCallback((factor: number): void => {
    // A factor, never a direction: a zero or negative multiplier would be
    // clamped to 1.0 by `clampCanvasZoom`, which reads as "zoom jumped to
    // 100%". Callers that think in steps use `zoomAfterStep`.
    if (!Number.isFinite(factor) || factor <= 0) return;
    setZoom(zoomRef.current * factor);
  }, [setZoom]);

  const zoomToPoint = useCallback((clientX: number, clientY: number, factor: number): void => {
    const rect = viewportRect();
    const cursor = { x: clientX - rect.left, y: clientY - rect.top };
    const target = clampCanvasZoom(zoomRef.current * factor);
    autoFitRef.current = false;
    commitView(target, zoomPanAboutPoint(panRef.current, cursor, zoomRef.current, target, offsetRef.current));
  }, [commitView, viewportRect]);

  const applyBounds = useCallback((bounds: CanvasViewportBounds | null): void => {
    if (!bounds || !(bounds.widthMm > 0) || !(bounds.heightMm > 0)) return;
    const rect = viewportRect();
    const base = baseScaleRef.current;
    if (!(rect.width > 0) || !(rect.height > 0) || !(base > 0)) return;
    const fit = fitCanvasView(
      bounds,
      { width: rect.width, height: rect.height },
      base,
      offsetRef.current,
    );
    commitView(fit.zoom, fit.pan);
  }, [commitView, viewportRect]);

  const zoomToFit = useCallback((bounds?: CanvasViewportBounds): void => {
    applyBounds(bounds ?? { xMm: 0, yMm: 0, widthMm: widthRef.current, heightMm: heightRef.current });
    // Fitting the whole page IS the automatic fit: a pane that resizes afterwards
    // keeps the sheet framed instead of cropping it or leaving it small.
    autoFitRef.current = true;
    const rect = viewportRect();
    fittedBoxRef.current = `${rect.width}x${rect.height}`;
  }, [applyBounds, viewportRect]);

  const zoomToSelection = useCallback((bounds?: CanvasViewportBounds): void => {
    applyBounds(bounds ?? selectionRef.current?.() ?? null);
    // A selection fit is not the page fit: resizing the pane must not re-frame the
    // page and throw the operator's zoom at the selected field away.
    autoFitRef.current = false;
  }, [applyBounds]);

  const reset = useCallback((): void => {
    const rect = viewportRect();
    autoFitRef.current = false;
    if (!(rect.width > 0) || !(rect.height > 0)) {
      commitView(1, { x: 0, y: 0 });
      return;
    }
    commitView(1, centerCanvasView(
      1,
      widthRef.current,
      heightRef.current,
      { width: rect.width, height: rect.height },
      baseScaleRef.current,
      offsetRef.current,
    ));
  }, [commitView, viewportRect]);

  const panBy = useCallback((dx: number, dy: number): void => {
    autoFitRef.current = false;
    commitView(zoomRef.current, { x: panRef.current.x + dx, y: panRef.current.y + dy });
  }, [commitView]);

  const beginPan = useCallback((event: CanvasPanGesture): boolean => {
    if (!enabledRef.current) return false;
    // Space + left drag, or a middle-button drag, pans the viewport. The
    // gesture is claimed before React sees the pointerdown, so a field under
    // the cursor is never dragged while the operator is navigating.
    if (!spaceRef.current && event.button !== 1) return false;
    event.preventDefault?.();
    autoFitRef.current = false;
    gestureRef.current = {
      startPan: { x: panRef.current.x, y: panRef.current.y },
      startX: event.clientX,
      startY: event.clientY,
    };
    setIsPanning(true);
    return true;
  }, []);

  const releasePanModifier = useCallback((): void => {
    if (!spaceRef.current) return;
    spaceRef.current = false;
    setSpaceDown(false);
  }, []);

  // Pan movement: listeners live for the duration of the gesture.
  useEffect(() => {
    if (!isPanning) return;
    const onMove = (event: PointerEvent) => {
      const gesture = gestureRef.current;
      if (!gesture) return;
      // The button went up where the document could not hear it: end the pan
      // instead of sliding the sheet under a pointer with nothing pressed.
      if (event.buttons === 0) {
        gestureRef.current = null;
        setIsPanning(false);
        return;
      }
      event.preventDefault();
      commitView(zoomRef.current, {
        x: gesture.startPan.x + (event.clientX - gesture.startX),
        y: gesture.startPan.y + (event.clientY - gesture.startY),
      });
    };
    const onEnd = () => {
      gestureRef.current = null;
      setIsPanning(false);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onEnd();
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    window.addEventListener('blur', onEnd);
    window.addEventListener('pagehide', onEnd);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      window.removeEventListener('blur', onEnd);
      window.removeEventListener('pagehide', onEnd);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isPanning, commitView]);

  /**
   * Two fingers pan the canvas; they never move a field.
   *
   * A design canvas is not a scrollable page. Without this, a second touch
   * pointer either grabbed a field of its own (both fingers fought over the
   * gesture) or the browser claimed the pinch and scrolled/zoomed the page under
   * the sheet. The tracker listens on `window` in the capture phase — ahead of
   * every field handler and of React's listener — so it can abort the single
   * pointer field gesture and pan with the two-finger centroid instead. One
   * finger keeps its usual meaning: drag a field, or marquee the empty canvas.
   */
  useEffect(() => {
    if (!enabled) return;
    const element = viewportRef.current;
    if (!element) return;
    const pointers = new Map<number, CanvasViewportPoint>();
    let panStart: { pan: CanvasViewportPoint; centroid: CanvasViewportPoint } | null = null;
    const centroid = (): CanvasViewportPoint => {
      let x = 0;
      let y = 0;
      for (const point of pointers.values()) {
        x += point.x;
        y += point.y;
      }
      const count = Math.max(1, pointers.size);
      return { x: x / count, y: y / count };
    };
    const insideViewport = (target: EventTarget | null): boolean =>
      target instanceof Node && element.contains(target);
    const beginTouchPan = (): void => {
      // A second finger ends whatever the first one was editing: a pinch pans.
      cancelCanvasPointerGesture();
      panStart = { pan: { ...panRef.current }, centroid: centroid() };
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || !insideViewport(event.target)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size >= 2 && !panStart) beginTouchPan();
      // A single finger keeps its normal meaning (drag a field, marquee the
      // empty canvas); every further finger belongs to the pan, never to a
      // field or the marquee, so its press must not reach them at all.
      if (!panStart) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || !pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (!panStart) return;
      // The pan is ours: keep the browser from scrolling or page-zooming under it.
      event.preventDefault();
      event.stopPropagation();
      const centre = centroid();
      commitView(zoomRef.current, {
        x: panStart.pan.x + (centre.x - panStart.centroid.x),
        y: panStart.pan.y + (centre.y - panStart.centroid.y),
      });
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || !pointers.delete(event.pointerId)) return;
      // A third finger lifting must not make the sheet jump: re-anchor the
      // pan on the centroid that is left.
      panStart = pointers.size >= 2 ? { pan: { ...panRef.current }, centroid: centroid() } : null;
    };
    // A finger whose release the page never hears (focus loss, a hidden tab, an
    // OS dialog) must not count as "down" for the next gesture.
    const forgetPointers = () => {
      pointers.clear();
      panStart = null;
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerEnd, true);
    window.addEventListener('pointercancel', onPointerEnd, true);
    window.addEventListener('blur', forgetPointers);
    window.addEventListener('pagehide', forgetPointers);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      window.removeEventListener('blur', forgetPointers);
      window.removeEventListener('pagehide', forgetPointers);
    };
  }, [enabled, commitView, viewportRef]);

  // Claim pan gestures in the capture phase, before the field's own
  // pointerdown: space/middle drag must pan, never move a field.
  useEffect(() => {
    if (!enabled) return;
    const element = viewportRef.current;
    if (!element) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      const onField = target instanceof Element && target.closest('.pp-canvas-field') !== null;
      // Without the pan modifier a left press belongs to the field under it —
      // and a *latched* Space that no longer matches a held key must not be
      // able to swallow every field press on the canvas.
      if (event.button === 0 && onField && !spaceRef.current) return;
      if (!spaceRef.current && event.button !== 1) return;
      if (!beginPan(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    element.addEventListener('pointerdown', onPointerDown, { capture: true });
    return () => element.removeEventListener('pointerdown', onPointerDown, { capture: true });
  }, [enabled, beginPan, viewportRef]);

  // Wheel: ctrl/cmd (and trackpad pinch, which browsers report as ctrl+wheel)
  // zooms about the cursor; a plain wheel pans the canvas.
  useEffect(() => {
    if (!enabled) return;
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const factor = event.deltaY < 0 ? CANVAS_WHEEL_ZOOM_FACTOR : 1 / CANVAS_WHEEL_ZOOM_FACTOR;
        zoomToPoint(event.clientX, event.clientY, factor);
        return;
      }
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(1, viewportRect().height) : 1;
      panBy(-event.deltaX * unit, -event.deltaY * unit);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [enabled, panBy, viewportRect, viewportRef, zoomToPoint]);

  // Space is the pan modifier; keyboard `+`/`-`/`0` and `Shift+1`/`Shift+2`
  // are the Figma/Illustrator navigation set. Text inputs keep every key.
  useEffect(() => {
    if (!enabled) return;
    const isTypingTarget = (target: EventTarget | null): boolean =>
      target instanceof Element
      && target.closest('input, textarea, select, [contenteditable="true"]') !== null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      if (event.key === 'Escape') {
        // Escape is the universal "drop the modifier" key: a latched pan must not
        // outlive it, even when the keyup for Space never arrives.
        releasePanModifier();
        return;
      }
      if (event.key === ' ' || event.code === 'Space') {
        if (!spaceRef.current) {
          spaceRef.current = true;
          setSpaceDown(true);
        }
        // A focused button activates on Space *keyup* unless the keydown default
        // is prevented, which silently undid a pan on the next release. Prevent it
        // for every non-text target, not only for the document itself.
        event.preventDefault();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') {
        event.preventDefault();
        zoomBy(CANVAS_ZOOM_STEP);
      } else if (event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract') {
        event.preventDefault();
        zoomBy(1 / CANVAS_ZOOM_STEP);
      } else if (event.key === '0' || event.code === 'Digit0' || event.code === 'Numpad0') {
        event.preventDefault();
        reset();
      } else if (event.shiftKey && (event.code === 'Digit1' || event.code === 'Numpad1' || event.key === '!')) {
        event.preventDefault();
        zoomToFit();
      } else if (event.shiftKey && (event.code === 'Digit2' || event.code === 'Numpad2' || event.key === '@')) {
        event.preventDefault();
        zoomToSelection();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ' || event.code === 'Space') releasePanModifier();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') releasePanModifier();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    // A modifier whose keyup never arrives (focus moved to another app, a hidden
    // tab, an OS-level key grab) must not survive: every later field press would
    // pan instead of moving, which reads as "dragging is broken".
    window.addEventListener('blur', releasePanModifier);
    window.addEventListener('pagehide', releasePanModifier);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releasePanModifier);
      window.removeEventListener('pagehide', releasePanModifier);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, releasePanModifier, reset, zoomBy, zoomToFit, zoomToSelection]);

  /**
   * Fit the whole sheet into the viewport with the one fit gutter.
   *
   * Opening the canvas, `Fit page` and the re-fit a settling pane triggers all
   * run through `fitCanvasView`, so the sheet lands in the same place whichever
   * of them produced the view. Only the view changes: no document millimetre
   * moves, and "Actual size" stays one click away.
   */
  const centerInViewport = useCallback((): boolean => {
    const rect = viewportRect();
    const width = widthRef.current;
    const height = heightRef.current;
    const base = baseScaleRef.current;
    if (!(rect.width > 0) || !(rect.height > 0) || !(width > 0) || !(height > 0) || !(base > 0)) {
      return false;
    }
    const fitted = fitCanvasView(
      { xMm: 0, yMm: 0, widthMm: width, heightMm: height },
      { width: rect.width, height: rect.height },
      base,
      offsetRef.current,
    );
    commitView(fitted.zoom, fitted.pan);
    autoFitRef.current = true;
    fittedBoxRef.current = `${rect.width}x${rect.height}`;
    return true;
  }, [commitView, viewportRect]);

  // Centre the paper when the viewport first has a size, and whenever a fit input
  // under the automatic fit changes (paper size, fit scale, ruler offset) — but
  // never yank a view the operator has moved. Layout effect: the first paint must
  // already be centred.
  //
  // The guard is `autoFitRef`, not `zoom === 1`. The old zoom check used "is the
  // multiplier still the canonical one?" as a proxy for "has the operator touched the
  // view?", and the two answers differ: an operator at `Actual size` (zoom 1, their own
  // pan) was re-centred under them, while a studio fit — which opens at 212 %, 165 %,
  // whatever the pane allows — never re-centred at all when the paper size, the fit
  // scale or the ruler offset changed, so it kept the fit computed for the old sheet.
  // The automatic-fit flag is the question that was actually meant.
  useLayoutEffect(() => {
    if (!enabled) return;
    const viewRotationChanged = viewRotation !== lastViewRotationRef.current;
    const signature = `${options.baseScale}:${options.widthMm}:${options.heightMm}:${options.sheetOffsetPx ?? 0}:${viewRotation}`;
    if (!viewRotationChanged && signatureRef.current === signature && centeredRef.current) return;
    if (!viewRotationChanged && !autoFitRef.current) {
      signatureRef.current = signature;
      return;
    }
    if (centerInViewport()) {
      signatureRef.current = signature;
      lastViewRotationRef.current = viewRotation;
      centeredRef.current = true;
    }
  });

  useEffect(() => {
    if (!enabled || typeof ResizeObserver === 'undefined') return;
    const element = viewportRef.current;
    if (!element) return;
    let last = element.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const next = element.getBoundingClientRect();
      // A pane that is not laid out (another mode is showing) has no box: it must not
      // refit, or the hidden canvas drags the viewport to the minimum zoom and the
      // linked output scale follows it down.
      const laidOut = next.width > 0 && next.height > 0 && element.offsetParent !== null;
      if (!(last.width > 0) || !(last.height > 0)) {
        if (laidOut && centerInViewport()) centeredRef.current = true;
        last = next;
        return;
      }
      if (!laidOut) {
        last = next;
        return;
      }
      // Half the width change, and that is the whole story: a pan is a translate from
      // the viewport's own origin, so the document point under the *viewport's centre*
      // is anchored by `width / 2` alone — moving the pane's left edge (the layer rail
      // closing) must not enter this sum, or an operator's pan jumps by the distance
      // the edge moved. `__tests__/canvasCentring.test.tsx` pins that anchor.
      const dx = (next.width - last.width) / 2;
      const dy = (next.height - last.height) / 2;
      if (autoFitRef.current) {
        // Still the automatic fit: follow the box the pane really has. The embedded
        // shell settles the editor's content region one frame after mount, so the
        // first fit measured a transient 563 x 626 viewport while the real one is
        // 642 x 674 - re-centring alone left the sheet at 46.7 % of its pane. Fit is
        // a pure function of the viewport box, so this settles in one pass and can
        // never chase the sheet.
        if (fittedBoxRef.current !== `${next.width}x${next.height}`) {
          centerInViewport();
          last = next;
          return;
        }
      } else if (dx !== 0 || dy !== 0) {
        commitView(zoomRef.current, { x: panRef.current.x + dx, y: panRef.current.y + dy });
      }
      // Keep the whole sheet visible: if the pane shrank below the current zoom,
      // pull the viewport back to fit instead of cropping the paper. One fit path
      // (`centerInViewport` = `fitCanvasView` + the auto-fit bookkeeping), so the
      // pan is centred in the box the pane has *now* and a later grow follows it —
      // the same code that opened the canvas, not a second, pan-only copy of it.
      const sheetWidth = widthRef.current * baseScaleRef.current * zoomRef.current;
      const sheetHeight = heightRef.current * baseScaleRef.current * zoomRef.current;
      if (sheetWidth > next.width - CANVAS_FIT_PADDING_PX || sheetHeight > next.height - CANVAS_FIT_PADDING_PX) {
        centerInViewport();
      }
      last = next;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [enabled, centerInViewport, commitView, viewportRef]);

  // Status-bar controls: the canvas owns zoom, the chrome only asks for it.
  // The command layer converts a *direction* into exactly one step (see
  // `zoomAfterStep`); the status bar never has to know the multiplier.
  useEffect(() => {
    registerStudioZoomCommands({
      zoomIn: () => setZoom(studioZoomTarget('zoomIn', zoomRef.current)),
      zoomOut: () => setZoom(studioZoomTarget('zoomOut', zoomRef.current)),
      fitPage: () => zoomToFit(),
      actualSize: () => reset(),
    });
    return () => registerStudioZoomCommands(null);
  }, [reset, setZoom, zoomToFit]);

  // Status-bar readout: the canvas owns the number while it is mounted.
  useEffect(() => {
    if (!reportReadout) return;
    setZoomReadout(canvasZoomPercent(zoom));
  }, [zoom, reportReadout]);

  useEffect(() => {
    if (!reportReadout) return;
    return () => setZoomReadout(100);
  }, [reportReadout]);

  const screenToDocument = useCallback(
    (clientX: number, clientY: number): CanvasDocumentPoint => screenToDocumentMm(
      clientX,
      clientY,
      viewportRect(),
      panRef.current,
      zoomRef.current,
      baseScaleRef.current,
      offsetRef.current,
    ),
    [viewportRect],
  );

  const documentToScreen = useCallback(
    (xMm: number, yMm: number): CanvasScreenPoint => documentMmToScreen(
      xMm,
      yMm,
      viewportRect(),
      panRef.current,
      zoomRef.current,
      baseScaleRef.current,
      offsetRef.current,
    ),
    [viewportRect],
  );

  return useMemo<CanvasViewport>(() => ({
    zoom,
    pan,
    zoomPercent: canvasZoomPercent(zoom),
    effectiveScale: options.baseScale * zoom,
    spaceDown,
    isPanning,
    releasePanModifier,
    setZoom,
    zoomBy,
    zoomToPoint,
    zoomToFit,
    zoomToSelection,
    panBy,
    reset,
    startPan: beginPan,
    screenToDocument,
    documentToScreen,
  }), [
    zoom, pan, spaceDown, isPanning, options.baseScale, releasePanModifier,
    setZoom, zoomBy, zoomToPoint, zoomToFit, zoomToSelection, panBy, reset, beginPan,
    screenToDocument, documentToScreen,
  ]);
}
