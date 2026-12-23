// @vitest-environment jsdom

/**
 * Canvas viewport navigation (zoom/pan) and the memoised field button.
 *
 * These pin the interaction set a professional canvas needs, and the
 * invariants the whole design rests on:
 *
 *   1. zoom happens about a document point — the millimetre under the cursor
 *      does not move when the multiplier changes, at any zoom level;
 *   2. zoom/pan are a CSS transform on top of the editor's fit scale, so the
 *      same document-space drag lands on the same millimetre at 25%, 100% and
 *      400% — the sheet's own getBoundingClientRect() already carries the
 *      scale, and the drag divides by `scale * zoom`;
 *   3. a drag re-renders exactly one field button: every other CanvasField is
 *      memoised on stable props (field object, cached point, geometry, flags,
 *      ref-bound callbacks).
 *
 * Space/middle drag and plain-wheel pan are also pinned, plus the keyboard set
 * (`+`/`-`/`0`, `Shift+1` fit page, `Shift+2` fit selection) and the zoom
 * readout the Studio status bar consumes.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  act,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocaleProvider, useLocale } from '../../../i18n/index.js';
import { DEFAULT_FORM, DEFAULT_UX } from '../model/defaults.js';
import { CSS_PX_PER_MM, getDesignPaperGeometry, mapPrintablePointToVisual } from '../model/geometry.js';
import { usePaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { usePaperProfilePopups } from '../hooks/usePaperProfilePopups.js';
import { PreviewPanel } from '../components/PreviewPanel.js';
import type { CanvasOptions } from '../components/CanvasToolbar.js';
import {
  CANVAS_FIT_PADDING_PX,
  CANVAS_ZOOM_MAX,
  CANVAS_ZOOM_MIN,
  CANVAS_ZOOM_STEP,
  clampCanvasZoom,
  documentMmToScreen,
  fitCanvasView,
  getZoomReadout,
  screenToDocumentMm,
  useCanvasViewport,
  useStudioZoomReadout,
  zoomPanAboutPoint,
  type CanvasViewport,
  type CanvasViewportBounds,
} from '../hooks/useCanvasViewport.js';
import {
  PaperCanvas,
  __getCanvasFieldRenderCounts,
  __resetCanvasFieldRenderCounts,
  canvasRulerTickPlan,
} from '../components/PaperCanvas.js';
import type { DynamicField, PaperForm } from '../model/types.js';

const VIEWPORT_RECT = { left: 120, top: 80, width: 800, height: 600 };
const BASE_SCALE = 2;
const SHEET_WIDTH_MM = 100;
const SHEET_HEIGHT_MM = 50;

function stubRect(element: HTMLElement, rect: typeof VIEWPORT_RECT): void {
  element.getBoundingClientRect = (() => ({
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    x: rect.left,
    y: rect.top,
    toJSON: () => ({ ...rect }),
  })) as () => DOMRect;
}

/** Screen rect of the CSS-transformed sheet: the browser reports pan, zoom and offset already applied. */
function sheetRect(viewport: CanvasViewport): DOMRect {
  const width = SHEET_WIDTH_MM * BASE_SCALE * viewport.zoom;
  const height = SHEET_HEIGHT_MM * BASE_SCALE * viewport.zoom;
  const left = VIEWPORT_RECT.left + viewport.pan.x;
  const top = VIEWPORT_RECT.top + viewport.pan.y;
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

function stubLocale(locale: 'en' | 'th'): void {
  const store = new Map<string, string>([['printops-locale', locale]]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size; },
  });
}

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stubLocale('en');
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

// ── The pure viewport maths ─────────────────────────────────────────

describe('viewport maths', () => {
  const viewportRect = { left: 40, top: 30, width: 800, height: 600 };

  it('keeps the document millimetre under the cursor fixed while zooming', () => {
    const sheetOffsetPx = 24;
    let pan = { x: 60, y: 40 };
    let zoom = 1;
    const cursor = { x: 500, y: 350 };

    // Two zoom steps: in to 2.5x, then out past 1x to 0.4x.
    for (const nextZoom of [2.5, 0.4]) {
      const before = screenToDocumentMm(cursor.x, cursor.y, viewportRect, pan, zoom, BASE_SCALE, sheetOffsetPx);
      pan = zoomPanAboutPoint(pan, { x: cursor.x - viewportRect.left, y: cursor.y - viewportRect.top }, zoom, nextZoom, sheetOffsetPx);
      zoom = nextZoom;
      const after = screenToDocumentMm(cursor.x, cursor.y, viewportRect, pan, zoom, BASE_SCALE, sheetOffsetPx);
      expect(after.xMm).toBeCloseTo(before.xMm, 9);
      expect(after.yMm).toBeCloseTo(before.yMm, 9);
    }
  });

  it('round-trips a sheet millimetre through the screen transform at any zoom', () => {
    for (const zoom of [CANVAS_ZOOM_MIN, 1, CANVAS_ZOOM_MAX]) {
      const screen = documentMmToScreen(50, 20, viewportRect, { x: 12, y: -8 }, zoom, BASE_SCALE, 24);
      const back = screenToDocumentMm(screen.clientX, screen.clientY, viewportRect, { x: 12, y: -8 }, zoom, BASE_SCALE, 24);
      expect(back.xMm).toBeCloseTo(50, 9);
      expect(back.yMm).toBeCloseTo(20, 9);
    }
  });

  it('fits the page and a selection with the expected multiplier', () => {
    const viewport = { width: 800, height: 600 };
    const page = fitCanvasView(
      { xMm: 0, yMm: 0, widthMm: SHEET_WIDTH_MM, heightMm: SHEET_HEIGHT_MM },
      viewport,
      BASE_SCALE,
      0,
    );
    // The fit gutter is `CANVAS_FIT_PADDING_PX` (8) per side: (800-16) / 200 = 3.92
    // beats (600-16) / 100 = 5.84.
    expect(page.zoom).toBeCloseTo(3.92, 9);
    expect(page.pan.x).toBeCloseTo(800 / 2 - 50 * BASE_SCALE * 3.92, 9);
    expect(page.pan.y).toBeCloseTo(600 / 2 - 25 * BASE_SCALE * 3.92, 9);

    const selection = fitCanvasView({ xMm: 10, yMm: 10, widthMm: 60, heightMm: 30 }, viewport, BASE_SCALE, 0);
    // (800-16) / 120 = 6.533 beats (600-16) / 60 ≈ 9.73.
    expect(selection.zoom).toBeCloseTo(6.533, 9);
    expect(selection.pan.x).toBeCloseTo(800 / 2 - 40 * BASE_SCALE * 6.533, 9);
    expect(selection.pan.y).toBeCloseTo(600 / 2 - 25 * BASE_SCALE * 6.533, 9);
  });

  it('clamps the multiplier to the supported 25%–800% range', () => {
    expect(clampCanvasZoom(0.01)).toBe(CANVAS_ZOOM_MIN);
    expect(clampCanvasZoom(100)).toBe(CANVAS_ZOOM_MAX);
    expect(clampCanvasZoom(Number.NaN)).toBe(1);
    expect(CANVAS_ZOOM_STEP).toBeGreaterThan(1);
    expect(CANVAS_FIT_PADDING_PX).toBeGreaterThan(0);
  });
});

// ── The hook driving a real viewport element ────────────────────────

interface HookHarnessProps {
  selection: CanvasViewportBounds | null;
  out: { current: CanvasViewport | null };
}

function HookHarness({ selection, out }: HookHarnessProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const attachViewport = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    if (node) stubRect(node, VIEWPORT_RECT);
  }, []);
  const viewport = useCanvasViewport({
    baseScale: BASE_SCALE,
    widthMm: SHEET_WIDTH_MM,
    heightMm: SHEET_HEIGHT_MM,
    viewportRef,
    getSelectionBounds: () => selection,
  });
  out.current = viewport;
  return <div data-testid="viewport" ref={attachViewport} />;
}

async function renderHookHarness(selection: CanvasViewportBounds | null = null): Promise<{ current: CanvasViewport | null }> {
  const out: { current: CanvasViewport | null } = { current: null };
  await act(async () => {
    root?.render(<HookHarness selection={selection} out={out} />);
  });
  await flush();
  expect(out.current).not.toBeNull();
  return out;
}

function viewportElement(): HTMLElement {
  const element = container?.querySelector<HTMLElement>('[data-testid="viewport"]');
  if (!element) throw new Error('viewport element not rendered');
  return element;
}

async function pressKey(init: KeyboardEventInit): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
  });
  await flush();
}

describe('viewport navigation', () => {
  it('zooms about the cursor, keeping the document point under it fixed', async () => {
    const out = await renderHookHarness();
    // The studio opens fitted; this test is about the cursor/document relationship,
    // so it starts from the documented 100% baseline.
    await pressKey({ key: '0', code: 'Digit0' });
    await act(async () => { out.current!.panBy(37, -19); });
    await flush();

    const cursor = { clientX: VIEWPORT_RECT.left + 500, clientY: VIEWPORT_RECT.top + 350 };
    const before = out.current!.screenToDocument(cursor.clientX, cursor.clientY);
    await act(async () => { out.current!.zoomToPoint(cursor.clientX, cursor.clientY, 2.5); });
    await flush();
    const after = out.current!.screenToDocument(cursor.clientX, cursor.clientY);

    expect(out.current!.zoom).toBeCloseTo(2.5, 9);
    expect(after.xMm).toBeCloseTo(before.xMm, 6);
    expect(after.yMm).toBeCloseTo(before.yMm, 6);

    // The document point under the cursor is still the same after another step out.
    await act(async () => { out.current!.zoomToPoint(cursor.clientX, cursor.clientY, 0.4); });
    await flush();
    const third = out.current!.screenToDocument(cursor.clientX, cursor.clientY);
    expect(third.xMm).toBeCloseTo(before.xMm, 6);
    expect(third.yMm).toBeCloseTo(before.yMm, 6);
  });

  it('computes the expected zoom for Fit page and Fit selection', async () => {
    const selection: CanvasViewportBounds = { xMm: 10, yMm: 10, widthMm: 60, heightMm: 30 };
    const out = await renderHookHarness(selection);

    await act(async () => { out.current!.zoomToFit(); });
    await flush();
    expect(out.current!.zoom).toBeCloseTo(3.92, 6);
    expect(out.current!.pan.x).toBeCloseTo(400 - 50 * BASE_SCALE * 3.92, 6);
    expect(out.current!.pan.y).toBeCloseTo(300 - 25 * BASE_SCALE * 3.92, 6);

    await act(async () => { out.current!.zoomToSelection(); });
    await flush();
    expect(out.current!.zoom).toBeCloseTo(6.533, 6);
    expect(out.current!.pan.x).toBeCloseTo(400 - 40 * BASE_SCALE * 6.533, 6);
    expect(out.current!.pan.y).toBeCloseTo(300 - 25 * BASE_SCALE * 6.533, 6);
  });

  it('pans with a plain wheel (no ctrl/cmd), and zooms with ctrl', async () => {
    const out = await renderHookHarness();
    const before = { ...out.current!.pan };

    await act(async () => {
      viewportElement().dispatchEvent(new WheelEvent('wheel', { deltaX: 20, deltaY: 30, bubbles: true, cancelable: true }));
    });
    await flush();
    expect(out.current!.pan.x).toBeCloseTo(before.x - 20, 6);
    expect(out.current!.pan.y).toBeCloseTo(before.y - 30, 6);

    const cursor = { clientX: VIEWPORT_RECT.left + 200, clientY: VIEWPORT_RECT.top + 200 };
    const docBefore = out.current!.screenToDocument(cursor.clientX, cursor.clientY);
    await act(async () => {
      viewportElement().dispatchEvent(new WheelEvent('wheel', {
        deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true,
        clientX: cursor.clientX, clientY: cursor.clientY,
      }));
    });
    await flush();
    expect(out.current!.zoom).toBeGreaterThan(1);
    const docAfter = out.current!.screenToDocument(cursor.clientX, cursor.clientY);
    expect(docAfter.xMm).toBeCloseTo(docBefore.xMm, 6);
    expect(docAfter.yMm).toBeCloseTo(docBefore.yMm, 6);
  });

  it('pans with a middle-button drag', async () => {
    const out = await renderHookHarness();
    const before = { ...out.current!.pan };
    await act(async () => {
      viewportElement().dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, cancelable: true, button: 1, clientX: 200, clientY: 150,
      }));
    });
    await flush();
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 4, clientX: 190, clientY: 170 }));
    });
    await flush();
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
    await flush();
    expect(out.current!.pan.x).toBeCloseTo(before.x - 10, 6);
    expect(out.current!.pan.y).toBeCloseTo(before.y + 20, 6);
  });

  it('handles +/−/0 and Shift+1 / Shift+2', async () => {
    const selection: CanvasViewportBounds = { xMm: 10, yMm: 10, widthMm: 60, heightMm: 30 };
    const out = await renderHookHarness(selection);
    // 100% baseline first: the canvas itself opens fitted.
    await pressKey({ key: '0', code: 'Digit0' });
    const centered = { ...out.current!.pan };

    await pressKey({ key: '+', code: 'Equal' });
    expect(out.current!.zoom).toBeCloseTo(CANVAS_ZOOM_STEP, 6);
    await pressKey({ key: '-', code: 'Minus' });
    expect(out.current!.zoom).toBeCloseTo(1, 6);

    await pressKey({ key: '0', code: 'Digit0' });
    expect(out.current!.zoom).toBeCloseTo(1, 6);
    expect(out.current!.pan.x).toBeCloseTo(centered.x, 6);
    expect(out.current!.pan.y).toBeCloseTo(centered.y, 6);

    await pressKey({ key: '!', code: 'Digit1', shiftKey: true });
    expect(out.current!.zoom).toBeCloseTo(3.92, 6);

    await pressKey({ key: '@', code: 'Digit2', shiftKey: true });
    expect(out.current!.zoom).toBeCloseTo(6.533, 6);
  });

  it('publishes the zoom to the Studio status readout', async () => {
    expect(getZoomReadout()).toBe(100);
    const out = await renderHookHarness();
    await act(async () => { out.current!.setZoom(2); });
    await flush();
    expect(out.current!.zoom).toBeCloseTo(2, 6);
    expect(getZoomReadout()).toBe(200);

    await act(async () => { root?.unmount(); });
    root = undefined;
    expect(getZoomReadout()).toBe(100);
  });

  it('streams the live zoom into a subscribed status-bar readout', async () => {
    const out: { current: CanvasViewport | null } = { current: null };
    function ReadoutHost({ sink }: { sink: { current: CanvasViewport | null } }) {
      const viewportRef = useRef<HTMLDivElement | null>(null);
      const attachViewport = useCallback((node: HTMLDivElement | null) => {
        viewportRef.current = node;
        if (node) stubRect(node, VIEWPORT_RECT);
      }, []);
      const viewport = useCanvasViewport({
        baseScale: BASE_SCALE,
        widthMm: SHEET_WIDTH_MM,
        heightMm: SHEET_HEIGHT_MM,
        viewportRef,
      });
      sink.current = viewport;
      const percent = useStudioZoomReadout();
      return (
        <>
          <div data-testid="viewport" ref={attachViewport} />
          <span data-testid="readout">{percent}%</span>
        </>
      );
    }

    await act(async () => { root?.render(<ReadoutHost sink={out} />); });
    await flush();
    const readout = (): string => container?.querySelector<HTMLElement>('[data-testid="readout"]')?.textContent ?? '';
    // The canvas opens fitted, so the first reading is that fit; what matters is
    // that the status bar mirrors the viewport zoom exactly.
    expect(readout()).toBe(`${Math.round(out.current!.zoom * 100)}%`);
    await act(async () => { out.current!.setZoom(1.5); });
    await flush();
    expect(readout()).toBe('150%');
  });
});

// ── Editor harness: real canvas + interaction + viewport ────────────

interface EditorHarnessApi {
  viewport: CanvasViewport;
  interaction: ReturnType<typeof useCanvasInteraction>;
  editor: ReturnType<typeof usePaperProfileEditor>;
  sheet: HTMLDivElement | null;
  field: DynamicField | null;
  fieldId: string;
  draggingFieldId: string | null;
}

function EditorHarness({ out }: { out: { current: EditorHarnessApi | null } }) {
  const editor = usePaperProfileEditor();
  const interaction = useCanvasInteraction(editor);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const geometry = getDesignPaperGeometry(editor.form);
  const viewport = useCanvasViewport({
    baseScale: BASE_SCALE,
    widthMm: geometry.widthMm,
    heightMm: geometry.heightMm,
    viewportRef,
    reportReadout: false,
  });
  const attachViewport = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    if (node) stubRect(node, VIEWPORT_RECT);
  }, []);

  useEffect(() => {
    if (editor.ux.dynamicFields.length === 0) editor.addField();
  });

  const field = editor.ux.dynamicFields[0] ?? null;
  out.current = {
    viewport,
    interaction,
    editor,
    sheet: sheetRef.current,
    field,
    fieldId: field?.id ?? '',
    draggingFieldId: interaction.draggingFieldId,
  };

  return (
    <LocaleProvider>
      <div data-testid="viewport" ref={attachViewport}>
        <div className="pp-canvas-viewport__content"
          style={{ transform: `translate(${viewport.pan.x}px, ${viewport.pan.y}px) scale(${viewport.zoom})` }}>
          <PaperCanvas form={editor.form} ux={editor.ux} scale={BASE_SCALE} sheetRef={sheetRef}
            selectedFieldId={editor.state.selectedFieldId}
            selectedFieldIds={editor.selectedFieldIds}
            onFieldPointerDown={(event, id) => interaction.startDrag(event, id, sheetRef.current, BASE_SCALE * viewport.zoom)}
            onFieldResizePointerDown={(event, id) => interaction.startResize(event, id, BASE_SCALE * viewport.zoom)}
            onFieldSelect={(id) => editor.selectField(id)}
            onFieldNudge={editor.nudgeField} />
        </div>
      </div>
    </LocaleProvider>
  );
}

async function renderEditorHarness(): Promise<{ current: EditorHarnessApi | null }> {
  const out: { current: EditorHarnessApi | null } = { current: null };
  await act(async () => {
    root?.render(<EditorHarness out={out} />);
  });
  await flush();
  expect(out.current?.field).not.toBeNull();
  // jsdom performs no layout: give the sheet the rect the CSS transform would
  // produce, so startDrag's getBoundingClientRect() matches a real browser.
  const sheet = out.current!.sheet;
  if (!sheet) throw new Error('sheet not rendered');
  sheet.getBoundingClientRect = () => sheetRect(out.current!.viewport);
  return out;
}

function fakePointer(clientX: number, clientY: number): ReactPointerEvent<HTMLButtonElement> {
  return {
    clientX,
    clientY,
    button: 0,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    currentTarget: { focus: () => undefined },
    preventDefault: () => undefined,
  } as unknown as ReactPointerEvent<HTMLButtonElement>;
}

describe('canvas field dragging under the viewport', () => {
  it('commits the same millimetre at 25%, 100% and 400% zoom', async () => {
    const out = await renderEditorHarness();
    const results: number[] = [];

    for (const zoom of [CANVAS_ZOOM_MIN, 1, CANVAS_ZOOM_MAX]) {
      await act(async () => { out.current!.viewport.setZoom(zoom); });
      await flush();
      await act(async () => {
        out.current!.editor.updateField(out.current!.fieldId, { xMm: 5, yMm: 5 });
      });
      await flush();

      const api = out.current!;
      const geometry = getDesignPaperGeometry(api.editor.form);
      const point = mapPrintablePointToVisual(api.field!.xMm, api.field!.yMm, geometry);
      const effective = BASE_SCALE * api.viewport.zoom;
      const rect = api.sheet!.getBoundingClientRect();
      const startX = rect.left + (geometry.marginLeftMm + point.xMm + 3) * effective;
      const startY = rect.top + (geometry.marginTopMm + point.yMm + 3) * effective;

      await act(async () => {
        api.interaction.startDrag(fakePointer(startX, startY), api.fieldId, api.sheet, effective);
      });
      await flush();
      await act(async () => {
        document.dispatchEvent(new MouseEvent('pointermove', {
          bubbles: true,
          buttons: 1,
          clientX: startX + 10 * effective,
          clientY: startY,
        }));
      });
      await flush();
      await act(async () => {
        document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      });
      await flush();
      results.push(out.current!.field!.xMm);
    }

    expect(results).toHaveLength(3);
    for (const xMm of results) expect(xMm).toBeCloseTo(15, 6);
  });

  it('space+drag pans and never moves a field', async () => {
    const out = await renderEditorHarness();
    await flush();
    const api = out.current!;
    const button = container?.querySelector<HTMLButtonElement>(`[data-field-id="${api.fieldId}"]`);
    expect(button).not.toBeNull();
    const panBefore = { ...api.viewport.pan };

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    });
    await flush();
    expect(out.current!.viewport.spaceDown).toBe(true);

    // The pointerdown lands on the field button: the viewport claims it in the
    // capture phase, so the field's own drag handler never runs.
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 200,
      }));
    });
    await flush();
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 1, clientX: 340, clientY: 230 }));
    });
    await flush();
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
    await flush();

    expect(out.current!.viewport.pan.x).toBeCloseTo(panBefore.x + 40, 6);
    expect(out.current!.viewport.pan.y).toBeCloseTo(panBefore.y + 30, 6);
    expect(out.current!.draggingFieldId).toBeNull();
    expect(out.current!.field!.xMm).toBe(5);
    expect(out.current!.field!.yMm).toBe(5);
  });
});

// ── The real PreviewPanel wiring ────────────────────────────────────

const DEFAULT_OPTIONS: CanvasOptions = {
  verticalGrid: false,
  horizontalGrid: false,
  rulers: false,
  alignmentGuides: false,
  dimensions: true,
  gridSpacingMm: 10,
};

interface PreviewHostApi {
  editor: ReturnType<typeof usePaperProfileEditor>;
}

function PreviewHost({ out }: { out: { current: PreviewHostApi | null } }) {
  const { t } = useLocale();
  const editor = usePaperProfileEditor();
  const popups = usePaperProfilePopups(editor.state.editingProfileId);
  const interaction = useCanvasInteraction(editor);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [options, setOptions] = useState<CanvasOptions>(DEFAULT_OPTIONS);
  useEffect(() => {
    if (editor.ux.dynamicFields.length === 0) editor.addField();
  });
  out.current = { editor };
  return (
    <PreviewPanel editor={editor} popups={popups} interaction={interaction}
      options={options}
      setOptions={(patch) => setOptions((current) => ({ ...current, ...patch }))}
      sheetRef={sheetRef} t={t} />
  );
}

describe('PreviewPanel viewport wiring', () => {
  it('zooms from the header, then drags through that zoom to the expected millimetre', async () => {
    const out: { current: PreviewHostApi | null } = { current: null };
    await act(async () => {
      root?.render(<LocaleProvider><PreviewHost out={out} /></LocaleProvider>);
    });
    await flush();
    const api = out.current!;
    const field = api.editor.ux.dynamicFields[0];
    expect(field).toBeTruthy();

    const viewportElement = container?.querySelector<HTMLElement>('.pp-canvas-viewport');
    expect(viewportElement).not.toBeNull();
    stubRect(viewportElement!, VIEWPORT_RECT);

    const zoomIn = [...(container?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
      .find((button) => button.getAttribute('aria-label') === 'Zoom in');
    expect(zoomIn, 'header Zoom in button').toBeTruthy();
    await act(async () => { zoomIn!.click(); });
    await flush();
    await act(async () => { zoomIn!.click(); });
    await flush();
    // 1.25² = 1.5625 → the readout rounds to a whole percent.
    expect(container?.querySelector('.pp-canvas-zoom__value')?.textContent).toBe('156%');

    const content = container?.querySelector<HTMLElement>('.pp-canvas-viewport__content');
    expect(content).not.toBeNull();
    const readTransform = () => {
      const match = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(content!.style.transform);
      return {
        panX: Number(match?.[1] ?? 0),
        panY: Number(match?.[2] ?? 0),
        zoom: Number(match?.[3] ?? 1),
      };
    };
    const zoom = readTransform().zoom;
    expect(zoom).toBeCloseTo(1.563, 6);

    const geometry = getDesignPaperGeometry(api.editor.form);
    const baseScale = Math.min(560 / geometry.widthMm, 560 / geometry.heightMm, CSS_PX_PER_MM);
    const sheet = content!.firstElementChild as HTMLElement;
    expect(sheet).toBeTruthy();
    // The browser reports the transformed box; emulate it from the rendered
    // transform so the drag measures the same rect the CSS would produce.
    sheet.getBoundingClientRect = () => {
      const live = readTransform();
      const left = VIEWPORT_RECT.left + live.panX;
      const top = VIEWPORT_RECT.top + live.panY;
      const width = geometry.widthMm * baseScale * live.zoom;
      const height = geometry.heightMm * baseScale * live.zoom;
      return {
        left, top, width, height,
        right: left + width, bottom: top + height,
        x: left, y: top,
        toJSON: () => ({}),
      } as DOMRect;
    };

    const effective = baseScale * zoom;
    const point = mapPrintablePointToVisual(field!.xMm, field!.yMm, geometry);
    const rect = sheet.getBoundingClientRect();
    const startX = rect.left + (geometry.marginLeftMm + point.xMm + 3) * effective;
    const startY = rect.top + (geometry.marginTopMm + point.yMm + 3) * effective;
    const button = container?.querySelector<HTMLButtonElement>(`[data-field-id="${field!.id}"]`);
    expect(button).not.toBeNull();

    await act(async () => {
      button!.dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, cancelable: true, button: 0, clientX: startX, clientY: startY,
      }));
    });
    await flush();
    await act(async () => {
      document.dispatchEvent(new MouseEvent('pointermove', {
        bubbles: true,
        buttons: 1,
        clientX: startX + 10 * effective,
        clientY: startY,
      }));
    });
    await flush();
    await act(async () => {
      document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
    await flush();

    // 5 mm start + a 10 mm document-space drag, whatever the viewport multiplier.
    expect(out.current!.editor.ux.dynamicFields[0]!.xMm).toBeCloseTo(15, 6);
  });
});

// ── The memoised field button ───────────────────────────────────────

function canvasFields(): DynamicField[] {
  return Array.from({ length: 250 }, (_, index) => ({
    id: `f${index}`,
    key: `k${index}`,
    label: `Label ${index}`,
    defaultValue: 'value',
    type: 'text',
    xMm: 2 + (index % 20) * 4.5,
    yMm: 2 + Math.floor(index / 20) * 2.5,
    fontSize: 10,
    bold: false,
    color: '#111111',
    align: 'left',
  } as DynamicField));
}

function CanvasHost({ fields, form }: { fields: DynamicField[]; form: PaperForm }) {
  return (
    <LocaleProvider>
      <PaperCanvas form={form} ux={{ ...DEFAULT_UX, dynamicFields: fields }} scale={BASE_SCALE}
        selectedFieldId={null} onFieldSelect={() => undefined} onFieldNudge={() => undefined} />
    </LocaleProvider>
  );
}

describe('memoised canvas fields', () => {
  it('re-renders only the field whose props changed', async () => {
    const form: PaperForm = { ...DEFAULT_FORM };
    const first = canvasFields();
    __resetCanvasFieldRenderCounts();
    await act(async () => { root?.render(<CanvasHost fields={first} form={form} />); });
    await flush();

    const initial = __getCanvasFieldRenderCounts();
    expect(initial.size).toBe(250);
    expect([...initial.values()].reduce((sum, count) => sum + count, 0)).toBe(250);

    const changed = [...first];
    changed[123] = { ...first[123]!, xMm: 42 };
    await act(async () => { root?.render(<CanvasHost fields={changed} form={form} />); });
    await flush();

    const after = __getCanvasFieldRenderCounts();
    expect(after.get('f123')).toBe(2);
    for (const [id, count] of after) {
      if (id === 'f123') continue;
      expect(count, `field ${id} re-rendered with the moved field`).toBe(1);
    }
    expect([...after.values()].reduce((sum, count) => sum + count, 0)).toBe(251);
  });

  it('keeps the printed box contract on the extracted button', async () => {
    const fields = canvasFields();
    await act(async () => { root?.render(<CanvasHost fields={fields} form={{ ...DEFAULT_FORM }} />); });
    await flush();
    const button = container?.querySelector<HTMLButtonElement>('[data-field-id="f0"]');
    expect(button).not.toBeNull();
    expect(button!.className).toBe('pp-canvas-field');
    expect(button!.getAttribute('aria-pressed')).toBe('false');
    expect(button!.getAttribute('aria-keyshortcuts')).toBe('ArrowLeft ArrowRight ArrowUp ArrowDown');
    expect(button!.style.padding).toBe('0px');
    expect(button!.style.maxWidth).toBe('none');
    // No resize grip without a single selected field.
    expect(button!.querySelector('.pp-resize-handle')).toBeNull();
  });
});

// ── Ruler decimation ────────────────────────────────────────────────

describe('ruler tick decimation', () => {
  it('keeps labels at least 36px apart and tick marks at least 4px apart at 25% and 400%', () => {
    for (const effectiveScale of [1.89 * CANVAS_ZOOM_MIN, 1.89, 1.89 * CANVAS_ZOOM_MAX]) {
      const plan = canvasRulerTickPlan(effectiveScale);
      expect(plan.majorMm * effectiveScale).toBeGreaterThanOrEqual(36);
      if (plan.minorMm !== null) {
        expect(plan.minorMm * effectiveScale).toBeGreaterThanOrEqual(4);
        expect(plan.minorMm).toBeLessThan(plan.majorMm);
      }
    }
  });

  it('draws a finer labelled ladder as the canvas grows', () => {
    const quarter = canvasRulerTickPlan(1.89 * CANVAS_ZOOM_MIN).majorMm;
    const actual = canvasRulerTickPlan(1.89).majorMm;
    const four = canvasRulerTickPlan(1.89 * CANVAS_ZOOM_MAX).majorMm;
    expect(quarter).toBeGreaterThan(actual);
    expect(actual).toBeGreaterThan(four);
  });
});

// ── The stylesheet contract ──────────────────────────────────────────
describe('canvas.css contract', () => {
  const css = [
    'src/features/paper-profiles/components/canvas.css',
    'apps/web/src/features/paper-profiles/components/canvas.css',
  ]
    .map((path) => {
      try {
        return readFileSync(resolve(process.cwd(), path), 'utf8');
      } catch {
        return '';
      }
    })
    .find((source) => source.length > 0) ?? '';

  function block(selector: string): string {
    // Rules start at the beginning of a line; the file's header comment also
    // mentions a rule, so anchor the search instead of matching the comment.
    const at = css.indexOf(`\n${selector}`);
    expect(at, `${selector} missing from canvas.css`).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  }

  it('transforms only the viewport content, from the top-left origin', () => {
    expect(block('.pp-canvas-viewport__content {')).toContain('transform-origin: 0 0');
    expect(block('.pp-canvas-viewport__content {')).toContain('position: absolute');
  });

  it('clips the viewport instead of sizing it from the sheet', () => {
    expect(block('.pp-canvas-viewport {')).toContain('overflow: hidden');
    expect(block('.pp-canvas-zoom {')).toContain('display: inline-flex');
  });
});
