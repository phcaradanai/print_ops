import { describe, expect, it } from 'vitest';
import { measureFieldBoxMm, resolveFieldOutputGeometry } from '../model/outputGeometry.js';
import {
  canvasViewSizeMm,
  canvasViewTransformCss,
  screenDeltaToDocDelta,
  screenSheetPointToDocMm,
} from '../model/fieldGeometry.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import type { DynamicField, PaperForm } from '../model/types.js';

/**
 * The inspector's numbers are only useful if they can be checked by hand, so
 * every expectation here is arithmetic on the paper rather than a call to the
 * production pipeline. The base sheet is 100 x 75 mm at 203 dpi (799 x 599
 * dots) with a 2 mm margin on every side, so a stored field at the printable
 * origin prints 2 mm in from the physical edge.
 */

const FORM: PaperForm = {
  ...DEFAULT_FORM,
  code: 'GEO_100X75',
  name: 'Geometry test label',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  layout: undefined,
};

const BARCODE: DynamicField = {
  id: 'field-sku',
  key: 'sku',
  label: 'SKU',
  defaultValue: 'ABC-123',
  type: 'barcode',
  barcodeSymbology: 'code128',
  barcodeWidthMm: 30,
  barcodeHeightMm: 12,
  xMm: 10,
  yMm: 5,
  fontSize: 12,
  bold: false,
  color: '#000000',
  align: 'left',
};

const TEXT: DynamicField = {
  id: 'field-patient',
  key: 'patient',
  label: 'Patient',
  defaultValue: 'Somchai',
  type: 'text',
  xMm: 4,
  yMm: 8,
  fontSize: 12,
  bold: false,
  color: '#000000',
  align: 'left',
  displayWidthMm: 40,
  maxLines: 3,
};

describe('resolveFieldOutputGeometry: identity profile', () => {
  it('keeps the stored box and adds the margin when nothing is transformed', () => {
    const result = resolveFieldOutputGeometry(FORM, BARCODE);
    expect(result.policy).toBe('actual');
    expect(result.transform).toEqual({ rotation: 0, flipHorizontal: false, flipVertical: false });
    expect(result.design).toEqual({
      xMm: 10,
      yMm: 5,
      widthMm: 30,
      heightMm: 12,
      anchorMm: { xMm: 10, yMm: 5 },
    });
    // 2 mm margin + 10 mm from the printable origin = 12 mm on the sheet.
    expect(result.output).toEqual({ xMm: 12, yMm: 7, widthMm: 30, heightMm: 12 });
    expect(result.dots).toEqual({ xDots: 96, yDots: 56, widthDots: 240, heightDots: 96 });
    expect(result.effectiveScale).toBe(1);
    expect(result.clipping).toEqual({ clipped: false, sides: [], overflowMm: 0 });
    expect(result.printableStatus).toBe('inside');
    expect(result.notes).toEqual(['identity-transform']);
  });

  it('respects the margins for a field stored at the printable origin', () => {
    const result = resolveFieldOutputGeometry(FORM, { ...BARCODE, xMm: 0, yMm: 0 });
    expect(result.design.xMm).toBe(0);
    expect(result.output.xMm).toBe(2);
    expect(result.output.yMm).toBe(2);
    // 2 mm = 15.98 dots, rounded once to 16.
    expect(result.dots.xDots).toBe(16);
    expect(result.dots.yDots).toBe(16);
    expect(result.printableStatus).toBe('inside');
  });

  it('reports the stored anchor separately from an aligned box', () => {
    const result = resolveFieldOutputGeometry(FORM, {
      ...TEXT,
      xMm: 20,
      displayWidthMm: 10,
      maxLines: 1,
      align: 'center',
    });
    // Centred on the 20 mm anchor: the box starts at 15 mm in the document and
    // at 2 + 15 = 17 mm on the paper.
    expect(result.design.xMm).toBe(15);
    expect(result.design.anchorMm).toEqual({ xMm: 20, yMm: 8 });
    expect(result.output.xMm).toBe(17);
  });
});

describe('resolveFieldOutputGeometry: quarter turn', () => {
  it('clips a 90 degree actual print and reports the top overflow', () => {
    const result = resolveFieldOutputGeometry({ ...FORM, rotation: 90 }, { ...BARCODE, xMm: 0, yMm: 5 });
    // A 90 degree turn maps (x, y) to (87.5 - y, x - 12.5). The 30 x 12 mm box
    // starting at page (2, 7) becomes 12 x 30 mm at (68.5, -10.5).
    expect(result.output).toEqual({ xMm: 68.5, yMm: -10.5, widthMm: 12, heightMm: 30 });
    expect(result.dots).toEqual({ xDots: 547, yDots: -84, widthDots: 96, heightDots: 240 });
    expect(result.effectiveScale).toBe(1);
    expect(result.clipping).toEqual({ clipped: true, sides: ['top'], overflowMm: 10.5 });
    expect(result.printableStatus).toBe('outside-page');
    expect(result.notes).toEqual(['quarter-turn', 'outside-page', 'overflows-top']);
  });

  it('prints at 100% with rotate-media and swaps the dot sides', () => {
    const result = resolveFieldOutputGeometry(
      { ...FORM, rotation: 90 },
      { ...BARCODE, xMm: 0, yMm: 5 },
      { policy: 'rotate-media' },
    );
    // The output page is the turned 75 x 100 mm sheet: (x, y) becomes (75 - y, x).
    expect(result.output).toEqual({ xMm: 56, yMm: 2, widthMm: 12, heightMm: 30 });
    expect(result.dots).toEqual({ xDots: 448, yDots: 16, widthDots: 96, heightDots: 240 });
    // The untransformed box was 240 x 96 dots; the quarter turn swaps the sides.
    expect(result.clipping.clipped).toBe(false);
    expect(result.printableStatus).toBe('inside');
    expect(result.notes).toEqual(['quarter-turn']);
  });

  it('scales an over-sized fit print to 75% and keeps every side proportionate', () => {
    const result = resolveFieldOutputGeometry(
      { ...FORM, rotation: 90 },
      { ...BARCODE, xMm: 0, yMm: 5 },
      { policy: 'fit' },
    );
    // min(1, 100/75, 75/100) = 0.75: the box becomes 9 x 22.5 mm at (63.875, 1.5).
    expect(result.effectiveScale).toBe(0.75);
    expect(result.output).toEqual({ xMm: 63.875, yMm: 1.5, widthMm: 9, heightMm: 22.5 });
    expect(result.dots).toEqual({ xDots: 510, yDots: 12, widthDots: 72, heightDots: 180 });
    expect(result.clipping.clipped).toBe(false);
    expect(result.notes).toEqual(['quarter-turn', 'scale-applied']);
  });

  it('keeps a barcode at its declared size under actual and only scales under fit', () => {
    const actual = resolveFieldOutputGeometry({ ...FORM, rotation: 90 }, { ...BARCODE, xMm: 0, yMm: 5 });
    expect([actual.output.widthMm, actual.output.heightMm]).toEqual([12, 30]);
    expect(actual.effectiveScale).toBe(1);
    const fit = resolveFieldOutputGeometry(
      { ...FORM, rotation: 90 },
      { ...BARCODE, xMm: 0, yMm: 5 },
      { policy: 'fit' },
    );
    expect([fit.output.widthMm, fit.output.heightMm]).toEqual([9, 22.5]);
  });

  it('crops at 100% instead of scaling', () => {
    const result = resolveFieldOutputGeometry(
      { ...FORM, rotation: 90 },
      { ...BARCODE, xMm: 0, yMm: 5 },
      { policy: 'crop' },
    );
    expect(result.effectiveScale).toBe(1);
    expect(result.output).toEqual({ xMm: 68.5, yMm: -10.5, widthMm: 12, heightMm: 30 });
    expect(result.clipping.clipped).toBe(true);
    expect(result.notes).toContain('outside-page');
  });

  it('honours the output policy stored on the form when none is passed', () => {
    const result = resolveFieldOutputGeometry(
      { ...FORM, rotation: 90, outputPolicy: 'fit' },
      { ...BARCODE, xMm: 0, yMm: 5 },
    );
    expect(result.policy).toBe('fit');
    expect(result.effectiveScale).toBe(0.75);
    expect(result.notes).toEqual(['quarter-turn', 'scale-applied']);
  });
});

describe('resolveFieldOutputGeometry: clipping and printable status', () => {
  it('reports the right side and page overflow for a box past the paper edge', () => {
    const result = resolveFieldOutputGeometry(FORM, { ...BARCODE, xMm: 90, barcodeWidthMm: 30 });
    // 2 + 90 = 92 mm, 30 mm wide: 22 mm past the 100 mm sheet.
    expect(result.output).toEqual({ xMm: 92, yMm: 7, widthMm: 30, heightMm: 12 });
    expect(result.clipping).toEqual({ clipped: true, sides: ['right'], overflowMm: 22 });
    expect(result.dots.xDots).toBe(735);
    expect(result.printableStatus).toBe('outside-page');
    expect(result.notes).toContain('overflows-right');
  });

  it('marks a box on the paper but inside the margin as outside the printable area', () => {
    const result = resolveFieldOutputGeometry(FORM, { ...TEXT, xMm: 96, displayWidthMm: 2, maxLines: 1 });
    // 2 + 96 = 98 mm: the printable area ends there, but the sheet ends at 100 mm.
    expect(result.output.xMm).toBe(98);
    expect(result.clipping.clipped).toBe(false);
    expect(result.printableStatus).toBe('outside-printable');
    expect(result.notes).toContain('outside-printable');
  });
});

describe('resolveFieldOutputGeometry: calibration and cell layouts', () => {
  it('moves the output by the stored dot offset and reports clean dots at 254 dpi', () => {
    const form: PaperForm = { ...FORM, dpi: 254 }; // 254 dpi is exactly 10 dots per mm.
    const result = resolveFieldOutputGeometry(form, BARCODE, {
      calibration: { xOffsetDots: 10, yOffsetDots: -20 },
    });
    // 2 mm margin + 10 mm + 1 mm shift = 13 mm; 2 + 5 - 2 = 5 mm.
    expect(result.output).toEqual({ xMm: 13, yMm: 5, widthMm: 30, heightMm: 12 });
    expect(result.dots).toEqual({ xDots: 130, yDots: 50, widthDots: 300, heightDots: 120 });
    expect(result.effectiveScale).toBe(1);
    expect(result.notes).toContain('calibration-applied');
  });

  it('designs on one cell of a multi-column profile', () => {
    const form: PaperForm = {
      ...FORM,
      layout: { columns: 2, cellWidthMm: 40, cellHeightMm: 30, columnGapMm: 2, rowPitchMm: 30 },
    };
    const result = resolveFieldOutputGeometry(form, { ...BARCODE, xMm: 4, yMm: 4 });
    // The job renders one cell, so its millimetres are cell millimetres.
    expect(result.output).toEqual({ xMm: 4, yMm: 4, widthMm: 30, heightMm: 12 });
    expect(result.notes).toContain('multi-column-cell');
    expect(result.printableStatus).toBe('inside');
  });

  it('falls back to the editor default when a barcode declares no size', () => {
    const result = resolveFieldOutputGeometry(FORM, {
      ...BARCODE,
      barcodeWidthMm: undefined,
      barcodeHeightMm: undefined,
    });
    expect(result.design.widthMm).toBe(28);
    expect(result.design.heightMm).toBe(12);
    expect(result.notes).toContain('size-from-default-box');
  });
});

describe('measureFieldBoxMm', () => {
  it('uses the declared display width and line boxes for text', () => {
    const box = measureFieldBoxMm(TEXT);
    expect(box.widthMm).toBe(40);
    expect(box.heightMm).toBeCloseTo(15.24, 6); // 3 lines x 1.2 line height x 12 pt
    expect(box.source).toBe('display-width');
  });

  it('measures the print font when no display width is declared', () => {
    const box = measureFieldBoxMm({ ...TEXT, displayWidthMm: undefined, maxLines: 1 });
    expect(box.source).toBe('measured-text');
    expect(box.widthMm).toBeGreaterThan(0);
    expect(box.widthMm).toBeLessThan(100);
    expect(box.heightMm).toBeCloseTo(5.08, 6); // one line x 1.2 x 12 pt
  });

  it('keeps a barcode box at its declared symbol size', () => {
    expect(measureFieldBoxMm(BARCODE)).toEqual({ widthMm: 30, heightMm: 12, source: 'declared' });
  });

  it('gives a QR code a square box from its configured size', () => {
    const qr: DynamicField = {
      ...BARCODE,
      type: 'qrcode',
      barcodeWidthMm: undefined,
      barcodeHeightMm: undefined,
      qrSizeMm: 18,
    };
    expect(measureFieldBoxMm(qr)).toEqual({ widthMm: 18, heightMm: 18, source: 'declared' });
  });

  it('swaps design and output dimensions for a field rotated 270° and keeps it inside paper', () => {
    const chgForm: PaperForm = {
      ...FORM,
      widthMm: 75,
      heightMm: 100,
      marginTopMm: 0,
      marginRightMm: 0,
      marginBottomMm: 3,
      marginLeftMm: 0,
      orientation: 'portrait',
    };
    const rotated = resolveFieldOutputGeometry(chgForm, {
      ...TEXT,
      xMm: 1,
      yMm: 96,
      displayWidthMm: 17.33,
      maxLines: 1,
      fontSize: 10,
      rotation: 270,
    });
    expect(rotated.design.xMm).toBe(1);
    expect(rotated.design.yMm).toBeCloseTo(78.67, 2);
    expect(rotated.design.widthMm).toBeCloseTo(4.23, 1);
    expect(rotated.design.heightMm).toBeCloseTo(17.33, 2);
    expect(rotated.output.xMm).toBe(1);
    expect(rotated.output.yMm).toBeCloseTo(78.67, 2);
    expect(rotated.output.widthMm).toBeCloseTo(4.23, 1);
    expect(rotated.output.heightMm).toBeCloseTo(17.33, 2);
    expect(rotated.printableStatus).toBe('inside');
  });
});

describe('canvas view rotation helpers', () => {
  it('returns transform CSS and swapped sizes across all quarter turns', () => {
    expect(canvasViewTransformCss(0)).toBeUndefined();
    expect(canvasViewTransformCss(90)).toBe('rotate(90deg) translateY(-100%)');
    expect(canvasViewTransformCss(180)).toBe('rotate(180deg) translate(-100%, -100%)');
    expect(canvasViewTransformCss(270)).toBe('rotate(270deg) translateX(-100%)');

    expect(canvasViewSizeMm(75, 100, 0)).toEqual({ widthMm: 75, heightMm: 100 });
    expect(canvasViewSizeMm(75, 100, 90)).toEqual({ widthMm: 100, heightMm: 75 });
    expect(canvasViewSizeMm(75, 100, 180)).toEqual({ widthMm: 75, heightMm: 100 });
    expect(canvasViewSizeMm(75, 100, 270)).toEqual({ widthMm: 100, heightMm: 75 });
  });

  it('inverts rotated screen coordinates back to document millimetres', () => {
    const w = 75;
    const h = 100;
    const doc = { x: 10, y: 80 };
    // Forward CSS transform maps (x, y) to screen (sx, sy) for each rotation.
    expect(screenSheetPointToDocMm(doc.x, doc.y, w, h, 0)).toEqual({ xMm: 10, yMm: 80 });
    expect(screenSheetPointToDocMm(h - doc.y, doc.x, w, h, 90)).toEqual({ xMm: 10, yMm: 80 });
    expect(screenSheetPointToDocMm(w - doc.x, h - doc.y, w, h, 180)).toEqual({ xMm: 10, yMm: 80 });
    expect(screenSheetPointToDocMm(doc.y, w - doc.x, w, h, 270)).toEqual({ xMm: 10, yMm: 80 });
  });

  it('maps screen arrow/drag deltas to document deltas for all quarter turns', () => {
    expect(screenDeltaToDocDelta(1, 0, 0)).toEqual({ dxMm: 1, dyMm: 0 });
    expect(screenDeltaToDocDelta(1, 0, 90)).toEqual({ dxMm: 0, dyMm: -1 });
    expect(screenDeltaToDocDelta(1, 0, 180)).toEqual({ dxMm: -1, dyMm: -0 });
    expect(screenDeltaToDocDelta(1, 0, 270)).toEqual({ dxMm: -0, dyMm: 1 });
  });
});
