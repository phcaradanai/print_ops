import { describe, expect, it } from 'vitest';

import { designToOutputPoint, resolveLabelGeometry, summarizeLabelOutput } from '@printerops/shared';
import { buildPrintPreview, resolveFormGeometry } from '../model/labelGeometry.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import type { DynamicField, PaperForm } from '../model/types.js';

/**
 * The reported failure, pinned: a 100 x 75 mm, 203 dpi label with one field in
 * the top-left corner and one in the bottom-right printed them clustered in the
 * upper-right of the sheet, at a different scale from the canvas.
 *
 * The causes were (a) the print page being framed at the *rotated bounding box*
 * instead of the media, so a quarter turn shrank/clipped the layout, and (b) the
 * preview not rendering the production document at all. These tests fail if
 * either comes back.
 *
 * The output policy is the third invariant: `actual` (the default) prints at
 * 100% and reports the overflow instead of silently shrinking; `fit` is the
 * explicit opt-in that scales; `rotate-media` turns the page and prints full
 * size. A quarter turn can therefore be correct or a warning, but never a
 * surprise.
 */

const FORM: PaperForm = {
  ...DEFAULT_FORM,
  code: 'LABEL_100X75',
  name: 'Label 100x75',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  outputPolicy: 'actual',
};

const FIELDS = [
  {
    id: 'f-header', key: 'header', label: 'Header', defaultValue: 'Header', type: 'text' as const,
    xMm: 2, yMm: 2, fontSize: 12, bold: true, color: '#111111', align: 'left' as const,
  },
  {
    id: 'f-footer', key: 'footer', label: 'Footer', defaultValue: 'Footer', type: 'text' as const,
    xMm: 60, yMm: 60, fontSize: 12, bold: false, color: '#111111', align: 'left' as const,
  },
] satisfies DynamicField[];

describe('print preview is the production document', () => {
  it('renders a 100 x 75 mm page at 203 dpi for every rotation', () => {
    for (const rotation of [0, 90, 180, 270]) {
      const preview = buildPrintPreview({ ...FORM, rotation }, FIELDS);
      expect(preview.summary.widthDots, `rotation ${rotation}`).toBe(799);
      expect(preview.summary.heightDots, `rotation ${rotation}`).toBe(599);
      // The iframe renders exactly this string, and it is the same string an
      // HTML transport is handed.
      expect(preview.html).toContain('@page{size:100mm 75mm;margin:0}');
      expect(preview.html).toContain('data-printops-label-page="true"');
    }
  });

  it('keeps the design corners where the operator put them', () => {
    const preview = buildPrintPreview(FORM, FIELDS, { values: { header: 'Header', footer: 'Footer' } });
    expect(preview.html).toContain('left:2mm;top:2mm');
    expect(preview.html).toContain('left:60mm;top:60mm');
    // Sample values are rendered, not {{placeholders}}, so the operator sees the
    // real content the printer will draw.
    expect(preview.html).toContain('>Header<');
    expect(preview.html).toContain('>Footer<');
  });

  it('turns the whole page instead of moving the fields', () => {
    const preview = buildPrintPreview({ ...FORM, rotation: 270 }, FIELDS);
    // Same field coordinates: the transform lives on the page layer, applied once.
    expect(preview.html).toContain('left:2mm;top:2mm');
    expect(preview.html).toContain('left:60mm;top:60mm');
    expect(preview.html).toMatch(/data-printops-label-layer="true"[^>]*transform:rotate\(270deg\)/);
  });

  it('prints header and footer inside the turned page under rotate-media', () => {
    const preview = buildPrintPreview({ ...FORM, rotation: 270 }, FIELDS, { outputPolicy: 'rotate-media' });
    // The turned page swaps the sheet: 75 x 100 mm, at 100% scale.
    expect(preview.summary.widthMm).toBe(75);
    expect(preview.summary.heightMm).toBe(100);
    expect(preview.summary.widthDots).toBe(599);
    expect(preview.summary.heightDots).toBe(799);
    expect(preview.html).toContain('@page{size:75mm 100mm;margin:0}');
    expect(preview.issues.map((issue) => issue.code)).not.toContain('OUTPUT_OVERFLOW');
    for (const [x, y] of [[2, 2], [60, 60], [100, 75], [0, 0]]) {
      const point = designToOutputPoint(preview.geometry, x!, y!);
      expect(point.xMm).toBeGreaterThanOrEqual(-1e-6);
      expect(point.xMm).toBeLessThanOrEqual(preview.geometry.output.widthMm + 1e-6);
      expect(point.yMm).toBeGreaterThanOrEqual(-1e-6);
      expect(point.yMm).toBeLessThanOrEqual(preview.geometry.output.heightMm + 1e-6);
    }
  });

  it('reports the overflow at 100% and only scales when fit is chosen', () => {
    // Actual is the default: 100%, no silent shrink, and a warning that says so.
    const actual = buildPrintPreview({ ...FORM, rotation: 90 }, FIELDS);
    expect(actual.geometry.outputPolicy).toBe('actual');
    expect(actual.issues.map((issue) => issue.code)).toContain('OUTPUT_OVERFLOW');
    expect(actual.summary.fitScale).toBe(1);

    // Fit is opt-in and states the scale it chose: 75 x 100 mm needs 0.75 of a
    // 100 x 75 mm page.
    const fitted = buildPrintPreview({ ...FORM, rotation: 90 }, FIELDS, { outputPolicy: 'fit' });
    expect(fitted.issues.map((issue) => issue.code)).toContain('OUTPUT_FIT_SCALED');
    expect(fitted.summary.fitScale).toBeCloseTo(0.75, 6);

    // Rotate-media prints at full size on the turned page and reports no overflow.
    const rotated = buildPrintPreview({ ...FORM, rotation: 90 }, FIELDS, { outputPolicy: 'rotate-media' });
    expect(rotated.issues.map((issue) => issue.code)).not.toContain('OUTPUT_OVERFLOW');
    expect(rotated.summary.fitScale).toBe(1);
    expect(rotated.summary.widthMm).toBe(75);
    expect(rotated.summary.heightMm).toBe(100);
  });

  it('shows the printer calibration it prints with', () => {
    const preview = buildPrintPreview(FORM, FIELDS, { calibration: { xOffsetDots: 6, yOffsetDots: -4 } });
    expect(preview.html).toContain('translate(');
    expect(preview.summary.calibration).toEqual({ xOffsetDots: 6, yOffsetDots: -4 });
  });

  it('agrees with the geometry the editor canvas uses', () => {
    // One resolver, so the canvas surface and the printed page cannot diverge.
    const form = { ...FORM, marginLeftMm: 3, marginTopMm: 2 };
    const geometry = resolveFormGeometry(form);
    expect(geometry.design).toMatchObject({ xMm: 3, yMm: 2, widthMm: 97, heightMm: 73 });
    expect(summarizeLabelOutput(geometry).widthDots).toBe(799);
    // An orientation swap moves the stored coordinates, never the output page.
    const swapped = resolveLabelGeometry({ ...form, orientation: 'portrait' });
    expect(swapped.output.widthDots).toBe(599);
    expect(swapped.output.heightDots).toBe(799);
  });
});
