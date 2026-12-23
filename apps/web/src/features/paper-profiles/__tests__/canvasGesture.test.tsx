// @vitest-environment jsdom

/**
 * The direct-manipulation gesture contract.
 *
 * These are the rules the audit proved were missing and that make "basic mouse
 * dragging" work: a press inside a field is always a move (the grips sit outside
 * its box and defer when a press lands on it), nothing reaches the document
 * before the drag threshold, a gesture always ends (pointer capture, a release
 * outside the window, Escape, a hidden tab), a locked field never moves, and a
 * dragged anchored field re-captures the relationship the operator left it in.
 */

import {
  act,
  useCallback,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocaleProvider } from '../../../i18n/index.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import { getDesignPaperGeometry, getVisualPaperGeometry, mapPrintablePointToVisual } from '../model/geometry.js';
import { canResizeFieldWidth, resizeFieldPatch } from '../model/fieldGeometry.js';
import {
  DRAG_THRESHOLD_PX,
  GRIP_GAP_PX,
  GRIP_HIT_PX,
  exceedsDragThreshold,
  gripBoxPx,
  gripInteriorOverlapPx,
  gripStyle,
  pressIsFieldInterior,
  resizeIntent,
} from '../model/gesture.js';
import type { DynamicField, PaperForm } from '../model/types.js';
import { measureFieldBoxes, measureFieldBoxesOnSheet } from '../model/canvasFieldDom.js';
import { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { useCanvasViewport, type CanvasViewport } from '../hooks/useCanvasViewport.js';
import { usePaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { PaperCanvas } from '../components/PaperCanvas.js';

const SCALE = 2;
const SHEET = { left: 100, top: 60, width: DEFAULT_FORM.widthMm * SCALE, height: DEFAULT_FORM.heightMm * SCALE };
const VIEWPORT = { left: 0, top: 0, width: 800, height: 600 };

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

/** The harness's one field, plus a way to drive the gesture under test. */
interface HarnessApi {
  interaction: ReturnType<typeof useCanvasInteraction>;
  editor: ReturnType<typeof usePaperProfileEditor>;
  viewport: CanvasViewport;
  sheet: HTMLDivElement | null;
  fieldId: string;
  field: DynamicField | null;
}

interface HarnessProps {
  out: { current: HarnessApi | null };
}

function Harness({ out }: HarnessProps) {
  const editor = usePaperProfileEditor();
  const interaction = useCanvasInteraction(editor);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const seeded = useRef(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const visual = getVisualPaperGeometry(editor.form);
  const viewport = useCanvasViewport({
    baseScale: SCALE,
    widthMm: visual.widthMm,
    heightMm: visual.heightMm,
    viewportRef,
    reportReadout: false,
  });
  const attachViewport = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    if (node) node.getBoundingClientRect = () => rectOf(VIEWPORT.left, VIEWPORT.top, VIEWPORT.width, VIEWPORT.height);
  }, []);
  useEffect(() => {
    // Seeded once: the fit-to-viewport layout effect commits a second render
    // before passive effects run, so a dependency-less guard would add the
    // starter field twice.
    if (seeded.current) return;
    seeded.current = true;
    if (editor.ux.dynamicFields.length === 0) editor.addField();
  }, [editor]);
  const field = editor.ux.dynamicFields[0] ?? null;
  out.current = {
    interaction,
    editor,
    viewport,
    sheet: sheetRef.current,
    fieldId: field?.id ?? '',
    field,
  };
  return (
    <LocaleProvider>
      <div className="pp-canvas-viewport" ref={attachViewport}>
        <div className="pp-canvas-viewport__content"
          style={{ transform: `translate(${viewport.pan.x}px, ${viewport.pan.y}px) scale(${viewport.zoom})` }}>
          <PaperCanvas form={editor.form} ux={editor.ux} scale={SCALE} sheetRef={sheetRef}
            selectedFieldId={editor.state.selectedFieldId}
            selectedFieldIds={editor.selectedFieldIds}
            onFieldPointerDown={(event, id) => interaction.startDrag(event, id, sheetRef.current, SCALE)}
            onFieldResizePointerDown={(event, id) => interaction.startResize(event, id, SCALE, sheetRef.current)}
            onFieldRotatePointerDown={(event, id) => interaction.startRotate(event, id, sheetRef.current, SCALE)}
            onFieldSelect={(id) => editor.selectField(id)}
            onFieldNudge={editor.nudgeField} />
        </div>
      </div>
    </LocaleProvider>
  );
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

/** The drag/move pipelines coalesce into one animation frame; let it land. */
async function nextFrame(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
}

async function renderHarness(): Promise<{ current: HarnessApi | null }> {
  const out: { current: HarnessApi | null } = { current: null };
  await act(async () => { root?.render(<Harness out={out} />); });
  await flush();
  const sheet = out.current!.sheet;
  if (!sheet) throw new Error('sheet not rendered');
  sheet.getBoundingClientRect = () => rectOf(SHEET.left, SHEET.top, SHEET.width, SHEET.height);
  return out;
}

/** Client pixels of the field's own anchor (the point its stored X/Y names). */
function fieldAnchorPx(out: { current: HarnessApi | null }): { x: number; y: number } {
  const api = out.current!;
  const geometry = getVisualPaperGeometry(api.editor.form);
  const point = mapPrintablePointToVisual(api.field!.xMm, api.field!.yMm, geometry);
  return {
    x: SHEET.left + (geometry.marginLeftMm + point.xMm) * SCALE,
    y: SHEET.top + (geometry.marginTopMm + point.yMm) * SCALE,
  };
}

function fieldButton(out: { current: HarnessApi | null }): HTMLButtonElement {
  const button = container?.querySelector<HTMLButtonElement>(`[data-field-id="${out.current!.fieldId}"]`);
  if (!button) throw new Error('field button not rendered');
  return button;
}

function fakePointer(
  element: Element,
  clientX: number,
  clientY: number,
  pointerId: number | undefined = undefined,
): ReactPointerEvent<HTMLButtonElement> {
  return {
    clientX,
    clientY,
    button: 0,
    buttons: 1,
    pointerId,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    currentTarget: element,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
  } as unknown as ReactPointerEvent<HTMLButtonElement>;
}

async function pressAt(x: number, y: number): Promise<void> {
  const button = container?.querySelector<HTMLButtonElement>('[data-field-id]');
  if (!button) throw new Error('field button not rendered');
  await act(async () => {
    button.setPointerCapture = vi.fn();
    button.releasePointerCapture = vi.fn();
    button.hasPointerCapture = () => true;
    button.dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: x, clientY: y,
    }));
  });
  await flush();
}

async function moveTo(x: number, y: number, buttons = 1): Promise<void> {
  await act(async () => {
    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons, clientX: x, clientY: y }));
  });
  await nextFrame();
}

async function release(): Promise<void> {
  await act(async () => { document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })); });
  await flush();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

// ── Pure geometry and thresholds ─────────────────────────────────────

describe('grip geometry', () => {
  it('draws a 12 px corner handle wholly outside the printed box', () => {
    expect(GRIP_HIT_PX).toBeGreaterThanOrEqual(12);
    expect(GRIP_HIT_PX).toBeLessThanOrEqual(14);
    for (const corner of ['bottom-left', 'bottom-right', 'top-right'] as const) {
      for (const [width, height] of [[33, 19], [120, 20], [8, 8]]) {
        expect(gripInteriorOverlapPx(corner, width, height), `${corner} ${width}x${height}`).toBe(0);
      }
      const box = gripBoxPx(corner, 100, 20);
      expect(box.width).toBe(GRIP_HIT_PX);
      expect(box.height).toBe(GRIP_HIT_PX);
      // Its nearest edge keeps GRIP_GAP_PX of air from the content box.
      if (corner === 'bottom-left') expect(box.left + box.width).toBe(-GRIP_GAP_PX);
      else expect(box.left - 100).toBe(GRIP_GAP_PX);
    }
  });

  it('keeps the inline geometry and the box maths in step', () => {
    expect(gripStyle('top-right')).toMatchObject({
      position: 'absolute', width: GRIP_HIT_PX, height: GRIP_HIT_PX, top: 0, right: 0,
      transform: `translate(calc(100% + ${GRIP_GAP_PX}px), -50%)`,
    });
    expect(gripStyle('bottom-left').transform).toBe(`translate(calc(-100% - ${GRIP_GAP_PX}px), 50%)`);
    expect(gripStyle('bottom-right').transform).toBe(`translate(calc(100% + ${GRIP_GAP_PX}px), 50%)`);
  });

  it('hands a press back to the field when it lands on the content box by 1 px', () => {
    const content = rectOf(200, 100, 33, 19);
    // A regression case: the grip's own bounding box overlaps the field by 4 px.
    const gripBox = rectOf(content.left + content.width - 4, content.top, 12, 12);
    // 1 px inside the content box, and also inside the grip's bounding box: the
    // field's interior wins, so the press is a move.
    const point = { clientX: content.left + content.width - 1, clientY: content.top + 8 };
    expect(point.clientX).toBeGreaterThanOrEqual(gripBox.left);
    expect(pressIsFieldInterior(point, content)).toBe(true);
    // The grip's own footprint, outside the content box, does not claim the field.
    expect(pressIsFieldInterior({ clientX: content.right + 6, clientY: gripBox.top + 6 }, content)).toBe(false);
  });
});

describe('drag threshold and resize intent', () => {
  it('does not start until the pointer travels ~3 px', () => {
    const from = { clientX: 10, clientY: 10 };
    expect(exceedsDragThreshold(from, { clientX: 12.5, clientY: 10 })).toBe(false);
    expect(exceedsDragThreshold(from, { clientX: 13, clientY: 10 })).toBe(true);
    expect(exceedsDragThreshold(from, { clientX: 10, clientY: 10 + DRAG_THRESHOLD_PX })).toBe(true);
  });

  it('turns a horizontal text-handle drag into a move when there is no box width', () => {
    const textNoBox = { type: 'text', fontSize: 10 } as DynamicField;
    const textWithBox = { type: 'text', fontSize: 10, displayWidthMm: 30 } as DynamicField;
    const barcode = { type: 'barcode' } as DynamicField;
    expect(canResizeFieldWidth(textNoBox)).toBe(false);
    expect(canResizeFieldWidth(textWithBox)).toBe(true);
    expect(canResizeFieldWidth(barcode)).toBe(true);
    expect(resizeIntent(8, 2, canResizeFieldWidth(textNoBox))).toBe('move');
    expect(resizeIntent(2, 8, canResizeFieldWidth(textNoBox))).toBe('height');
    expect(resizeIntent(8, 2, canResizeFieldWidth(textWithBox))).toBe('both');
    expect(resizeIntent(8, 2, canResizeFieldWidth(barcode))).toBe('both');
  });

  it('resizes a text box on both axes when it has one, never as a no-op', () => {
    const start = { type: 'text', fontSize: 10, align: 'left', displayWidthMm: 30 } as DynamicField;
    expect(resizeFieldPatch(start, 5, 0, 5)).toEqual({ fontSize: 10, displayWidthMm: 35 });
    expect(resizeFieldPatch(start, 0, 5, 5)).toEqual({ fontSize: 20, displayWidthMm: 30 });
  });

  it('re-captures an anchor to the relationship a manual move ended in', async () => {
    const { rebaseAnchorAfterMove } = await import('../model/fieldPlacement.js');
    const rebased = rebaseAnchorAfterMove({
      anchor: { preset: 'top-left', target: 'printable', offsetXMm: 0, offsetYMm: 0 },
      footprintMm: { xMm: 5, yMm: 5, widthMm: 10, heightMm: 6 },
      anchorVisualBefore: { xMm: 5, yMm: 5 },
      anchorVisualAfter: { xMm: 48, yMm: 23 },
      form: DEFAULT_FORM,
    });
    expect(rebased.preset).toBe('center');
    expect(rebased.offsetXMm).toBeCloseTo(5, 6);
    expect(rebased.offsetYMm).toBeCloseTo(3, 6);
  });
});

// ── The gesture state machine on the real canvas ─────────────────────

describe('press on a field', () => {
  it('moves even when the press is inside a grip bounding box, 1 px inside the field', async () => {
    const out = await renderHarness();
    const button = fieldButton(out);
    const content = container?.querySelector<HTMLElement>('.pp-canvas-field__content');
    expect(content).not.toBeNull();
    // Give the printed box a real rendered rectangle; jsdom has no layout.
    const anchor = fieldAnchorPx(out);
    content!.getBoundingClientRect = () => rectOf(anchor.x, anchor.y, 120, 20);
    const grip = container?.querySelector<HTMLElement>('.pp-resize-handle');
    expect(grip, 'selected field shows its resize grip').not.toBeNull();
    expect(grip!.parentElement).toBe(content);

    await act(async () => {
      grip!.dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, cancelable: true, button: 0, buttons: 1,
        clientX: anchor.x + 1, clientY: anchor.y + 10,
      }));
    });
    await flush();

    // The press bubbled past the grip to the field: it selected and started a move.
    expect(out.current!.interaction.draggingFieldId).toBe(out.current!.fieldId);
    expect(out.current!.interaction.resizingFieldId).toBeNull();
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('does not touch the document for a sub-threshold press-release', async () => {
    const out = await renderHarness();
    const anchor = fieldAnchorPx(out);
    await pressAt(anchor.x, anchor.y);
    const historyBefore = out.current!.editor.state.past.length;
    await moveTo(anchor.x + 2, anchor.y + 1);
    await release();

    expect(out.current!.field!.xMm).toBe(5);
    expect(out.current!.field!.yMm).toBe(5);
    expect(out.current!.editor.state.past).toHaveLength(historyBefore);
    expect(out.current!.interaction.draggingFieldId).toBeNull();
  });

  it('does not teleport a field on a click with snapping on', async () => {
    // The field sits within the 2 mm snap distance of the printable origin.
    const out = await renderHarness();
    await act(async () => { out.current!.editor.updateField(out.current!.fieldId, { xMm: 0, yMm: 0 }); });
    await flush();
    const anchor = fieldAnchorPx(out);
    await pressAt(anchor.x, anchor.y);
    await moveTo(anchor.x + 2, anchor.y + 2);
    await release();
    expect(out.current!.field).toMatchObject({ xMm: 0, yMm: 0 });
  });

  it('ends on pointercancel with no history entry and no stranded gesture', async () => {
    const out = await renderHarness();
    const historyBefore = out.current!.editor.state.past.length;
    const anchor = fieldAnchorPx(out);
    await pressAt(anchor.x, anchor.y);
    await moveTo(anchor.x + 2, anchor.y);
    await act(async () => { document.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true })); });
    await flush();
    expect(out.current!.interaction.draggingFieldId).toBeNull();
    expect(out.current!.field!.xMm).toBe(5);
    expect(out.current!.editor.state.past).toHaveLength(historyBefore);
  });

  it('ends the gesture when a move arrives with no button down', async () => {
    const out = await renderHarness();
    const anchor = fieldAnchorPx(out);
    await pressAt(anchor.x, anchor.y);
    await moveTo(anchor.x + 20, anchor.y);
    const movedX = out.current!.field!.xMm;
    expect(movedX).toBeGreaterThan(5);
    // A release that happened where the document could not hear it.
    await moveTo(anchor.x + 60, anchor.y, 0);
    expect(out.current!.interaction.draggingFieldId).toBeNull();
    const afterEnd = out.current!.field!.xMm;
    await moveTo(anchor.x + 100, anchor.y, 1);
    expect(out.current!.field!.xMm).toBe(afterEnd);
  });

  it('focuses the field without scrolling the canvas under the press', async () => {
    const out = await renderHarness();
    const focus = vi.fn();
    const target = { focus, setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: () => true };
    const anchor = fieldAnchorPx(out);
    await act(async () => {
      out.current!.interaction.startDrag(
        fakePointer(target as unknown as Element, anchor.x, anchor.y, 3),
        out.current!.fieldId,
        out.current!.sheet,
        SCALE,
      );
    });
    await release();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('captures the pointer on press and releases it on release', async () => {
    const out = await renderHarness();
    const button = fieldButton(out);
    const capture = vi.fn();
    const releaseCapture = vi.fn();
    button.setPointerCapture = capture;
    button.releasePointerCapture = releaseCapture;
    button.hasPointerCapture = () => true;
    const anchor = fieldAnchorPx(out);
    await act(async () => {
      out.current!.interaction.startDrag(fakePointer(button, anchor.x, anchor.y, 7), out.current!.fieldId,
        out.current!.sheet, SCALE);
    });
    await flush();
    expect(capture).toHaveBeenCalledWith(7);
    await release();
    expect(releaseCapture).toHaveBeenCalledWith(7);
  });

  it('rejects a drag of a locked field, which stays selectable and says so', async () => {
    const out = await renderHarness();
    await act(async () => { out.current!.editor.toggleLock(out.current!.fieldId); });
    await flush();
    const button = fieldButton(out);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('data-locked')).toBe('true');
    expect(button.style.cursor).toBe('not-allowed');
    expect(button.querySelector('.pp-canvas-field__lock')).not.toBeNull();
    expect(button.querySelector('.pp-resize-handle')).toBeNull();
    expect(button.querySelector('.pp-rotate-handle')).toBeNull();

    const anchor = fieldAnchorPx(out);
    await pressAt(anchor.x, anchor.y);
    await moveTo(anchor.x + 40, anchor.y + 20);
    await release();
    expect(out.current!.field).toMatchObject({ xMm: 5, yMm: 5 });
    // Still selectable: the press selects it without moving it.
    expect(out.current!.editor.selectedFieldIds).toContain(out.current!.fieldId);
  });

  it('turns a horizontal drag of a text field handle into a move, never a no-op', async () => {
    const out = await renderHarness();
    const button = fieldButton(out);
    const anchor = fieldAnchorPx(out);
    const content = container?.querySelector<HTMLElement>('.pp-canvas-field__content')!;
    content.getBoundingClientRect = () => rectOf(anchor.x, anchor.y, 40, 16);
    button.getBoundingClientRect = () => rectOf(anchor.x, anchor.y, 40, 16);
    const grip = container?.querySelector<HTMLElement>('.pp-resize-handle');
    expect(grip).not.toBeNull();

    // Press on the handle itself (outside the printed box), then drag sideways:
    // text without a box width has no horizontal resize, so the gesture becomes
    // a move instead of doing nothing at all.
    await act(async () => {
      grip!.dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, cancelable: true, button: 0, buttons: 1,
        clientX: anchor.x + 46, clientY: anchor.y + 8,
      }));
    });
    await flush();
    await moveTo(anchor.x + 86, anchor.y + 8);
    await flush();
    expect(out.current!.interaction.draggingFieldId).toBe(out.current!.fieldId);
    expect(out.current!.interaction.resizingFieldId).toBeNull();
    await moveTo(anchor.x + 106, anchor.y + 8);
    await release();
    expect(out.current!.field!.xMm).toBeGreaterThan(5);
  });

  it('re-captures an anchored field so a later resize cannot undo the drag', async () => {
    const out = await renderHarness();
    await act(async () => {
      out.current!.editor.setFieldAnchors([{
        id: out.current!.fieldId,
        anchor: { preset: 'top-left', target: 'printable', offsetXMm: 0, offsetYMm: 0 },
        xMm: 5,
        yMm: 5,
      }]);
    });
    await flush();
    const anchor = fieldAnchorPx(out);
    // A rendered box for the field: jsdom has no layout, and the anchor
    // re-capture reads the footprint the drag started from.
    const content = container?.querySelector<HTMLElement>('.pp-canvas-field__content');
    content!.getBoundingClientRect = () => rectOf(anchor.x, anchor.y, 20, 12);
    const historyBefore = out.current!.editor.state.past.length;
    await pressAt(anchor.x, anchor.y);
    // Drag to the middle of the printable area (96 x 46 mm, margins 2).
    const geometry = getVisualPaperGeometry(out.current!.editor.form);
    await moveTo(SHEET.left + (geometry.marginLeftMm + 48) * SCALE, SHEET.top + (geometry.marginTopMm + 23) * SCALE);
    await release();
    expect(out.current!.field!.anchor?.preset).toBe('center');
    // Position and re-captured anchor are one edit: one drag, one undo entry.
    expect(out.current!.editor.state.past).toHaveLength(historyBefore + 1);

    await act(async () => { out.current!.editor.patchForm('widthMm', 120); });
    await flush();
    // Re-projected to the same relative spot in the new printable area
    // (116 x 46), not back to the top-left corner the old anchor named.
    expect(out.current!.field!.xMm).toBeCloseTo(53, 1);
    expect(out.current!.field!.yMm).toBeCloseTo(20, 1);
  });
});

describe('drag geometry', () => {
  it('lands a centre-to-corner drag on the expected millimetres and dots', async () => {
    const out = await renderHarness();
    const anchor = fieldAnchorPx(out);
    // Press 3 mm from the anchor, then put the pointer on the printable
    // bottom-right corner, offset by the same 3 mm grab.
    await pressAt(anchor.x + 3 * SCALE, anchor.y + 3 * SCALE);
    const geometry = getDesignPaperGeometry(out.current!.editor.form);
    await moveTo(
      SHEET.left + (geometry.marginLeftMm + geometry.printableWidthMm + 3) * SCALE,
      SHEET.top + (geometry.marginTopMm + geometry.printableHeightMm + 3) * SCALE,
    );
    await release();
    const field = out.current!.field!;
    expect(field.xMm).toBeCloseTo(geometry.printableWidthMm, 6);
    expect(field.yMm).toBeCloseTo(geometry.printableHeightMm, 6);
    // The printed dot coordinate of that millimetre, at the profile's DPI.
    expect(Math.round((field.xMm * out.current!.editor.form.dpi) / 25.4)).toBe(767);
    expect(Math.round((field.yMm * out.current!.editor.form.dpi) / 25.4)).toBe(368);
  });
});

// ── Tiled profiles measure in the cell frame (C9) ────────────────────

describe('tiled profile measurement', () => {
  it('converts rendered boxes with the sheet margins, not the cell zeros', () => {
    const tiled: PaperForm = {
      ...DEFAULT_FORM,
      widthMm: 104,
      heightMm: 30,
      layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 4, rowPitchMm: 28, enabled: true },
    };
    const sheet = document.createElement('div');
    const fieldElement = document.createElement('div');
    fieldElement.dataset['fieldId'] = 'f1';
    const content = document.createElement('span');
    content.className = 'pp-canvas-field__content';
    fieldElement.append(content);
    sheet.append(fieldElement);
    document.body.append(sheet);
    sheet.getBoundingClientRect = () => rectOf(0, 0, 104, 30);
    content.getBoundingClientRect = () => rectOf(20, 10, 20, 8);

    // The sheet carries the 2 mm media margins; the design cell starts at the
    // printable origin (8 mm, 3 mm in this render at 2 px/mm).
    const measured = measureFieldBoxesOnSheet(sheet, SCALE, tiled, ['f1']);
    expect(measured[0]).toMatchObject({ left: 8, top: 3, width: 10, height: 4 });
    // Passing the cell geometry (zero margins) — the old call — shifts every box
    // by the media margin and is exactly what broke snapping and alignment.
    const shifted = measureFieldBoxes(sheet, SCALE, getDesignPaperGeometry(tiled), ['f1']);
    expect(shifted[0]!.left).toBe(10);
    expect(shifted[0]!.top).toBe(5);
    sheet.remove();
  });
});

// ── Pan modifier vs a field press (C6) ───────────────────────────────

describe('pan modifier priority', () => {
  it('lets a field press through, and moves the field, when Space is not held', async () => {
    const out = await renderHarness();
    const button = fieldButton(out);
    const panBefore = { ...out.current!.viewport.pan };
    const anchor = fieldAnchorPx(out);
    await act(async () => {
      button.dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: anchor.x, clientY: anchor.y,
      }));
    });
    await flush();
    expect(out.current!.interaction.draggingFieldId).toBe(out.current!.fieldId);
    await moveTo(anchor.x + 30, anchor.y + 10);
    await release();
    expect(out.current!.viewport.pan).toEqual(panBefore);
    expect(out.current!.field!.xMm).toBeGreaterThan(5);
  });

  it('pans on Space + drag, and never drags the field', async () => {
    const out = await renderHarness();
    const button = fieldButton(out);
    const panBefore = { ...out.current!.viewport.pan };
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    });
    await flush();
    expect(out.current!.viewport.spaceDown).toBe(true);
    const anchor = fieldAnchorPx(out);
    await act(async () => {
      button.dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: anchor.x, clientY: anchor.y,
      }));
    });
    await flush();
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 1, clientX: anchor.x + 40, clientY: anchor.y + 30 }));
    });
    await flush();
    await act(async () => { window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })); });
    await flush();
    expect(out.current!.viewport.pan.x).toBeCloseTo(panBefore.x + 40, 6);
    expect(out.current!.viewport.pan.y).toBeCloseTo(panBefore.y + 30, 6);
    expect(out.current!.interaction.draggingFieldId).toBeNull();
    expect(out.current!.field).toMatchObject({ xMm: 5, yMm: 5 });
  });

  it('drops a latched Space on blur and on a hidden tab', async () => {
    const out = await renderHarness();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    });
    await flush();
    expect(out.current!.viewport.spaceDown).toBe(true);
    await act(async () => { window.dispatchEvent(new Event('blur')); });
    await flush();
    expect(out.current!.viewport.spaceDown).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    });
    await flush();
    expect(out.current!.viewport.spaceDown).toBe(true);
    const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(out.current!.viewport.spaceDown).toBe(false);
    if (visibility) Object.defineProperty(document, 'visibilityState', visibility);
  });
});
