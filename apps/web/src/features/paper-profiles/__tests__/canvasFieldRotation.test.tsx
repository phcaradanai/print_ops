/**
 * The canvas draws a turned field with the *printed* field's own CSS.
 *
 * The renderer (and the HTML transport) put one `transform` and one
 * `transform-origin` on a field element: alignment plus the field's quarter turn,
 * about the anchor on the box's top edge. The canvas must emit the identical pair
 * from the identical shared helpers, on the element that paints the field, while
 * its measured wrapper stays unturned - a rotated bounding box is an AABB, and
 * measurement, hit testing and dragging all read that wrapper.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { fieldContentCornersMm, fieldTransformCss, fieldTransformOrigin } from '@printerops/shared';
import { LocaleProvider } from '../../../i18n/index.js';
import { PaperCanvas } from '../components/PaperCanvas.js';
import { CSS_PX_PER_MM, getDesignPaperGeometry, mapPrintablePointToVisual } from '../model/geometry.js';
import { buildPrintPreview } from '../model/labelGeometry.js';
import { DEFAULT_FORM, DEFAULT_UX } from '../model/defaults.js';
import type { DynamicField, PaperForm, PaperProfileUx, FieldRotation } from '../model/types.js';

const FIELD: DynamicField = {
  id: 'f1',
  key: 'hn',
  label: 'HN',
  defaultValue: 'HN 0001',
  type: 'text',
  xMm: 20,
  yMm: 10,
  fontSize: 12,
  bold: false,
  color: '#111827',
  align: 'left',
};

const FORM: PaperForm = { ...DEFAULT_FORM, code: 'LABEL_100X50', name: 'Label 100 x 50 mm' };

function render(field: DynamicField, options: {
  form?: PaperForm;
  onRotate?: boolean;
  onResize?: boolean;
  selectedFieldIds?: string[];
} = {}): string {
  const ux: PaperProfileUx = { ...DEFAULT_UX, dynamicFields: [field] };
  const selectedFieldIds = options.selectedFieldIds ?? ['f1'];
  return renderToStaticMarkup(
    <LocaleProvider>
      <PaperCanvas
        form={options.form ?? FORM}
        ux={ux}
        scale={CSS_PX_PER_MM}
        sheetRef={{ current: null }}
        selectedFieldId="f1"
        selectedFieldIds={selectedFieldIds}
        onFieldPointerDown={() => {}}
        onFieldSelect={() => {}}
        onFieldResizePointerDown={options.onResize ? () => {} : undefined}
        onFieldRotatePointerDown={options.onRotate ? () => {} : undefined}
      />
    </LocaleProvider>,
  );
}

/** The inline style of one element in the rendered markup, as a property map. */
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

const wrapperStyle = (markup: string) => styleOf(markup, /<button[^>]*data-field-id="f1"[^>]*style="([^"]*)"/);
const printedStyle = (markup: string) => styleOf(markup, /class="pp-canvas-field__content" style="([^"]*)"/);

describe('canvas field rotation', () => {
  it.each([0, 90, 180, 270] as const)(
    'draws the printed element with the renderer pair at %d°',
    (rotation: FieldRotation) => {
      for (const align of ['left', 'center', 'right'] as const) {
        const style = printedStyle(render({ ...FIELD, align, rotation }));
        const transform = fieldTransformCss({ align, rotation });
        expect(style.transform ?? undefined).toBe(transform);
        expect(style['transform-origin'] ?? undefined).toBe(fieldTransformOrigin({ align, rotation }));
      }
    },
  );

  it('keeps the measured wrapper unturned, so its box stays an AABB of the field', () => {
    const geometry = getDesignPaperGeometry(FORM);
    const point = mapPrintablePointToVisual(FIELD.xMm, FIELD.yMm, geometry);
    const upright = wrapperStyle(render(FIELD));
    const turned = wrapperStyle(render({ ...FIELD, rotation: 90 }));

    // Same anchor, same alignment translate: the wrapper never turns.
    expect(turned.left).toBe(upright.left);
    expect(turned.top).toBe(upright.top);
    expect(turned.transform ?? '').not.toContain('rotate(');
    expect(turned.left).toBe(`${point.xMm * CSS_PX_PER_MM}px`);
    expect(turned.top).toBe(`${point.yMm * CSS_PX_PER_MM}px`);
    expect(turned.left).toBe(`${FIELD.xMm * CSS_PX_PER_MM}px`);
  });

  it('draws the printed element where the renderer does, about the anchor', () => {
    // The inner layer starts at the anchor (the renderer's own `left:<anchor>`) and
    // the shared pair translates it into place; for a left-aligned field there is
    // no translate, so the box starts at the anchor and turns about its top-left.
    const style = printedStyle(render({ ...FIELD, rotation: 90 }));
    expect(style.left).toBe('0%');
    expect(style.transform).toBe('rotate(90deg)');
    expect(style['transform-origin']).toBe('left top');
    // The pivot the shared helper uses is the same point.
    const corners = fieldContentCornersMm(
      { xMm: FIELD.xMm, yMm: FIELD.yMm, widthMm: 10, heightMm: 4, align: 'left', rotationDeg: 90 },
      FIELD.xMm,
      FIELD.yMm,
    );
    expect(corners[0]).toEqual({ xMm: FIELD.xMm, yMm: FIELD.yMm });
  });

  it('emits the identical transform the production document prints', () => {
    // The Live Output / HTML transport is built by the shared page renderer from
    // the same fields, so this is the parity assertion: one transform, one origin.
    for (const rotation of [90, 180, 270] as const) {
      for (const align of ['left', 'center', 'right'] as const) {
        const field: DynamicField = { ...FIELD, align, rotation };
        const printed = buildPrintPreview(FORM, [field], { renderSymbol: null }).html;
        const canvasStyle = printedStyle(render(field));
        const transform = fieldTransformCss({ align, rotation })!;
        const origin = fieldTransformOrigin({ align, rotation })!;
        expect(printed).toContain(`transform-origin:${origin};transform:${transform}`);
        expect(canvasStyle.transform).toBe(transform);
        expect(canvasStyle['transform-origin']).toBe(origin);
      }
    }
  });

  it('puts the selection ring on the turned layer, not the wrapper', () => {
    const markup = render({ ...FIELD, rotation: 90 });
    expect(wrapperStyle(markup).outline).toBe('none');
    expect(printedStyle(markup).outline).toContain('var(--primary)');
  });

  it('shows the rotation grip on a single selected field, inside the turned layer', () => {
    const markup = render({ ...FIELD, rotation: 90 }, { onRotate: true, onResize: true });
    expect(markup).toContain('class="pp-rotate-handle"');
    expect(markup.indexOf('pp-canvas-field__content')).toBeLessThan(markup.indexOf('pp-rotate-handle'));
    // Both grips sit on the field's real corners, i.e. inside the turned layer.
    expect(markup.indexOf('pp-canvas-field__content')).toBeLessThan(markup.indexOf('pp-resize-handle'));
  });

  it('offers no rotation grip without a handler, for a locked or a multi-selection', () => {
    expect(render({ ...FIELD, rotation: 90 })).not.toContain('pp-rotate-handle');
    expect(render({ ...FIELD, rotation: 90 }, { onRotate: true, selectedFieldIds: ['f1', 'f2'] }))
      .not.toContain('pp-rotate-handle');
    expect(render({ ...FIELD, rotation: 90, locked: true }, { onRotate: true }))
      .not.toContain('pp-rotate-handle');
  });
});
