import { describe, expect, it } from 'vitest';

import {
  paperProfileForCell,
  resolvePaperProfileGeometry,
  resolvePaperProfileLayout,
} from './paper-geometry.js';
import {
  isMultiColumnEnabled,
  normaliseStoredPaperLayout,
  type PaperProfile,
} from './template.js';

/** The reported profile: 100 x 75 mm, 1 mm top/bottom margins, 203 dpi. */
const REPORT = {
  widthMm: 100,
  heightMm: 75,
  dpi: 203,
  orientation: 'landscape' as const,
  marginTopMm: 1,
  marginRightMm: 0,
  marginBottomMm: 1,
  marginLeftMm: 0,
  gapMm: 0,
};

function storedCell(overrides: Partial<{
  columns: number;
  cellWidthMm: number;
  cellHeightMm: number;
  columnGapMm: number;
  rowPitchMm: number;
  enabled: boolean;
  sizing: 'auto' | 'manual';
}> = {}) {
  return { columns: 1, cellWidthMm: 100, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75, ...overrides };
}

function profileWith(layout = storedCell()): PaperProfile {
  return {
    id: 'p1',
    code: 'REPORT_100X75',
    name: 'Report 100x75',
    ...REPORT,
    unit: 'mm',
    fields: [],
    layout,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  } as PaperProfile;
}

describe('domain paper geometry — the reported single label', () => {
  it('resolves instead of throwing, normalising the inert cell to the printable area', () => {
    const geometry = resolvePaperProfileGeometry({ ...REPORT, layout: storedCell() });
    expect(geometry.layout).toEqual({
      columns: 1,
      cellWidthMm: 100,
      cellHeightMm: 73,
      columnGapMm: 0,
      rowPitchMm: 73,
      // The resolved mode is stated, so no snapshot consumer has to re-read the switch.
      enabled: false,
    });
    expect(geometry.printableHeightMm).toBe(73);
    expect(geometry.heightDots).toBe(599);
    expect(geometry.layout.cellHeightMm).toBe(73);
  });

  it('keeps paperProfileForCell a no-op for a single label', () => {
    const profile = profileWith();
    expect(paperProfileForCell(profile)).toBe(profile);
  });

  it('does not throw for a stale cell after a margin patch, because resolve normalises it', () => {
    expect(() => resolvePaperProfileGeometry({
      ...REPORT,
      marginTopMm: 2,
      marginBottomMm: 2,
      layout: storedCell(),
    })).not.toThrow();
  });
});

describe('domain paper geometry — genuine tiling', () => {
  it('still rejects a tiling whose cells are taller than the printable area, with numbers', () => {
    expect(() => resolvePaperProfileGeometry({
      ...REPORT,
      layout: storedCell({ columns: 2, cellWidthMm: 50, cellHeightMm: 75 }),
    })).toThrowError(/layout\.cellHeightMm must fit the printable height/);

    try {
      resolvePaperProfileGeometry({
        ...REPORT,
        layout: storedCell({ columns: 2, cellWidthMm: 50, cellHeightMm: 75 }),
      });
      throw new Error('expected the resolver to reject the tiling');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('75.00 mm (599 dots)');
      expect(message).toContain('73.00 mm (583 dots)');
      expect(message).toContain('2.00 mm too tall');
    }
  });

  it('still rejects a tiling wider than the printable area and a row pitch that overlaps', () => {
    expect(() => resolvePaperProfileGeometry({
      ...REPORT,
      layout: storedCell({ columns: 2, cellWidthMm: 52, cellHeightMm: 30, rowPitchMm: 30 }),
    })).toThrowError(/must fit the printable width: 2 × 52\.00 mm cells and gaps need 104\.00 mm/);

    expect(() => resolvePaperProfileGeometry({
      ...REPORT,
      layout: storedCell({ columns: 2, cellWidthMm: 48, cellHeightMm: 30, rowPitchMm: 20 }),
    })).toThrowError(/layout\.rowPitchMm must be at least layout\.cellHeightMm/);
  });

  it('accepts a tiling that fits', () => {
    const geometry = resolvePaperProfileGeometry({
      ...REPORT,
      layout: storedCell({ columns: 2, cellWidthMm: 46, cellHeightMm: 20, columnGapMm: 4, rowPitchMm: 28 }),
    });
    expect(geometry.cells).toHaveLength(2);
    expect(geometry.cells[1]!.xMm).toBe(50);
  });
});

describe('domain paper geometry — legacy partial layout', () => {
  it('completes a partial tiling layout with defaults instead of producing NaN', () => {
    const layout = resolvePaperProfileLayout({
      ...REPORT,
      layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25 } as never,
    });
    expect(layout.columnGapMm).toBe(0);
    expect(layout.rowPitchMm).toBe(25);
    const geometry = resolvePaperProfileGeometry({
      ...REPORT,
      layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25 } as never,
    });
    expect(geometry.cells.every((cell) => Number.isFinite(cell.xMm) && Number.isFinite(cell.yMm))).toBe(true);
    expect(geometry.layout.columnGapMm).toBe(0);
  });
});


/**
 * The multi-column migration matrix. The switch is persisted inside the layout
 * block; a profile written before it existed must still resolve to exactly the
 * surface it printed with, and a switched-off profile must keep its numbers
 * without letting them affect geometry.
 */
describe('domain paper geometry — multi-column switch migration', () => {
  const tiling = (overrides: Partial<{
    columns: number;
    cellWidthMm: number;
    cellHeightMm: number;
    columnGapMm: number;
    rowPitchMm: number;
    enabled: boolean;
  }> = {}) => storedCell({
    columns: 2,
    cellWidthMm: 46,
    cellHeightMm: 20,
    columnGapMm: 4,
    rowPitchMm: 28,
    ...overrides,
  });

  it('resolves no flag + 1 column as single', () => {
    const geometry = resolvePaperProfileGeometry({ ...REPORT, layout: storedCell() });
    expect(geometry.layout).toMatchObject({ columns: 1, enabled: false });
    expect(geometry.cells).toHaveLength(1);
  });

  it('resolves no flag + 2 columns as tiling (the legacy printed behaviour)', () => {
    const geometry = resolvePaperProfileGeometry({ ...REPORT, layout: tiling() });
    expect(geometry.layout).toMatchObject({ columns: 2, enabled: true });
    expect(geometry.cells).toHaveLength(2);
    expect(geometry.cells[1]!.xMm).toBe(50);
  });

  it('resolves flag true + 2 columns as tiling and flag false + 2 columns as single', () => {
    expect(resolvePaperProfileGeometry({ ...REPORT, layout: tiling({ enabled: true }) }).layout)
      .toMatchObject({ columns: 2, enabled: true });
    const disabled = resolvePaperProfileGeometry({ ...REPORT, layout: tiling({ enabled: false }) });
    expect(disabled.layout).toMatchObject({ columns: 1, enabled: false, cellWidthMm: 100, cellHeightMm: 73 });
    expect(disabled.cells).toHaveLength(1);
    expect(disabled.cells[0]!.xMm).toBe(0);
  });

  it('resolves flag true + 1 column as a single label (the controls stay available)', () => {
    const geometry = resolvePaperProfileGeometry({
      ...REPORT,
      layout: { columns: 1, cellWidthMm: 100, cellHeightMm: 73, columnGapMm: 0, rowPitchMm: 73, enabled: true },
    });
    expect(geometry.layout).toMatchObject({ columns: 1, enabled: false });
  });

  it('does not throw for a switched-off tiling whose numbers would be impossible on', () => {
    // 2 x 90 mm cells cannot fit a 100 mm printable width, and the pitch overlaps.
    expect(() => resolvePaperProfileGeometry({
      ...REPORT,
      layout: tiling({ cellWidthMm: 90, cellHeightMm: 900, columnGapMm: 0, rowPitchMm: 1, enabled: false }),
    })).not.toThrow();
    // The same numbers with the switch on are a genuine error, with numbers.
    expect(() => resolvePaperProfileGeometry({
      ...REPORT,
      layout: tiling({ cellWidthMm: 90, cellHeightMm: 900, columnGapMm: 0, rowPitchMm: 1, enabled: true }),
    })).toThrowError(/layout\.rowPitchMm must be at least layout\.cellHeightMm/);
  });

  it('keeps paperProfileForCell a no-op while the switch is off, and reduces when on', () => {
    const profile = profileWith(tiling({ enabled: false }));
    expect(paperProfileForCell(profile)).toBe(profile);

    const on = paperProfileForCell(profileWith(tiling()));
    expect(on.widthMm).toBe(46);
    expect(on.heightMm).toBe(20);
    expect(on.layout).toBeUndefined();
    expect(on.marginLeftMm).toBe(0);
  });

  it('makes the stored switch explicit on read without touching the numbers', () => {
    expect(isMultiColumnEnabled(undefined)).toBe(false);
    expect(isMultiColumnEnabled(storedCell())).toBe(false);
    expect(isMultiColumnEnabled(tiling())).toBe(true);
    expect(isMultiColumnEnabled(tiling({ enabled: false }))).toBe(false);

    expect(normaliseStoredPaperLayout(undefined)).toBeUndefined();
    expect(normaliseStoredPaperLayout(tiling())).toEqual({ ...tiling(), enabled: true });
    expect(normaliseStoredPaperLayout(tiling({ enabled: false }))).toEqual({ ...tiling(), enabled: false });
    // The stored numbers survive the normalisation, value for value.
    const explicit = normaliseStoredPaperLayout(tiling({ enabled: false }))!;
    expect(explicit.columns).toBe(2);
    expect(explicit.cellWidthMm).toBe(46);
    expect(explicit.cellHeightMm).toBe(20);
    expect(explicit.columnGapMm).toBe(4);
    expect(explicit.rowPitchMm).toBe(28);
  });

  it('carries the equal-width sizing option through the resolver', () => {
    const geometry = resolvePaperProfileGeometry({ ...REPORT, layout: { ...tiling(), sizing: 'auto' as const } });
    expect(geometry.layout.sizing).toBe('auto');
  });
});

describe('domain paper geometry — a tiling cell is its own media', () => {
  it('reduces a portrait cell to a portrait page on a landscape sheet', () => {
    const cell = paperProfileForCell(profileWith({
      columns: 2, cellWidthMm: 47, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true,
    }));
    expect(cell.widthMm).toBe(47);
    expect(cell.heightMm).toBe(71);
    // 47 x 71 is portrait; reusing the sheet's landscape orientation transposed
    // the printed page to 71 x 47 and clipped every field.
    expect(cell.orientation).toBe('portrait');
  });

  it('turns the cell page with the sheet the printer is fed', () => {
    const portraitSheet = { ...profileWith({
      columns: 2, cellWidthMm: 47, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true,
    }), orientation: 'portrait' as const };
    const cell = paperProfileForCell(portraitSheet);
    // The design canvas draws this cell as 71 x 47 mm on the turned sheet.
    expect(cell.widthMm).toBe(47);
    expect(cell.heightMm).toBe(71);
    expect(cell.orientation).toBe('landscape');
  });
});
