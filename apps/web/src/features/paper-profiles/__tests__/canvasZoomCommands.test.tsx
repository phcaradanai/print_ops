// @vitest-environment jsdom

/**
 * The status-bar zoom contract.
 *
 * The deployed defect: the studio's Zoom in / Zoom out buttons were wired to
 * `zoomBy(1)` / `zoomBy(-1)` while `zoomBy` *multiplies*. `x1` is a no-op, `x(-1)`
 * is a negative multiplier that `clampCanvasZoom` pins to 1.0 — so a canvas at
 * 256.6% jumped to 100% on "Zoom out" and both buttons were dead afterwards.
 *
 * These tests pin the command layer that replaced it:
 *
 *   1. one press is exactly one `CANVAS_ZOOM_STEP`, at 25%, 100%, 256.6%, 400%
 *      and at both clamps;
 *   2. a press at a clamp is a no-op that keeps the clamp — never a jump to 1.0;
 *   3. "Actual size" reaches exactly 100%;
 *   4. the commands the status bar actually calls (the registered ones) produce
 *      those numbers, so the wiring — not just the maths — is covered.
 */

import { act, useCallback, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CANVAS_ZOOM_MAX,
  CANVAS_ZOOM_MAX_PERCENT,
  CANVAS_ZOOM_MIN,
  CANVAS_ZOOM_MIN_PERCENT,
  CANVAS_ZOOM_STEP,
  canvasZoomLimits,
  canvasZoomPercent,
  clampCanvasZoom,
  getStudioZoomCommands,
  studioZoomTarget,
  useCanvasViewport,
  zoomAfterStep,
  type CanvasViewport,
} from '../hooks/useCanvasViewport.js';

const VIEWPORT_RECT = { left: 100, top: 50, width: 800, height: 600 };
const BASE_SCALE = 2;
const SHEET_WIDTH_MM = 100;
const SHEET_HEIGHT_MM = 50;
/** What `centerInViewport` fits this sheet into this viewport: min(768/200, 568/100). */
const FITTED_ZOOM = 3.84;

// ── The pure command table ──────────────────────────────────────────

describe('zoom steps', () => {
  it('moves exactly one step in and out from the measured 256.6% canvas', () => {
    // 256.6% is the fitted studio zoom the defect report measured.
    // 2.566 x 1.25 rounds to three decimals (the precision every zoom is stored at).
    expect(zoomAfterStep(2.566, 1)).toBe(3.207);
    expect(zoomAfterStep(2.566, -1)).toBe(2.053);
    // One step, not two: 2.566 x 1.25^2 would be 4.0095.
    expect(zoomAfterStep(2.566, 1)).not.toBeCloseTo(2.566 * CANVAS_ZOOM_STEP * CANVAS_ZOOM_STEP, 6);
  });

  it('steps exactly once from 25%, 100% and 400%', () => {
    // 25% x 1.25 = 31.25%, stored to the same three decimals as every zoom.
    expect(zoomAfterStep(CANVAS_ZOOM_MIN, 1)).toBe(0.313);
    expect(zoomAfterStep(1, 1)).toBe(1.25);
    expect(zoomAfterStep(1, -1)).toBe(0.8);
    expect(zoomAfterStep(4, 1)).toBe(5);
    expect(zoomAfterStep(4, -1)).toBe(3.2);
    // The same relation every professional canvas uses: factor per press.
    for (const zoom of [0.25, 0.5, 1, 1.6, 2.566, 4]) {
      expect(zoomAfterStep(zoom, 1)).toBe(clampCanvasZoom(zoom * CANVAS_ZOOM_STEP));
      expect(zoomAfterStep(zoom, -1)).toBe(clampCanvasZoom(zoom / CANVAS_ZOOM_STEP));
    }
  });

  it('never jumps to 100% and never leaves the supported range at a clamp', () => {
    // The exact defect: a press must not teleport the canvas.
    expect(zoomAfterStep(2.566, -1)).not.toBe(1);
    expect(zoomAfterStep(8, 1)).toBe(CANVAS_ZOOM_MAX);
    expect(zoomAfterStep(8, -1)).toBe(6.4);
    expect(zoomAfterStep(0.25, -1)).toBe(CANVAS_ZOOM_MIN);
    expect(zoomAfterStep(0.25, 1)).toBe(0.313);
    for (const zoom of [0.25, 1, 2.566, 4, 8]) {
      for (const direction of [1, -1] as const) {
        const next = zoomAfterStep(zoom, direction);
        expect(next).toBeGreaterThanOrEqual(CANVAS_ZOOM_MIN);
        expect(next).toBeLessThanOrEqual(CANVAS_ZOOM_MAX);
        // A press may only ever change the zoom by one step or not at all.
        expect([clampCanvasZoom(zoom), clampCanvasZoom(zoom * CANVAS_ZOOM_STEP), clampCanvasZoom(zoom / CANVAS_ZOOM_STEP)])
          .toContain(next);
      }
    }
  });

  it('states the limits as the percentages the status bar shows', () => {
    expect(CANVAS_ZOOM_MIN_PERCENT).toBe(25);
    expect(CANVAS_ZOOM_MAX_PERCENT).toBe(800);
    expect(canvasZoomPercent(2.566)).toBe(257);
  });

  it('reaches exactly 100% from "actual size"', () => {
    for (const zoom of [CANVAS_ZOOM_MIN, 1, 2.566, 4, CANVAS_ZOOM_MAX]) {
      expect(studioZoomTarget('actualSize', zoom)).toBe(1);
      expect(canvasZoomPercent(studioZoomTarget('actualSize', zoom))).toBe(100);
    }
    // Fit page / fit selection are viewport-rectangle commands; this table only
    // answers for the three that are pure.
    expect(studioZoomTarget('zoomIn', 2.566)).toBe(3.207);
    expect(studioZoomTarget('zoomOut', 2.566)).toBe(2.053);
  });

  it('disables only the direction that cannot move', () => {
    expect(canvasZoomLimits(0.25)).toEqual({ canZoomIn: true, canZoomOut: false });
    expect(canvasZoomLimits(8)).toEqual({ canZoomIn: false, canZoomOut: true });
    expect(canvasZoomLimits(2.566)).toEqual({ canZoomIn: true, canZoomOut: true });
    expect(canvasZoomLimits(1)).toEqual({ canZoomIn: true, canZoomOut: true });
  });
});

// ── The registered commands the status bar calls ────────────────────

function stubRect(element: HTMLElement): void {
  element.getBoundingClientRect = (() => ({
    ...VIEWPORT_RECT,
    right: VIEWPORT_RECT.left + VIEWPORT_RECT.width,
    bottom: VIEWPORT_RECT.top + VIEWPORT_RECT.height,
    x: VIEWPORT_RECT.left,
    y: VIEWPORT_RECT.top,
    toJSON: () => ({ ...VIEWPORT_RECT }),
  })) as () => DOMRect;
}

function Harness({ out }: { out: { current: CanvasViewport | null } }) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const attachViewport = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    if (node) stubRect(node);
  }, []);
  const viewport = useCanvasViewport({
    baseScale: BASE_SCALE,
    widthMm: SHEET_WIDTH_MM,
    heightMm: SHEET_HEIGHT_MM,
    viewportRef,
  });
  out.current = viewport;
  return <div data-testid="viewport" ref={attachViewport} />;
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = '';
  root = undefined;
  container = undefined;
});

async function mountViewport(): Promise<{ current: CanvasViewport | null }> {
  const out: { current: CanvasViewport | null } = { current: null };
  await act(async () => {
    root?.render(<Harness out={out} />);
  });
  await flush();
  expect(out.current).not.toBeNull();
  return out;
}

async function runCommand(command: 'zoomIn' | 'zoomOut' | 'fitPage' | 'actualSize'): Promise<void> {
  const commands = getStudioZoomCommands();
  expect(commands, 'the canvas must register its zoom commands').not.toBeNull();
  await act(async () => { commands![command](); });
  await flush();
}

describe('status-bar commands', () => {
  it('opens fitted and reaches 100% through "actual size"', async () => {
    const viewport = await mountViewport();
    expect(viewport.current!.zoomPercent).toBe(Math.round(FITTED_ZOOM * 100));
    await runCommand('actualSize');
    expect(viewport.current!.zoom).toBe(1);
    expect(viewport.current!.zoomPercent).toBe(100);
  });

  it('changes exactly one step per press, from 100%', async () => {
    const viewport = await mountViewport();
    await runCommand('actualSize');
    await runCommand('zoomIn');
    expect(viewport.current!.zoom).toBe(1.25);
    expect(viewport.current!.zoomPercent).toBe(125);
    await runCommand('zoomIn');
    expect(viewport.current!.zoomPercent).toBe(156);
    await runCommand('zoomOut');
    expect(viewport.current!.zoomPercent).toBe(125);
  });

  it('does not jump a 256.6% canvas to 100% on "Zoom out"', async () => {
    const viewport = await mountViewport();
    await act(async () => { viewport.current!.setZoom(2.566); });
    await flush();
    expect(viewport.current!.zoomPercent).toBe(257);
    await runCommand('zoomOut');
    expect(viewport.current!.zoom).toBe(2.053);
    expect(viewport.current!.zoomPercent).toBe(205);
    // And the buttons keep working afterwards.
    await runCommand('zoomIn');
    expect(viewport.current!.zoom).toBe(2.566);
  });

  it('is a no-op at the clamps instead of exploding', async () => {
    const viewport = await mountViewport();
    await act(async () => { viewport.current!.setZoom(CANVAS_ZOOM_MAX); });
    await flush();
    await runCommand('zoomIn');
    expect(viewport.current!.zoom).toBe(CANVAS_ZOOM_MAX);
    await runCommand('zoomOut');
    expect(viewport.current!.zoom).toBe(6.4);

    await act(async () => { viewport.current!.setZoom(CANVAS_ZOOM_MIN); });
    await flush();
    await runCommand('zoomOut');
    expect(viewport.current!.zoom).toBe(CANVAS_ZOOM_MIN);
    await runCommand('zoomIn');
    expect(viewport.current!.zoom).toBe(0.313);
  });

  it('fits the page from the status bar', async () => {
    const viewport = await mountViewport();
    await runCommand('actualSize');
    await runCommand('fitPage');
    expect(viewport.current!.zoom).toBeCloseTo(FITTED_ZOOM, 6);
    expect(viewport.current!.zoomPercent).toBe(Math.round(FITTED_ZOOM * 100));
  });
});
