import { describe, expect, it } from 'vitest';

import {
  fieldTransformCss,
  fieldTransformOrigin,
  renderFieldHtml,
  renderLabelDocumentHtml,
  renderLabelFieldsHtml,
  renderLabelPageHtml,
  type LabelDesignField,
  type LabelDesignProfile,
  type LabelSymbolImage,
  type LabelSymbolRequest,
} from './label-design.js';

/**
 * Per-field rotation: one field turning on its own axis, independent of the
 * paper transform.
 *
 * The renderer is the single source of truth for what a rotated field looks
 * like: the design canvas, the Live Output preview and every HTML/raster print
 * transport all consume this module. These tests pin the two facts the rest of
 * the pipeline depends on:
 *   - the field's box carries `translateX(anchor) rotate(Ndeg)` about the
 *     anchor on its top edge, and nothing else in the page transform changes;
 *   - the symbol inside the box does NOT change size — the box rotates, the
 *     34 mm barcode stays 34 mm.
 */

const THAI_NAME = 'นางสาวสมศรี ใจดี';
const FAKE_IMAGE = `data:image/svg+xml;base64,${'A'.repeat(180)}`;
const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

/** A realistic clinical label: Thai name, Code 128, QR, logo, rule and date. */
const MEDICAL_LABEL: LabelDesignProfile = {
  code: 'LAB_MEDICAL_100X75',
  name: 'Medical label 100 x 75',
  widthMm: 100,
  heightMm: 75,
  dpi: 203,
  orientation: 'landscape',
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  fields: [
    {
      id: 'f-name',
      key: 'patient_name',
      label: 'ชื่อผู้ป่วย',
      type: 'text',
      defaultValue: THAI_NAME,
      xMm: 5,
      yMm: 5,
      fontSize: 10,
      bold: true,
      color: '#000000',
      align: 'left',
      displayWidthMm: 40,
      rotation: 90,
    },
    {
      id: 'f-barcode',
      key: 'hn',
      label: 'HN',
      type: 'barcode',
      defaultValue: '68001234',
      xMm: 60,
      yMm: 5,
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
      barcodeSymbology: 'code128',
      barcodeWidthMm: 34,
      barcodeHeightMm: 12,
      rotation: 180,
    },
    {
      id: 'f-qr',
      key: 'vn',
      label: 'VN',
      type: 'qrcode',
      defaultValue: 'VN-0001',
      xMm: 70,
      yMm: 45,
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
      qrSizeMm: 16,
      rotation: 270,
    },
    {
      id: 'f-logo',
      key: 'logo',
      type: 'image',
      xMm: 78,
      yMm: 5,
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
      boxWidthMm: 16,
      boxHeightMm: 8,
      imageDataUri: LOGO,
      rotation: 90,
    },
    {
      id: 'f-rule',
      key: 'rule',
      type: 'shape',
      xMm: 5,
      yMm: 60,
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
      boxWidthMm: 30,
      boxHeightMm: 0.5,
      rotation: 270,
    },
    {
      id: 'f-date',
      key: 'collected_at',
      label: 'Collected',
      type: 'date',
      defaultValue: '2026-12-23',
      xMm: 5,
      yMm: 65,
      fontSize: 8,
      bold: false,
      color: '#000000',
      align: 'left',
    },
  ],
};

const VALUES = {
  patient_name: THAI_NAME,
  hn: '68001234',
  vn: 'VN-0001',
  collected_at: '2026-12-23',
};

const encoder = (request: LabelSymbolRequest): LabelSymbolImage => (
  request.kind === 'qrcode' ? { image: FAKE_IMAGE, quietZoneMm: 4 } : { image: FAKE_IMAGE }
);

/** The `style` of the field box the fragment emitted for `key`. */
function fieldStyle(html: string, key: string): string {
  const match = new RegExp(`data-printops-field="${key}"[^>]*style="([^"]*)"`).exec(html);
  if (!match) throw new Error(`no field ${key} in ${html}`);
  return match[1] ?? '';
}

function images(html: string): string[] {
  return html.match(/<img [^>]+>/g) ?? [];
}

describe('a turned field in the rendered label', () => {
  it("turns the field box about its anchor and leaves the page transform alone", () => {
    const html = renderLabelFieldsHtml(MEDICAL_LABEL, VALUES, encoder);

    // The text box is at margin (2 mm) + printable (5 mm) = 7 mm, turned 90°
    // about its own top-left anchor — exactly the pair the canvas must draw.
    const nameStyle = fieldStyle(html, 'patient_name');
    expect(nameStyle).toContain('left:7mm;top:7mm');
    expect(nameStyle).toContain('transform-origin:left top;transform:rotate(90deg)');
    expect(html).toContain(`>${THAI_NAME}</span>`);

    // Every other field carries its own turn, in its own style attribute.
    expect(fieldStyle(html, 'hn')).toContain('transform-origin:left top;transform:rotate(180deg)');
    expect(fieldStyle(html, 'vn')).toContain('transform-origin:left top;transform:rotate(270deg)');
    // A date field left upright adds no transform at all.
    expect(fieldStyle(html, 'collected_at')).not.toContain('transform');

    // Static fields (logo, rule) rotate through the same anchor transform.
    const logoTag = html.match(/<img alt=""[^>]*>/)?.[0] ?? '';
    expect(logoTag).toContain('transform-origin:left top;transform:rotate(90deg)');
    expect(logoTag).toContain('width:16mm;height:8mm');
    const ruleTag = html.match(/<span style="[^"]*width:30mm;height:0\.5mm[^"]*"[^>]*><\/span>/)?.[0] ?? '';
    expect(ruleTag).toContain('transform:rotate(270deg)');

    // The per-element transform is the only transform in the fragment: the page
    // transform belongs to the page composer, never to a field.
    expect(html.match(/(?<!-)rotate\(/g)).toHaveLength(5);
  });

  it('rotates the box, not the symbol: a 34 mm barcode is still 34 mm', () => {
    const seen: LabelSymbolRequest[] = [];
    const html = renderLabelFieldsHtml(MEDICAL_LABEL, VALUES, (request) => {
      seen.push(request);
      return encoder(request);
    });

    const [barcodeImg] = images(html);
    // The barcode's declared physical box and the drawn bars are untouched by
    // the 180° field turn; only the enclosing box carries the transform.
    expect(fieldStyle(html, 'hn')).toContain('width:34mm;height:12mm');
    expect(barcodeImg).toContain('height:10mm;width:34mm');
    expect(barcodeImg).not.toContain('rotate(');
    // QR: the configured square is still 16 mm, and its quiet zone is still
    // drawn outside it; the 270° turn does not resize either.
    const qrImg = images(html).find((tag) => tag.includes('alt="qrcode"')) ?? '';
    expect(qrImg).toContain('height:16mm;width:16mm');
    expect(qrImg).not.toContain('rotate(');
    expect(html).toContain('padding:4mm');
    // The encoder was asked for the configured sizes, not for turned ones.
    expect(seen.map((request) => [request.kind, request.widthMm, request.heightMm])).toEqual([
      ['barcode', 34, 12],
      ['qrcode', 16, 16],
    ]);
  });

  it('never emits a non-quarter turn, whatever the stored value says', () => {
    const base: LabelDesignField = {
      id: 'f',
      key: 'k',
      type: 'text',
      xMm: 0,
      yMm: 0,
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
      displayWidthMm: 20,
    } as unknown as LabelDesignField;
    const render = (rotation: unknown) => renderFieldHtml(
      { ...base, rotation: rotation as number },
      { xMm: 0, yMm: 0, widthMm: 100, heightMm: 75 },
      { k: 'x' },
    );

    expect(render(undefined)).not.toContain('rotate(');
    expect(render(0)).not.toContain('rotate(');
    expect(render(45)).toContain('transform:rotate(90deg)');
    expect(render(90.5)).toContain('transform:rotate(90deg)');
    expect(render(Number.NaN)).not.toContain('rotate(');
    expect(render('270')).toContain('transform:rotate(270deg)');
  });

  it('exposes the one transform pair the canvas and the paper both use', () => {
    expect(fieldTransformCss({ align: 'left', rotation: 0 })).toBeUndefined();
    expect(fieldTransformOrigin({ align: 'left', rotation: 0 })).toBeUndefined();
    expect(fieldTransformCss({ align: 'center' })).toBe('translateX(-50%)');
    expect(fieldTransformOrigin({ align: 'center' })).toBe('center top');
    expect(fieldTransformCss({ align: 'right', rotation: 90 })).toBe('translateX(-100%) rotate(90deg)');
    expect(fieldTransformOrigin({ align: 'right', rotation: 90 })).toBe('right top');
    expect(fieldTransformCss({ align: 'left', rotation: 45 })).toBe('rotate(90deg)');
    expect(fieldTransformCss({ align: 'left', rotation: '270' as unknown as number })).toBe('rotate(270deg)');
    expect(fieldTransformCss({ align: 'left', rotation: Number.NaN })).toBeUndefined();
  });

  it('keeps the field turn inside the page turn', () => {
    const turnedPage: LabelDesignProfile = { ...MEDICAL_LABEL, rotation: 90 };
    const page = renderLabelPageHtml(turnedPage, { values: VALUES, renderSymbol: encoder });

    // The paper's quarter turn sits on the page layer, once...
    expect(page).toMatch(/data-printops-label-layer="true" style="[^"]*transform:rotate\(90deg\)/);
    // ...and the field's own turn sits inside it, unchanged by the page turn.
    expect(fieldStyle(page, 'hn')).toContain('transform-origin:left top;transform:rotate(180deg)');

    const document = renderLabelDocumentHtml(turnedPage, { values: VALUES, renderSymbol: encoder });
    // The document is still the profile's media page: a field turn never resizes it.
    expect(document).toContain('@page{size:100mm 75mm;margin:0}');
    expect(document).toContain('transform:rotate(180deg)');
  });
});

describe('calibration sheet rotation indicators', () => {
  it('flags each turned field at its anchor, and says nothing about upright ones', () => {
    const sheet = renderLabelPageHtml(MEDICAL_LABEL, { calibrationSheet: true });

    // Name and logo are 90°, the barcode 180°, the QR and the rule 270°.
    expect(sheet.match(/>R90<\/span>/g)).toHaveLength(2);
    expect(sheet.match(/>R180<\/span>/g)).toHaveLength(1);
    expect(sheet.match(/>R270<\/span>/g)).toHaveLength(2);
    // The indicator sits exactly on the field's anchor: margin 2 + printable 5.
    expect(sheet).toContain(
      'left:7mm;top:7mm;font:1.8mm Arial;transform:translate(-50%,-50%);white-space:nowrap">R90</span>',
    );
    // The sheet is still the ruler: it never prints the fields themselves.
    expect(sheet).not.toContain('data-printops-field=');

    const upright: LabelDesignProfile = {
      ...MEDICAL_LABEL,
      fields: (MEDICAL_LABEL.fields ?? []).map((field) => ({ ...field, rotation: 0 })),
    };
    const uprightSheet = renderLabelPageHtml(upright, { calibrationSheet: true });
    expect(uprightSheet).not.toContain('>R90<');
    expect(uprightSheet).not.toContain('>R180<');
    expect(uprightSheet).not.toContain('>R270<');
  });
});
