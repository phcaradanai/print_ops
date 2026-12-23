// @vitest-environment jsdom

/**
 * The eight resize grips.
 *
 * The brief's product gap: a selected field drew **one** resize corner
 * (`.pp-resize-handle--right`) instead of the eight a design canvas owes an
 * operator. These tests are the contract for the replacement:
 *
 * - eight grips per selected field (`nw`, `n`, `ne`, `e`, `se`, `s`, `sw`, `w`),
 *   each 12 px, each centred on its edge/corner with its centre outside the
 *   printed box, so the content is never covered;
 * - a cursor per grip, turned with the field (a 90° field swaps `ns`/`ew`);
 * - one-axis edge drags anchored to the opposite edge and two-axis corner drags,
 *   all committed through the ordinary `updateField` action (no second transform
 *   path), with millimetre deltas that do not depend on the zoom;
 * - the drag projected into the field's own axes at 0/90/180/270, so a turned
 *   field's `n` grip still edits its height and its bottom edge still stays put;
 * - minimum sizes, no inverted boxes, one undo entry per gesture, Escape puts the
 *   field back, and a locked field shows nothing at all.
 */

import {
  act,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocaleProvider } from '../../../i18n/index.js';
import { getVisualPaperGeometry, mapPrintablePointToVisual } from '../model/geometry.js';
import {
  GRIP_GAP_PX,
  GRIP_HIT_PX,
  RESIZE_GRIPS,
  legacyResizeGrip,
  resizeGripAxes,
  resizeGripBoxPx,
  resizeGripCentreIsOutside,
  resizeGripCursor,
  resizeGripIntent,
  resizeGripInteriorOverlapPx,
  resizeGripStyle,
  rotateResizeGrip,
  type ResizeGrip,
} from '../model/gesture.js';
import {
  MIN_SYMBOL_SIZE_MM,
  MIN_TEXT_BOX_WIDTH_MM,
  canResizeFieldWidth,
  localToVisualDelta,
  resizeGripPatch,
} from '../model/fieldGeometry.js';
import type { DynamicField, PaperForm } from '../model/types.js';
import { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { usePaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { PaperCanvas } from '../components/PaperCanvas.js';

const DEFAULT_SCALE = 2;
const SHEET = { left: 40, top: 30, width: 100, height: 50 };

/** The harness's px-per-mm, set by each mount (the zoom-independence test uses two). */
let scalePxPerMm = DEFAULT_SCALE;

/**
 * Snapping is deliberately off for these gestures: every case asserts the exact
 * millimetres the grip asks for, and a snap line moving the pointer would make the
 * expected millimetres an accident of where the sheet happens to be. The app's
 * default snapping is covered by the existing gesture and e2e suites.
 */
const NO_SNAP = {
  options: {
    smartGuides: false,
    snapToPaper: false,
    snapToPrintable: false,
    snapToFields: false,
    snapToGrid: false,
  },
} as const;

interface HarnessApi {
  editor: ReturnType<typeof usePaperProfileEditor>;
  interaction: ReturnType<typeof useCanvasInteraction>;
  sheet: HTMLDivElement | null;
  fieldId: string;
}

function Harness({ out }: { out: { current: HarnessApi | null } }) {
  const editor = usePaperProfileEditor();
  const interaction = useCanvasInteraction(editor);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const seeded = useRef(false);
  useEffect(() => {
    // Seeded once: a fit-to-viewport layout effect commits a second render before
    // passive effects run, so a dependency-less guard would add the field twice.
    if (seeded.current) return;
    seeded.current = true;
    if (editor.ux.dynamicFields.length === 0) editor.addField();
  }, [editor]);
  const field = editor.ux.dynamicFields[0] ?? null;
  out.current = { editor, interaction, sheet: sheetRef.current, fieldId: field?.id ?? '' };
  return (
    <LocaleProvider>
      <PaperCanvas
        form={editor.form}
        ux={editor.ux}
        scale={scalePxPerMm}
        sheetRef={sheetRef}
        selectedFieldId={editor.state.selectedFieldId}
        selectedFieldIds={editor.selectedFieldIds}
        onFieldPointerDown={(event, id) => interaction.startDrag(event, id, sheetRef.current, scalePxPerMm)}
        onFieldResizePointerDown={(event, id) => interaction.startResize(event, id, scalePxPerMm, sheetRef.current, NO_SNAP)}
        onFieldRotatePointerDown={(event, id) => interaction.startRotate(event, id, sheetRef.current, scalePxPerMm)}
        onFieldSelect={(id) => editor.selectField(id)}
        onFieldNudge={editor.nudgeField}
      />
    </LocaleProvider>
  );
}

let mounted: { root: Root; container: HTMLDivElement } | null = null;

function dom(): HTMLDivElement {
  if (!mounted) throw new Error('harness not mounted');
  return mounted.container;
}

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

function rectOf(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left, top, width, height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

async function mountHarness(scale = DEFAULT_SCALE): Promise<{ current: HarnessApi | null }> {
  scalePxPerMm = scale;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  mounted = { root, container };
  const out: { current: HarnessApi | null } = { current: null };
  await act(async () => { root.render(<Harness out={out} />); });
  await flush();
  const sheet = out.current!.sheet;
  if (!sheet) throw new Error('sheet not rendered');
  sheet.getBoundingClientRect = () => rectOf(SHEET.left, SHEET.top, SHEET.width * scale, SHEET.height * scale);
  await act(async () => {
    out.current!.editor.updateField(out.current!.fieldId, { xMm: 10, yMm: 10 });
  });
  await flush();
  return out;
}

function unmountHarness(): void {
  if (!mounted) return;
  const { root, container } = mounted;
  act(() => root.unmount());
  container.remove();
  mounted = null;
}

function field(out: { current: HarnessApi | null }): DynamicField {
  const found = out.current!.editor.ux.dynamicFields.find((candidate) => candidate.id === out.current!.fieldId);
  if (!found) throw new Error('harness field is missing');
  return found;
}

function form(out: { current: HarnessApi | null }): PaperForm {
  return out.current!.editor.form;
}

function contentEl(): HTMLElement {
  const element = dom().querySelector<HTMLElement>('.pp-canvas-field__content');
  if (!element) throw new Error('printed content layer not rendered');
  return element;
}

function buttonEl(): HTMLButtonElement {
  const element = dom().querySelector<HTMLButtonElement>('.pp-canvas-field');
  if (!element) throw new Error('field button not rendered');
  return element;
}

function gripEl(grip: ResizeGrip): HTMLElement {
  const element = dom().querySelector<HTMLElement>(`[data-grip="${grip}"]`);
  if (!element) throw new Error(`grip ${grip} not rendered`);
  return element;
}

/**
 * Give the printed box (and its unturned wrapper) a real rendered rectangle.
 * jsdom has no layout, so the canvas's own measurement is simulated here: the
 * box is `widthMm` × `heightMm` at the field's anchor.
 */
function setRenderedBox(
  out: { current: HarnessApi | null },
  widthMm: number,
  heightMm: number,
): { left: number; top: number; width: number; height: number } {
  const geometry = getVisualPaperGeometry(form(out));
  const point = mapPrintablePointToVisual(field(out).xMm, field(out).yMm, geometry);
  const rect = rectOf(
    SHEET.left + (geometry.marginLeftMm + point.xMm) * scalePxPerMm,
    SHEET.top + (geometry.marginTopMm + point.yMm) * scalePxPerMm,
    widthMm * scalePxPerMm,
    heightMm * scalePxPerMm,
  );
  contentEl().getBoundingClientRect = () => rect;
  buttonEl().getBoundingClientRect = () => rect;
  return rect;
}

/** The client point at the centre of a grip, for the box `setRenderedBox` drew. */
function gripCentre(
  box: { left: number; top: number; width: number; height: number },
  grip: ResizeGrip,
): { x: number; y: number } {
  const gripBox = resizeGripBoxPx(grip, box.width, box.height);
  return { x: box.left + gripBox.left + gripBox.width / 2, y: box.top + gripBox.top + gripBox.height / 2 };
}

async function pressGripAt(grip: ResizeGrip, clientX: number, clientY: number): Promise<void> {
  await act(async () => {
    gripEl(grip).dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true, cancelable: true, button: 0, buttons: 1, clientX, clientY,
    }));
  });
  await flush();
}

async function movePointerTo(clientX: number, clientY: number): Promise<void> {
  await act(async () => {
    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 1, clientX, clientY }));
  });
  // A move coalesces into one animation frame; a resize commits synchronously, so
  // waiting here only gives the promoted-to-move case the frame it needs.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 24)); });
  await flush();
}

async function release(): Promise<void> {
  await act(async () => { document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })); });
  await flush();
}

async function pressEscape(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  await flush();
}

async function setField(out: { current: HarnessApi | null }, patch: Partial<DynamicField>): Promise<void> {
  await act(async () => { out.current!.editor.updateField(out.current!.fieldId, patch); });
  await flush();
}

/**
 * Drag `grip` by `(dxMm, dyMm)` in the field's *own* axes, from a rendered box of
 * `widthMm × heightMm`. Returns the stored field afterwards.
 */
async function resizeBy(
  out: { current: HarnessApi | null },
  grip: ResizeGrip,
  widthMm: number,
  heightMm: number,
  dxMm: number,
  dyMm: number,
  steps = 1,
): Promise<void> {
  const box = setRenderedBox(out, widthMm, heightMm);
  const start = gripCentre(box, grip);
  await pressGripAt(grip, start.x, start.y);
  const visual = localToVisualDelta(field(out).rotation, dxMm, dyMm);
  for (let step = 1; step <= steps; step += 1) {
    const share = step / steps;
    await movePointerTo(
      start.x + visual.dxMm * scalePxPerMm * share,
      start.y + visual.dyMm * scalePxPerMm * share,
    );
  }
  await release();
}

// ── The rendered box in visual space ─────────────────────────────────

/**
 * The four corners of a field's box, in design-canvas millimetres.
 *
 * A resize must leave the edge *opposite* the dragged one exactly where it was,
 * and that promise is only meaningful once the field's own axes are projected
 * onto the canvas: at 90° the `n` grip's bottom edge is a vertical line.
 */
function boxCornersVisual(
  out: { current: HarnessApi | null },
  source: { xMm: number; yMm: number; align: DynamicField['align']; rotation?: DynamicField['rotation'] },
  widthMm: number,
  heightMm: number,
): { xMm: number; yMm: number }[] {
  const geometry = getVisualPaperGeometry(form(out));
  const pivot = mapPrintablePointToVisual(source.xMm, source.yMm, geometry);
  const fraction = source.align === 'center' ? 0.5 : source.align === 'right' ? 1 : 0;
  const local = [
    { xMm: -fraction * widthMm, yMm: 0 },
    { xMm: (1 - fraction) * widthMm, yMm: 0 },
    { xMm: (1 - fraction) * widthMm, yMm: heightMm },
    { xMm: -fraction * widthMm, yMm: heightMm },
  ];
  return local.map((corner) => {
    const shift = localToVisualDelta(source.rotation, corner.xMm, corner.yMm);
    return { xMm: pivot.xMm + shift.dxMm, yMm: pivot.yMm + shift.dyMm };
  });
}

const BOX_CORNERS = { topLeft: 0, topRight: 1, bottomRight: 2, bottomLeft: 3 } as const;

/** The corner(s) a drag must leave untouched: the edge opposite the one it drags. */
const FIXED_CORNERS: Record<ResizeGrip, number[]> = {
  nw: [BOX_CORNERS.bottomRight],
  n: [BOX_CORNERS.bottomRight, BOX_CORNERS.bottomLeft],
  ne: [BOX_CORNERS.bottomLeft],
  e: [BOX_CORNERS.topLeft, BOX_CORNERS.bottomLeft],
  se: [BOX_CORNERS.topLeft],
  s: [BOX_CORNERS.topLeft, BOX_CORNERS.topRight],
  sw: [BOX_CORNERS.topRight],
  w: [BOX_CORNERS.topRight, BOX_CORNERS.bottomRight],
};

function expectCornersUnchanged(
  before: { xMm: number; yMm: number }[],
  after: { xMm: number; yMm: number }[],
  indices: number[],
  label: string,
): void {
  for (const index of indices) {
    expect(after[index]!.xMm, `${label} corner ${index} x`).toBeCloseTo(before[index]!.xMm, 1);
    expect(after[index]!.yMm, `${label} corner ${index} y`).toBeCloseTo(before[index]!.yMm, 1);
  }
}

/** The visual corners of a symbol field, from its stored width/height. */
function symbolCorners(out: { current: HarnessApi | null }, source: DynamicField) {
  return boxCornersVisual(
    out,
    source,
    source.barcodeWidthMm ?? source.qrSizeMm ?? source.boxWidthMm ?? 0,
    source.barcodeHeightMm ?? source.qrSizeMm ?? source.boxHeightMm ?? 0,
  );
}

// ── Pure geometry ────────────────────────────────────────────────────

describe('the resize grip vocabulary', () => {
  it('names all eight grips clockwise, with the axes each one drags', () => {
    expect(RESIZE_GRIPS).toEqual(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
    expect(RESIZE_GRIPS).toHaveLength(8);
    expect(resizeGripAxes('nw')).toEqual({ xMm: -1, yMm: -1 });
    expect(resizeGripAxes('n')).toEqual({ xMm: 0, yMm: -1 });
    expect(resizeGripAxes('ne')).toEqual({ xMm: 1, yMm: -1 });
    expect(resizeGripAxes('e')).toEqual({ xMm: 1, yMm: 0 });
    expect(resizeGripAxes('se')).toEqual({ xMm: 1, yMm: 1 });
    expect(resizeGripAxes('s')).toEqual({ xMm: 0, yMm: 1 });
    expect(resizeGripAxes('sw')).toEqual({ xMm: -1, yMm: 1 });
    expect(resizeGripAxes('w')).toEqual({ xMm: -1, yMm: 0 });
    // The corner the single-grip canvas drew stays the one the legacy selectors find.
    expect(legacyResizeGrip('left')).toBe('se');
    expect(legacyResizeGrip('center')).toBe('se');
    expect(legacyResizeGrip('right')).toBe('sw');
  });

  it('keeps every grip 12 px, wholly outside the box and 6 px clear of it', () => {
    for (const grip of RESIZE_GRIPS) {
      for (const [boxWidth, boxHeight] of [[100, 20], [33, 19], [8, 8], [1, 1]]) {
        const box = resizeGripBoxPx(grip, boxWidth, boxHeight);
        const label = `${grip} on ${boxWidth}x${boxHeight}`;
        expect(box.width, `${label} width`).toBe(GRIP_HIT_PX);
        expect(box.height, `${label} height`).toBe(GRIP_HIT_PX);
        expect(GRIP_HIT_PX, `${label} is 12 px`).toBe(12);
        // Never over the content, and never closer than the brief's 2 px floor.
        expect(resizeGripInteriorOverlapPx(grip, boxWidth, boxHeight), label).toBe(0);
        expect(resizeGripCentreIsOutside(grip, boxWidth, boxHeight), `${label} centre outside`).toBe(true);
        const airX = box.left >= boxWidth ? box.left - boxWidth : -box.width - box.left;
        const airY = box.top >= boxHeight ? box.top - boxHeight : -box.height - box.top;
        expect(Math.max(airX, airY), `${label} air`).toBeGreaterThanOrEqual(2);
        const position = resizeGripStyle(grip);
        expect(position.width, `${label} inline width`).toBe(GRIP_HIT_PX);
        expect(position.height, `${label} inline height`).toBe(GRIP_HIT_PX);
      }
    }
    // The six-pixel air of the original geometry is preserved, not merely the 2 px floor.
    const north = resizeGripBoxPx('n', 100, 20);
    expect(-(north.top + north.height)).toBe(GRIP_GAP_PX);
    const west = resizeGripBoxPx('w', 100, 20);
    expect(-(west.left + west.width)).toBe(GRIP_GAP_PX);
    const southEast = resizeGripBoxPx('se', 100, 20);
    expect(southEast.left - 100).toBe(GRIP_GAP_PX);
    expect(southEast.top - 20).toBe(GRIP_GAP_PX);
  });

  it('turns the cursor with the field: a 90° field swaps ns and ew', () => {
    const upright: Record<ResizeGrip, string> = {
      nw: 'nwse-resize', n: 'ns-resize', ne: 'nesw-resize', e: 'ew-resize',
      se: 'nwse-resize', s: 'ns-resize', sw: 'nesw-resize', w: 'ew-resize',
    };
    for (const grip of RESIZE_GRIPS) {
      expect(resizeGripCursor(grip, 0), `${grip} at 0`).toBe(upright[grip]);
      // A quarter turn clockwise moves every grip one step round the compass.
      expect(rotateResizeGrip(grip, 90)).toBe(RESIZE_GRIPS[(RESIZE_GRIPS.indexOf(grip) + 2) % 8]);
      expect(rotateResizeGrip(grip, 180)).toBe(RESIZE_GRIPS[(RESIZE_GRIPS.indexOf(grip) + 4) % 8]);
      expect(rotateResizeGrip(grip, 270)).toBe(RESIZE_GRIPS[(RESIZE_GRIPS.indexOf(grip) + 6) % 8]);
    }
    expect(resizeGripCursor('n', 90)).toBe('ew-resize');
    expect(resizeGripCursor('e', 90)).toBe('ns-resize');
    expect(resizeGripCursor('s', 270)).toBe('ew-resize');
    expect(resizeGripCursor('nw', 90)).toBe('nesw-resize');
    expect(resizeGripCursor('nw', 180)).toBe('nwse-resize');
  });

  it('decides the drag axes once, and never leaves a text drag a silent no-op', () => {
    const noWidth = { type: 'text' } as DynamicField;
    const withWidth = { type: 'text', displayWidthMm: 30 } as DynamicField;
    for (const grip of RESIZE_GRIPS) {
      // A text field without a box width cannot resize horizontally: `e`/`w` are a
      // move, and a corner is a move only when the drag is horizontal-first.
      const intent = resizeGripIntent(grip, canResizeFieldWidth(noWidth), 8, 2);
      const axes = resizeGripAxes(grip);
      if (axes.xMm !== 0 && axes.yMm === 0) expect(intent, `${grip} e/w`).toBe('move');
      else if (axes.xMm !== 0 && axes.yMm !== 0) expect(intent, `${grip} corner`).toBe('move');
      else expect(intent, `${grip} n/s`).toBe('height');
      expect(resizeGripIntent(grip, true, 8, 2)).toBe(
        axes.xMm !== 0 && axes.yMm !== 0 ? 'both' : axes.xMm !== 0 ? 'width' : 'height',
      );
      expect(canResizeFieldWidth(withWidth)).toBe(true);
    }
  });
});

// ── The real component ───────────────────────────────────────────────

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  unmountHarness();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the eight grips on a selected field', () => {
  it('renders all eight, each 12 px, with its cursor and its rotation-aware placement', async () => {
    const out = await mountHarness();
    await setField(out, { type: 'text', fontSize: 10, displayWidthMm: 30 });
    setRenderedBox(out, 30, 10);

    const grips = Array.from(dom().querySelectorAll<HTMLElement>('[data-grip]'));
    expect(grips.map((element) => element.getAttribute('data-grip'))).toEqual([...RESIZE_GRIPS, 'rotate']);
    for (const grip of RESIZE_GRIPS) {
      const element = gripEl(grip);
      expect(element.getAttribute('aria-hidden')).toBe('true');
      expect(element.style.width).toBe('12px');
      expect(element.style.height).toBe('12px');
      expect(element.style.touchAction).toBe('none');
      expect(element.style.cursor).toBe(resizeGripCursor(grip, 0));
      expect(element.style.transform).toBe(resizeGripStyle(grip).transform);
      expect(element.style.cursor).not.toBe('auto');
    }
    // The corner the pre-eight-grip canvas drew keeps its original class, so the
    // shipped selector still resolves to exactly one element.
    expect(dom().querySelectorAll('.pp-resize-handle')).toHaveLength(1);
    expect(gripEl('se').classList.contains('pp-resize-handle')).toBe(true);

    // Turned 90°, the drawn side changes and so does the cursor.
    await setField(out, { rotation: 90 });
    expect(gripEl('n').style.cursor).toBe('ew-resize');
    expect(gripEl('e').style.cursor).toBe('ns-resize');
    expect(gripEl('nw').style.cursor).toBe('nesw-resize');
    // The rotation grip keeps its own affordance (grab/grabbing from canvas.css).
    const rotate = dom().querySelector<HTMLElement>('[data-grip="rotate"]');
    expect(rotate?.classList.contains('pp-rotate-handle')).toBe(true);
  });

  it('shows nothing at all on a locked field', async () => {
    const out = await mountHarness();
    await setField(out, { type: 'text', fontSize: 10 });
    expect(dom().querySelectorAll('.pp-resize-grip')).toHaveLength(8);
    expect(dom().querySelectorAll('[data-grip]')).toHaveLength(9);
    await act(async () => { out.current!.editor.toggleLock(out.current!.fieldId); });
    await flush();
    expect(dom().querySelectorAll('[data-grip]')).toHaveLength(0);
    expect(dom().querySelectorAll('.pp-resize-grip')).toHaveLength(0);
    expect(dom().querySelectorAll('.pp-resize-handle')).toHaveLength(0);
  });
});

describe('resizing a text box, one grip at a time', () => {
  /**
   * `displayWidthMm` 30, measured box 30 × 10 mm, font 10 pt, left-aligned, at
   * 10,10. Every grip is dragged by +2 mm on the axis it drags, so the expected
   * patch is the same table for every field: the dragged edge follows the pointer
   * and the opposite one does not move.
   */
  const cases: Array<{
    grip: ResizeGrip;
    displayWidthMm?: number;
    fontSize: number;
    xMm: number;
    yMm: number;
  }> = [
    { grip: 'nw', displayWidthMm: 28, fontSize: 8, xMm: 12, yMm: 12 },
    { grip: 'n', displayWidthMm: 30, fontSize: 8, xMm: 10, yMm: 12 },
    { grip: 'ne', displayWidthMm: 32, fontSize: 8, xMm: 10, yMm: 12 },
    { grip: 'e', displayWidthMm: 32, fontSize: 10, xMm: 10, yMm: 10 },
    { grip: 'se', displayWidthMm: 32, fontSize: 12, xMm: 10, yMm: 10 },
    { grip: 's', displayWidthMm: 30, fontSize: 12, xMm: 10, yMm: 10 },
    { grip: 'sw', displayWidthMm: 28, fontSize: 12, xMm: 12, yMm: 10 },
    { grip: 'w', displayWidthMm: 28, fontSize: 10, xMm: 12, yMm: 10 },
  ];

  it('writes one mm-accurate patch per grip and keeps the opposite edge fixed', async () => {
    for (const testCase of cases) {
      unmountHarness();
      const out = await mountHarness();
      await setField(out, { type: 'text', fontSize: 10, displayWidthMm: 30, align: 'left' });
      const before = field(out);
      const cornersBefore = boxCornersVisual(
        out,
        { ...before, xMm: 10, yMm: 10 },
        30,
        10,
      );

      await resizeBy(out, testCase.grip, 30, 10, 2, 2);

      const after = field(out);
      expect(after.displayWidthMm, `${testCase.grip} width`).toBe(testCase.displayWidthMm);
      expect(after.fontSize, `${testCase.grip} font size`).toBe(testCase.fontSize);
      expect(after.xMm, `${testCase.grip} anchor x`).toBeCloseTo(testCase.xMm, 2);
      expect(after.yMm, `${testCase.grip} anchor y`).toBeCloseTo(testCase.yMm, 2);
      // The printed height follows the font size, which is what the anchor shift
      // above was derived from.
      const heightMm = 10 * (after.fontSize / 10);
      const cornersAfter = boxCornersVisual(out, after, after.displayWidthMm ?? 0, heightMm);
      expectCornersUnchanged(cornersBefore, cornersAfter, FIXED_CORNERS[testCase.grip], testCase.grip);
    }
  });
});

describe('resizing a barcode, one grip at a time', () => {
  /**
   * `barcodeWidthMm` 28, `barcodeHeightMm` 12, centred on its anchor at 30,10
   * (`align: 'center'`), so a drag that moves the box's centre has to move the
   * stored X — the harder case for "the opposite edge stays put". Each grip is
   * dragged by +3 mm horizontally and +2 mm vertically; the axes it does not drag
   * are ignored.
   */
  const cases: Array<{ grip: ResizeGrip; widthMm: number; heightMm: number; xMm: number; yMm: number }> = [
    { grip: 'nw', widthMm: 25, heightMm: 10, xMm: 31.5, yMm: 12 },
    { grip: 'n', widthMm: 28, heightMm: 10, xMm: 30, yMm: 12 },
    { grip: 'ne', widthMm: 31, heightMm: 10, xMm: 31.5, yMm: 12 },
    { grip: 'e', widthMm: 31, heightMm: 12, xMm: 31.5, yMm: 10 },
    { grip: 'se', widthMm: 31, heightMm: 14, xMm: 31.5, yMm: 10 },
    { grip: 's', widthMm: 28, heightMm: 14, xMm: 30, yMm: 10 },
    { grip: 'sw', widthMm: 25, heightMm: 14, xMm: 31.5, yMm: 10 },
    { grip: 'w', widthMm: 25, heightMm: 12, xMm: 31.5, yMm: 10 },
  ];

  it('moves one axis for an edge and two for a corner, always from the opposite edge', async () => {
    for (const testCase of cases) {
      unmountHarness();
      const out = await mountHarness();
      await setField(out, {
        type: 'barcode', barcodeWidthMm: 28, barcodeHeightMm: 12, align: 'center',
      });
      await setField(out, { xMm: 30, yMm: 10 });
      const before = field(out);
      const cornersBefore = symbolCorners(out, before);

      await resizeBy(out, testCase.grip, 28, 12, 3, 2);

      const after = field(out);
      expect(after.barcodeWidthMm, `${testCase.grip} width`).toBe(testCase.widthMm);
      expect(after.barcodeHeightMm, `${testCase.grip} height`).toBe(testCase.heightMm);
      expect(after.xMm, `${testCase.grip} anchor x`).toBeCloseTo(testCase.xMm, 2);
      expect(after.yMm, `${testCase.grip} anchor y`).toBeCloseTo(testCase.yMm, 2);
      expectCornersUnchanged(cornersBefore, symbolCorners(out, after), FIXED_CORNERS[testCase.grip], testCase.grip);
    }
  });
});

describe("projecting the drag into the field's own axes", () => {
  const rotations = [0, 90, 180, 270] as const;
  const cases: Array<{ grip: ResizeGrip; widthMm: number; heightMm: number }> = [
    { grip: 'n', widthMm: 28, heightMm: 10 },
    { grip: 'e', widthMm: 31, heightMm: 12 },
    { grip: 'se', widthMm: 31, heightMm: 14 },
    { grip: 'nw', widthMm: 25, heightMm: 10 },
    { grip: 'w', widthMm: 25, heightMm: 12 },
    { grip: 's', widthMm: 28, heightMm: 14 },
  ];

  it('moves the dragged edge and keeps the opposite one at 0/90/180/270', async () => {
    for (const rotation of rotations) {
      for (const testCase of cases) {
        unmountHarness();
        const out = await mountHarness();
        await setField(out, {
          type: 'barcode', barcodeWidthMm: 28, barcodeHeightMm: 12, align: 'center', rotation,
        });
        await setField(out, { xMm: 30, yMm: 10 });
        const before = field(out);
        const cornersBefore = symbolCorners(out, before);

        // The pointer travels along the *turned* box: (3, 2) in the field's own axes
        // is a different screen direction at every quarter turn.
        await resizeBy(out, testCase.grip, 28, 12, 3, 2);

        const after = field(out);
        const label = `${testCase.grip} at ${rotation}°`;
        expect(after.rotation, `${label} keeps its turn`).toBe(rotation === 0 ? 0 : rotation);
        expect(after.barcodeWidthMm, `${label} width`).toBe(testCase.widthMm);
        expect(after.barcodeHeightMm, `${label} height`).toBe(testCase.heightMm);
        expectCornersUnchanged(cornersBefore, symbolCorners(out, after), FIXED_CORNERS[testCase.grip], label);
      }
    }
  });
});

describe('minimum sizes', () => {
  it('clamps every model to its floor and never inverts the box', async () => {
    // Barcode: a huge inward `se` drag stops at the 4 mm symbol floor.
    let out = await mountHarness();
    await setField(out, { type: 'barcode', barcodeWidthMm: 28, barcodeHeightMm: 12 });
    await setField(out, { xMm: 30, yMm: 10 });
    await resizeBy(out, 'nw', 28, 12, 100, 100);
    expect(field(out).barcodeWidthMm).toBe(MIN_SYMBOL_SIZE_MM);
    expect(field(out).barcodeHeightMm).toBe(MIN_SYMBOL_SIZE_MM);
    // The right and bottom edges the `nw` grip does not drag stay where they were
    // (30 + 28 = 58 wide, 10 + 12 = 22 tall), so nothing inverted.
    expect(field(out).xMm + field(out).barcodeWidthMm!).toBeCloseTo(58, 2);
    expect(field(out).yMm + field(out).barcodeHeightMm!).toBeCloseTo(22, 2);

    // Text box: the width floor is 1 mm and the drag cannot cross it.
    unmountHarness();
    out = await mountHarness();
    await setField(out, { type: 'text', fontSize: 10, displayWidthMm: 30 });
    await resizeBy(out, 'e', 30, 10, -100, 0);
    expect(field(out).displayWidthMm).toBe(MIN_TEXT_BOX_WIDTH_MM);
    expect(field(out).xMm).toBeCloseTo(10, 2);

    // Text height: the font floor is 6 pt, and the top edge stops there.
    await setField(out, { xMm: 10, yMm: 10, fontSize: 10, displayWidthMm: 30 });
    await resizeBy(out, 'n', 30, 10, 0, 100);
    expect(field(out).fontSize).toBe(6);
    // Bottom edge = anchor + printed height stays where it was (10 + 10 = 20).
    const printedHeight = 10 * (field(out).fontSize / 10);
    expect(field(out).yMm + printedHeight).toBeCloseTo(20, 2);
  });
});

describe('guards', () => {
  it('never starts a resize from a press 1 px inside the field', async () => {
    const out = await mountHarness();
    await setField(out, { type: 'text', fontSize: 10, displayWidthMm: 30 });
    const box = setRenderedBox(out, 30, 10);
    // A press that lands on the field itself, even on a grip's element.
    await pressGripAt('n', box.left + 1, box.top + 1);
    expect(out.current!.interaction.resizingFieldId).toBeNull();
    expect(out.current!.interaction.draggingFieldId).toBe(out.current!.fieldId);
    await release();
  });

  it('does not touch the document or the undo stack below the 3 px threshold', async () => {
    const out = await mountHarness();
    await setField(out, { type: 'barcode', barcodeWidthMm: 28, barcodeHeightMm: 12 });
    await setField(out, { xMm: 30, yMm: 10 });
    const historyBefore = out.current!.editor.state.past.length;
    const box = setRenderedBox(out, 28, 12);
    const start = gripCentre(box, 'e');
    await pressGripAt('e', start.x, start.y);
    await movePointerTo(start.x + 2, start.y + 1);
    await release();
    expect(field(out).barcodeWidthMm).toBe(28);
    expect(out.current!.editor.state.past).toHaveLength(historyBefore);
    expect(out.current!.interaction.resizingFieldId).toBeNull();
  });

  it('turns an e/w drag of a text field with no box width into a move, never a no-op', async () => {
    const out = await mountHarness();
    await setField(out, { type: 'text', fontSize: 10 });
    const box = setRenderedBox(out, 12, 5);
    const start = gripCentre(box, 'e');
    await pressGripAt('e', start.x, start.y);
    // The first crossing of the threshold changes the gesture from a resize to a
    // move; the move itself commits on the following pointer sample, exactly like a
    // press on the field.
    await movePointerTo(start.x + 10 * scalePxPerMm, start.y);
    expect(out.current!.interaction.resizingFieldId).toBeNull();
    expect(out.current!.interaction.draggingFieldId).toBe(out.current!.fieldId);
    await movePointerTo(start.x + 20 * scalePxPerMm, start.y);
    expect(field(out).xMm).toBeGreaterThan(10);
    await release();
  });

  it('captures the pointer on the grip and releases it on release', async () => {
    const out = await mountHarness();
    await setField(out, { type: 'text', fontSize: 10, displayWidthMm: 30 });
    setRenderedBox(out, 30, 10);
    const element = gripEl('e');
    const capture = vi.fn();
    const releaseCapture = vi.fn();
    (element as unknown as { setPointerCapture: unknown }).setPointerCapture = capture;
    (element as unknown as { releasePointerCapture: unknown }).releasePointerCapture = releaseCapture;
    (element as unknown as { hasPointerCapture: unknown }).hasPointerCapture = () => true;
    const pointer = {
      clientX: 500, clientY: 300, button: 0, buttons: 1, pointerId: 5,
      shiftKey: false, metaKey: false, ctrlKey: false,
      currentTarget: element,
      preventDefault: () => undefined,
      stopPropagation: () => undefined,
    } as unknown as ReactPointerEvent<HTMLElement>;
    await act(async () => {
      out.current!.interaction.startResize(pointer, out.current!.fieldId, scalePxPerMm, out.current!.sheet);
    });
    await flush();
    expect(out.current!.interaction.resizingFieldId).toBe(out.current!.fieldId);
    expect(capture).toHaveBeenCalledWith(5);
    await release();
    expect(releaseCapture).toHaveBeenCalledWith(5);
  });
});

describe('history', () => {
  it('writes one undo entry per resize, and undo puts the field back', async () => {
    const out = await mountHarness();
    await setField(out, { type: 'barcode', barcodeWidthMm: 28, barcodeHeightMm: 12 });
    await setField(out, { xMm: 30, yMm: 10 });
    const historyBefore = out.current!.editor.state.past.length;
    await resizeBy(out, 'se', 28, 12, 5, 4, 4);
    expect(field(out).barcodeWidthMm).toBe(33);
    expect(field(out).barcodeHeightMm).toBe(16);
    expect(out.current!.editor.state.past).toHaveLength(historyBefore + 1);
    await act(async () => { out.current!.editor.undo(); });
    await flush();
    expect(field(out).barcodeWidthMm).toBe(28);
    expect(field(out).barcodeHeightMm).toBe(12);
    expect(field(out).xMm).toBeCloseTo(30, 2);
    expect(field(out).yMm).toBeCloseTo(10, 2);
  });

  it('Escape cancels the resize and restores the field exactly', async () => {
    const out = await mountHarness();
    await setField(out, { type: 'barcode', barcodeWidthMm: 28, barcodeHeightMm: 12 });
    await setField(out, { xMm: 30, yMm: 10 });
    const historyBefore = out.current!.editor.state.past.length;
    const box = setRenderedBox(out, 28, 12);
    const start = gripCentre(box, 'e');
    await pressGripAt('e', start.x, start.y);
    await movePointerTo(start.x + 5 * scalePxPerMm, start.y);
    expect(field(out).barcodeWidthMm).toBe(33);
    expect(out.current!.editor.state.past).toHaveLength(historyBefore + 1);

    await pressEscape();
    expect(out.current!.interaction.resizingFieldId).toBeNull();
    expect(field(out).barcodeWidthMm).toBe(28);
    expect(field(out).barcodeHeightMm).toBe(12);
    expect(field(out).xMm).toBeCloseTo(30, 2);
    expect(field(out).yMm).toBeCloseTo(10, 2);
    // No partial resize is left behind to be recovered: an undo from here cannot
    // produce a width between the two.
    await act(async () => { out.current!.editor.undo(); });
    await flush();
    expect(field(out).barcodeWidthMm).toBe(28);
  });
});

describe('zoom independence', () => {
  it('converts the pointer by the zoom alone: the same 5 mm at 2 px/mm and 4 px/mm', async () => {
    const widths: number[] = [];
    for (const scale of [2, 4]) {
      unmountHarness();
      const out = await mountHarness(scale);
      await setField(out, { type: 'barcode', barcodeWidthMm: 28, barcodeHeightMm: 12 });
      await setField(out, { xMm: 30, yMm: 10 });
      const box = setRenderedBox(out, 28, 12);
      const start = gripCentre(box, 'e');
      await pressGripAt('e', start.x, start.y);
      await movePointerTo(start.x + 5 * scale, start.y);
      await release();
      widths.push(field(out).barcodeWidthMm ?? 0);
    }
    expect(widths).toEqual([33, 33]);
  });
});

describe('the model behind the grips', () => {
  const barcode = (patch: Partial<DynamicField> = {}): DynamicField => ({
    id: 'f', key: 'k', label: '', defaultValue: '', type: 'barcode',
    xMm: 30, yMm: 10, fontSize: 10, bold: false, color: '#000', align: 'left',
    barcodeWidthMm: 28, barcodeHeightMm: 12, ...patch,
  } as DynamicField);

  it('returns the anchor shift that keeps the opposite edge fixed, per grip', () => {
    const expectations: Array<[ResizeGrip, number, number, number, number]> = [
      // grip, dWidth, dHeight, x shift, y shift
      ['nw', -2, -2, 2, 2],
      ['n', 0, -2, 0, 2],
      ['ne', 2, -2, 0, 2],
      ['e', 2, 0, 0, 0],
      ['se', 2, 2, 0, 0],
      ['s', 0, 2, 0, 0],
      ['sw', -2, 2, 2, 0],
      ['w', -2, 0, 2, 0],
    ];
    for (const [grip, dWidth, dHeight, shiftX, shiftY] of expectations) {
      const result = resizeGripPatch(barcode(), grip, 2, 2, 12);
      expect(result.patch.barcodeWidthMm, `${grip} width`).toBe(28 + dWidth);
      expect(result.patch.barcodeHeightMm, `${grip} height`).toBe(12 + dHeight);
      expect(result.anchorShiftLocalMm.dxMm, `${grip} shift x`).toBeCloseTo(shiftX, 6);
      expect(result.anchorShiftLocalMm.dyMm, `${grip} shift y`).toBeCloseTo(shiftY, 6);
      expect(result.shiftsXMm, `${grip} touches x`).toBe(shiftX !== 0);
    }
  });

  it('keeps a QR square whichever grip drags it', () => {
    const qr = { ...barcode(), type: 'qrcode', qrSizeMm: 20 } as DynamicField;
    expect(resizeGripPatch(qr, 'se', 3, 2, 20).patch).toEqual({ qrSizeMm: 23 });
    expect(resizeGripPatch(qr, 'n', 0, -4, 20).patch).toEqual({ qrSizeMm: 24 });
    expect(resizeGripPatch(qr, 'w', -5, 0, 20).patch).toEqual({ qrSizeMm: 25 });
  });

  it('grows a shape box down to a thin line, one axis at a time', () => {
    const shape = { ...barcode(), type: 'shape', boxWidthMm: 20, boxHeightMm: 10 } as DynamicField;
    expect(resizeGripPatch(shape, 's', 0, -20, 10).patch).toEqual({ boxWidthMm: 20, boxHeightMm: 0.2 });
    expect(resizeGripPatch(shape, 'e', 5, 0, 10).patch).toEqual({ boxWidthMm: 25, boxHeightMm: 10 });
  });

  it('has no horizontal axis for a text field without a box, and says so', () => {
    const text = { ...barcode(), type: 'text', barcodeWidthMm: undefined, barcodeHeightMm: undefined } as DynamicField;
    const result = resizeGripPatch(text, 'e', 5, 0, 10);
    // Nothing to change horizontally, and the hook hands this drag to the move
    // surface (see `resizeGripIntent`) instead of committing an empty edit.
    expect(result.patch).toEqual({});
    expect(result.shiftsXMm).toBe(false);
    expect(resizeGripIntent('e', canResizeFieldWidth(text), 8, 0)).toBe('move');
  });
});
