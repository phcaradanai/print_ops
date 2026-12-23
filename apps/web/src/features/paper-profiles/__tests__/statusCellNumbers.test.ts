import { describe, expect, it } from 'vitest';

import { buildPrintPreview, resolveFormGeometry } from '../model/labelGeometry.js';
import { getDesignPaperGeometry } from '../model/geometry.js';
import { layoutCellRectsMm } from '../model/layout.js';
import { statusDotsLabel, statusSizeLabel } from '../model/statusLabels.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import type { PaperForm } from '../model/types.js';

/**
 * D9: the status bar must report the cell the canvas draws.
 *
 * The reported defect: a 2-column profile holds 47 x 71 mm cells, the canvas
 * draws them upright, but the status bar said "71 x 47 mm" because the page
 * was resolved with the sheet's stored landscape orientation. One number
 * everywhere: the canvas cell, the design surface, the status line and the
 * printed @page.
 */
const TWO_COLUMN: PaperForm = {
  ...DEFAULT_FORM,
  code: 'CLINICAL_2COL',
  name: 'Clinical 2 columns',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  orientation: 'landscape',
  layout: { columns: 2, cellWidthMm: 47, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true, sizing: 'auto' },
};

describe('status bar numbers are the cell the canvas draws', () => {
  it('states 47 x 71 mm, the canvas cell size, not the transposed sheet', () => {
    const geometry = resolveFormGeometry(TWO_COLUMN);
    expect(geometry.output.widthMm).toBe(47);
    expect(geometry.output.heightMm).toBe(71);
    expect(statusSizeLabel(geometry)).toBe('47 × 71 mm');
    expect(statusDotsLabel(geometry)).toBe('203 DPI · 376 × 567');
  });

  it('agrees with the cell rectangle the canvas draws and the design surface', () => {
    const [cell] = layoutCellRectsMm(TWO_COLUMN);
    expect(cell).toBeDefined();
    expect([cell!.widthMm, cell!.heightMm]).toEqual([47, 71]);

    const design = getDesignPaperGeometry(TWO_COLUMN);
    expect([design.widthMm, design.heightMm]).toEqual([47, 71]);

    const geometry = resolveFormGeometry(TWO_COLUMN);
    expect([geometry.output.widthMm, geometry.output.heightMm]).toEqual([47, 71]);
  });

  it('is the same page the printed document receives', () => {
    const preview = buildPrintPreview(TWO_COLUMN, [], { renderSymbol: null });
    expect(preview.html).toContain('@page{size:47mm 71mm;margin:0}');
    expect(preview.html).toContain('width:47mm;height:71mm');
    expect(preview.summary.widthMm).toBe(47);
    expect(preview.summary.heightMm).toBe(71);
  });
});
