// @vitest-environment jsdom

/**
 * Dragging the rotation grip.
 *
 * The grip is an editor control, not local widget state: it previews the quarter
 * turn for the length of the drag, writes one ordinary `UPDATE_FIELD` patch on
 * release (so it is one undo step, like a move), and Escape drops the preview
 * without touching the document or the undo stack.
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
import { DEFAULT_UX } from '../model/defaults.js';
import { getDesignPaperGeometry, mapPrintablePointToVisual } from '../model/geometry.js';
import { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { usePaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { PaperCanvas } from '../components/PaperCanvas.js';

const SCALE = 2;
const SHEET = { left: 40, top: 30, width: 100 * SCALE, height: 50 * SCALE };

interface HarnessApi {
  interaction: ReturnType<typeof useCanvasInteraction>;
  editor: ReturnType<typeof usePaperProfileEditor>;
  sheet: HTMLDivElement | null;
  fieldId: string;
}

function Harness({ out }: { out: { current: HarnessApi | null } }) {
  const editor = usePaperProfileEditor();
  const interaction = useCanvasInteraction(editor);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (editor.ux.dynamicFields.length === 0) editor.addField();
  });
  const field = editor.ux.dynamicFields[0] ?? null;
  out.current = { interaction, editor, sheet: sheetRef.current, fieldId: field?.id ?? '' };
  return (
    <LocaleProvider>
      <PaperCanvas
        form={editor.form}
        ux={{ ...DEFAULT_UX, dynamicFields: editor.ux.dynamicFields }}
        scale={SCALE}
        sheetRef={sheetRef}
        selectedFieldId={editor.state.selectedFieldId}
        selectedFieldIds={editor.selectedFieldIds}
        onFieldSelect={(id) => editor.selectField(id)}
        onFieldRotatePointerDown={(event, id) => interaction.startRotate(event, id, sheetRef.current, SCALE)}
        rotationPreview={interaction.rotationPreview}
      />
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

/** The drag coalesces pointer events into one animation frame; let it land. */
async function nextFrame(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
}

function pointer(clientX: number, clientY: number): ReactPointerEvent<HTMLElement> {
  return {
    clientX,
    clientY,
    button: 0,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    currentTarget: { focus: () => undefined },
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
  } as unknown as ReactPointerEvent<HTMLElement>;
}

async function renderHarness(): Promise<{ current: HarnessApi | null }> {
  const out: { current: HarnessApi | null } = { current: null };
  await act(async () => { root?.render(<Harness out={out} />); });
  await flush();
  const sheet = out.current!.sheet;
  if (!sheet) throw new Error('sheet not rendered');
  sheet.getBoundingClientRect = () => ({
    left: SHEET.left,
    top: SHEET.top,
    width: SHEET.width,
    height: SHEET.height,
    right: SHEET.left + SHEET.width,
    bottom: SHEET.top + SHEET.height,
    x: SHEET.left,
    y: SHEET.top,
    toJSON: () => ({}),
  }) as DOMRect;
  await act(async () => { out.current!.editor.updateField(out.current!.fieldId, { xMm: 20, yMm: 10 }); });
  await flush();
  return out;
}

/** The anchor of the harness's field, in client pixels. */
function anchor(out: { current: HarnessApi | null }): { x: number; y: number } {
  const field = out.current!.editor.ux.dynamicFields[0]!;
  const geometry = getDesignPaperGeometry(out.current!.editor.form);
  const point = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
  return {
    x: SHEET.left + (geometry.marginLeftMm + point.xMm) * SCALE,
    y: SHEET.top + (geometry.marginTopMm + point.yMm) * SCALE,
  };
}

/** The transform the canvas currently draws for the field's printed layer. */
function printedTransform(): string | undefined {
  const layer = container?.querySelector<HTMLElement>('.pp-canvas-field__content');
  return layer?.style.transform || undefined;
}

async function dragTo(point: { clientX: number; clientY: number }): Promise<void> {
  // `buttons: 1` is the live pointer's button state; a move with no button down
  // now ends the gesture (C3), which is the behaviour under test elsewhere.
  await act(async () => { document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 1, ...point })); });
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

describe('dragging the rotation grip', () => {
  it('previews the turn without touching the document, then commits one undo step', async () => {
    const out = await renderHarness();
    const pivot = anchor(out);
    const historyBefore = out.current!.editor.state.past.length;
    expect(printedTransform()).toBeUndefined();

    // Grip straight below the anchor (bearing +90°), dragged round to the left
    // (bearing 180°): a 90° sweep clockwise.
    await act(async () => {
      out.current!.interaction.startRotate(pointer(pivot.x, pivot.y + 40), out.current!.fieldId, out.current!.sheet, SCALE);
    });
    await flush();
    await dragTo({ clientX: pivot.x - 40, clientY: pivot.y });

    // Live preview: the canvas draws the quarter turn, the field is untouched.
    expect(printedTransform()).toBe('rotate(90deg)');
    expect(out.current!.editor.ux.dynamicFields[0]!.rotation).toBeUndefined();

    await release();

    expect(out.current!.editor.ux.dynamicFields[0]!.rotation).toBe(90);
    expect(printedTransform()).toBe('rotate(90deg)');
    // One rotation drag is one undo step.
    expect(out.current!.editor.state.past).toHaveLength(historyBefore + 1);
    await act(async () => { out.current!.editor.undo(); });
    await flush();
    expect(out.current!.editor.ux.dynamicFields[0]!.rotation).toBeUndefined();
  });

  it('drops the preview on Escape, leaving the document and its history alone', async () => {
    const out = await renderHarness();
    const pivot = anchor(out);
    const historyBefore = out.current!.editor.state.past.length;

    await act(async () => {
      out.current!.interaction.startRotate(pointer(pivot.x, pivot.y + 40), out.current!.fieldId, out.current!.sheet, SCALE);
    });
    await flush();
    await dragTo({ clientX: pivot.x + 40, clientY: pivot.y });
    expect(printedTransform()).toBe('rotate(270deg)');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();

    expect(printedTransform()).toBeUndefined();
    expect(out.current!.editor.ux.dynamicFields[0]!.rotation).toBeUndefined();
    expect(out.current!.editor.state.past).toHaveLength(historyBefore);

    // The drag is over: a stray pointerup must not commit anything either.
    await release();
    expect(out.current!.editor.ux.dynamicFields[0]!.rotation).toBeUndefined();
  });

  it('does not write a patch when the drag ends on the angle it started from', async () => {
    const out = await renderHarness();
    const pivot = anchor(out);
    const historyBefore = out.current!.editor.state.past.length;

    await act(async () => {
      out.current!.interaction.startRotate(pointer(pivot.x, pivot.y + 40), out.current!.fieldId, out.current!.sheet, SCALE);
    });
    await flush();
    await dragTo({ clientX: pivot.x + 3, clientY: pivot.y + 40 });
    await release();

    expect(out.current!.editor.ux.dynamicFields[0]!.rotation).toBeUndefined();
    expect(out.current!.editor.state.past).toHaveLength(historyBefore);
  });
});
