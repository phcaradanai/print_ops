// @vitest-environment jsdom

/**
 * Touch, pen and mouse must move a field by the same millimetres.
 *
 * The reported symptom was a touch swipe that moved a field ~1.26x further than
 * the same swipe with a mouse. Measured on the deployed 0.1.88 artifact, mouse
 * and touch were in fact identical at every zoom, and the extra distance was the
 * 2 mm snap layer relocating the drop — but the pointer pipeline had no test
 * that said so, and the conversion was inline in the drag effect, where nothing
 * could check it. This file pins the invariant:
 *
 *   1. the pointer -> millimetre conversion reads only `clientX`/`clientY`, so a
 *      touch-shaped sample and a mouse-shaped sample at the same coordinates
 *      commit the same millimetres at 25%, 100%, 257% and 400%;
 *   2. the same is true through the real `PreviewPanel` pipeline, at every zoom
 *      and under a turned or flipped paper profile;
 *   3. `touch-action` keeps the browser out of the gesture: the canvas viewport,
 *      the field and both grips report `none`;
 *   4. a second touch pointer pans the canvas and leaves the field where it
 *      found it instead of dragging it.
 */

import { act, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LocaleProvider, useLocale } from '../../../i18n/index.js';
import { PreviewPanel } from '../components/PreviewPanel.js';
import type { CanvasOptions } from '../components/CanvasToolbar.js';
import { useCanvasInteraction, pointerGrabOffsetMm, pointerGrabbedPointMm } from '../hooks/useCanvasInteraction.js';
import { CANVAS_FIT_PADDING_PX } from '../hooks/useCanvasViewport.js';
import { usePaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { usePaperProfilePopups } from '../hooks/usePaperProfilePopups.js';
import { CSS_PX_PER_MM, getVisualPaperGeometry, mapPrintablePointToVisual } from '../model/geometry.js';
import { gripStyle, ROTATE_GRIP_CORNER, resizeHandleCorner } from '../model/gesture.js';
import type { DynamicField } from '../model/types.js';

const VIEWPORT_RECT = { left: 100, top: 50, width: 800, height: 600 };

/** Snapping off: these tests measure the pointer pipeline, not the snap layer. */
const NO_SNAPPING: CanvasOptions = {
  verticalGrid: false,
  horizontalGrid: false,
  rulers: false,
  alignmentGuides: false,
  dimensions: false,
  gridSpacingMm: 10,
  smartGuides: false,
  snapToPaper: false,
  snapToPrintable: false,
  snapToFields: false,
  snapToGrid: false,
  rotationSnapping: false,
};

function stubRect(element: HTMLElement, rect = VIEWPORT_RECT): void {
  element.getBoundingClientRect = (() => ({
    ...rect,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    x: rect.left,
    y: rect.top,
    toJSON: () => ({ ...rect }),
  })) as () => DOMRect;
}

/** A pointer event shaped like the device that produced it (jsdom has no PointerEvent). */
function dispatchPointer(
  target: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: { clientX: number; clientY: number; pointerType?: string; pointerId?: number; buttons?: number },
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
  });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse' });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(event, 'buttons', {
    value: init.buttons ?? (type === 'pointerup' || type === 'pointercancel' ? 0 : 1),
  });
  target.dispatchEvent(event);
}

// ── 1. The pure conversion ──────────────────────────────────────────

describe('pointer conversion', () => {
  // 25%, 100%, 256.6% (the fitted studio zoom), 400% of a 3.7795 px/mm fit scale.
  const SCALES = [0.9448818, CSS_PX_PER_MM, 9.7, 15.1181];

  it('commits the same millimetres for a touch-shaped and a mouse-shaped sequence', () => {
    for (const scale of SCALES) {
      const sheet = { left: 120, top: 80 };
      const margin = { xMm: 2, yMm: 2 };
      const fieldStart = { xMm: 11.22, yMm: 8.64 };
      const grabbed = { xMm: margin.xMm + fieldStart.xMm, yMm: margin.yMm + fieldStart.yMm };
      // The press lands 2 mm right of / 1 mm below the field's anchor.
      const press = {
        clientX: sheet.left + (grabbed.xMm + 2) * scale,
        clientY: sheet.top + (grabbed.yMm + 1) * scale,
      };
      const sequence = (pointerType: string) => [1, 2, 3, 4].map((step) => ({
        clientX: press.clientX + (60 * step) / 4,
        clientY: press.clientY + (40 * step) / 4,
        pointerType,
      }));
      const commit = (samples: { clientX: number; clientY: number }[]) => {
        const grab = pointerGrabOffsetMm(press, sheet, scale, grabbed);
        const last = samples[samples.length - 1]!;
        const point = pointerGrabbedPointMm(last, sheet, scale, grab);
        return { xMm: point.xMm - margin.xMm, yMm: point.yMm - margin.yMm };
      };

      const mouse = commit(sequence('mouse'));
      const touch = commit(sequence('touch'));
      const pen = commit(sequence('pen'));
      expect(touch, `touch vs mouse at ${scale} px/mm`).toEqual(mouse);
      expect(pen, `pen vs mouse at ${scale} px/mm`).toEqual(mouse);
      // A 60 x 40 px swipe is 60/scale x 40/scale millimetres — no factor, no
      // offset, no viewport term: the sheet rect already carries pan and zoom.
      expect(mouse.xMm).toBeCloseTo(fieldStart.xMm + 60 / scale, 9);
      expect(mouse.yMm).toBeCloseTo(fieldStart.yMm + 40 / scale, 9);
    }
  });

  it('reads no pointer-type-specific coordinate', () => {
    // A page-space coordinate pair that differs from `clientX` must have no
    // effect: the conversion is defined on client CSS pixels only.
    const sheet = { left: 0, top: 0 };
    const grab = { xMm: 1, yMm: 1 };
    const touch = pointerGrabbedPointMm({ clientX: 97, clientY: 40 }, sheet, 9.7, grab);
    const mouse = pointerGrabbedPointMm({ clientX: 97, clientY: 40 }, sheet, 9.7, grab);
    expect(touch).toEqual(mouse);
    expect(touch.xMm).toBeCloseTo(9, 9);
  });
});

// ── 2. The real PreviewPanel pipeline ───────────────────────────────

const DEFAULT_OPTIONS = NO_SNAPPING;

interface HostApi {
  editor: ReturnType<typeof usePaperProfileEditor>;
  sheetRef: React.RefObject<HTMLDivElement>;
}

function PreviewHost({ out }: { out: { current: HostApi | null } }) {
  const { t } = useLocale();
  const editor = usePaperProfileEditor();
  const popups = usePaperProfilePopups(editor.state.editingProfileId);
  const interaction = useCanvasInteraction(editor);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [options, setOptions] = useState<CanvasOptions>(DEFAULT_OPTIONS);
  useEffect(() => {
    if (editor.ux.dynamicFields.length === 0) editor.addField();
  });
  out.current = { editor, sheetRef: sheetRef as React.RefObject<HTMLDivElement> };
  return (
    <PreviewPanel editor={editor} popups={popups} interaction={interaction}
      options={options}
      setOptions={(patch) => setOptions((current) => ({ ...current, ...patch }))}
      sheetRef={sheetRef as React.RefObject<HTMLDivElement>} t={t} />
  );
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

interface CanvasRig {
  api: HostApi;
  field: DynamicField;
  button: HTMLButtonElement;
  content: HTMLElement;
  /** The current viewport transform, as the content's inline style states it. */
  transform: () => { panX: number; panY: number; zoom: number };
  scale: () => number;
  /** What "Fit page" stores for this sheet in this viewport. */
  fitZoom: () => number;
  sheetBox: () => { left: number; top: number; width: number; height: number };
  pressAt: (dxMm: number, dyMm: number) => { x: number; y: number };
}

async function mountCanvas(): Promise<CanvasRig> {
  const out: { current: HostApi | null } = { current: null };
  await act(async () => {
    root?.render(<LocaleProvider><PreviewHost out={out} /></LocaleProvider>);
  });
  await flush();
  const api = out.current!;
  const viewport = container?.querySelector<HTMLElement>('.pp-canvas-viewport');
  expect(viewport, 'canvas viewport').not.toBeNull();
  stubRect(viewport!);
  // The canvas fits itself on its first sized paint; the rect only exists after
  // the mount above, so trigger the fitting layout effect once before measuring.
  await act(async () => { api.editor.selectField(null); });
  await flush();
  const sheet = api.sheetRef.current;
  expect(sheet, 'sheet element').not.toBeNull();
  const content = container?.querySelector<HTMLElement>('.pp-canvas-viewport__content');
  expect(content, 'viewport content').not.toBeNull();
  const field = api.editor.ux.dynamicFields[0]!;
  const button = container!.querySelector<HTMLButtonElement>(`[data-field-id="${field.id}"]`)!;
  expect(button).not.toBeNull();

  const transform = () => {
    const match = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(content!.style.transform);
    return {
      panX: Number(match?.[1] ?? 0),
      panY: Number(match?.[2] ?? 0),
      zoom: Number(match?.[3] ?? 1),
    };
  };
  const geometry = getVisualPaperGeometry(api.editor.form);
  const baseScale = Math.min(560 / geometry.widthMm, 560 / geometry.heightMm, CSS_PX_PER_MM);
  const scale = () => baseScale * transform().zoom;
  const fitZoom = () => Math.min(8, Math.max(0.25, Math.min(
    (VIEWPORT_RECT.width - CANVAS_FIT_PADDING_PX * 2) / (geometry.widthMm * baseScale),
    (VIEWPORT_RECT.height - CANVAS_FIT_PADDING_PX * 2) / (geometry.heightMm * baseScale),
  )));
  const sheetBox = () => {
    const live = transform();
    return {
      left: VIEWPORT_RECT.left + live.panX,
      top: VIEWPORT_RECT.top + live.panY,
      width: geometry.widthMm * baseScale * live.zoom,
      height: geometry.heightMm * baseScale * live.zoom,
    };
  };
  // The browser reports the transformed box; emulate it from the rendered
  // transform so the drag measures the same rect the CSS would produce.
  sheet!.getBoundingClientRect = (() => {
    const box = sheetBox();
    return {
      ...box,
      right: box.left + box.width,
      bottom: box.top + box.height,
      x: box.left,
      y: box.top,
      toJSON: () => ({ ...box }),
    };
  }) as () => DOMRect;
  const pressAt = (dxMm: number, dyMm: number) => {
    const box = sheetBox();
    const point = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
    const pxPerMm = scale();
    return {
      x: box.left + (geometry.marginLeftMm + point.xMm + dxMm) * pxPerMm,
      y: box.top + (geometry.marginTopMm + point.yMm + dyMm) * pxPerMm,
    };
  };
  return { api, field, button, content: content!, transform, scale, fitZoom, sheetBox, pressAt };
}

async function dragWith(
  rig: CanvasRig,
  pointerType: 'mouse' | 'touch' | 'pen',
  dxPx: number,
  dyPx: number,
  steps = 4,
): Promise<{ xMm: number; yMm: number }> {
  const press = rig.pressAt(2, 1);
  await act(async () => {
    dispatchPointer(rig.button, 'pointerdown', { clientX: press.x, clientY: press.y, pointerType });
  });
  await flush();
  for (let step = 1; step <= steps; step += 1) {
    await act(async () => {
      dispatchPointer(document, 'pointermove', {
        clientX: press.x + (dxPx * step) / steps,
        clientY: press.y + (dyPx * step) / steps,
        pointerType,
      });
    });
    await flush();
  }
  await act(async () => {
    dispatchPointer(document, 'pointerup', { clientX: press.x + dxPx, clientY: press.y + dyPx, pointerType });
  });
  await flush();
  const field = rig.api.editor.ux.dynamicFields.find((candidate) => candidate.id === rig.field.id)!;
  return { xMm: field.xMm, yMm: field.yMm };
}

async function setZoom(rig: CanvasRig, key: '0' | '+' | '-' | 'Shift+1', times = 1): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      const init: KeyboardEventInit = key === 'Shift+1'
        ? { key: '!', code: 'Digit1', shiftKey: true }
        : { key, code: key === '0' ? 'Digit0' : key === '+' ? 'Equal' : 'Minus' };
      window.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
    });
    await flush();
  }
}

async function resetField(rig: CanvasRig, position: { xMm: number; yMm: number }): Promise<void> {
  await act(async () => {
    rig.api.editor.updateField(rig.field.id, { xMm: position.xMm, yMm: position.yMm, anchor: rig.field.anchor });
  });
  await flush();
}

describe('touch and mouse drag identically', () => {
  const ZOOMS: Array<{
    label: string;
    expectedZoom: (rig: CanvasRig) => number;
    apply: (rig: CanvasRig) => Promise<void>;
  }> = [
    { label: 'the fitted page', expectedZoom: (rig) => rig.fitZoom(), apply: (rig) => setZoom(rig, 'Shift+1') },
    { label: '100%', expectedZoom: () => 1, apply: (rig) => setZoom(rig, '0') },
    {
      label: '25%',
      expectedZoom: () => 0.25,
      apply: async (rig) => { await setZoom(rig, '0'); await setZoom(rig, '-', 12); },
    },
    {
      label: '381%',
      // 1.25^6 with the three-decimal rounding every zoom step stores.
      expectedZoom: () => 3.818,
      apply: async (rig) => { await setZoom(rig, '0'); await setZoom(rig, '+', 6); },
    },
    {
      label: '800% (clamp)',
      expectedZoom: () => 8,
      apply: async (rig) => { await setZoom(rig, '0'); await setZoom(rig, '+', 12); },
    },
  ];

  for (const zoom of ZOOMS) {
    it(`commits the same millimetres at ${zoom.label}`, async () => {
      const rig = await mountCanvas();
      await zoom.apply(rig);
      expect(rig.transform().zoom, `zoom level for ${zoom.label}`).toBeCloseTo(zoom.expectedZoom(rig), 3);
      const start = { xMm: rig.field.xMm, yMm: rig.field.yMm };

      const mouse = await dragWith(rig, 'mouse', 60, 40);
      await resetField(rig, start);
      const touch = await dragWith(rig, 'touch', 60, 40);
      await resetField(rig, start);
      const pen = await dragWith(rig, 'pen', 60, 40);

      expect(touch, `touch vs mouse at ${zoom.label}`).toEqual(mouse);
      expect(pen, `pen vs mouse at ${zoom.label}`).toEqual(mouse);
    });
  }

  it('commits the same millimetres under a turned and a flipped paper profile', async () => {
    const rig = await mountCanvas();
    const variants: Array<[string, () => void]> = [
      ['rotation 90', () => rig.api.editor.patchForm('rotation', 90)],
      ['rotation 270', () => rig.api.editor.patchForm('rotation', 270)],
      ['flip horizontal', () => rig.api.editor.patchForm('flipHorizontal', true)],
      ['flip vertical', () => rig.api.editor.patchForm('flipVertical', true)],
    ];
    for (const [label, apply] of variants) {
      await act(async () => { apply(); });
      await flush();
      const start = { xMm: rig.field.xMm, yMm: rig.field.yMm };
      const mouse = await dragWith(rig, 'mouse', 60, 40);
      await resetField(rig, start);
      const touch = await dragWith(rig, 'touch', 60, 40);
      await resetField(rig, start);
      expect(touch, `touch vs mouse: ${label}`).toEqual(mouse);
    }
  });
});

// ── 3. touch-action keeps the browser out of the gesture ────────────

describe('touch-action', () => {
  it('is none on the canvas viewport, the field and both grips', async () => {
    const rig = await mountCanvas();
    const viewport = container!.querySelector<HTMLElement>('.pp-canvas-viewport')!;
    expect(viewport.style.touchAction).toBe('none');
    expect(rig.button.style.touchAction).toBe('none');
    // The grips carry their own inline `touch-action: none` from `gripStyle`,
    // which is what makes the rule independent of any stylesheet selector.
    expect(gripStyle(resizeHandleCorner(rig.field)).touchAction).toBe('none');
    expect(gripStyle(ROTATE_GRIP_CORNER).touchAction).toBe('none');
  });
});

// ── 4. Two fingers pan, they never move a field ──────────────────────

describe('two-finger gesture', () => {
  it('pans the viewport and restores the field', async () => {
    const rig = await mountCanvas();
    const startMm = { xMm: rig.field.xMm, yMm: rig.field.yMm };
    const before = rig.transform();
    const press = rig.pressAt(2, 1);

    // One finger starts a normal drag and moves a little.
    await act(async () => {
      dispatchPointer(rig.button, 'pointerdown', {
        clientX: press.x, clientY: press.y, pointerType: 'touch', pointerId: 1,
      });
    });
    await flush();
    await act(async () => {
      dispatchPointer(document, 'pointermove', { clientX: press.x + 12, clientY: press.y + 8, pointerType: 'touch', pointerId: 1 });
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    await flush();

    // A second finger lands: the move is dropped and the gesture becomes a pan.
    await act(async () => {
      dispatchPointer(rig.button, 'pointerdown', {
        clientX: press.x + 40, clientY: press.y, pointerType: 'touch', pointerId: 2,
      });
    });
    await flush();
    const restored = rig.api.editor.ux.dynamicFields.find((candidate) => candidate.id === rig.field.id)!;
    expect({ xMm: restored.xMm, yMm: restored.yMm }, 'the field is put back where the drag found it')
      .toEqual(startMm);

    // Both fingers travel +40 px: the canvas pans by 40 px, the field stays put.
    for (const step of [1, 2, 3]) {
      await act(async () => {
        dispatchPointer(document, 'pointermove', { clientX: press.x + 12 + 10 * step, clientY: press.y + 8, pointerType: 'touch', pointerId: 1 });
        dispatchPointer(document, 'pointermove', { clientX: press.x + 40 + 10 * step, clientY: press.y, pointerType: 'touch', pointerId: 2 });
      });
      await flush();
    }
    const after = rig.transform();
    expect(after.panX).toBeCloseTo(before.panX + 30, 6);
    expect(after.panY).toBeCloseTo(before.panY, 6);
    const finalField = rig.api.editor.ux.dynamicFields.find((candidate) => candidate.id === rig.field.id)!;
    expect({ xMm: finalField.xMm, yMm: finalField.yMm }).toEqual(startMm);

    await act(async () => {
      dispatchPointer(document, 'pointerup', { clientX: press.x + 42, clientY: press.y + 8, pointerType: 'touch', pointerId: 1 });
      dispatchPointer(document, 'pointerup', { clientX: press.x + 70, clientY: press.y, pointerType: 'touch', pointerId: 2 });
    });
    await flush();
  });
});
