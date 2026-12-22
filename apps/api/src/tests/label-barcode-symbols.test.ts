import { describe, expect, it } from 'vitest';
import type { BarcodeSymbology, PaperProfile, PrintTemplate } from '@printerops/domain';
import {
  renderLabelDocumentHtml,
  renderLabelFieldsHtml,
  type LabelSymbolRenderer,
} from '@printerops/shared';
import { buildApp } from '../app.js';
import { linearBarcodeModules, qrGeometry, renderBarcodeDataUriSync } from '../infra/template/barcode-renderer.js';
import { SimpleTemplateRenderer } from '../infra/template/simple-template-renderer.js';

/**
 * A paper-profile barcode/QR field has to print a real symbol, not an empty box.
 *
 * Two documents carry these fields and they must agree:
 *
 *  - the **companion template** (`template.routes.ts` → `renderLabelFieldsHtml`),
 *    which stores the field fragment a job prints through, and
 *  - the **print payload** (`SimpleTemplateRenderer.renderPrintPayload`), which
 *    swaps each token for a real `<img>` symbol.
 *
 * The fragment used to store the field's plain `{{key}}` placeholder inside a
 * `font-size:0` span. That only produced a symbol by accident — when the
 * renderer was handed a paper profile that still had a field of that key typed
 * `barcode`/`qrcode` — so a template rendered without the profile (or after a
 * rename) printed an empty box, and the preview never drew one at all. The
 * fragment now names the symbol itself (`{{barcode:key}}` / `{{qrcode:key}}`),
 * and this suite pins both the token and the symbol it becomes, at the field's
 * configured physical size.
 */

const NOW = new Date();

const BARCODE = {
  id: 'f-code',
  key: 'code',
  label: 'Code',
  type: 'barcode',
  barcodeSymbology: 'code128',
  barcodeWidthMm: 34,
  barcodeHeightMm: 12,
  xMm: 5,
  yMm: 5,
  fontSize: 10,
  bold: false,
  color: '#000000',
  align: 'left',
} as const;

const QR = {
  id: 'f-hn',
  key: 'hn',
  label: 'HN',
  type: 'qrcode',
  qrSizeMm: 20,
  xMm: 5,
  yMm: 25,
  fontSize: 10,
  bold: false,
  color: '#000000',
  align: 'left',
} as const;

const PAPER: PaperProfile = {
  id: 'paper-symbols',
  code: 'SYMBOL_LABEL',
  name: 'Symbol Label',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  fields: [
    BARCODE as unknown as NonNullable<PaperProfile['fields']>[number],
    QR as unknown as NonNullable<PaperProfile['fields']>[number],
  ],
  createdAt: NOW,
  updatedAt: NOW,
} as PaperProfile;

const PAYLOAD = { code: 'ABC123', hn: 'HN-0001' };

/**
 * The module counts the same value produces on both documents. The web preview
 * suite (`printPreviewSymbols.test.tsx`) asserts the same numbers from the
 * browser encoder, which is what makes the two documents comparable.
 */
const EXPECTED = {
  /** `code128` modules for "ABC123", read back from the vector's viewBox. */
  barcodeModules: 101,
  /** QR modules for "HN-0001". */
  qrModules: 21,
  barcodeWidthMm: 34,
  barcodeHeightMm: 12,
  qrSizeMm: 20,
} as const;

function makeTemplate(content: string): PrintTemplate {
  return {
    id: 'tpl-symbols',
    templateCode: 'SYMBOL_TPL',
    name: 'Symbol Template',
    engine: 'HTML',
    content,
    version: 1,
    status: 'PUBLISHED',
    createdBy: 'tester',
    updatedBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** Every `<img …>` tag, so the symbol can be inspected the way a browser sees it. */
function images(html: string): string[] {
  return html.match(/<img [^>]+>/g) ?? [];
}

/** Every `<img src="data:image/svg+xml;base64,…">` payload, decoded to SVG text. */
function decodedSymbols(html: string): string[] {
  return [...html.matchAll(/<img src="data:image\/svg\+xml;base64,([^"]+)"/g)].map((match) =>
    Buffer.from(match[1] ?? '', 'base64').toString('utf8'),
  );
}

/** The API's own encoder, wired exactly as the print payload uses it, as a preview renderer. */
const apiSymbolRenderer: LabelSymbolRenderer = (request) => {
  const image = renderBarcodeDataUriSync(
    request.value,
    request.kind,
    request.symbology as BarcodeSymbology | undefined,
    { heightMm: request.heightMm, qrSizeMm: request.heightMm },
  );
  return request.kind === 'qrcode'
    ? { image, quietZoneMm: qrGeometry(request.value, request.heightMm).quietZoneMm }
    : { image };
};

describe('a paper-profile barcode/QR field prints a real symbol', () => {
  it('stores tokens in the companion template the paper-profile route generates', async () => {
    const { app } = await buildApp();
    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'admin@printerops.local', password: 'Dev-password1!' },
    });
    expect(login.statusCode).toBe(200);
    const headers = { authorization: `Bearer ${(login.json() as { token: string }).token}` };

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/paper-profiles',
      headers,
      payload: {
        code: 'SYMBOL_LABEL_E2E',
        name: 'Symbol Label E2E',
        widthMm: 100,
        heightMm: 75,
        marginTopMm: 2,
        marginRightMm: 2,
        marginBottomMm: 2,
        marginLeftMm: 2,
        dpi: 203,
        orientation: 'landscape',
        unit: 'mm',
        fields: [BARCODE, QR],
      },
    });
    expect(created.statusCode).toBe(201);
    const profileId = (created.json() as { id: string }).id;

    const templates = (await app.inject({ method: 'GET', url: '/api/v1/templates', headers })).json() as Array<{
      paperProfileId?: string;
      content: string;
    }>;
    const companion = templates.find((template) => template.paperProfileId === profileId);
    expect(companion, 'the profile has a companion template').toBeDefined();

    // The token, not the invisible text: the renderer now knows what to draw.
    expect(companion!.content).toContain('>{{barcode:code:code128}}<');
    expect(companion!.content).toContain('>{{qrcode:hn}}<');
    expect(companion!.content).not.toContain('>{{code}}<');
    expect(companion!.content).not.toContain('>{{hn}}<');
    // The field's identity and its configured box are unchanged.
    expect(companion!.content).toContain('data-printops-field="code"');
    expect(companion!.content).toContain('data-printops-field="hn"');
    expect(companion!.content).toContain('width:34mm;height:12mm');
  });

  it('renders each token as a sized <img> symbol in the printed payload', async () => {
    const print = await new SimpleTemplateRenderer().renderPrintPayload(
      makeTemplate(renderLabelFieldsHtml(PAPER)),
      PAYLOAD,
      PAPER,
    );

    expect(print.warnings).toEqual([]);
    // Not an empty box: two real vectors, each comfortably larger than a blank.
    const symbols = decodedSymbols(print.renderedPrintPayload);
    expect(symbols).toHaveLength(2);
    for (const svg of symbols) {
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg.length).toBeGreaterThan(500);
    }
    expect(print.renderedPrintPayload).not.toContain('data-printops-symbol-missing');

    // The 1D symbol fills the configured 34 mm bounding box, with its
    // human-readable line inside the same 12 mm box.
    expect(print.renderedPrintPayload).toContain('width:34mm;height:12mm');
    expect(print.renderedPrintPayload).toContain('height:10mm;width:34mm;max-width:none;object-fit:fill');
    expect(print.renderedPrintPayload).toContain('>ABC123</span>');
    // The QR is a 20 mm square; the four-module quiet zone is printed outside it.
    expect(print.renderedPrintPayload).toContain('height:20mm;width:20mm');
    expect(print.renderedPrintPayload).toContain(`padding:${(EXPECTED.qrSizeMm * 4) / EXPECTED.qrModules}mm`);
  });

  it('carries the same symbol, size and module count in the printed payload and the preview document', async () => {
    const print = await new SimpleTemplateRenderer().renderPrintPayload(
      makeTemplate(renderLabelFieldsHtml(PAPER)),
      PAYLOAD,
      PAPER,
    );

    // The preview/lab document, from the shared renderer with an encoder the
    // host injected — here the API's own, so both documents carry one symbol
    // produced by one encoder. `renderLabelDocumentHtml` is the string the Live
    // Output iframe and the paper-profile preview render.
    const preview = renderLabelDocumentHtml(PAPER, {
      values: PAYLOAD,
      renderSymbol: apiSymbolRenderer,
    });

    // Same image, same nominal millimetres, same human-readable line: the tags
    // are identical, so the preview cannot draw a different size.
    const printedImages = images(print.renderedPrintPayload);
    expect(printedImages).toHaveLength(2);
    expect(images(preview)).toEqual(printedImages);
    expect(preview).not.toContain('data-printops-symbol-missing');

    // Same module count for the same value, measured from the vector itself.
    const barcodeUri = /src="(data:image\/svg\+xml;base64,[^"]+)"/.exec(printedImages[0]!)?.[1] ?? '';
    expect(linearBarcodeModules(barcodeUri)).toBe(EXPECTED.barcodeModules);

    const qrSvg = decodedSymbols(printedImages[1]!)[0] ?? '';
    expect(qrSvg).toContain(`viewBox="0 0 ${EXPECTED.qrModules * 2} ${EXPECTED.qrModules * 2}"`);
    expect(qrGeometry('HN-0001', EXPECTED.qrSizeMm).modules).toBe(EXPECTED.qrModules);

    // And the physical box each field prints in is the configured one.
    expect(printedImages[0]).toContain(`height:${EXPECTED.barcodeHeightMm - 2}mm;width:${EXPECTED.barcodeWidthMm}mm`);
    expect(printedImages[1]).toContain(`height:${EXPECTED.qrSizeMm}mm;width:${EXPECTED.qrSizeMm}mm`);
  });
});
