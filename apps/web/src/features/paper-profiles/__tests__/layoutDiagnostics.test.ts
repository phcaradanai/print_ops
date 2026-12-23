import { describe, expect, it } from 'vitest';

import { LAYOUT_EPSILON_MM, resolvePaperLayoutDiagnostic } from '@printerops/shared';
import { DEFAULT_FORM } from '../model/defaults.js';
import { paperLayoutDiagnostic, validateImportDraft, validatePaperForm } from '../model/validation.js';
import type { PaperForm } from '../model/types.js';

/**
 * The reported profile: sheet 100 x 75 mm, 1 mm top and bottom margins
 * (printable 100 x 73 mm), 203 dpi, stored cell 100 x 75 mm, one column.
 */
function reportForm(overrides: Partial<PaperForm> = {}): PaperForm {
  return {
    ...DEFAULT_FORM,
    code: 'REPORT_100X75',
    name: 'Report 100 x 75',
    widthMm: 100,
    heightMm: 75,
    marginTopMm: 1,
    marginRightMm: 0,
    marginBottomMm: 1,
    marginLeftMm: 0,
    dpi: 203,
    orientation: 'landscape',
    layout: { columns: 1, cellWidthMm: 100, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75 },
    ...overrides,
  };
}

describe('web layout validation — single label', () => {
  it('accepts the reported 100 x 75 profile with a 100 x 75 stored cell', () => {
    expect(validatePaperForm(reportForm())).toEqual([]);
  });

  it('keeps accepting it when the margins change and leave the stored cell stale', () => {
    const form = reportForm({ marginTopMm: 2, marginBottomMm: 2 });
    expect(validatePaperForm(form)).toEqual([]);
  });

  it('never produces NaN for a legacy partial layout', () => {
    const form = reportForm({ layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25 } as never });
    const issues = validatePaperForm(form);
    expect(issues.some((issue) => /NaN/.test(issue.messageKey) || /NaN/.test(String(issue.params ?? '')))).toBe(false);
    expect(issues).toEqual([]);
  });

  it('accepts a single-label cell that is smaller than the printable area', () => {
    const form = reportForm({ layout: { columns: 1, cellWidthMm: 40, cellHeightMm: 20, columnGapMm: 0, rowPitchMm: 20 } });
    expect(validatePaperForm(form)).toEqual([]);
  });

  it('reports the informational diagnostic for the inert cell', () => {
    const diagnostic = paperLayoutDiagnostic(reportForm());
    expect(diagnostic?.severity).toBe('info');
    expect(diagnostic?.mode).toBe('single');
    expect(diagnostic?.messageParams['printableHeightMm']).toBe('73.00');
  });
});

describe('web layout validation — genuine tiling', () => {
  it('rejects a two-column tiling with an oversized cell, with the expected numbers', () => {
    const issues = validatePaperForm(reportForm({
      layout: { columns: 2, cellWidthMm: 50, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75 },
    }));
    expect(issues).toHaveLength(1);
    expect(issues[0]!.field).toBe('layout.cellHeightMm');
    expect(issues[0]!.messageKey).toBe('validation.layoutDoesNotFitHeight');
    expect(issues[0]!.params).toMatchObject({
      requiredMm: 75,
      requiredDots: 599,
      printableMm: 73,
      printableDots: 583,
      overflowMm: 2,
      overflowDots: 16,
    });
  });

  it('rejects a tiling wider than the printable width', () => {
    const issues = validatePaperForm(reportForm({
      layout: { columns: 2, cellWidthMm: 52, cellHeightMm: 30, columnGapMm: 0, rowPitchMm: 30 },
    }));
    expect(issues.map((issue) => issue.messageKey)).toContain('validation.layoutDoesNotFitWidth');
    const widthIssue = issues.find((issue) => issue.messageKey === 'validation.layoutDoesNotFitWidth');
    expect(widthIssue!.params).toMatchObject({ overflowMm: 4, overflowDots: 32 });
  });

  it('rejects a row pitch that overlaps the next row', () => {
    const issues = validatePaperForm(reportForm({
      layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 30, columnGapMm: 0, rowPitchMm: 20 },
    }));
    expect(issues[0]!.field).toBe('layout.rowPitchMm');
    expect(issues[0]!.messageKey).toBe('validation.layoutPitch');
    expect(issues[0]!.params).toMatchObject({ pitchMm: '20.00', cellHeightMm: '30.00', overlapMm: '10.00' });
  });

  it('rejects a non-integer column count and a non-positive cell', () => {
    // Only while the switch is ON is the block live; the persisted flag is what
    // makes these numbers validation-relevant.
    expect(validatePaperForm(reportForm({
      layout: { columns: 0, cellWidthMm: 50, cellHeightMm: 20, columnGapMm: 0, rowPitchMm: 20, enabled: true },
    }))[0]!.messageKey).toBe('validation.layoutColumns');
    expect(validatePaperForm(reportForm({
      layout: { columns: 2, cellWidthMm: 0, cellHeightMm: 20, columnGapMm: 0, rowPitchMm: 20 },
    }))[0]!.field).toBe('layout.cellWidthMm');
  });

  it('ignores a switched-off tiling entirely, including impossible numbers', () => {
    // OFF is the single-label workflow: the numbers are preserved, not checked.
    expect(validatePaperForm(reportForm({
      layout: { columns: 3, cellWidthMm: 0.5, cellHeightMm: 900, columnGapMm: -3, rowPitchMm: 1, enabled: false },
    }))).toEqual([]);
  });
});

describe('web layout validation — one epsilon, one answer', () => {
  it('agrees with the shared diagnostic around the epsilon, unlike the old 1e-4 / 1e-9 split', () => {
    // 0.00005 mm over the printable height: the old web rule (+1e-4) passed it
    // while the API and domain (+1e-9) rejected it. One epsilon, both reject.
    const over = reportForm({
      layout: { columns: 2, cellWidthMm: 50, cellHeightMm: 73.00005, columnGapMm: 0, rowPitchMm: 73.00005 },
    });
    expect(validatePaperForm(over).map((issue) => issue.messageKey)).toContain('validation.layoutDoesNotFitHeight');
    const shared = resolvePaperLayoutDiagnostic({
      widthMm: over.widthMm,
      heightMm: over.heightMm,
      marginTopMm: over.marginTopMm,
      marginRightMm: over.marginRightMm,
      marginBottomMm: over.marginBottomMm,
      marginLeftMm: over.marginLeftMm,
      orientation: over.orientation,
      dpi: over.dpi,
      gapMm: over.gapMm,
      layout: over.layout,
    });
    expect(shared?.severity).toBe('error');
    expect(shared!.overflow.heightMm).toBeCloseTo(0.00005, 9);

    // Below the epsilon: floating-point noise, accepted by both.
    const noise = reportForm({
      layout: { columns: 2, cellWidthMm: 50, cellHeightMm: 73.0000001, columnGapMm: 0, rowPitchMm: 73.0000001 },
    });
    expect(validatePaperForm(noise)).toEqual([]);
    expect(LAYOUT_EPSILON_MM).toBe(1e-6);
  });

  it('compares a portrait profile in the oriented frame', () => {
    const form = reportForm({ orientation: 'portrait' });
    const diagnostic = paperLayoutDiagnostic(form);
    expect(diagnostic?.severity).toBe('info');
    expect(diagnostic?.sheet.widthMm).toBe(75);
    expect(diagnostic?.printable.widthMm).toBe(73);
    expect(diagnostic?.axis).toBe('width');
    // Still valid: a single label is the sheet, whatever the orientation.
    expect(validatePaperForm(form)).toEqual([]);
  });
});

describe('web import validation', () => {
  it('accepts the reported single-label layout on import and refuses a genuine tiling overflow', () => {
    const draft = { ...reportForm(), code: 'REPORT_100X75' };
    expect(validateImportDraft(draft)).toEqual([]);
    expect(validateImportDraft({
      ...draft,
      layout: { columns: 2, cellWidthMm: 50, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75 },
    }).map((issue) => issue.messageKey)).toContain('validation.layoutDoesNotFitHeight');
  });
});
