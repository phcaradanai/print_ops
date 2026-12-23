import { describe, expect, it } from 'vitest';

import { designToOutputPoint, mmToDots, printableToDesignPoint } from './label-geometry.js';
import { renderLabelDocumentHtml, resolveLabelPageGeometry, type LabelDesignProfile } from './label-design.js';
import { resolvePaperLayoutDiagnostic } from './paper-layout.js';

/**
 * A multi-column profile whose cell is PORTRAIT while its sheet is landscape.
 *
 * This is the reported defect: a 100 x 75 mm landscape sheet holding two
 * 47 x 71 mm cells. The cell page used to be resolved with the sheet's stored
 * orientation, so the engine swapped the cell to 71 x 47 mm and mapped every
 * field through the wrong axis (header at left:70mm on a 71mm page, barcode cut
 * at the right edge, logo a sliver).
 */
const TWO_COLUMN: LabelDesignProfile = {
  code: 'CLINICAL_2COL',
  name: 'Clinical specimen label (medical, 2 columns)',
  widthMm: 100,
  heightMm: 75,
  gapMm: 0,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  outputPolicy: 'actual',
  layout: { columns: 2, cellWidthMm: 47, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true, sizing: 'auto' },
  fields: [
    {
      id: 'f-header', key: 'header', label: 'Header text', defaultValue: 'LABORATORY / HAEMATOLOGY',
      type: 'text', xMm: 4, yMm: 6, fontSize: 10, bold: true, color: '#000000', align: 'left',
    },
    {
      id: 'f-barcode', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: '1234567890',
      type: 'barcode', xMm: 4, yMm: 20, fontSize: 9, bold: false, color: '#000000', align: 'left',
      barcodeWidthMm: 40, barcodeHeightMm: 11,
    },
  ],
};

/** The same cell on a sheet the printer is fed turned (orientation portrait). */
const TWO_COLUMN_TURNED_SHEET: LabelDesignProfile = { ...TWO_COLUMN, orientation: 'portrait' };

const pageRule = (html: string) => /@page\{size:([^}]+)\}/.exec(html)?.[1] ?? '';

describe('multi-column composition — the page is the cell the canvas draws', () => {
  it('composes the 47 x 71 mm cell, not the transposed 71 x 47 mm sheet', () => {
    const geometry = resolveLabelPageGeometry(TWO_COLUMN);
    expect(geometry.page.widthMm).toBe(47);
    expect(geometry.page.heightMm).toBe(71);
    expect(geometry.media.widthMm).toBe(47);
    expect(geometry.media.heightMm).toBe(71);
    expect(geometry.design).toMatchObject({ xMm: 0, yMm: 0, widthMm: 47, heightMm: 71 });
    // The page is one cell: no tiling block is re-applied by the renderer.
    expect(geometry.layout.columns).toBe(1);
    expect(geometry.swapOrientation).toBe(false);
  });

  it('prints @page 47mm 71mm and places a field at the same millimetre offset', () => {
    const html = renderLabelDocumentHtml(TWO_COLUMN);
    expect(pageRule(html)).toBe('47mm 71mm;margin:0');
    // A field at (4, 6) prints at left:4mm, top:6mm. The defect transposed it to
    // (71 - 6, 4) = (65, 4) and clipped it off the right edge.
    expect(html).toContain('left:4mm;top:6mm');
    expect(html).not.toContain('left:65mm;top:4mm');
  });

  it('maps every field point through the identity the cell page uses', () => {
    const geometry = resolveLabelPageGeometry(TWO_COLUMN);
    for (const [xMm, yMm] of [[4, 6], [4, 20], [30, 60]] as const) {
      expect(designToOutputPoint(geometry, xMm, yMm)).toEqual({ xMm, yMm });
    }
  });

  it('turns the cell page with the sheet, keeping the canvas cell frame', () => {
    const geometry = resolveLabelPageGeometry(TWO_COLUMN_TURNED_SHEET);
    // The design canvas draws this cell as 71 x 47 mm on the turned sheet.
    expect(geometry.page.widthMm).toBe(71);
    expect(geometry.page.heightMm).toBe(47);
    expect(geometry.swapOrientation).toBe(true);
    // The same quarter turn the canvas applies to a stored point: (h - y, x).
    const surface = printableToDesignPoint(geometry, 4, 6);
    expect(surface).toEqual({ xMm: 65, yMm: 4 });
    expect(designToOutputPoint(geometry, surface.xMm, surface.yMm)).toEqual({ xMm: 65, yMm: 4 });
    const html = renderLabelDocumentHtml(TWO_COLUMN_TURNED_SHEET);
    expect(pageRule(html)).toBe('71mm 47mm;margin:0');
    expect(html).toContain('left:65mm;top:4mm');
  });

  it('keeps the legacy 2-up page byte-identical (48 x 25 landscape cells)', () => {
    const legacy: LabelDesignProfile = {
      widthMm: 104, heightMm: 30, dpi: 203, orientation: 'landscape',
      marginTopMm: 1, marginRightMm: 2, marginBottomMm: 1, marginLeftMm: 2,
      layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 4, rowPitchMm: 28 },
      fields: [],
    };
    const geometry = resolveLabelPageGeometry(legacy);
    expect(geometry.page.widthMm).toBe(48);
    expect(geometry.page.heightMm).toBe(25);
    expect(geometry.swapOrientation).toBe(false);
  });
});

const TILING_INPUT = {
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  orientation: 'landscape' as const,
  dpi: 203,
  layout: { columns: 2, cellWidthMm: 47, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true },
};

describe('layout diagnostics — fields outside cell 1', () => {
  it('reports a field whose footprint leaves the cell, per side in mm and dots', () => {
    const diagnostic = resolvePaperLayoutDiagnostic({
      ...TILING_INPUT,
      fields: [
        { id: 'inside', name: 'Header', xMm: 4, yMm: 6, widthMm: 20, heightMm: 4, align: 'left' },
        { id: 'bar', name: 'Specimen barcode', xMm: 40, yMm: 20, widthMm: 20, heightMm: 10, align: 'left' },
        { id: 'low', name: 'Footer', xMm: 4, yMm: 65, widthMm: 20, heightMm: 10, align: 'left' },
      ],
    })!;
    expect(diagnostic.severity).toBe('error');
    expect(diagnostic.category).toBe('field-outside-cell');
    expect(diagnostic.messageKey).toBe('layout.diagnostic.fieldOutsideCell');
    expect(diagnostic.fieldOverflows.map((overflow) => overflow.fieldId)).toEqual(['bar', 'low']);
    const barcode = diagnostic.fieldOverflows[0]!;
    expect(barcode.fieldName).toBe('Specimen barcode');
    expect(barcode.sides).toEqual(['right']);
    expect(barcode.rightMm).toBe(13);
    expect(barcode.rightDots).toBe(mmToDots(13, 203));
    expect(diagnostic.fieldOverflows[1]!.sides).toEqual(['bottom']);
    expect(diagnostic.fieldOverflows[1]!.bottomMm).toBe(4);
    // The fix only navigates: nothing may move a field silently.
    const focusFixes = diagnostic.fixes.filter((fix) => fix.action === 'focus-field');
    expect(focusFixes.map((fix) => fix.fieldId)).toEqual(['bar', 'low']);
  });

  it('stays silent when every field fits the cell, and for a single-label workflow', () => {
    expect(resolvePaperLayoutDiagnostic({
      ...TILING_INPUT,
      fields: [{ id: 'inside', name: 'Header', xMm: 4, yMm: 6, widthMm: 20, heightMm: 4, align: 'left' }],
    })).toBeNull();
    const disabled = resolvePaperLayoutDiagnostic({
      ...TILING_INPUT,
      layout: { ...TILING_INPUT.layout, enabled: false },
      fields: [{ id: 'bar', name: 'Specimen barcode', xMm: 40, yMm: 20, widthMm: 20, heightMm: 10, align: 'left' }],
    });
    // The switched-off tiling is a single label: fields are not clipped to a cell.
    expect(disabled?.fieldOverflows ?? []).toEqual([]);
  });

  it('applies the field\'s own quarter turn before comparing with the cell', () => {
    // A 30 x 5 mm box turned 90 degrees about the anchor (40, 30) spans
    // x 35..40 and y 30..60: inside the 47 x 71 mm cell.
    const turned = resolvePaperLayoutDiagnostic({
      ...TILING_INPUT,
      fields: [{
        id: 'turn', name: 'Turned', xMm: 40, yMm: 30, widthMm: 30, heightMm: 5, align: 'left', rotationDeg: 90,
      }],
    });
    expect(turned).toBeNull();
    // The same box upright runs to x = 70: outside the cell.
    const upright = resolvePaperLayoutDiagnostic({
      ...TILING_INPUT,
      fields: [{ id: 'turn', name: 'Turned', xMm: 40, yMm: 30, widthMm: 30, heightMm: 5, align: 'left' }],
    })!;
    expect(upright.fieldOverflows[0]!.rightMm).toBe(23);
  });
});

describe('layout diagnostics — largest cell agrees with the fix', () => {
  it('quotes the equal-width cell, the same number the fix writes', () => {
    const diagnostic = resolvePaperLayoutDiagnostic({
      widthMm: 100,
      heightMm: 75,
      marginTopMm: 2,
      marginRightMm: 2,
      marginBottomMm: 2,
      marginLeftMm: 2,
      orientation: 'landscape',
      dpi: 203,
      layout: { columns: 2, cellWidthMm: 60, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true },
    })!;
    expect(diagnostic.category).toBe('physical-limit');
    // (96 - 2) / 2 = 47 mm, not the 96 mm printable area.
    expect(diagnostic.largestCellWidthMm).toBe(47);
    expect(diagnostic.maxCellHeightMm).toBe(71);
    expect(diagnostic.messageParams['maxCellWidthMm']).toBe('47.00');
    const cellFix = diagnostic.fixes.find((fix) => fix.action === 'set-cell-width')!;
    expect(cellFix.valueMm).toBe(diagnostic.largestCellWidthMm);
  });
});
