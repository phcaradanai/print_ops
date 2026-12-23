import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { renderLabelDocumentHtml, resolveLabelPageGeometry } from './label-design.js';
import { isTilingLayout } from './paper-layout.js';
import type { LabelDesignProfile } from './label-design.js';

/**
 * A legacy 2-up profile exactly as it was stored BEFORE the multi-column switch
 * existed: a 104 x 30 mm sheet, 48 x 25 mm cells with 4 mm gaps, and a stored
 * layout block with no enabled key.
 */
const LEGACY_PROFILE: LabelDesignProfile = {
  code: 'LEGACY_2UP',
  name: 'Legacy 2-up',
  widthMm: 104,
  heightMm: 30,
  gapMm: 3,
  marginTopMm: 1,
  marginRightMm: 2,
  marginBottomMm: 1,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  outputPolicy: 'actual',
  layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 4, rowPitchMm: 28 },
  fields: [
    {
      id: 'f-name', key: 'customer', label: 'Customer', defaultValue: 'ACME',
      type: 'text', xMm: 2, yMm: 1.5, fontSize: 10, bold: true, color: '#111111',
      align: 'left', rotation: 0,
    },
    {
      id: 'f-date', key: 'printed_on', label: 'Printed', defaultValue: '2026-12-23',
      type: 'date', xMm: 2, yMm: 8, fontSize: 8,
      bold: false, color: '#000000', align: 'left', rotation: 90,
    },
    {
      id: 'f-code', key: 'serial', label: 'Serial', defaultValue: 'SN-0001',
      type: 'text', xMm: 2, yMm: 16, fontSize: 9, bold: false, color: '#000000',
      align: 'left', displayWidthMm: 40, maxLines: 2, shrinkToFit: true,
    },
  ],
};

/**
 * The sha256 of this exact label document before the switch landed. Pinned so
 * the migration cannot drift: a legacy profile (no enabled key, 2 columns)
 * must still produce byte-identical HTML. The embedded font face is stripped
 * first - it is not label data, so a font update must not fail this proof.
 */
const LEGACY_PAGE_SHA256 = '091f72774cf6e1a3029f8316d82ceaa3321ace290f3563a27a47fa1262553146';

/** The document an HTML transport (CUPS, spooler, Chromium raster) receives. */
function documentOf(profile: LabelDesignProfile): string {
  return renderLabelDocumentHtml(profile)
    .replace(/<style data-printops-font>[\s\S]*?<\/style>/, '');
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

describe('multi-column output — a legacy profile keeps its exact bytes', () => {
  it('renders the pinned pre-switch document for a no-flag 2-column profile', () => {
    const page = documentOf(LEGACY_PROFILE);
    expect(sha256(page)).toBe(LEGACY_PAGE_SHA256);
    // The page is one cell: every job prints a cell and the printer repeats it.
    expect(page).toContain('@page{size:48mm 25mm;margin:0}');
    expect(page).toContain('width:48mm;height:25mm');
  });

  it('renders the explicit switch-on profile byte-identically to the legacy profile', () => {
    const legacy = documentOf(LEGACY_PROFILE);
    const explicit = documentOf({
      ...LEGACY_PROFILE,
      layout: { ...LEGACY_PROFILE.layout!, enabled: true },
    });
    expect(explicit).toBe(legacy);
    expect(sha256(explicit)).toBe(LEGACY_PAGE_SHA256);
  });

  it('prints the whole sheet when the switch is off, with the stored numbers untouched', () => {
    const disabled: LabelDesignProfile = {
      ...LEGACY_PROFILE,
      layout: { ...LEGACY_PROFILE.layout!, enabled: false },
    };
    const page = documentOf(disabled);
    expect(sha256(page)).not.toBe(LEGACY_PAGE_SHA256);
    expect(page).toContain('@page{size:104mm 30mm;margin:0}');
    // The stored tiling survives on the profile; only the page surface changes.
    expect(disabled.layout!.columns).toBe(2);
    expect(isTilingLayout(disabled.layout)).toBe(false);
    expect(isTilingLayout(LEGACY_PROFILE.layout)).toBe(true);
    // Fields still start at the printable origin of the sheet (margins included).
    expect(page).toContain('left:4mm;top:2.5mm');
  });

  it('composes the cell-only page for an active tiling, which is what raster gets', () => {
    const geometry = resolveLabelPageGeometry(LEGACY_PROFILE);
    expect(geometry.page.widthMm).toBe(48);
    expect(geometry.page.heightMm).toBe(25);
    expect(geometry.design).toMatchObject({ xMm: 0, yMm: 0, widthMm: 48, heightMm: 25 });
    // The page is always ONE cell: the printer repeats it, so the page geometry
    // has a single cell and no tiling block of its own.
    expect(geometry.cells).toHaveLength(1);
    expect(geometry.layout.columns).toBe(1);
  });
});
