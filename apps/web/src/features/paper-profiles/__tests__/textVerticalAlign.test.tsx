/**
 * Text alignment inside a text field, in the production HTML.
 *
 * Vertical alignment is asserted against the real documents - `buildPrintPreview`
 * (what Design, Live Output and the raster path render) and
 * `renderLabelFieldsHtml` (what a companion template stores) - not against a
 * canvas lookalike, so a preview that agreed with itself but not with the paper
 * could not pass. The field box must not move: only the lines inside it do.
 */

import { describe, expect, it } from 'vitest';
import { renderLabelFieldsHtml } from '@printerops/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildPrintPreview, profileForRendering } from '../model/labelGeometry.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import { CanvasField } from '../components/PaperCanvas.js';
import type { DynamicField, PaperForm } from '../model/types.js';

const FORM: PaperForm = {
  ...DEFAULT_FORM,
  code: 'TEXT_ALIGN',
  name: 'Text alignment',
  widthMm: 60,
  heightMm: 40,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
};

const FIELD: DynamicField = {
  id: 'f-name',
  key: 'name',
  label: 'Name',
  defaultValue: 'Hello',
  type: 'text',
  xMm: 5,
  yMm: 6,
  fontSize: 12,
  bold: false,
  color: '#111111',
  align: 'left',
  displayWidthMm: 30,
  maxLines: 3,
};

const previewHtml = (field: DynamicField) => buildPrintPreview(FORM, [field]).html;
const fragmentHtml = (field: DynamicField) => renderLabelFieldsHtml(profileForRendering(FORM, [field]));

describe('vertical alignment in the production HTML', () => {
  it.each([
    ['middle', 'justify-content:center'],
    ['bottom', 'justify-content:flex-end'],
  ] as const)('renders %s alignment in buildPrintPreview and the template fragment', (verticalAlign, rule) => {
    for (const html of [previewHtml({ ...FIELD, verticalAlign }), fragmentHtml({ ...FIELD, verticalAlign })]) {
      expect(html).toContain('display:flex;flex-direction:column;' + rule);
      // The whole-line block the lines sit in, measured in line heights.
      expect(html).toContain('height:3.5999999999999996em');
    }
  });

  it('leaves the field box exactly where it was', () => {
    const top = previewHtml({ ...FIELD, verticalAlign: 'top' });
    const bottom = previewHtml({ ...FIELD, verticalAlign: 'bottom' });
    const position = 'position:absolute;left:5mm;top:6mm';
    expect(top).toContain(position);
    expect(bottom).toContain(position);
    // Width, font size and alignment are untouched by the vertical switch.
    for (const declaration of ['width:30mm', 'font-size:12pt', 'text-align:left']) {
      expect(bottom).toContain(declaration);
    }
  });

  it('prints the default exactly as it always did', () => {
    const withoutValue = previewHtml(FIELD);
    const explicitTop = previewHtml({ ...FIELD, verticalAlign: 'top' });
    expect(withoutValue).toBe(explicitTop);
    // The default document carries no vertical rule at all, so a legacy profile
    // re-prints byte for byte.
    expect(withoutValue).not.toContain('flex-direction:column');
  });

  it('does not touch machine-readable fields', () => {
    const barcode: DynamicField = {
      ...FIELD,
      type: 'barcode',
      displayWidthMm: undefined,
      maxLines: undefined,
      barcodeWidthMm: 28,
      barcodeHeightMm: 12,
      verticalAlign: 'bottom',
    };
    expect(previewHtml(barcode)).not.toContain('flex-direction:column');
  });

  it('draws the same rule on the design canvas', () => {
    const markup = renderToStaticMarkup(
      <CanvasField
        field={{ ...FIELD, verticalAlign: 'bottom' }}
        pointMm={{ xMm: 5, yMm: 6 }}
        scale={2}
        selected={false}
        singleSelected={false}
        interactive={false}
        locked={false}
        canResize={false}
        onPointerDown={() => undefined}
        onSelect={() => undefined}
      />,
    );
    expect(markup).toContain('justify-content:flex-end');
    // The anchor still positions the box: the ink layer starts at the field's anchor.
    expect(markup).toContain('left:10px');
    expect(markup).toContain('top:12px');
  });
});
