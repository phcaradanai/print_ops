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

/** Zoom multiplier limits, on top of the editor's own fit scale. */
export const CANVAS_ZOOM_MIN = 0.25;
export const CANVAS_ZOOM_MAX = 8;
/** One zoom button press or keyboard `+`/`-` step. */
export const CANVAS_ZOOM_STEP = 1.25;
/** One ctrl/cmd + wheel notch. */
export const CANVAS_WHEEL_ZOOM_FACTOR = 1.1;
/** Breathing room kept around a fitted page or selection, in screen px. */
export const CANVAS_FIT_PADDING_PX = 16;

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
    commitView(target, zoomPanAboutPoint(panRef.current, cursor, zoomRef.current, target, offsetRef.current));
  }, [commitView, viewportRect]);

  const zoomBy = useCallback((factor: number): void => {
    setZoom(zoomRef.current * factor);
  }, [setZoom]);

  const zoomToPoint = useCallback((clientX: number, clientY: number, factor: number): void => {
    const rect = viewportRect();
    const cursor = { x: clientX - rect.left, y: clientY - rect.top };
    const target = clampCanvasZoom(zoomRef.current * factor);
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
  }, [applyBounds]);

  const zoomToSelection = useCallback((bounds?: CanvasViewportBounds): void => {
    applyBounds(bounds ?? selectionRef.current?.() ?? null);
  }, [applyBounds]);

  const reset = useCallback((): void => {
    const rect = viewportRect();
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
    commitView(zoomRef.current, { x: panRef.current.x + dx, y: panRef.current.y + dy });
  }, [commitView]);

  const beginPan = useCallback((event: CanvasPanGesture): boolean => {
    if (!enabledRef.current) return false;
    // Space + left drag, or a middle-button drag, pans the viewport. The
    // gesture is claimed before React sees the pointerdown, so a field under
    // the cursor is never dragged while the operator is navigating.
    if (!spaceRef.current && event.button !== 1) return false;
    event.preventDefault?.();
    gestureRef.current = {
      startPan: { x: panRef.current.x, y: panRef.current.y },
      startX: event.clientX,
      startY: event.clientY,
    };
    setIsPanning(true);
    return true;
  }, []);

  // Pan movement: listeners live for the duration of the gesture.
  useEffect(() => {
    if (!isPanning) return;
    const onMove = (event: PointerEvent) => {
      const gesture = gestureRef.current;
      if (!gesture) return;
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
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
    };
  }, [isPanning, commitView]);

  // Claim pan gestures in the capture phase, before the field's own
  // pointerdown: space/middle drag must pan, never move a field.
  useEffect(() => {
    if (!enabled) return;
    const element = viewportRef.current;
    if (!element) return;
    const onPointerDown = (event: PointerEvent) => {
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
    const releaseSpace = () => {
      if (!spaceRef.current) return;
      spaceRef.current = false;
      setSpaceDown(false);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ' || event.code === 'Space') releaseSpace();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseSpace);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseSpace);
    };
  }, [enabled, reset, zoomBy, zoomToFit, zoomToSelection]);

  const centerInViewport = useCallback((): boolean => {
    const rect = viewportRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return false;
    // First paint fits the sheet into the canvas. Centring at 100% left a paper
    // larger than the viewport clipped, so an edge field could not be clicked at
    // all; "Actual size" stays one click away.
    const pageWidthPx = widthRef.current * baseScaleRef.current;
    const pageHeightPx = heightRef.current * baseScaleRef.current;
    // Open fitted, not at 100%: a canvas-first workspace must show the whole
    // sheet at a useful size, and "Actual size" stays one click away in the zoom
    // pill. This changes the viewport only — never the document's millimetres.
    if (pageWidthPx > 0 && pageHeightPx > 0) {
      // Fill the viewport on open, within the viewport's own zoom limits. This is
      // a view property: no document millimetre changes.
      const padding = 32;
      const ratio = Math.min(
        (rect.width - padding) / pageWidthPx,
        (rect.height - padding) / pageHeightPx,
      );
      const zoom = Math.min(CANVAS_ZOOM_MAX, Math.max(CANVAS_ZOOM_MIN, ratio));
      const centred = centerCanvasView(
        zoom, widthRef.current, heightRef.current,
        { width: rect.width, height: rect.height }, baseScaleRef.current, offsetRef.current,
      );
      commitView(zoom, centred);
      return true;
    }
    commitView(zoomRef.current, centerCanvasView(
      zoomRef.current,
      widthRef.current,
      heightRef.current,
      { width: rect.width, height: rect.height },
      baseScaleRef.current,
      offsetRef.current,
    ));
    return true;
  }, [commitView, viewportRect]);

  // Centre the paper when the viewport first has a size, and when the paper
  // profile itself changes size — but never yank a view the operator has
  // zoomed into. Layout effect: the first paint must already be centred.
  useLayoutEffect(() => {
    if (!enabled) return;
    const signature = `${options.baseScale}:${options.widthMm}:${options.heightMm}:${options.sheetOffsetPx ?? 0}`;
    if (signatureRef.current === signature && centeredRef.current) return;
    if (zoomRef.current !== 1) {
      signatureRef.current = signature;
      return;
    }
    if (centerInViewport()) {
      signatureRef.current = signature;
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
      if (!(last.width > 0) || !(last.height > 0)) {
        if (centerInViewport()) centeredRef.current = true;
        last = next;
        return;
      }
      const dx = (next.width - last.width) / 2;
      const dy = (next.height - last.height) / 2;
      if (dx !== 0 || dy !== 0) commitView(zoomRef.current, { x: panRef.current.x + dx, y: panRef.current.y + dy });
      // Keep the whole sheet visible: if the pane shrank below the current zoom,
      // pull the viewport back to fit instead of cropping the paper.
      // A pane that is not laid out (another mode is showing) has no box: it must not
      // refit, or the hidden canvas drags the viewport to the minimum zoom and the
      // linked output scale follows it down.
      if (!(next.width > 0) || !(next.height > 0) || element.offsetParent === null) {
        last = next;
        return;
      }
      const sheetWidth = widthRef.current * baseScaleRef.current * zoomRef.current;
      const sheetHeight = heightRef.current * baseScaleRef.current * zoomRef.current;
      if (sheetWidth > next.width - 8 || sheetHeight > next.height - 8) {
        const fitted = fitCanvasView(
          { xMm: 0, yMm: 0, widthMm: widthRef.current, heightMm: heightRef.current },
          { width: next.width, height: next.height },
          baseScaleRef.current,
          offsetRef.current,
        );
        commitView(fitted.zoom, fitted.pan);
      }
      last = next;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [enabled, centerInViewport, commitView, viewportRef]);

  // Status-bar controls: the canvas owns zoom, the chrome only asks for it.
  useEffect(() => {
    registerStudioZoomCommands({
      zoomIn: () => zoomBy(1),
      zoomOut: () => zoomBy(-1),
      fitPage: () => zoomToFit(),
      actualSize: () => reset(),
    });
    return () => registerStudioZoomCommands(null);
  }, [zoomBy, zoomToFit, reset]);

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
    zoom, pan, spaceDown, isPanning, options.baseScale,
    setZoom, zoomBy, zoomToPoint, zoomToFit, zoomToSelection, panBy, reset, beginPan,
    screenToDocument, documentToScreen,
  ]);
}
