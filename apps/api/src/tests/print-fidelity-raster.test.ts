/**
 * Does the fidelity sheet still scan after it becomes printer dots?
 *
 * `print-fidelity-lab.test.ts` proves the *vector* is a valid Code128/QR: it reads
 * the rendered SVG back and checks every module. A thermal printer never prints that
 * vector. It burns whole dots, so a 0.1799 mm Code128 module at 203 dpi — 1.438 dots —
 * is quantised to one or two dots per module, and only the rasterised result proves
 * the symbol still decodes. The same is true of a `fit` page (the mark shrinks) and
 * of every quarter turn or mirror the profile applies.
 *
 * This test takes the raster the printer would actually receive:
 *
 *   buildFidelityLabSheet(...)  →  createNativeFallbackRenderer(...)  →  PbmImage
 *
 * `createNativeFallbackRenderer` is the production raw-9100 raster path: it composes
 * the sheet's HTML into a page rule, prints it in Chromium at the profile DPI, and
 * rasterises the PDF to a 1-bit PBM (black = 1). The result is a real `PbmImage` on
 * the printer's own dot grid.
 *
 * Host note: the production renderer shells out to `chromium`, `pdfinfo` and
 * `pdftoppm`. This host has Playwright's Chromium (an `apps/api` dev dependency) but
 * no poppler, so the test injects a `run` that drives the same pipeline with
 * Playwright: `chromium` produces the PDF of the composed document, `pdfinfo` reads
 * its page count, and `pdftoppm` screenshots the same composed label page at
 * `dpi / 96` device pixels per CSS pixel and writes the PBM at the requested dot
 * grid. The page composition, the HTML and the dots per millimetre are the
 * production ones; only the two external binaries are stand-ins. The suite is
 * skipped when Chromium is unavailable, like `print-fidelity.browser.test.ts`.
 *
 * The readers are written against the bitmap, not against bwip-js: a Code128 reader
 * that collapses the run lengths of the scan line through the barcode, estimates
 * the module pitch from the symbol itself, matches every six-element symbol against
 * the Code128 table and verifies the checksum; and a QR reader that finds the three
 * finder patterns, fits an affine module grid from their measured bits, samples the
 * modules, reads the format word, unmasks and de-interleaves the codewords, verifies
 * the Reed–Solomon syndromes and decodes the payload. Both try the
 * direction/symmetry the raster was printed with, which is how a reader turns its
 * scan direction when the page was turned.
 *
 * They live in `support/printer-raster-harness.ts` so the per-field rotation suite
 * (`label-field-rotation-raster.test.ts`) measures the same dots with the same
 * reader instead of growing a second, subtly different decoder.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from '@playwright/test';
import type { LabelOutputPolicy } from '@printerops/shared';
import {
  FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES,
  FIDELITY_LAB_QR_QUIET_ZONE_MODULES,
  FIDELITY_LAB_REFERENCE_PROFILE,
  FIDELITY_LAB_TEXT_SAMPLES,
  buildFidelityLabSheet,
  fidelitySymbolRisk,
  type FidelityLabProfile,
  type FidelityLabSheet,
} from '../services/print-fidelity-lab.service.js';


import {
  type Box,
  type PbmImageLike,
  clearanceDots,
  createPlaywrightRasterRunner,
  darkBounds,
  decodeCode128,
  decodeQr,
  expandBox,
  loadNativeRaster,
  nativePageGeometry,
} from './support/printer-raster-harness.js';


const browser: Browser | null = await chromium.launch().catch(() => null);
afterAll(async () => {
  await browser?.close();
});

// ── Sheet → printer raster ─────────────────────────────────────────────────────



interface RasterSheet {
  sheet: FidelityLabSheet;
  image: PbmImageLike;
}

const rasterCache = new Map<string, Promise<RasterSheet>>();

function rasterise(
  profile: FidelityLabProfile,
  policy: LabelOutputPolicy,
  values?: Record<string, unknown>,
): Promise<RasterSheet> {
  const dpi = profile.dpi;
  const key = JSON.stringify({ profile, policy, values });
  const cached = rasterCache.get(key);
  if (cached) return cached;
  const pending = (async (): Promise<RasterSheet> => {
    if (!browser) throw new Error('Chromium is unavailable');
    const sheet = buildFidelityLabSheet({ paperProfile: profile, policy, values });
    const native = await loadNativeRaster();
    const renderer = native.createNativeFallbackRenderer({
      run: createPlaywrightRasterRunner(browser, dpi),
    });
    const result = await renderer.render({
      sourceMime: 'text/html',
      bytes: Buffer.from(sheet.html, 'utf8'),
      page: nativePageGeometry(profile, dpi, policy),
    });
    if (!result.ok || !result.image) {
      throw new Error('the production raster path failed: ' + String(result.message ?? result.reason));
    }
    return { sheet, image: result.image };
  })();
  rasterCache.set(key, pending);
  return pending;
}

/** The layer-local point the sheet's CSS actually prints, in output millimetres. */
function renderedPointMm(sheet: FidelityLabSheet, xMm: number, yMm: number): { xMm: number; yMm: number } {
  // `wrapInLabelPage` turns the *media frame* about its own centre and centres it
  // on the page, so the rotation centre is the media centre — the same composition
  // the diagnostics matrix uses. It is the page centre only when the policy keeps
  // page and media equal.
  const { page, media, rotation, flipHorizontal, flipVertical, fitScale } = sheet.diagnostics;
  const centreX = media.widthMm / 2;
  const centreY = media.heightMm / 2;
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  // `rotate(θ) scaleX(sx) scaleY(sy)` applies the scale first, then the rotation.
  const scaleX = (flipHorizontal ? -1 : 1) * fitScale;
  const scaleY = (flipVertical ? -1 : 1) * fitScale;
  const dx = xMm - centreX;
  const dy = yMm - centreY;
  return {
    xMm: page.widthMm / 2 + cos * scaleX * dx - sin * scaleY * dy,
    yMm: page.heightMm / 2 + sin * scaleX * dx + cos * scaleY * dy,
  };
}

/**
 * Where a mark prints, in printer dots.
 *
 * The marks are authored in the design surface and `wrapInLabelPage` puts the page
 * transform on the media frame, so the CSS composition above is what the raster
 * shows — and after the composer fix it is exactly the diagnostics matrix, including
 * on a `rotate-media` page whose page centre differs from the media centre. All
 * profiles here have zero margins, so layer-local millimetres and design millimetres
 * coincide.
 */
function markBoxDots(sheet: FidelityLabSheet, markId: string): Box {
  const mark = sheet.diagnostics.marks.find((candidate) => candidate.id === markId);
  if (!mark) throw new Error('the sheet has no mark ' + markId);
  const corners: Array<[number, number]> = [
    [mark.xMm, mark.yMm],
    [mark.xMm + mark.widthMm, mark.yMm],
    [mark.xMm, mark.yMm + mark.heightMm],
    [mark.xMm + mark.widthMm, mark.yMm + mark.heightMm],
  ];
  const points = corners.map(([xMm, yMm]) => renderedPointMm(sheet, xMm, yMm));
  const dot = (mm: number) => Math.round((mm * sheet.diagnostics.dpi) / 25.4);
  const xs = points.map((point) => dot(point.xMm));
  const ys = points.map((point) => dot(point.yMm));
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
}

// ── The service's dot-domain warning ──────────────────────────────────────────

describe('print fidelity lab symbol risk', () => {
  it('reports the 34 mm Code128 as marginal at 203 dpi with a computed width, and ok at 600 dpi', () => {
    const at203 = buildFidelityLabSheet({ paperProfile: FIDELITY_LAB_REFERENCE_PROFILE });
    expect(at203.diagnostics.symbols.map((symbol) => symbol.id)).toEqual(
      at203.diagnostics.codes.map((code) => code.id),
    );
    const barcode203 = at203.diagnostics.symbols.find((symbol) => symbol.id === 'barcode-code128');
    expect(barcode203).toMatchObject({
      symbology: 'code128',
      value: FIDELITY_LAB_TEXT_SAMPLES.barcode,
      widthMm: 34,
      heightMm: 10,
      moduleCount: 189,
      decodingRisk: 'marginal',
    });
    expect(barcode203?.moduleMm).toBeCloseTo(34 / 189, 6);
    expect(barcode203?.moduleDots).toBeCloseTo((34 / 189) * 203 / 25.4, 4);
    expect(barcode203?.moduleDots).toBeCloseTo(1.4377, 3);
    expect(barcode203?.quietZoneDots).toBeCloseTo(14.3774, 3);
    // The recommendation is computed from the dots-per-module target, not hardcoded:
    // 2 dots x 189 modules x 25.4 mm per inch / 203 dpi = 47.3 mm.
    const safeWidthMm = Math.ceil(((2 * 189 * 25.4) / 203) * 10) / 10;
    expect(safeWidthMm).toBe(47.3);
    expect(barcode203?.recommendation).toContain('at least 47.3 mm wide');
    expect(barcode203?.recommendation).toContain('instead of 34 mm');
    // The warning never resizes the mark.
    expect(barcode203?.widthMm).toBe(34);
    expect(at203.diagnostics.codes.find((code) => code.id === 'barcode-code128')?.widthMm).toBe(34);

    const qrcode203 = at203.diagnostics.symbols.find((symbol) => symbol.id === 'qrcode');
    expect(qrcode203).toMatchObject({ moduleCount: 29, decodingRisk: 'ok' });
    expect(qrcode203?.moduleDots).toBeCloseTo((10 / 29) * 203 / 25.4, 4);
    expect(qrcode203?.recommendation).toBeUndefined();

    const at600 = buildFidelityLabSheet({
      paperProfile: { ...FIDELITY_LAB_REFERENCE_PROFILE, dpi: 600 },
    });
    const barcode600 = at600.diagnostics.symbols.find((symbol) => symbol.id === 'barcode-code128');
    expect(barcode600?.decodingRisk).toBe('ok');
    expect(barcode600?.moduleDots).toBeCloseTo((34 / 189) * 600 / 25.4, 4);
    expect(barcode600?.moduleDots).toBeCloseTo(4.2495, 3);
    expect(barcode600?.recommendation).toBeUndefined();
    // The physical size the operator configured is identical at both DPIs.
    expect(barcode600?.widthMm).toBe(barcode203?.widthMm);
    expect(at600.diagnostics.codes.find((code) => code.id === 'barcode-code128')?.moduleMm).toBe(
      at203.diagnostics.codes.find((code) => code.id === 'barcode-code128')?.moduleMm,
    );
  });

  it('computes the risk from the printed dots, including a fitted page', () => {
    const base = {
      id: 'barcode-code128',
      symbology: 'code128',
      widthMm: 34,
      moduleCount: 189,
      quietZoneMm: 1.798942,
      dpi: 203,
    };
    expect(fidelitySymbolRisk(base).decodingRisk).toBe('marginal');
    // 1.5 dots per module is the last safe width of the marginal band.
    const threeHalvesDots = (1.5 * 189 * 25.4) / 203;
    expect(fidelitySymbolRisk({ ...base, widthMm: threeHalvesDots }).decodingRisk).toBe('ok');
    expect(fidelitySymbolRisk({ ...base, widthMm: threeHalvesDots - 0.1 }).decodingRisk).toBe('marginal');
    // Under one dot per module a module can disappear.
    const oneDot = (189 * 25.4) / 203;
    expect(fidelitySymbolRisk({ ...base, widthMm: oneDot - 0.1 }).decodingRisk).toBe('unsafe');
    const justOverOneDot = (1.0001 * 189 * 25.4) / 203;
    expect(fidelitySymbolRisk({ ...base, widthMm: justOverOneDot }).decodingRisk).toBe('marginal');
    // A `fit` page shrinks the mark too: 75% of 1.438 dots/module is 1.078, still
    // marginal, and the recommendation computes the wider mark that would be safe.
    const fitted = fidelitySymbolRisk({ ...base, fitScale: 0.75 });
    expect(fitted.moduleDots).toBeCloseTo(1.0783, 3);
    expect(fitted.decodingRisk).toBe('marginal');
    expect(fitted.recommendation).toContain('at least 63.1 mm wide');
    expect(fitted.recommendation).toContain('fitted to 75%');
    // A symbol with no module grid cannot be measured at all.
    expect(fidelitySymbolRisk({ ...base, moduleCount: 0 }).decodingRisk).toBe('unsafe');
  });
});

// ── Raster decoding ──────────────────────────────────────────────────────────

interface SymbolMeasurements {
  dpi: number;
  barcodeModuleMm: number;
  barcodeModuleDots: number;
  barcodeRisk: string;
  barcodePitchDots: number;
  barcodeMeasuredMm: number;
  barcodeHistogram: Record<number, number>;
  barcodeQuietZone: { left: number; right: number; top: number; bottom: number; required: number };
  qrModuleDots: number;
  qrPitchDots: number;
  qrMeasuredMm: number;
  qrQuietZone: { left: number; right: number; top: number; bottom: number; required: number };
}

function measureRaster(raster: RasterSheet): SymbolMeasurements {
  const { sheet, image } = raster;
  const { diagnostics } = sheet;
  const barcodeSymbol = diagnostics.symbols.find((symbol) => symbol.id === 'barcode-code128');
  const qrSymbol = diagnostics.symbols.find((symbol) => symbol.id === 'qrcode');
  if (!barcodeSymbol || !qrSymbol) throw new Error('the sheet does not carry both machine-readable marks');

  const barcodeBox = expandBox(markBoxDots(sheet, 'barcode-code128'), Math.ceil(barcodeSymbol.quietZoneDots) + 1, image);
  const barcode = decodeCode128(image, barcodeBox, barcodeSymbol.quietZoneDots);
  if (!barcode.ok) throw new Error('the Code128 raster did not decode: ' + String(barcode.reason));
  const barcodeBounds = barcode.bounds ?? darkBounds(image, barcodeBox);
  if (!barcodeBounds) throw new Error('the Code128 raster has no dark pixels');
  const barcodePitch = barcode.pitchDots ?? 0;
  if (!(barcodePitch > 0)) throw new Error('the Code128 reader measured no module pitch');

  const qrBox = expandBox(markBoxDots(sheet, 'qrcode'), Math.ceil(qrSymbol.quietZoneDots) + 1, image);
  const qrRegion = qrBox;
  const qr = decodeQr(image, qrRegion, Math.max(2, image.widthDots / 220));
  if (!qr.ok) throw new Error('the QR raster did not decode: ' + String(qr.reason));
  const qrBounds = darkBounds(image, qrRegion);
  if (!qrBounds) throw new Error('the QR raster has no dark pixels');
  const qrPitch = qr.pitchDots ?? 0;
  if (!(qrPitch > 0)) throw new Error('the QR reader measured no module pitch');

  return {
    dpi: diagnostics.dpi,
    barcodeModuleMm: barcodeSymbol.moduleMm,
    barcodeModuleDots: barcodeSymbol.moduleDots,
    barcodeRisk: barcodeSymbol.decodingRisk,
    barcodePitchDots: barcodePitch,
    barcodeMeasuredMm: (barcodePitch * 25.4) / diagnostics.dpi,
    barcodeHistogram: barcode.histogram ?? {},
    barcodeQuietZone: {
      left: clearanceDots(image, barcodeBounds, 'left', FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * barcodePitch),
      right: clearanceDots(image, barcodeBounds, 'right', FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * barcodePitch),
      top: clearanceDots(image, barcodeBounds, 'top', FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * barcodePitch),
      bottom: clearanceDots(image, barcodeBounds, 'bottom', FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * barcodePitch),
      required: FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * barcodePitch,
    },
    qrModuleDots: qrSymbol.moduleDots,
    qrPitchDots: qrPitch,
    qrMeasuredMm: (qrPitch * 25.4) / diagnostics.dpi,
    qrQuietZone: {
      left: clearanceDots(image, qrBounds, 'left', FIDELITY_LAB_QR_QUIET_ZONE_MODULES * qrPitch),
      right: clearanceDots(image, qrBounds, 'right', FIDELITY_LAB_QR_QUIET_ZONE_MODULES * qrPitch),
      top: clearanceDots(image, qrBounds, 'top', FIDELITY_LAB_QR_QUIET_ZONE_MODULES * qrPitch),
      bottom: clearanceDots(image, qrBounds, 'bottom', FIDELITY_LAB_QR_QUIET_ZONE_MODULES * qrPitch),
      required: FIDELITY_LAB_QR_QUIET_ZONE_MODULES * qrPitch,
    },
  };
}

function expectQuietZone(report: SymbolMeasurements['barcodeQuietZone'], label: string): void {
  expect(report.left, label + ' left quiet zone').toBeGreaterThanOrEqual(report.required);
  expect(report.right, label + ' right quiet zone').toBeGreaterThanOrEqual(report.required);
  expect(report.top, label + ' top quiet zone').toBeGreaterThanOrEqual(report.required);
  expect(report.bottom, label + ' bottom quiet zone').toBeGreaterThanOrEqual(report.required);
}

function logTable(rows: readonly SymbolMeasurements[]): void {
  for (const row of rows) {
    // eslint-disable-next-line no-console
    console.log(
      'dpi ' + String(row.dpi)
      + ' | Code128 module ' + row.barcodeModuleMm.toFixed(6) + ' mm = ' + row.barcodeModuleDots.toFixed(4) + ' dots (measured '
      + row.barcodePitchDots.toFixed(4) + ' dots = ' + row.barcodeMeasuredMm.toFixed(6) + ' mm, ' + row.barcodeRisk + ')'
      + ' | runs ' + JSON.stringify(row.barcodeHistogram)
      + ' | quiet zone ' + [row.barcodeQuietZone.left, row.barcodeQuietZone.right, row.barcodeQuietZone.top, row.barcodeQuietZone.bottom].join('/')
      + ' of ' + row.barcodeQuietZone.required.toFixed(2) + ' dots'
      + ' || QR module ' + row.qrModuleDots.toFixed(4) + ' dots (measured ' + row.qrPitchDots.toFixed(4)
      + ' dots = ' + row.qrMeasuredMm.toFixed(6) + ' mm)'
      + ' | quiet zone ' + [row.qrQuietZone.left, row.qrQuietZone.right, row.qrQuietZone.top, row.qrQuietZone.bottom].join('/')
      + ' of ' + row.qrQuietZone.required.toFixed(2) + ' dots',
    );
  }
}

describe.skipIf(!browser)('print fidelity lab raster decoding', () => {
  it('decodes both symbols out of the printer raster at 203, 300 and 600 dpi', async () => {
    const measurements: SymbolMeasurements[] = [];
    for (const dpi of [203, 300, 600]) {
      const raster = await rasterise(
        dpi === FIDELITY_LAB_REFERENCE_PROFILE.dpi
          ? { ...FIDELITY_LAB_REFERENCE_PROFILE }
          : { ...FIDELITY_LAB_REFERENCE_PROFILE, dpi },
        'actual',
      );
      const barcode = decodeCode128(
        raster.image,
        expandBox(
          markBoxDots(raster.sheet, 'barcode-code128'),
          Math.ceil((raster.sheet.diagnostics.symbols.find((symbol) => symbol.id === 'barcode-code128')?.quietZoneDots ?? 0) + 1),
          raster.image,
        ),
        raster.sheet.diagnostics.symbols.find((symbol) => symbol.id === 'barcode-code128')?.quietZoneDots ?? 0,
      );
      expect(barcode.ok, 'Code128 at ' + String(dpi) + ' dpi: ' + String(barcode.reason)).toBe(true);
      expect(barcode.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.barcode);
      expect(barcode.modules).toBe(189);

      const qrSymbol = raster.sheet.diagnostics.symbols.find((symbol) => symbol.id === 'qrcode');
      const qrRegion = expandBox(
        markBoxDots(raster.sheet, 'qrcode'),
        Math.ceil((qrSymbol?.quietZoneDots ?? 0) + 1),
        raster.image,
      );
      const qr = decodeQr(raster.image, qrRegion, Math.max(2, raster.image.widthDots / 220));
      expect(qr.ok, 'QR at ' + String(dpi) + ' dpi: ' + String(qr.reason)).toBe(true);
      expect(qr.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.qrcode);
      expect(qr.size).toBe(29);
      expect(qr.syndromesOk).toBe(true);

      const row = measureRaster(raster);
      measurements.push(row);

      // The measured pitch is the geometric module width: fractional dots, quantised
      // by the head, not an integer number of dots per module.
      expect(Math.abs(row.barcodePitchDots - row.barcodeModuleDots) / row.barcodeModuleDots).toBeLessThan(0.02);
      expect(Math.abs(row.barcodePitchDots - Math.round(row.barcodePitchDots))).toBeGreaterThan(0.1);
      expect(Math.abs(row.qrPitchDots - row.qrModuleDots) / row.qrModuleDots).toBeLessThan(0.05);
      // Run lengths really are quantised: a 1-module element can print as 1-2 dots,
      // while a 4-module element prints as 4x the pitch, rounded.
      const widths = Object.keys(row.barcodeHistogram).map(Number);
      expect(widths.length).toBeGreaterThan(1);
      expect(Math.max(...widths)).toBeLessThanOrEqual(Math.ceil(4 * row.barcodeModuleDots) + 1);
      expect(Math.min(...widths)).toBeGreaterThanOrEqual(1);
      // 103 runs: 16 six-element symbols plus the seven-element stop pattern.
      const runs = Object.values(row.barcodeHistogram).reduce((sum, count) => sum + count, 0);
      expect(runs).toBe(103);
      expectQuietZone(row.barcodeQuietZone, 'Code128 at ' + String(dpi) + ' dpi');
      expectQuietZone(row.qrQuietZone, 'QR at ' + String(dpi) + ' dpi');
      // The reference profile's Code128 is below two dots per module at 203 dpi and
      // safe at 600 dpi — exactly the margin the warning reports.
      if (dpi === 203) expect(row.barcodeRisk).toBe('marginal');
      if (dpi === 600) expect(row.barcodeRisk).toBe('ok');
    }
    logTable(measurements);
  }, 300_000);

  it('decodes every quarter turn and both mirrors, turning the scan direction with the symbol', async () => {
    const turns: ReadonlyArray<{ rotation: 0 | 90 | 180 | 270; axis: 'row' | 'column'; direction: 'forward' | 'reversed' }> = [
      { rotation: 0, axis: 'row', direction: 'forward' },
      { rotation: 90, axis: 'column', direction: 'forward' },
      { rotation: 180, axis: 'row', direction: 'reversed' },
      { rotation: 270, axis: 'column', direction: 'reversed' },
    ];
    for (const turn of turns) {
      const raster = turn.rotation === 0
        ? await rasterise({ ...FIDELITY_LAB_REFERENCE_PROFILE }, 'actual')
        : await rasterise({
          ...FIDELITY_LAB_REFERENCE_PROFILE,
          rotation: turn.rotation,
          outputPolicy: 'rotate-media',
        }, 'rotate-media');
      const symbol = raster.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'barcode-code128');
      const box = expandBox(
        markBoxDots(raster.sheet, 'barcode-code128'),
        Math.ceil((symbol?.quietZoneDots ?? 0) + 1),
        raster.image,
      );
      const barcode = decodeCode128(raster.image, box, symbol?.quietZoneDots ?? 0);
      expect(barcode.ok, 'Code128 at rotation ' + String(turn.rotation) + ': ' + String(barcode.reason)).toBe(true);
      expect(barcode.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.barcode);
      // The barcode's bars are turned with the page, so the reader has to scan along
      // the other axis, and backwards for a half turn.
      expect(barcode.scanAxis, 'scan axis at rotation ' + String(turn.rotation)).toBe(turn.axis);
      expect(barcode.direction, 'scan direction at rotation ' + String(turn.rotation)).toBe(turn.direction);

      const qrSymbol = raster.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'qrcode');
      const qrRegion = expandBox(
        markBoxDots(raster.sheet, 'qrcode'),
        Math.ceil((qrSymbol?.quietZoneDots ?? 0) + 1),
        raster.image,
      );
      const qr = decodeQr(raster.image, qrRegion, Math.max(2, raster.image.widthDots / 220));
      expect(qr.ok, 'QR at rotation ' + String(turn.rotation) + ': ' + String(qr.reason)).toBe(true);
      expect(qr.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.qrcode);
      expect(qr.syndromesOk).toBe(true);
    }

    const mirrors: ReadonlyArray<{ name: string; flipHorizontal: boolean; flipVertical: boolean; direction: 'forward' | 'reversed' }> = [
      { name: 'flipH', flipHorizontal: true, flipVertical: false, direction: 'reversed' },
      { name: 'flipV', flipHorizontal: false, flipVertical: true, direction: 'forward' },
      { name: 'flipHV', flipHorizontal: true, flipVertical: true, direction: 'reversed' },
    ];
    for (const mirror of mirrors) {
      const raster = await rasterise({
        ...FIDELITY_LAB_REFERENCE_PROFILE,
        rotation: 0,
        flipHorizontal: mirror.flipHorizontal,
        flipVertical: mirror.flipVertical,
        outputPolicy: 'rotate-media',
      }, 'rotate-media');
      const symbol = raster.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'barcode-code128');
      const box = expandBox(
        markBoxDots(raster.sheet, 'barcode-code128'),
        Math.ceil((symbol?.quietZoneDots ?? 0) + 1),
        raster.image,
      );
      const barcode = decodeCode128(raster.image, box, symbol?.quietZoneDots ?? 0);
      expect(barcode.ok, 'Code128 under ' + mirror.name + ': ' + String(barcode.reason)).toBe(true);
      expect(barcode.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.barcode);
      expect(barcode.direction, 'scan direction under ' + mirror.name).toBe(mirror.direction);
      expect(barcode.scanAxis).toBe('row');

      const qrSymbol = raster.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'qrcode');
      const qrRegion = expandBox(
        markBoxDots(raster.sheet, 'qrcode'),
        Math.ceil((qrSymbol?.quietZoneDots ?? 0) + 1),
        raster.image,
      );
      const qr = decodeQr(raster.image, qrRegion, Math.max(2, raster.image.widthDots / 220));
      expect(qr.ok, 'QR under ' + mirror.name + ': ' + String(qr.reason)).toBe(true);
      expect(qr.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.qrcode);
      expect(qr.syndromesOk).toBe(true);
    }
  }, 300_000);

  it('decodes under every output policy and reports a fitted downscale instead of hiding it', async () => {
    for (const policy of ['actual', 'rotate-media', 'fit'] as const) {
      const raster = await rasterise({ ...FIDELITY_LAB_REFERENCE_PROFILE }, policy);
      const symbol = raster.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'barcode-code128');
      const box = expandBox(
        markBoxDots(raster.sheet, 'barcode-code128'),
        Math.ceil((symbol?.quietZoneDots ?? 0) + 1),
        raster.image,
      );
      const barcode = decodeCode128(raster.image, box, symbol?.quietZoneDots ?? 0);
      expect(barcode.ok, 'Code128 under policy ' + policy + ': ' + String(barcode.reason)).toBe(true);
      expect(barcode.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.barcode);
      const qrRegion = expandBox(
        markBoxDots(raster.sheet, 'qrcode'),
        Math.ceil((raster.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'qrcode')?.quietZoneDots ?? 0) + 1),
        raster.image,
      );
      const qr = decodeQr(raster.image, qrRegion, Math.max(2, raster.image.widthDots / 220));
      expect(qr.ok, 'QR under policy ' + policy + ': ' + String(qr.reason)).toBe(true);
      expect(qr.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.qrcode);
    }

    // A quarter turn under `fit` shrinks the sheet to 75%: 1.078 dots per Code128
    // module. The reader still gets the checksum right, and the warning says why it
    // is only marginal.
    const fitted = await rasterise({
      ...FIDELITY_LAB_REFERENCE_PROFILE,
      rotation: 90,
      outputPolicy: 'fit',
    }, 'fit');
    const fittedSymbol = fitted.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'barcode-code128');
    expect(fittedSymbol?.decodingRisk).toBe('marginal');
    expect(fittedSymbol?.moduleDots).toBeCloseTo(1.0783, 3);
    expect(fittedSymbol?.recommendation).toContain('at least 63.1 mm wide');
    const fittedBox = expandBox(
      markBoxDots(fitted.sheet, 'barcode-code128'),
      Math.ceil((fittedSymbol?.quietZoneDots ?? 0) + 1),
      fitted.image,
    );
    const fittedBarcode = decodeCode128(fitted.image, fittedBox, fittedSymbol?.quietZoneDots ?? 0);
    expect(fittedBarcode.ok, 'the 75% fit Code128 raster: ' + String(fittedBarcode.reason)).toBe(true);
    expect(fittedBarcode.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.barcode);

    // A 120 mm wide page turned by a quarter has to fit at 62.5%, which puts the
    // Code128 at 0.899 dots per module — under one dot. The raster really does merge
    // elements (91 runs instead of 103), and the new warning is what says so.
    const unsafeProfile: FidelityLabProfile = {
      ...FIDELITY_LAB_REFERENCE_PROFILE,
      widthMm: 120,
      rotation: 90,
      outputPolicy: 'fit',
    };
    const unsafe = await rasterise(unsafeProfile, 'fit');
    const unsafeSymbol = unsafe.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'barcode-code128');
    expect(unsafe.sheet.diagnostics.fitScale).toBeCloseTo(0.625, 6);
    expect(unsafeSymbol).toMatchObject({ decodingRisk: 'unsafe', widthMm: 34 });
    expect(unsafeSymbol?.moduleDots).toBeCloseTo(0.8986, 3);
    // 2 dots x 189 modules x 25.4 / (203 x 0.625) = 75.7 mm, computed not hardcoded.
    expect(unsafeSymbol?.recommendation).toContain('at least 75.7 mm wide');
    expect(unsafeSymbol?.recommendation).toContain('fitted to 63%');
    const unsafeBox = expandBox(
      markBoxDots(unsafe.sheet, 'barcode-code128'),
      Math.ceil((unsafeSymbol?.quietZoneDots ?? 0) + 1),
      unsafe.image,
    );
    const unsafeBarcode = decodeCode128(unsafe.image, unsafeBox, unsafeSymbol?.quietZoneDots ?? 0);
    expect(unsafeBarcode.ok, 'the raster must really degrade at ' + String(unsafeSymbol?.moduleDots) + ' dots per module').toBe(false);
    // The failure is detected, not silently accepted: the warning names the risk and
    // the width that would print safely; the mark's own size is unchanged.
    expect(unsafeBarcode.reason).toBeTruthy();
    expect(unsafe.sheet.diagnostics.codes.find((code) => code.id === 'barcode-code128')?.widthMm).toBe(34);
    expect(unsafe.sheet.diagnostics.marks.find((mark) => mark.id === 'barcode-code128')).toMatchObject({
      widthMm: 34,
      heightMm: 10,
    });
  }, 300_000);

  it('is not vacuous: another payload decodes to itself and a damaged raster is rejected', async () => {
    const alternate = 'FID-ALT-9009';
    const alternateRaster = await rasterise(
      { ...FIDELITY_LAB_REFERENCE_PROFILE },
      'actual',
      { barcodePayload: alternate },
    );
    const alternateSymbol = alternateRaster.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'barcode-code128');
    const alternateBox = expandBox(
      markBoxDots(alternateRaster.sheet, 'barcode-code128'),
      Math.ceil((alternateSymbol?.quietZoneDots ?? 0) + 1),
      alternateRaster.image,
    );
    const alternateDecoded = decodeCode128(alternateRaster.image, alternateBox, alternateSymbol?.quietZoneDots ?? 0);
    expect(alternateDecoded.ok, 'the alternate Code128 raster: ' + String(alternateDecoded.reason)).toBe(true);
    expect(alternateDecoded.text).toBe(alternate);

    const healthy = await rasterise({ ...FIDELITY_LAB_REFERENCE_PROFILE }, 'actual');
    const symbol = healthy.sheet.diagnostics.symbols.find((candidate) => candidate.id === 'barcode-code128');
    const box = expandBox(
      markBoxDots(healthy.sheet, 'barcode-code128'),
      Math.ceil((symbol?.quietZoneDots ?? 0) + 1),
      healthy.image,
    );
    const healthyDecoded = decodeCode128(healthy.image, box, symbol?.quietZoneDots ?? 0);
    expect(healthyDecoded.ok).toBe(true);
    const bounds = healthyDecoded.bounds;
    if (!bounds) throw new Error('the healthy barcode has no dark bounds');
    // Punch a white band through the middle 20% of the symbol, as a clogged print head
    // or a scratched label would: the checksum must reject the result.
    const damaged: PbmImageLike = {
      ...healthy.image,
      data: Buffer.from(healthy.image.data),
    };
    const from = Math.round(bounds.left + (bounds.right - bounds.left) * 0.4);
    const to = Math.round(bounds.left + (bounds.right - bounds.left) * 0.6);
    for (let y = bounds.top; y <= bounds.bottom; y += 1) {
      for (let x = from; x <= to; x += 1) {
        damaged.data[y * damaged.bytesPerRow + (x >> 3)] = damaged.data[y * damaged.bytesPerRow + (x >> 3)]! & ~(0x80 >> (x & 7));
      }
    }
    const damagedDecoded = decodeCode128(damaged, box, symbol?.quietZoneDots ?? 0);
    expect(damagedDecoded.ok).toBe(false);
  }, 300_000);
});
