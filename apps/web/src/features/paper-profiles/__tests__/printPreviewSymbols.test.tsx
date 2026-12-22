import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { LocaleProvider } from '../../../i18n/index.js';
import { PrintPreview } from '../components/PrintPreview.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import { buildPrintPreview, renderPreviewSymbol } from '../model/labelGeometry.js';
import type { DynamicField, PaperForm } from '../model/types.js';

/**
 * The Live Output has to show the symbol the paper will print.
 *
 * The preview renders the production document (`renderLabelDocumentHtml`), and
 * a barcode/QR field used to arrive there as nothing but an invisible
 * `font-size:0` text node: the shared renderer has no barcode encoder of its
 * own, so the web side now injects one (`renderPreviewSymbol`, the browser build
 * of bwip-js the design canvas draws with). This suite pins:
 *
 *  - the iframe carries a real `<img>` symbol, not a blank box;
 *  - the symbol sits in the field's configured physical size (34 x 12 mm barcode,
 *    20 x 20 mm QR) with the quiet zone outside the QR square;
 *  - the same value produces the same module count the API suite
 *    (`apps/api/src/tests/label-barcode-symbols.test.ts`) asserts for the printed
 *    payload — 101 modules for "ABC123" as Code128 and 21 for "HN-0001" as QR.
 *
 * Both documents are composed by the same shared function (`labelSymbolHtml`),
 * which is why the numbers are directly comparable.
 */

const FORM: PaperForm = {
  ...DEFAULT_FORM,
  code: 'LABEL_SYMBOLS',
  name: 'Label symbols',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  outputPolicy: 'actual',
};

const FIELDS = [
  {
    id: 'f-code',
    key: 'code',
    label: 'Code',
    defaultValue: 'ABC123',
    type: 'barcode' as const,
    barcodeSymbology: 'code128' as const,
    barcodeWidthMm: 34,
    barcodeHeightMm: 12,
    xMm: 5,
    yMm: 5,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left' as const,
  },
  {
    id: 'f-hn',
    key: 'hn',
    label: 'HN',
    defaultValue: 'HN-0001',
    type: 'qrcode' as const,
    qrSizeMm: 20,
    xMm: 5,
    yMm: 25,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left' as const,
  },
] satisfies DynamicField[];

const VALUES = { code: 'ABC123', hn: 'HN-0001' };

/** Module counts the same values produce on the printed payload (API suite). */
const PRINTED = { barcodeModules: 101, qrModules: 21, barcodeWidthMm: 34, barcodeHeightMm: 12, qrSizeMm: 20 } as const;

/** `renderBarcodeSvg` encodes at scale 2, so one symbol module is two SVG units. */
const WEB_SVG_SCALE = 2;

function decodedSvgs(html: string): string[] {
  return [...html.matchAll(/<img src="data:image\/svg\+xml;base64,([^"]+)"/g)].map((match) =>
    Buffer.from(match[1] ?? '', 'base64').toString('utf8'),
  );
}

function viewBoxWidth(svg: string): number {
  return Number(/viewBox="0 0 ([\d.]+) [\d.]+"/.exec(svg)?.[1] ?? Number.NaN);
}

describe('the Live Output draws the symbols the paper prints', () => {
  it('draws a real vector symbol for each machine-readable field', () => {
    const preview = buildPrintPreview(FORM, FIELDS, { values: VALUES });
    const svgs = decodedSvgs(preview.html);
    expect(svgs).toHaveLength(2);
    for (const svg of svgs) {
      expect(svg.startsWith('<svg')).toBe(true);
      // Not the empty box: a real symbol is far more than a placeholder.
      expect(svg.length).toBeGreaterThan(500);
    }
    expect(preview.html).not.toContain('data-printops-symbol-missing');
  });

  it('sizes each symbol in the field’s own millimetres', () => {
    const preview = buildPrintPreview(FORM, FIELDS, { values: VALUES });
    // The barcode's box (the field) and its bars (inside the human-readable
    // line's 2 mm) are the configured 34 x 12 mm, never a raster size.
    expect(preview.html).toContain('width:34mm;height:12mm');
    expect(preview.html).toContain('height:10mm;width:34mm;max-width:none;object-fit:fill;image-rendering:crisp-edges');
    expect(preview.html).toContain('>ABC123</span>');
    // The QR symbol is a 20 mm square, with its four-module quiet zone printed
    // outside that square — exactly what the API's printed payload carries.
    expect(preview.html).toContain('height:20mm;width:20mm');
    expect(preview.html).toContain(`padding:${(PRINTED.qrSizeMm * 4) / PRINTED.qrModules}mm`);
  });

  it('encodes the same values at the same module count as the printed payload', () => {
    const preview = buildPrintPreview(FORM, FIELDS, { values: VALUES });
    const svgs = decodedSvgs(preview.html);
    const barcodeSvg = svgs[0]!;
    const qrSvg = svgs[1]!;

    // Code128 "ABC123": the print renderer reads 101 modules from its own
    // vector (`linearBarcodeModules`); the browser vector is the same symbol.
    expect(viewBoxWidth(barcodeSvg) / WEB_SVG_SCALE).toBe(PRINTED.barcodeModules);
    // QR "HN-0001": 21 modules. The quiet zone is four modules wide, so the
    // padding asserted above is the printed 3.8095… mm iff the module counts
    // agree — which is what the API suite asserts too.
    expect(viewBoxWidth(qrSvg) / (WEB_SVG_SCALE * 2)).toBe(PRINTED.qrModules);
    expect(renderPreviewSymbol({ field: FIELDS[1]!, kind: 'qrcode', value: VALUES.hn, widthMm: 20, heightMm: 20 })?.quietZoneMm)
      .toBeCloseTo((PRINTED.qrSizeMm * 4) / PRINTED.qrModules, 10);
  });

  it('feeds the iframe the document that carries the symbols', () => {
    const markup = renderToStaticMarkup(
      <LocaleProvider>
        <PrintPreview form={FORM} fields={FIELDS} values={VALUES} />
      </LocaleProvider>,
    );
    // The preview is the production document in an iframe: the symbol is in the
    // srcDoc, not drawn by a second React renderer.
    expect(markup).toContain('data-printops-preview-html="true"');
    expect(markup).toContain('data:image/svg+xml;base64,');
    expect(markup).not.toContain('data-printops-symbol-missing');
  });

  it('marks a missing symbol instead of silently drawing a blank box', () => {
    const symbolFree = buildPrintPreview(FORM, FIELDS, { values: VALUES, renderSymbol: null });
    expect(symbolFree.html).not.toContain('<img src="data:image/svg+xml;base64,');
    expect(symbolFree.html).toContain('data-printops-symbol-missing="barcode"');
    expect(symbolFree.html).toContain('data-printops-symbol-missing="qrcode"');

    // An encoder that cannot represent the value degrades the same way.
    const unencodable = buildPrintPreview(FORM, FIELDS, { values: VALUES, renderSymbol: () => undefined });
    expect(unencodable.html).toContain('data-printops-symbol-missing="barcode"');
    expect(unencodable.html).toContain('data-printops-symbol-missing="qrcode"');

    // The browser encoder refuses an impossible value rather than throwing.
    expect(renderPreviewSymbol({
      field: { ...FIELDS[0]!, barcodeSymbology: 'ean13' },
      kind: 'barcode',
      value: 'not-numeric',
      symbology: 'ean13',
      widthMm: 34,
      heightMm: 12,
    })).toBeUndefined();
  });
});
