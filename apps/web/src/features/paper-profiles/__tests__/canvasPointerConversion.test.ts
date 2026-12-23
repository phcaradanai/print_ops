// @vitest-environment node

/**
 * D1 — one pointer conversion for drag, resize and rotate.
 *
 * The embedded-layout review measured a real-mouse drag at the embedded fit zoom
 * (141 %, 5.31 px/mm) that moved a field 7.222 mm where the pointer implied
 * 6.403 mm, with Y exact — and the same rows were green at the old fullscreen fit
 * (214 %, 8.1 px/mm). This file pins both halves of the answer:
 *
 *   1. the conversion itself is exactly `Δmm = Δpx ÷ (baseScale × zoom)`, and the
 *      drag, the resize delta and the rotation pivot all run through it, at zoom
 *      1.0, 1.404938 (141 %), 2.14 (214 %) and 4.0;
 *   2. the extra 0.819 mm at 141 % is the smart-guide snap committing a document
 *      coordinate — the neighbour's centre line at 11.22 mm is 0.817 mm from where
 *      the pointer lands, inside the 2 mm threshold. At 214 % the same 34 px is only
 *      4.198 mm of document travel, so the identical code lands 3.02 mm away and
 *      commits the pointer exactly. That is why the same rows changed colour with
 *      the embed zoom, and it is not a scale error.
 */

import { describe, expect, it } from 'vitest';
import { CSS_PX_PER_MM } from '../model/geometry.js';
import { SNAP_THRESHOLD_MM, DEFAULT_SNAP_OPTIONS, snapPoint, type SnapContext } from '../model/snapping.js';
import {
  canvasMmToPx,
  canvasPxToMm,
  pointerGrabOffsetMm,
  pointerGrabbedPointMm,
  pointerSheetPointMm,
  sheetPointToClient,
} from '../hooks/useCanvasInteraction.js';

/** The editor's fit scale for a 100 x 75 mm sheet: never larger than life. */
const BASE_SCALE = CSS_PX_PER_MM;
/** Zoom multipliers: 100 %, the embedded 141 % fit, the old fullscreen 214 % fit, 400 %. */
const ZOOMS = [1, 1.404938, 2.14, 4] as const;
/** The sheet's screen origin in the measured 1280 x 800 embedded canvas. */
const SHEET = { left: 390.5, top: 237.875 };

describe('the one px -> mm conversion', () => {
  it('is exactly Δpx ÷ (baseScale × zoom) at 100 %, 141 %, 214 % and 400 %', () => {
    for (const zoom of ZOOMS) {
      const scale = BASE_SCALE * zoom;
      expect(canvasPxToMm(34, scale)).toBeCloseTo(34 / (BASE_SCALE * zoom), 12);
      expect(canvasPxToMm(-22, scale)).toBeCloseTo(-22 / (BASE_SCALE * zoom), 12);
      // The canvas publishes `baseScale × zoom` as `data-canvas-scale`; the rendered
      // sheet carries it too: 530.98 px of sheet at 141 % is 100 mm of paper.
      expect(canvasPxToMm(100 * scale, scale)).toBeCloseTo(100, 12);
    }
  });

  it('turns a pointer drag into exactly the document delta the pointer travelled', () => {
    for (const zoom of ZOOMS) {
      const scale = BASE_SCALE * zoom;
      const press = { clientX: SHEET.left + 22.2, clientY: SHEET.top + 21 };
      const grabbed = { xMm: 0, yMm: 0 };
      const grab = pointerGrabOffsetMm(press, SHEET, scale, grabbed);
      const dxPx = 34;
      const dyPx = 22;
      const moved = pointerGrabbedPointMm(
        { clientX: press.clientX + dxPx, clientY: press.clientY + dyPx },
        SHEET,
        scale,
        grab,
      );
      expect(moved.xMm - grabbed.xMm).toBeCloseTo(dxPx / (BASE_SCALE * zoom), 12);
      expect(moved.yMm - grabbed.yMm).toBeCloseTo(dyPx / (BASE_SCALE * zoom), 12);
    }
  });

  it('gives the resize delta and the drag delta the same millimetres', () => {
    for (const zoom of ZOOMS) {
      const scale = BASE_SCALE * zoom;
      // The resize path converts its screen delta with `canvasPxToMm` directly; the
      // drag path converts through the sheet point. Both must agree to the last bit,
      // or the same 34 px would resize by a different millimetre than it moves.
      const dragMm = pointerSheetPointMm({ clientX: SHEET.left + 34, clientY: SHEET.top + 22 }, SHEET, scale);
      expect(canvasPxToMm(34, scale)).toBe(dragMm.xMm);
      expect(canvasPxToMm(22, scale)).toBe(dragMm.yMm);
    }
  });

  it('measures the rotation pivot through the same conversion as the drag', () => {
    for (const zoom of ZOOMS) {
      const scale = BASE_SCALE * zoom;
      const pivot = sheetPointToClient(SHEET, scale, 4, 3);
      const back = pointerSheetPointMm(pivot, SHEET, scale);
      expect(back.xMm).toBeCloseTo(4, 12);
      expect(back.yMm).toBeCloseTo(3, 12);
      // `canvasMmToPx` is the inverse of the one conversion, not a second one.
      expect(canvasMmToPx(canvasPxToMm(34, scale), scale)).toBeCloseTo(34, 12);
    }
  });

  it('never divides by a zero or NaN scale', () => {
    expect(canvasPxToMm(10, 0)).toBe(10);
    expect(canvasPxToMm(10, Number.NaN)).toBe(10);
    expect(Number.isFinite(pointerSheetPointMm({ clientX: 1, clientY: 1 }, SHEET, 0).xMm)).toBe(true);
  });
});

describe('the measured 0.819 mm at 141 % is a smart-guide snap, not a scale error', () => {
  /** The interaction rig's W2 fixture: f-header at (4, 4), 13.56 mm of ink. */
  const context: SnapContext = {
    options: { ...DEFAULT_SNAP_OPTIONS },
    // The field's measured footprint, offset from the point being dragged.
    footprint: { xMm: 0, yMm: 0, widthMm: 13.56, heightMm: 4.23 },
    paper: { xMm: 0, yMm: 0, widthMm: 100, heightMm: 75 },
    printable: { xMm: 0, yMm: 0, widthMm: 100, heightMm: 75 },
    fields: [
      { id: 'f-footer', rect: { xMm: 60, yMm: 60, widthMm: 12, heightMm: 4.23 } },
      // The barcode spans 4 -> 32 mm, so its centre line is at 18 mm.
      { id: 'f-barcode', rect: { xMm: 4, yMm: 20, widthMm: 28, heightMm: 12 } },
      { id: 'f-qr', rect: { xMm: 64, yMm: 20, widthMm: 20, heightMm: 20 } },
    ],
  };

  it('snaps to the neighbour centre line at 141 % (the 0.819 mm the rig measured)', () => {
    const scale = BASE_SCALE * 1.404938; // 5.31 px/mm
    const pointerX = 4 + 34 / scale; // 6.403 mm of travel
    const pointerY = 4 + 22 / scale;
    const snapped = snapPoint({ xMm: pointerX, yMm: pointerY }, context);

    expect(snapped.snappedX).toBe(true);
    // 18 mm (barcode centre) minus half the field's 13.56 mm of ink = 11.22 mm.
    expect(snapped.xMm).toBeCloseTo(11.22, 9);
    // 11.22 - 10.403 = 0.817 mm; the rig reported 0.819 after the two-decimal
    // commit/measure rounding (3.998 mm + 7.222 mm).
    expect(snapped.xMm - pointerX).toBeCloseTo(0.817, 3);
    expect(snapped.xMm - pointerX).toBeLessThan(SNAP_THRESHOLD_MM);
    // Y has no guide within the threshold, which is why ΔY was exact.
    expect(snapped.snappedY).toBe(false);
    expect(snapped.yMm).toBeCloseTo(pointerY, 12);
  });

  it('commits the pointer exactly at 214 %: the same 34 px is only 4.198 mm of travel', () => {
    const scale = BASE_SCALE * 2.14; // 8.1 px/mm
    const pointerX = 4 + 34 / scale;
    const pointerY = 4 + 22 / scale;
    const snapped = snapPoint({ xMm: pointerX, yMm: pointerY }, context);
    expect(snapped.snappedX).toBe(false);
    expect(snapped.xMm).toBeCloseTo(pointerX, 12);
    // The guide at 11.22 mm is 3.02 mm away — outside the 2 mm capture radius.
    expect(11.22 - pointerX).toBeGreaterThan(SNAP_THRESHOLD_MM);
    expect(snapped.snappedY).toBe(false);
  });
});
