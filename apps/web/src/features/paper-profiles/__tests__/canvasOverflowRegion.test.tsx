import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { LocaleProvider } from '../../../i18n/index.js';
import { PaperCanvas } from '../components/PaperCanvas.js';
import { CSS_PX_PER_MM } from '../model/geometry.js';
import { DEFAULT_FORM, DEFAULT_UX } from '../model/defaults.js';
import { paperLayoutDiagnostic } from '../model/validation.js';
import type { DynamicField, PaperForm } from '../model/types.js';

/**
 * D5/D6: with a tiling active, a field beyond cell 1 is clipped by the printed
 * cell. The canvas used to draw it inside cell 2 with no warning, and the
 * tiling overflow was a 2 px bar on the printable edge that read as the edge
 * itself. The canvas now draws the cut-away region as a hatched band on the
 * cell edge it crosses, and the layout overflow as a hatched, labelled region.
 */
const WIDE_FIELD: DynamicField = {
  id: 'f-wide', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: '1234567890',
  type: 'text', xMm: 50, yMm: 45, fontSize: 10, bold: false, color: '#000000', align: 'left',
  displayWidthMm: 20,
};

const OVERFLOW_FORM: PaperForm = {
  ...DEFAULT_FORM,
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  orientation: 'landscape',
  layout: { columns: 2, cellWidthMm: 60, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true },
};

const FITTING_FORM: PaperForm = {
  ...OVERFLOW_FORM,
  layout: { columns: 2, cellWidthMm: 47, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true },
};

function render(form: PaperForm, fields: DynamicField[]): string {
  const ux = { ...DEFAULT_UX, dynamicFields: fields };
  return renderToStaticMarkup(
    <LocaleProvider>
      <PaperCanvas
        form={form}
        ux={ux}
        scale={CSS_PX_PER_MM}
        selectedFieldId="f-wide"
        onFieldSelect={() => {}}
        layoutDiagnostic={paperLayoutDiagnostic(form, fields)}
      />
    </LocaleProvider>,
  );
}

function styleOf(markup: string, pattern: RegExp): Record<string, string> {
  const match = pattern.exec(markup);
  if (!match) throw new Error('no element matched ' + pattern);
  const style: Record<string, string> = {};
  for (const declaration of match[1]!.split(';')) {
    const at = declaration.indexOf(':');
    if (at < 0) continue;
    style[declaration.slice(0, at).trim()] = declaration.slice(at + 1).trim();
  }
  return style;
}

describe('canvas overflow regions', () => {
  it('marks the cut-away part of a field outside cell 1, attached to the cell edge', () => {
    const markup = render(OVERFLOW_FORM, [WIDE_FIELD]);
    expect(markup).toContain('class="pp-canvas-field-overflow"');
    expect(markup).toContain('data-field-id="f-wide"');
    const style = styleOf(markup, /class="pp-canvas-field-overflow"[^>]*style="([^"]*)"/);
    // Cell 1 is 60 mm wide; the field starts at 50 and is 20 wide, so the marked
    // region starts exactly on the 60 mm cell edge and runs to 70 mm.
    expect(Number.parseFloat(style['left']!)).toBeCloseTo(60 * CSS_PX_PER_MM, 3);
    expect(Number.parseFloat(style['width']!)).toBeCloseTo(10 * CSS_PX_PER_MM, 3);
  });

  it('draws the layout overflow as a hatched band with the real value, not a 2 px boundary', () => {
    const markup = render(OVERFLOW_FORM, [WIDE_FIELD]);
    const band = styleOf(markup, /class="pp-canvas-layout-warning pp-canvas-layout-warning--width"[^>]*style="([^"]*)"/);
    expect(Number.parseFloat(band['width']!)).toBeGreaterThan(3);
    expect(markup).toContain('pp-canvas-layout-warning__tag');
    // 2 x 60 + 2 = 122 used against 96 printable: 26 mm over the right edge.
    expect(markup).toContain('26 mm');
    expect(markup).toContain('data-overflow-mm="26"');
  });

  it('does not paint a layout band for a field-only overflow', () => {
    const fieldOnly = render(FITTING_FORM, [WIDE_FIELD]);
    // The cell fits (47 x 71 cells, 2 mm gap = the 96 mm printable width), so
    // only the field mark exists — no misleading 0 mm layout bar.
    expect(fieldOnly).not.toContain('pp-canvas-layout-warning--width');
    expect(fieldOnly).toContain('pp-canvas-field-overflow');
  });
});
