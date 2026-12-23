// @vitest-environment jsdom

/**
 * The sheet is centred in its pane, and stays centred when the pane changes shape.
 *
 * The defect this file pins: `pan` is written once, when the canvas is fitted, and
 * the fit is a pure function of the *box the pane has at that moment*. Every later
 * change to that box — a rail or inspector resized, a panel collapsed, focus mode,
 * a mode switch, the window resized — moves the sheet off centre unless the pan is
 * recomputed, and the sheet then reads as "pushed right" against its grey gutter.
 * The canvas is `inset: var(--spacing-sm)` inside its stage (studio-workspace.css),
 * a symmetric inset, so "centred in the viewport" *is* "centred in the pane"; this
 * file asserts both, at the real studio numbers.
 *
 * Four invariants:
 *
 *   1. the fit pan centres the sheet on both axes, at 100 %, 164 %, 400 % and the
 *      fit multiplier, for the studio's 832 × 774 design pane (816 × 758 viewport);
 *   2. the ruler offset (`sheetOffsetPx`, 24 px when rulers are drawn) cancels out
 *      of the centring: the fit's `- sheetOffsetPx` and the ruler frame's own
 *      `+ sheetOffsetPx` are the same constant, so it can never bias the centre;
 *   3. a panel-width change, a transition's intermediate widths, and a window
 *      resize all re-fit — the pan is recomputed for the box the pane has *now*;
 *   4. an operator's pan and zoom survive every one of those changes: the pan is
 *      shifted by half the box delta (which keeps the document point under the
 *      viewport's centre anchored) and the sheet is never yanked back to centre.
 */

import { act, useCallback, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CSS_PX_PER_MM } from '../model/geometry.js';
import {
  CANVAS_FIT_PADDING_PX,
  centerCanvasView,
  fitCanvasView,
  screenToDocumentMm,
  useCanvasViewport,
  type CanvasViewport,
} from '../hooks/useCanvasViewport.js';

/** The embedded studio's design pane at 1440 × 900, rail and inspector open. */
const PANE = { width: 832, height: 774 };
/** `.pp-studio .pp-canvas-viewport { inset: var(--spacing-sm) }` — 8 px on every side. */
const STAGE_GUTTER_PX = 8;
const SHEET = { widthMm: 100, heightMm: 75 };
const BASE_SCALE = CSS_PX_PER_MM;
/** `sheetOffsetPx` when the ruler frame is drawn (RULER_THICKNESS_PX). */
const RULER_PX = 24;

interface Box { left: number; top: number; width: number; height: number }

/** The viewport the studio gives that pane: the pane minus the symmetric inset. */
function viewportFor(pane: { width: number; height: number }, left = 320, top = 100): Box {
  return {
    left: left + STAGE_GUTTER_PX,
    top: top + STAGE_GUTTER_PX,
    width: pane.width - STAGE_GUTTER_PX * 2,
    height: pane.height - STAGE_GUTTER_PX * 2,
  };
}

/** The pane box that viewport lives in — rebuilt from the same inset the CSS uses. */
function paneOf(box: Box): Box {
  return {
    left: box.left - STAGE_GUTTER_PX,
    top: box.top - STAGE_GUTTER_PX,
    width: box.width + STAGE_GUTTER_PX * 2,
    height: box.height + STAGE_GUTTER_PX * 2,
  };
}

/** The sheet's screen box for a viewport state, following the documented transform. */
function sheetBox(viewport: CanvasViewport, box: Box, sheetOffsetPx = 0) {
  const width = SHEET.widthMm * BASE_SCALE * viewport.zoom;
  const height = SHEET.heightMm * BASE_SCALE * viewport.zoom;
  const left = box.left + viewport.pan.x + sheetOffsetPx;
  const top = box.top + viewport.pan.y + sheetOffsetPx;
  return { left, top, width, height, centreX: left + width / 2, centreY: top + height / 2 };
}

function centreGap(viewport: CanvasViewport, box: Box, sheetOffsetPx = 0) {
  const sheet = sheetBox(viewport, box, sheetOffsetPx);
  return {
    x: sheet.centreX - (box.left + box.width / 2),
    y: sheet.centreY - (box.top + box.height / 2),
    paneX: sheet.centreX - (paneOf(box).left + paneOf(box).width / 2),
    paneY: sheet.centreY - (paneOf(box).top + paneOf(box).height / 2),
    sheet,
  };
}

function stubRect(element: HTMLElement, box: Box): void {
  // Read through each call: the tests mutate `box` and then fire the observer, the
  // way a panel resize does.
  element.getBoundingClientRect = () => ({
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
    right: box.left + box.width,
    bottom: box.top + box.height,
    x: box.left,
    y: box.top,
    toJSON: () => ({ ...box }),
  }) as DOMRect;
}

type ResizeCallback = (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;

/** A `ResizeObserver` jsdom does not have: the test decides when the box settled. */
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];

  readonly callback: ResizeCallback;

  disconnected = false;

  constructor(callback: ResizeCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  observe(): void { /* the harness owns the box */ }

  unobserve(): void { /* one observed element */ }

  disconnect(): void { this.disconnected = true; }

  /** Deliver one observation — a panel mid-transition, or the settled box. */
  settle(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

function newestObserver(): FakeResizeObserver {
  const observer = FakeResizeObserver.instances[FakeResizeObserver.instances.length - 1];
  if (!observer) throw new Error('the canvas never observed its viewport');
  return observer;
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  FakeResizeObserver.instances = [];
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── The hook, on a pane the test can resize ─────────────────────────

interface HarnessProps {
  box: Box;
  sheetOffsetPx?: number;
  out: { current: CanvasViewport | null };
}

function Harness({ box, sheetOffsetPx = 0, out }: HarnessProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const attach = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    if (!node) return;
    // jsdom never lays anything out: `offsetParent` is null, and the hook reads it
    // to tell "another mode is showing" from "the pane has a box". Give it a box.
    Object.defineProperty(node, 'offsetParent', { value: document.body, configurable: true });
    stubRect(node, box);
  }, [box]);
  const viewport = useCanvasViewport({
    baseScale: BASE_SCALE,
    widthMm: SHEET.widthMm,
    heightMm: SHEET.heightMm,
    viewportRef,
    sheetOffsetPx,
  });
  out.current = viewport;
  return <div data-testid="viewport" ref={attach} />;
}

async function mount(box: Box, sheetOffsetPx = 0): Promise<{ current: CanvasViewport | null }> {
  const out: { current: CanvasViewport | null } = { current: null };
  await act(async () => {
    root?.render(<Harness box={box} sheetOffsetPx={sheetOffsetPx} out={out} />);
  });
  await flush();
  expect(out.current).not.toBeNull();
  return out;
}

/** Move the pane to `next` and deliver one observation, as a resize does. */
async function resizeTo(box: Box, next: Box): Promise<void> {
  Object.assign(box, next);
  await act(async () => { newestObserver().settle(); });
  await flush();
}

// ── 1. The fit pan centres the sheet ────────────────────────────────

describe('the fit pan centres the sheet in its pane', () => {
  const viewport = viewportFor(PANE);

  it('centres within 1 px on both axes at 100 %, 164 %, 400 % and the fit multiplier', () => {
    const fit = fitCanvasView({ xMm: 0, yMm: 0, ...SHEET }, viewport, BASE_SCALE);
    const zooms = [1, 1.64, 4, fit.zoom];

    for (const zoom of zooms) {
      const pan = centerCanvasView(zoom, SHEET.widthMm, SHEET.heightMm, viewport, BASE_SCALE);
      const sheet = sheetBox({ zoom, pan } as CanvasViewport, viewport);
      const label = `${Math.round(zoom * 100)}%`;

      // Both axes, and against the pane as well as the viewport: the stage inset is
      // one symmetric token, so a sheet centred in the viewport is centred in the pane.
      expect(Math.abs(sheet.centreX - (viewport.left + viewport.width / 2)), `${label} x`)
        .toBeLessThanOrEqual(1);
      expect(Math.abs(sheet.centreY - (viewport.top + viewport.height / 2)), `${label} y`)
        .toBeLessThanOrEqual(1);
      const pane = paneOf(viewport);
      expect(Math.abs(sheet.centreX - (pane.left + pane.width / 2)), `${label} pane x`)
        .toBeLessThanOrEqual(1);
      expect(Math.abs(sheet.centreY - (pane.top + pane.height / 2)), `${label} pane y`)
        .toBeLessThanOrEqual(1);
      // Centring never costs the fit its gutter: at or below the fit multiplier the
      // whole sheet is still inside the viewport with `CANVAS_FIT_PADDING_PX` to spare.
      if (zoom <= fit.zoom + 1e-9) {
        expect(sheet.left, `${label} left gutter`).toBeGreaterThanOrEqual(viewport.left + CANVAS_FIT_PADDING_PX - 1);
        expect(sheet.left + sheet.width, `${label} right gutter`)
          .toBeLessThanOrEqual(viewport.left + viewport.width - CANVAS_FIT_PADDING_PX + 1);
      }
    }
  });

  it('fits the 832 x 774 pane to the 8 px gutter, then centres it', () => {
    const fit = fitCanvasView({ xMm: 0, yMm: 0, ...SHEET }, viewport, BASE_SCALE);
    // 816 - 16 = 800 px of usable width, and the 4:3 sheet needs 600 of the 742
    // usable height, so the width is the limiting axis: 800 / 377.95 = 2.1166, stored
    // as the three-decimal multiplier the viewport keeps (211.7 %).
    expect(fit.zoom).toBe(2.117);
    // The stored multiplier is three decimals, so the sheet is 800.12 px rather than
    // 800 and each side gets 7.94 px of the 8 px gutter: a rounding difference, not
    // an offset (the centre gap below is what has to be zero).
    expect(Math.abs(fit.pan.x - 8)).toBeLessThan(0.1);
    expect(Math.abs(fit.pan.y - (viewport.height - 600) / 2)).toBeLessThan(0.1);
    const gap = centreGap({ zoom: fit.zoom, pan: fit.pan } as CanvasViewport, viewport);
    expect(Math.abs(gap.x)).toBeLessThan(1e-9);
    expect(Math.abs(gap.y)).toBeLessThan(1e-9);
  });

  it('cancels the ruler offset instead of biasing the centre by it', () => {
    // The hook's contract: `screen = viewportOrigin + pan + sheetOffset + mm * scale
    // * zoom`, and `fitCanvasView` subtracts the same `sheetOffsetPx` it is given.
    // A 24 px bias is only possible if one of the two sides used a different number.
    for (const zoom of [1, 1.64, 4]) {
      const pan = centerCanvasView(zoom, SHEET.widthMm, SHEET.heightMm, viewport, BASE_SCALE, RULER_PX);
      const gap = centreGap({ zoom, pan } as CanvasViewport, viewport, RULER_PX);
      expect(Math.abs(gap.x), `${Math.round(zoom * 100)}% x`).toBeLessThanOrEqual(1);
      expect(Math.abs(gap.y), `${Math.round(zoom * 100)}% y`).toBeLessThanOrEqual(1);
      expect(Math.abs(gap.paneX), `${Math.round(zoom * 100)}% pane x`).toBeLessThanOrEqual(1);
    }
    // Without the offset the same zoom is off by exactly the offset — which is what
    // dropping `sheetOffsetPx` on one side only would look like.
    const withOffset = centerCanvasView(1.64, SHEET.widthMm, SHEET.heightMm, viewport, BASE_SCALE, RULER_PX);
    const withoutOffset = centerCanvasView(1.64, SHEET.widthMm, SHEET.heightMm, viewport, BASE_SCALE, 0);
    expect(withoutOffset.x - withOffset.x).toBeCloseTo(RULER_PX, 9);
    expect(withoutOffset.y - withOffset.y).toBeCloseTo(RULER_PX, 9);
  });

  it('centres each Split View pane in its own box', () => {
    // 1440 design pane split 50 / 50 (411.5 each) and an uneven 72 / 28 drag.
    const panes = [
      { name: 'split 50 design', pane: { width: 411.5, height: 774 }, left: 320 },
      { name: 'split 50 output', pane: { width: 411.5, height: 774 }, left: 740.5 },
      { name: 'split 72 design', pane: { width: 592, height: 774 }, left: 320 },
      { name: 'split 72 output', pane: { width: 229, height: 774 }, left: 921 },
    ];
    for (const { name, pane, left } of panes) {
      const box = viewportFor(pane, left);
      const fit = fitCanvasView({ xMm: 0, yMm: 0, ...SHEET }, box, BASE_SCALE);
      const gap = centreGap({ zoom: fit.zoom, pan: fit.pan } as CanvasViewport, box);
      expect(Math.abs(gap.x), `${name} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(gap.y), `${name} y`).toBeLessThanOrEqual(1);
      expect(Math.abs(gap.paneX), `${name} pane x`).toBeLessThanOrEqual(1);
    }
  });
});

// ── 2. A panel-width change and a window resize re-fit ─────────────

describe('the canvas re-fits when its pane changes shape', () => {
  it('re-centres after a simulated panel-width change', async () => {
    const box = viewportFor(PANE);
    const out = await mount(box);
    expect(Math.abs(centreGap(out.current!, box).x)).toBeLessThan(1);

    // The rail and the inspector both widen: 816 -> 684 of viewport.
    await resizeTo(box, { ...box, width: 684 });
    let gap = centreGap(out.current!, box);
    expect(Math.abs(gap.x), 'after the panels widened').toBeLessThanOrEqual(1);
    expect(Math.abs(gap.y), 'after the panels widened').toBeLessThanOrEqual(1);
    // It re-fitted, it did not merely rescale: the multiplier is the new box's fit.
    expect(out.current!.zoom).toBeCloseTo(fitCanvasView({ xMm: 0, yMm: 0, ...SHEET }, box, BASE_SCALE).zoom, 9);

    // Focus mode: the panels collapse and the pane takes the whole canvas.
    await resizeTo(box, { ...box, width: 1224 });
    gap = centreGap(out.current!, box);
    expect(Math.abs(gap.x), 'after focus mode').toBeLessThanOrEqual(1);
    expect(out.current!.zoom).toBeCloseTo(fitCanvasView({ xMm: 0, yMm: 0, ...SHEET }, box, BASE_SCALE).zoom, 9);
  });

  it('re-centres after each intermediate width of a panel transition, then settles', async () => {
    // `.pp-studio__canvas { transition: width 120ms }`, so the observer reports a
    // shrinking box several times before the final one. Whatever the sequence, the
    // last report is the settled pane and the pan must be its fit.
    const box = viewportFor(PANE);
    const out = await mount(box);
    for (const width of [816, 780, 744, 712, 700, 684]) {
      await resizeTo(box, { ...box, width });
    }
    const gap = centreGap(out.current!, box);
    expect(Math.abs(gap.x), 'settled x').toBeLessThanOrEqual(1);
    expect(Math.abs(gap.y), 'settled y').toBeLessThanOrEqual(1);
    expect(out.current!.zoom).toBeCloseTo(fitCanvasView({ xMm: 0, yMm: 0, ...SHEET }, box, BASE_SCALE).zoom, 9);
  });

  it('re-centres after a window resize, on both axes', async () => {
    const box = viewportFor(PANE);
    const out = await mount(box);

    // 1440 x 900 -> 1024 x 768 (the design pane there is 432 x 626).
    await resizeTo(box, viewportFor({ width: 432, height: 626 }, 200, 100));
    let gap = centreGap(out.current!, box);
    expect(out.current!.zoom).toBeCloseTo(fitCanvasView({ xMm: 0, yMm: 0, ...SHEET }, box, BASE_SCALE).zoom, 9);
    expect(Math.abs(gap.x), '1024 x').toBeLessThanOrEqual(1);
    expect(Math.abs(gap.y), '1024 y').toBeLessThanOrEqual(1);

    // 1024 -> 1920 x 1080 (design pane 1296 x 954).
    await resizeTo(box, viewportFor({ width: 1296, height: 954 }, 320, 100));
    gap = centreGap(out.current!, box);
    expect(Math.abs(gap.x), '1920 x').toBeLessThanOrEqual(1);
    expect(Math.abs(gap.y), '1920 y').toBeLessThanOrEqual(1);
  });

  it('re-fits the whole sheet when the pane shrinks below the operator zoom', async () => {
    const box = viewportFor(PANE);
    const out = await mount(box);
    await act(async () => { out.current!.setZoom(4); });
    await flush();
    expect(out.current!.zoom).toBeCloseTo(4, 9);

    // 400 % in a 432 px pane: the sheet cannot fit, so the canvas pulls back to the
    // fit rather than cropping it — and that fit is centred, not merely rescaled.
    await resizeTo(box, { ...box, width: 432 });
    const gap = centreGap(out.current!, box);
    expect(out.current!.zoom).toBeCloseTo(fitCanvasView({ xMm: 0, yMm: 0, ...SHEET }, box, BASE_SCALE).zoom, 9);
    expect(Math.abs(gap.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(gap.y)).toBeLessThanOrEqual(1);
    const sheet = sheetBox(out.current!, box);
    expect(sheet.left).toBeGreaterThanOrEqual(box.left + CANVAS_FIT_PADDING_PX - 1);
    expect(sheet.left + sheet.width).toBeLessThanOrEqual(box.left + box.width - CANVAS_FIT_PADDING_PX + 1);
  });
});

// ── 3. An operator view is never overridden ────────────────────────

describe('an operator pan and zoom survive a pane change', () => {
  it('keeps the pan, the zoom and the anchored document point', async () => {
    const box = viewportFor(PANE);
    const out = await mount(box);
    // An operator view that still fits the pane it ends up in: 150 % is 566 px of
    // sheet, so the 684 px pane after the panels widen can hold it (a zoom the pane
    // cannot hold is the *next* test — that one refits on purpose).
    await act(async () => { out.current!.setZoom(1.5); });
    await flush();
    await act(async () => { out.current!.panBy(40, 12); });
    await flush();
    const panBefore = { ...out.current!.pan };
    const zoomBefore = out.current!.zoom;
    const offsetBefore = centreGap(out.current!, box);

    // The document point under the middle of the viewport, before and after.
    const docAtCentre = (target: Box) => screenToDocumentMm(
      target.left + target.width / 2,
      target.top + target.height / 2,
      { left: target.left, top: target.top, width: target.width, height: target.height },
      out.current!.pan,
      out.current!.zoom,
      BASE_SCALE,
    );
    const docBefore = docAtCentre(box);

    await resizeTo(box, { ...box, width: 684 });

    expect(out.current!.zoom, 'zoom untouched').toBeCloseTo(zoomBefore, 9);
    // Shifted by half the width delta, and by nothing else.
    expect(out.current!.pan.x).toBeCloseTo(panBefore.x + (684 - 816) / 2, 9);
    expect(out.current!.pan.y).toBeCloseTo(panBefore.y, 9);
    const docAfter = docAtCentre(box);
    expect(docAfter.xMm, 'anchored x').toBeCloseTo(docBefore.xMm, 9);
    expect(docAfter.yMm, 'anchored y').toBeCloseTo(docBefore.yMm, 9);
    // And it is emphatically not re-centred: the operator's 40 px offset survives.
    const offsetAfter = centreGap(out.current!, box);
    expect(offsetAfter.x).toBeCloseTo(offsetBefore.x, 9);
    expect(Math.abs(offsetAfter.x)).toBeGreaterThan(1);
  });

  it('does not re-centre an Actual size view when the paper profile changes', async () => {
    // `reset()` (Actual size) is an operator command even though it lands on zoom 1;
    // the old `zoom === 1` guard treated it as the automatic fit and re-fitted it.
    const box = viewportFor(PANE);
    const out = await mount(box);
    await act(async () => { out.current!.reset(); });
    await flush();
    const panAtActual = { ...out.current!.pan };
    expect(out.current!.zoom).toBeCloseTo(1, 9);

    // A fit input changing (here: the ruler offset, which the full-preview dialog
    // toggles) must not move an operator view.
    await act(async () => {
      root?.render(<Harness box={box} sheetOffsetPx={RULER_PX} out={out} />);
    });
    await flush();
    expect(out.current!.zoom).toBeCloseTo(1, 9);
    expect(out.current!.pan.x).toBeCloseTo(panAtActual.x, 9);
    expect(out.current!.pan.y).toBeCloseTo(panAtActual.y, 9);
  });
});

// ── 4. The studio's own box is centred in its pane ──────────────────

/** Reads a source file from the repo root or from the `apps/web` workspace root. */
function source(path: string): string {
  const candidates = [path, path.replace(/^apps\/web\//, '')];
  for (const candidate of candidates) {
    try {
      return readFileSync(resolve(process.cwd(), candidate), 'utf8').replace(/\r\n/g, '\n');
    } catch {
      // Try the next root: `npm test -w apps/web` runs with cwd = apps/web.
    }
  }
  throw new Error(`cannot read ${path} from ${process.cwd()}`);
}

/** Every `{ ... }` block whose selector line is exactly `selector {`. */
function rules(css: string, selector: string): string[] {
  const found: string[] = [];
  const marker = `\n${selector} {`;
  let from = css.indexOf(marker);
  while (from >= 0) {
    const open = from + marker.length - 1;
    let depth = 0;
    let index = open;
    for (; index < css.length; index += 1) {
      if (css[index] === '{') depth += 1;
      else if (css[index] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    found.push(css.slice(open, index + 1));
    from = css.indexOf(marker, index);
  }
  if (found.length === 0) throw new Error(`no rule for ${selector}`);
  return found;
}

function rule(css: string, selector: string): string {
  return rules(css, selector)[0]!;
}

describe('the studio insets its canvas from the pane by one symmetric token', () => {
  const css = source('apps/web/src/features/paper-profiles/studio/studio-workspace.css');
  /** Declarations only: the stylesheet's comments explain the old gutter by name. */
  const declarations = css.replace(/\/\*[\s\S]*?\*\//g, '');

  it('pads the stage on both sides with the same token', () => {
    const stage = rule(css, '.pp-studio .pp-preview-stage.pp-preview-stage');
    expect(stage).toContain('padding: var(--spacing-sm)');
    // An asymmetric pad is the "sheet centred in the stage, stage offset in the pane"
    // variant of the bug: the fit would centre correctly and still look pushed.
    expect(stage).not.toMatch(/padding-(left|right|inline)/);
    expect(stage).not.toContain('scrollbar-gutter: stable');
  });

  it('insets the viewport with `inset`, never a one-sided offset', () => {
    const viewport = rule(css, '.pp-studio .pp-canvas-viewport');
    expect(viewport).toContain('inset: var(--spacing-sm)');
    // `inset` is what makes "centred in the viewport" equal "centred in the pane".
    expect(viewport).not.toMatch(/(^|[\s;])(left|right|margin-left|margin-right)\s*:/);
  });

  it('leaves no reserved scrollbar gutter anywhere in the studio', () => {
    expect(declarations).not.toContain('scrollbar-gutter: stable');
    expect(declarations).not.toContain('both-edges');
  });

  it('animates the pane width, so the refit has to survive intermediate boxes', () => {
    expect(rules(css, '.pp-studio__canvas').some((block) => block.includes('transition: width'))).toBe(true);
  });
});
