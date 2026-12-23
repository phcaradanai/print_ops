import { describe, expect, it } from 'vitest';

import {
  isMultiColumnEnabled,
  isTilingLayout,
  LAYOUT_EPSILON_MM,
  MAX_LAYOUT_COLUMNS,
  normalisePaperCellLayout,
  resolvePaperLayoutDiagnostic,
  resolvePaperLayoutMode,
  type PaperLayoutDiagnosticInput,
} from './paper-layout.js';
import { resolveLabelGeometry } from './label-geometry.js';

/**
 * The profile from the operator report: a 100 x 75 mm sheet, 1 mm top and
 * bottom margins (printable 100 x 73 mm), 203 dpi, and a stored cell of
 * 100 x 75 mm in a single-column layout.
 */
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

function diagnostic(input: Partial<PaperLayoutDiagnosticInput> = {}) {
  return resolvePaperLayoutDiagnostic({
    ...REPORT,
    layout: storedCell(),
    ...input,
  });
}

describe('paper layout diagnostic — the reported single label', () => {
  it('does not block a single label whose stored cell is taller than the printable area', () => {
    const d = diagnostic();
    expect(d).not.toBeNull();
    expect(d!.severity).toBe('info');
    expect(d!.mode).toBe('single');
    expect(d!.category).toBe('layout-overflow');
    // The numbers of the report: 75 - 73 = 2.00 mm = 16 dots at 203 dpi.
    expect(d!.printable.heightMm).toBe(73);
    expect(d!.printable.heightDots).toBe(583);
    expect(d!.overflow.heightMm).toBe(2);
    expect(d!.overflow.heightDots).toBe(16);
    expect(d!.maxCellHeightMm).toBe(73);
    expect(d!.message).toContain('single label');
  });

  it('reports nothing for a profile with no layout block', () => {
    expect(resolvePaperLayoutDiagnostic({ ...REPORT, layout: undefined })).toBeNull();
    expect(resolvePaperLayoutDiagnostic({ ...REPORT, layout: null })).toBeNull();
  });

  it('normalises the inert cell to the printable area for a single label', () => {
    const normalised = normalisePaperCellLayout({ ...REPORT, layout: storedCell() });
    expect(normalised).toEqual({
      columns: 1,
      cellWidthMm: 100,
      cellHeightMm: 73,
      columnGapMm: 0,
      rowPitchMm: 73,
    });
  });
});

describe('paper layout diagnostic — real tiling', () => {
  it('rejects a two-column tiling whose cells are taller than the printable area, with numbers', () => {
    const d = diagnostic({ layout: storedCell({ columns: 2, cellWidthMm: 50, cellHeightMm: 75 }) });
    expect(d).not.toBeNull();
    expect(d!.severity).toBe('error');
    expect(d!.mode).toBe('tiling');
    expect(d!.axis).toBe('height');
    expect(d!.overflow.heightMm).toBe(2);
    expect(d!.overflow.heightDots).toBe(16);
    // The exact arithmetic string from the report, mm and dots together.
    expect(d!.calculation).toBe(
      '75.00 mm (599 dots) > 75.00 − 1.00 − 1.00 = 73.00 mm (583 dots)',
    );
    expect(d!.maxCellHeightMm).toBe(73);
    expect(d!.maxCellHeightDots).toBe(583);
    expect(d!.message).toContain('75.00 mm (599 dots)');
    expect(d!.message).toContain('2.00 mm (16 dots) too tall');
    const fix = d!.fixes.find((candidate) => candidate.action === 'set-cell-height');
    expect(fix?.valueMm).toBe(73);
    expect(fix?.setting).toBe('layout.cellHeightMm');
  });

  it('rejects a tiling wider than the printable width', () => {
    const d = diagnostic({ layout: storedCell({ columns: 2, cellWidthMm: 52, cellHeightMm: 30, rowPitchMm: 30 }) });
    expect(d!.severity).toBe('error');
    expect(d!.axis).toBe('width');
    expect(d!.overflow.widthMm).toBe(4);
    expect(d!.overflow.widthDots).toBe(32);
    expect(d!.overflow.rightMm).toBe(4);
    expect(d!.fixes.some((fix) => fix.action === 'set-columns')).toBe(true);
  });

  it('calls a tiling larger than the sheet a physical limit, and offers dropping the layout', () => {
    const d = diagnostic({ layout: storedCell({ columns: 2, cellWidthMm: 60, cellHeightMm: 80, rowPitchMm: 80 }) });
    expect(d!.severity).toBe('error');
    expect(d!.category).toBe('physical-limit');
    expect(d!.fixes.some((fix) => fix.action === 'remove-layout')).toBe(true);
  });

  it('rejects a row pitch shorter than the cell height as an invalid setting', () => {
    const d = diagnostic({ layout: storedCell({ columns: 2, cellWidthMm: 48, cellHeightMm: 30, rowPitchMm: 20 }) });
    expect(d!.severity).toBe('error');
    expect(d!.category).toBe('invalid-setting');
    expect(d!.responsibleSetting).toBe('layout.rowPitchMm');
    expect(d!.message).toContain('10.00 mm (80 dots)');
    expect(d!.messageParams['overlapMm']).toBe('10.00');
  });

  it('reports an invalid stored setting instead of guessing', () => {
    const zeroColumns = diagnostic({ layout: storedCell({ columns: 0 }) });
    expect(zeroColumns!.category).toBe('invalid-setting');
    expect(zeroColumns!.responsibleSetting).toBe('layout.columns');
    expect(zeroColumns!.messageParams['max']).toBe(MAX_LAYOUT_COLUMNS);

    const negativeCell = diagnostic({ layout: storedCell({ columns: 2, cellWidthMm: -1 }) });
    expect(negativeCell!.category).toBe('invalid-setting');
    expect(negativeCell!.responsibleSetting).toBe('layout.cellWidthMm');
  });
});

describe('paper layout diagnostic — legacy and tolerance', () => {
  it('accepts a legacy partial tiling layout without producing NaN', () => {
    const normalised = normalisePaperCellLayout({
      ...REPORT,
      layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25 },
    });
    expect(normalised).toEqual({ columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 0, rowPitchMm: 25 });
    expect(Object.values(normalised).every(Number.isFinite)).toBe(true);
    // 2 x 48 mm fits the 100 mm printable width, 25 mm fits the 73 mm height.
    expect(resolvePaperLayoutDiagnostic({ ...REPORT, layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25 } })).toBeNull();
  });

  it('uses one 1e-6 mm epsilon, so the old 1e-9 / 1e-4 split cannot happen', () => {
    expect(LAYOUT_EPSILON_MM).toBe(1e-6);
    // 0.00005 mm over is a real value, reported consistently (the old web
    // validator with +1e-4 passed it while the API with +1e-9 rejected it).
    const over = diagnostic({ layout: storedCell({ columns: 2, cellWidthMm: 50, cellHeightMm: 73.00005 }) });
    expect(over!.severity).toBe('error');
    expect(over!.overflow.heightMm).toBeCloseTo(0.00005, 9);
    // Below the epsilon it is floating-point noise and nothing is reported.
    expect(diagnostic({ layout: storedCell({ columns: 2, cellWidthMm: 50, cellHeightMm: 73.0000001 }) })).toBeNull();
  });
});

describe('paper layout diagnostic — oriented frame', () => {
  it('reports a portrait orientation on a landscape-sized sheet against the printed axes', () => {
    const d = diagnostic({ orientation: 'portrait' });
    expect(d!.mode).toBe('single');
    // The media is printed 75 x 100 mm; the stored height becomes the page width.
    expect(d!.sheet.widthMm).toBe(75);
    expect(d!.sheet.heightMm).toBe(100);
    expect(d!.printable.widthMm).toBe(73);
    expect(d!.axis).toBe('width');
    expect(d!.overflow.widthMm).toBe(2);
    expect(d!.overflow.widthDots).toBe(16);
  });
});

describe('render path (shared label model)', () => {
  it('prints the reported single label without a layout-overflow issue', () => {
    const geometry = resolveLabelGeometry({ ...REPORT, layout: storedCell() });
    expect(geometry.issues.map((issue) => issue.code)).not.toContain('LAYOUT_OVERFLOW');
    expect(geometry.layout.cellHeightMm).toBe(73);
    expect(geometry.design.heightMm).toBe(73);
    expect(geometry.printable.heightMm).toBe(73);
  });

  it('still reports a genuine tiling overflow, worded about the axis that overflows', () => {
    const geometry = resolveLabelGeometry({
      ...REPORT,
      layout: storedCell({ columns: 2, cellWidthMm: 50, cellHeightMm: 75 }),
    });
    const issue = geometry.issues.find((candidate) => candidate.code === 'LAYOUT_OVERFLOW');
    expect(issue).toBeDefined();
    expect(issue!.message).toContain('too tall');
    expect(issue!.detail?.['axis']).toBe('height');
    expect(issue!.detail?.['heightOverflowMm']).toBe(2);
  });
});


/**
 * The persisted multi-column switch. One rule, written here once and read by
 * the editor, the API validator, the domain resolver and the render path:
 * absent means ON iff columns > 1; an explicit value wins; a tiling needs both
 * the switch on and more than one column.
 */
describe('multi-column switch — one rule, both modes', () => {
  it('treats a profile with no switch as ON iff it has more than one column', () => {
    expect(isMultiColumnEnabled(undefined)).toBe(false);
    expect(isMultiColumnEnabled(null)).toBe(false);
    expect(isMultiColumnEnabled(storedCell())).toBe(false);
    expect(isMultiColumnEnabled(storedCell({ columns: 1 }))).toBe(false);
    expect(isMultiColumnEnabled(storedCell({ columns: 2 }))).toBe(true);
    expect(resolvePaperLayoutMode(storedCell({ columns: 3 }))).toBe('tiling');
  });

  it('lets the explicit switch override the column count, and needs both to tile', () => {
    expect(isMultiColumnEnabled(storedCell({ columns: 3, enabled: false }))).toBe(false);
    expect(resolvePaperLayoutMode(storedCell({ columns: 3, enabled: false }))).toBe('single');
    expect(isTilingLayout(storedCell({ columns: 3, enabled: false }))).toBe(false);
    expect(resolvePaperLayoutMode(storedCell({ columns: 1, enabled: true }))).toBe('single');
    expect(resolvePaperLayoutMode(storedCell({ columns: 2, enabled: true }))).toBe('tiling');
  });

  it('normalises a switched-off tiling to the printable area instead of its stored cell', () => {
    const disabled = normalisePaperCellLayout({
      ...REPORT,
      layout: storedCell({ columns: 3, cellWidthMm: 30, cellHeightMm: 11, columnGapMm: 2, rowPitchMm: 11, enabled: false }),
    });
    expect(disabled).toEqual({ columns: 1, cellWidthMm: 100, cellHeightMm: 73, columnGapMm: 0, rowPitchMm: 73 });

    const enabled = normalisePaperCellLayout({
      ...REPORT,
      layout: storedCell({ columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 4, rowPitchMm: 28, enabled: true }),
    });
    expect(enabled).toEqual({ columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 4, rowPitchMm: 28 });
  });

  it('reports the mode from the switch, not from columns, and offers to flip it', () => {
    const disabled = resolvePaperLayoutDiagnostic({
      ...REPORT,
      layout: storedCell({ columns: 3, cellWidthMm: 30, cellHeightMm: 11, columnGapMm: 2, rowPitchMm: 11, enabled: false }),
    });
    expect(disabled?.mode).toBe('single');
    expect(disabled?.category).toBe('layout-disabled');
    expect(disabled?.severity).toBe('info');
    expect(disabled?.responsibleSetting).toBe('layout.enabled');
    const enable = disabled?.fixes.find((fix) => fix.action === 'enable-multi-column');
    expect(enable).toMatchObject({ columns: 3, setting: 'layout.enabled' });
    // The preserved numbers are never offered up for rewriting while OFF.
    expect(disabled?.fixes.some((fix) => fix.action === 'reset-cell')).toBe(false);
    expect(disabled?.fixes.some((fix) => fix.action === 'remove-layout')).toBe(true);
  });

  it('offers the flag-flipping fix for a legacy single label that could tile', () => {
    const d = diagnostic({ layout: storedCell({ cellWidthMm: 48, cellHeightMm: 25 }) });
    expect(d?.mode).toBe('single');
    const enable = d?.fixes.find((fix) => fix.action === 'enable-multi-column');
    expect(enable).toBeDefined();
    expect(enable!.columns).toBeGreaterThanOrEqual(2);
    // A single label keeps its "reset the inert cell" fix; the enable fix is additive.
    expect(d?.fixes.some((fix) => fix.action === 'reset-cell')).toBe(true);
  });

  it('does not validate a switched-off tiling even when its numbers are impossible', () => {
    const d = resolvePaperLayoutDiagnostic({
      ...REPORT,
      layout: storedCell({ columns: 2, cellWidthMm: 0.5, cellHeightMm: 900, columnGapMm: -3, rowPitchMm: 1, enabled: false }),
    });
    // Inert data: the card explains the switch, never a fit error.
    expect(d?.severity).toBe('info');
    expect(d?.category).toBe('layout-disabled');
    expect(d?.messageKey).toBe('layout.diagnostic.multiColumnDisabled');
  });
});
