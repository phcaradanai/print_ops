import { describe, expect, it, vi } from 'vitest';
import {
  pointerGrabOffsetMm,
  pointerGrabbedPointMm,
  registerPointerDragListeners,
  sheetPointToClient,
  SNAP_THRESHOLD_MM,
} from '../hooks/useCanvasInteraction.js';
import { documentMmToScreen, screenToDocumentMm } from '../hooks/useCanvasViewport.js';

class ListenerTarget {
  listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) {
      if (typeof listener === 'function') listener({ type } as Event);
      else listener.handleEvent({ type } as Event);
    }
  }
}

describe('canvas interaction lifecycle', () => {
  it('ends a drag on pointer cancel', () => {
    const target = new ListenerTarget();
    const end = vi.fn();
    registerPointerDragListeners(target as unknown as Document, vi.fn(), end);
    target.emit('pointercancel');
    expect(end).toHaveBeenCalledOnce();
  });

  it('removes move, up, and cancel listeners during cleanup', () => {
    const target = new ListenerTarget();
    const move = vi.fn();
    const end = vi.fn();
    const cleanup = registerPointerDragListeners(target as unknown as Document, move, end);
    cleanup();
    target.emit('pointermove');
    target.emit('pointerup');
    target.emit('pointercancel');
    expect(move).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
  });

  it('keeps the established two millimetre snap threshold', () => {
    expect(SNAP_THRESHOLD_MM).toBe(2);
  });
});

describe('pointer to document conversion in a display-rotated view', () => {
  const sheet = { left: 300, top: 200 };
  const scale = 2;
  const docWidthMm = 75;
  const docHeightMm = 100;

  it('round-trips a grabbed field point through every quarter turn', () => {
    for (const viewRotation of [0, 90, 180, 270] as const) {
      const grabbedMm = { xMm: 20, yMm: 10 };
      const client = sheetPointToClient(
        sheet,
        scale,
        grabbedMm.xMm,
        grabbedMm.yMm,
        viewRotation,
        docWidthMm,
        docHeightMm,
      );
      const offset = pointerGrabOffsetMm(
        client,
        sheet,
        scale,
        grabbedMm,
        viewRotation,
        docWidthMm,
        docHeightMm,
      );
      expect(offset.xMm).toBeCloseTo(0, 9);
      expect(offset.yMm).toBeCloseTo(0, 9);
    }
  });

  it('maps a screen-right drag at a 90° view turn to document-up movement', () => {
    const grabbedMm = { xMm: 20, yMm: 10 };
    const start = sheetPointToClient(sheet, scale, grabbedMm.xMm, grabbedMm.yMm, 90, docWidthMm, docHeightMm);
    const offset = pointerGrabOffsetMm(start, sheet, scale, grabbedMm, 90, docWidthMm, docHeightMm);
    // 4 screen px at scale 2 = 2 mm along screen +x; under a 90° view turn that
    // is 2 mm toward the top of the stored document (smaller y).
    const moved = pointerGrabbedPointMm(
      { clientX: start.clientX + 4, clientY: start.clientY },
      sheet,
      scale,
      offset,
      90,
      docWidthMm,
      docHeightMm,
    );
    expect(moved.xMm).toBeCloseTo(20, 9);
    expect(moved.yMm).toBeCloseTo(8, 9);
  });
});

describe('pointer to document conversion under the viewport transform', () => {
  const viewport = { left: 100, top: 50, width: 800, height: 600 };
  const pan = { x: 30, y: -12 };
  const sheetOffsetPx = 24;
  const baseScale = 2;

  it('round-trips a sheet millimetre through the CSS-transformed screen box at 25%, 100% and 400%', () => {
    for (const zoom of [0.25, 1, 4]) {
      const screen = documentMmToScreen(37.5, 12.25, viewport, pan, zoom, baseScale, sheetOffsetPx);
      const back = screenToDocumentMm(screen.clientX, screen.clientY, viewport, pan, zoom, baseScale, sheetOffsetPx);
      expect(back.xMm).toBeCloseTo(37.5, 9);
      expect(back.yMm).toBeCloseTo(12.25, 9);
    }
  });

  it('turns the same document-space drag into the same millimetre at every zoom', () => {
    // A drag of `deltaMm` is `deltaMm * scale * zoom` screen px; converting the
    // pointer back through the inverse transform must return that same
    // document delta — the coordinate a field drag commits.
    const deltaMm = 10;
    for (const zoom of [0.25, 1, 4]) {
      const start = documentMmToScreen(20, 8, viewport, pan, zoom, baseScale, sheetOffsetPx);
      const startMm = screenToDocumentMm(start.clientX, start.clientY, viewport, pan, zoom, baseScale, sheetOffsetPx);
      const endMm = screenToDocumentMm(
        start.clientX + deltaMm * baseScale * zoom,
        start.clientY,
        viewport, pan, zoom, baseScale, sheetOffsetPx,
      );
      expect(endMm.xMm - startMm.xMm).toBeCloseTo(deltaMm, 9);
      expect(endMm.yMm - startMm.yMm).toBeCloseTo(0, 9);
    }
  });
});
