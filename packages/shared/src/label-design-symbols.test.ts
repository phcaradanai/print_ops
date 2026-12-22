import { describe, expect, it } from 'vitest';

import {
  labelSymbolHtml,
  labelSymbolToken,
  renderFieldHtml,
  renderLabelDocumentHtml,
  renderLabelFieldsHtml,
  renderLabelPageHtml,
  type LabelDesignField,
  type LabelDesignProfile,
  type LabelSymbolImage,
  type LabelSymbolRenderer,
  type LabelSymbolRequest,
} from './label-design.js';

/**
 * The two documents this renderer produces must agree about machine-readable
 * fields.
 *
 * A paper profile's fields reach the paper as a *companion template*: the
 * fragment holds `{{barcode:key}}` / `{{qrcode:key}}` and the template renderer
 * swaps in a real symbol. The preview (and the lab) render the same field with
 * sample values, so it has to draw a symbol too — through an encoder the host
 * injects, because this package has no barcode dependency. What must never
 * differ is the physical box: a 34 mm barcode is 34 mm on both documents.
 */

const PROFILE: LabelDesignProfile = {
  code: 'LABEL_100X75',
  name: 'Label 100x75',
  widthMm: 100,
  heightMm: 75,
  dpi: 203,
  orientation: 'landscape',
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
};

const BARCODE: LabelDesignField = {
  id: 'f-barcode',
  key: 'code',
  label: 'Code',
  type: 'barcode',
  xMm: 5,
  yMm: 5,
  fontSize: 10,
  bold: false,
  color: '#000000',
  align: 'left',
  barcodeSymbology: 'code128',
  barcodeWidthMm: 34,
  barcodeHeightMm: 12,
  defaultValue: 'ABC123',
};

const QR: LabelDesignField = {
  id: 'f-qr',
  key: 'hn',
  label: 'HN',
  type: 'qrcode',
  xMm: 5,
  yMm: 25,
  fontSize: 10,
  bold: false,
  color: '#000000',
  align: 'left',
  qrSizeMm: 20,
  defaultValue: 'HN-0001',
};

const PROFILE_WITH_SYMBOLS: LabelDesignProfile = { ...PROFILE, fields: [BARCODE, QR] };

/** A stand-in encoder: a data URI long enough to be a real symbol. */
const FAKE_IMAGE = `data:image/svg+xml;base64,${'A'.repeat(700)}`;

function fakeRenderer(seen: LabelSymbolRequest[] = []): LabelSymbolRenderer {
  return (request) => {
    seen.push(request);
    return request.kind === 'qrcode'
      ? { image: FAKE_IMAGE, quietZoneMm: 4 }
      : { image: FAKE_IMAGE };
  };
}

/** The `style` of the field box a fragment emitted for `key`. */
function fieldStyle(html: string, key: string): string {
  const match = new RegExp(`data-printops-field="${key}"[^>]*style="([^"]*)"`).exec(html);
  if (!match) throw new Error(`no field ${key} in ${html}`);
  return match[1] ?? '';
}

/** Every `<img …>` tag in `html`, so a symbol can be inspected as a browser would. */
function images(html: string): string[] {
  return html.match(/<img [^>]+>/g) ?? [];
}

describe('machine-readable fields in template mode', () => {
  it('stores the token the print renderer swaps for a real symbol', () => {
    const fragment = renderLabelFieldsHtml(PROFILE_WITH_SYMBOLS);
    // The token names the kind and the key; the symbology rides along so the
    // template prints what the studio was configured for.
    expect(fragment).toContain('>{{barcode:code:code128}}<');
    expect(fragment).toContain('>{{qrcode:hn}}<');
    // The field identity is unchanged, so the canvas, the preview and any
    // selector that reads the payload keep finding the field.
    expect(fragment).toContain('data-printops-field="code"');
    expect(fragment).toContain('data-printops-field="hn"');
    // Template mode never claims a symbol is missing: the token IS the symbol.
    expect(fragment).not.toContain('data-printops-symbol-missing');
    // The box the printer reserves is still the configured physical size.
    expect(fieldStyle(fragment, 'code')).toContain('width:34mm;height:12mm');
  });

  it('omits the symbology when the field has none, and never emits an unparseable key', () => {
    expect(labelSymbolToken({ ...BARCODE, barcodeSymbology: undefined }, 'barcode')).toBe('{{barcode:code}}');
    expect(labelSymbolToken({ ...BARCODE, key: 'patient.hn', barcodeSymbology: 'code39' }, 'barcode'))
      .toBe('{{barcode:patient.hn:code39}}');
    // A key the template grammar cannot express falls back to the plain
    // placeholder (the field is still positioned and labelled, as before).
    expect(labelSymbolToken({ ...BARCODE, key: 'เลขที่' }, 'barcode')).toBe('{{เลขที่}}');
  });

  it('keeps the page and the document free of the preview-only symbol attributes', () => {
    const page = renderLabelPageHtml(PROFILE_WITH_SYMBOLS);
    expect(page).toContain('{{barcode:code:code128}}');
    expect(page).not.toContain('data-printops-symbol-missing');
    expect(renderLabelDocumentHtml(PROFILE_WITH_SYMBOLS)).toContain('{{qrcode:hn}}');
  });
});

describe('machine-readable fields in value mode', () => {
  it('draws the real symbol inside the field’s configured box', () => {
    const seen: LabelSymbolRequest[] = [];
    const html = renderLabelFieldsHtml(PROFILE_WITH_SYMBOLS, { code: 'ABC123', hn: 'HN-0001' }, fakeRenderer(seen));

    const [barcodeImg, qrImg] = images(html);
    expect(barcodeImg).toContain('src="data:image/svg+xml;base64,');
    expect(barcodeImg).toContain('height:10mm;width:34mm');
    expect(qrImg).toContain('src="data:image/svg+xml;base64,');
    expect(qrImg).toContain('height:20mm;width:20mm');
    // A QR's four-module quiet zone is printed OUTSIDE the configured square.
    expect(html).toContain('padding:4mm');
    // The 1D human-readable line lives inside the same fixed box.
    expect(html).toContain('>ABC123</span>');
    expect(html).not.toContain('data-printops-symbol-missing');

    // The encoder is asked for the size the operator configured, not a default.
    expect(seen.map((request) => [request.kind, request.widthMm, request.heightMm])).toEqual([
      ['barcode', 34, 12],
      ['qrcode', 20, 20],
    ]);
    expect(seen[0]?.symbology).toBe('code128');
    expect(seen.map((request) => request.value)).toEqual(['ABC123', 'HN-0001']);
  });

  it('prints the same box in both modes — only the content differs', () => {
    const template = renderLabelFieldsHtml(PROFILE_WITH_SYMBOLS);
    const preview = renderLabelFieldsHtml(PROFILE_WITH_SYMBOLS, { code: 'ABC123', hn: 'HN-0001' }, fakeRenderer());
    for (const key of ['code', 'hn']) {
      expect(fieldStyle(preview, key), `${key} box moved between template and preview`)
        .toBe(fieldStyle(template, key));
    }
  });

  it('marks the box instead of drawing a blank one when no encoder is supplied', () => {
    const html = renderLabelFieldsHtml(PROFILE_WITH_SYMBOLS, { code: 'ABC123', hn: 'HN-0001' });
    expect(images(html)).toHaveLength(0);
    expect(html).toContain('data-printops-symbol-missing="barcode"');
    expect(html).toContain('data-printops-symbol-missing="qrcode"');
    // The text is still there (a browser shows nothing: font-size is 0), so a
    // test can tell "drew nothing" from "drew an empty box".
    expect(html).toContain('>ABC123</span>');
  });

  it.each([
    ['returns undefined', (() => undefined) as LabelSymbolRenderer],
    ['throws', (() => { throw new Error('cannot encode'); }) as LabelSymbolRenderer],
  ])('marks the field missing, rather than failing the page, when the encoder %s', (_label, renderer) => {
    const html = renderLabelPageHtml(PROFILE_WITH_SYMBOLS, {
      values: { code: 'not-an-ean13', hn: 'HN-0001' },
      renderSymbol: renderer,
    });
    expect(html).toContain('data-printops-symbol-missing="barcode"');
    expect(html).toContain('data-printops-symbol-missing="qrcode"');
    // The page itself still composes.
    expect(html).toContain('data-printops-label-page="true"');
  });

  it('threads the encoder through the page and the standalone document', () => {
    const seen: LabelSymbolRequest[] = [];
    const page = renderLabelPageHtml(PROFILE_WITH_SYMBOLS, {
      values: { code: 'ABC123', hn: 'HN-0001' },
      renderSymbol: fakeRenderer(seen),
    });
    expect(images(page)).toHaveLength(2);
    expect(page).not.toContain('data-printops-symbol-missing');

    const document = renderLabelDocumentHtml(PROFILE_WITH_SYMBOLS, {
      values: { code: 'ABC123', hn: 'HN-0001' },
      renderSymbol: fakeRenderer(),
    });
    expect(document).toContain('@page{size:100mm 75mm;margin:0}');
    expect(images(document)).toHaveLength(2);
    expect(document).not.toContain('data-printops-symbol-missing');
  });
});

describe('labelSymbolHtml: one composer, the print renderer’s exact contract', () => {
  const image = 'data:image/svg+xml;base64,PHN2Zy8+';

  it('fills a 1D symbol’s configured bounding box and prints the readable line inside it', () => {
    const html = labelSymbolHtml(image, 'barcode', { heightMm: 12, widthMm: 34, humanReadable: 'ABC123' });
    expect(html).toContain('height:10mm;width:34mm;max-width:none;object-fit:fill;image-rendering:crisp-edges');
    expect(html).toContain('width:34mm;height:12mm');
    expect(html).toContain('font-size:1.5mm');
    expect(html).toContain('>ABC123</span>');
  });

  it('keeps the QR quiet zone outside the nominal square', () => {
    const html = labelSymbolHtml(image, 'qrcode', { heightMm: 20, quietZoneMm: 3.8095238095238093 });
    expect(html).toContain('padding:3.8095238095238093mm');
    expect(html).toContain('height:20mm;width:20mm');
  });

  it('escapes the human-readable line so a payload cannot inject markup', () => {
    const html = labelSymbolHtml(image, 'barcode', { heightMm: 12, widthMm: 34, humanReadable: '<script>x</script>' });
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('sizes a symbol from the field’s millimetres, not from its own pixels', () => {
    const symbol: LabelSymbolImage = { image };
    const html = renderFieldHtml(BARCODE, { xMm: 0, yMm: 0, widthMm: 100, heightMm: 75 }, { code: 'ABC123' }, undefined, () => symbol);
    // 34 mm wide is 34 mm wide: the encoder's raster size never reaches the CSS.
    expect(html).toContain('style="display:block;height:10mm;width:34mm');
    expect(html).toContain('display:inline-block;width:34mm;height:12mm');
  });
});
