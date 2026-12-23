import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { LocaleProvider } from '../../../i18n/index.js';
import { PaperCanvas } from '../components/PaperCanvas.js';
import { CSS_PX_PER_MM } from '../model/geometry.js';
import { DEFAULT_FORM, DEFAULT_UX } from '../model/defaults.js';
import type { PaperForm, PaperProfileLayout } from '../model/types.js';

/**
 * The canvas is where the tiling becomes visible: the sheet is the media, one
 * outline per label cell, one band per die-cut gap, the first cell marked as the
 * surface the operator designs on. OFF draws none of it — the single-label
 * workflow keeps the stored numbers out of the canvas entirely.
 */
const FORM: PaperForm = {
  ...DEFAULT_FORM,
  code: 'CANVAS_2UP',
  name: 'Canvas 2-up',
  widthMm: 104,
  heightMm: 30,
  orientation: 'landscape',
  marginTopMm: 1,
  marginRightMm: 2,
  marginBottomMm: 1,
  marginLeftMm: 2,
};

const LAYOUT: PaperProfileLayout = {
  columns: 2,
  cellWidthMm: 48,
  cellHeightMm: 25,
  columnGapMm: 4,
  rowPitchMm: 28,
};

function render(form: PaperForm): string {
  return renderToStaticMarkup(
    <LocaleProvider>
      <PaperCanvas form={form} ux={DEFAULT_UX} scale={CSS_PX_PER_MM} />
    </LocaleProvider>,
  );
}

function count(markup: string, token: string): number {
  return markup.split(token).length - 1;
}

describe('canvas multi-column overlay', () => {
  it('draws one cell per column and one gap band, with cell one as the design surface', () => {
    const markup = render({ ...FORM, layout: LAYOUT });
    expect(count(markup, 'data-layout-cell=')).toBe(2);
    expect(count(markup, 'data-layout-gap=')).toBe(1);
    expect(markup).toContain('data-design-cell="true"');
    expect(count(markup, 'data-design-cell="true"')).toBe(1);
  });

  it('draws no cells at all when the switch is off, even though the block still stores them', () => {
    const form: PaperForm = { ...FORM, layout: { ...LAYOUT, enabled: false } };
    const markup = render(form);
    expect(count(markup, 'data-layout-cell=')).toBe(0);
    expect(count(markup, 'data-layout-gap=')).toBe(0);
    // The sheet is the whole media either way: the switch changes the overlay,
    // not the paper the operator is designing on.
    expect(markup).toContain(`width:${104 * CSS_PX_PER_MM}px;height:${30 * CSS_PX_PER_MM}px`);
    expect(form.layout!.columns).toBe(2);
  });

  it('draws no cells for a legacy single label with no block', () => {
    expect(count(render(FORM), 'data-layout-cell=')).toBe(0);
  });

  it('still draws the cells of a legacy multi-column block with no flag (migration)', () => {
    const markup = render({ ...FORM, layout: LAYOUT });
    expect(count(markup, 'data-layout-cell=')).toBe(2);
  });

  it('draws the cells only for an active tiling, never for an enabled one-column block', () => {
    const oneColumn: PaperProfileLayout = { ...LAYOUT, columns: 1, enabled: true };
    expect(count(render({ ...FORM, layout: oneColumn }), 'data-layout-cell=')).toBe(0);
  });
});
