/**
 * Does a field turned on the label still print, and still decode?
 *
 * The design renderer turns a field with one CSS transform about the field's own
 * anchor (`fieldTransformCss` / `fieldTransformOrigin`), so a field rotation is
 * part of the *document*, not of the bitmap. A raw 9100 printer never receives
 * that document: the transport rasterises the composed HTML onto printer dots.
 * The only proof that a turned symbol is still readable is therefore to decode it
 * back out of the bitmap the printer would actually receive.
 *
 * This suite composes one realistic clinical label - Thai patient name, human
 * readable HN, collection date, Code128 accession barcode, QR accession code and a
 * raster logo - through the production composer, `renderLabelDocumentHtml`, with
 * the Code128 turned 90 degrees and the QR turned 180 degrees, rasterises it at
 * 203 dpi through the production raw-9100 raster path
 * (`createNativeFallbackRenderer`, the same one the fidelity sheet uses), and
 * decodes both symbols with the shared readers in `support/printer-raster-harness`.
 *
 * It pins what a per-field turn must keep:
 *   - the turned symbols still decode to their payloads at 203 dpi;
 *   - a turn moves a symbol without resizing it: the printed module width is the
 *     same as the upright case;
 *   - the quiet zone around a turned symbol survives at print size;
 *   - the page turn and the field turn compose: 90 + 90 prints exactly where a
 *     180 field prints, corner for corner within 0.01 mm, neither cancelled nor
 *     applied twice.
 *
 * The negative cases live here too, because a warning is only worth printing if the
 * print it warns about really fails: a turned barcode whose rotated footprint
 * leaves the printable area is refused by the profile validator (naming the field)
 * and the raster shows the symbol really is clipped; a turned barcode whose
 * effective module width falls under one printer dot at the profile's dpi carries
 * the typed `decodingRisk: 'unsafe'`, and that raster really does merge its
 * elements until the checksum fails.
 *
 * Host note: the readers rasterise by screenshotting the composed page with
 * Playwright's Chromium (the same stand-in the fidelity suite documents), because
 * this host has no poppler. The page composition, the HTML and the dots per
 * millimetre are the production ones.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { chromium, type Browser } from '@playwright/test';
import {
  designToOutputPoint,
  dotsToMm,
  fieldContentBounds,
  fieldContentCornersMm,
  fieldContentFitsPaper,
  getOrientedPaperGeometry,
  mmToDots,
  printableToDesignPoint,
  renderLabelDocumentHtml,
  resolveLabelPageGeometry,
  resolveRenderTransform,
  type FieldContentBox,
  type LabelDesignField,
  type LabelDesignProfile,
  type LabelOutputPolicy,
  type LabelSymbolImage,
  type LabelSymbolRequest,
  type PaperGeometry,
  type RenderTransform,
} from '@printerops/shared';
import {
  FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES,
  FIDELITY_LAB_QR_QUIET_ZONE_MODULES,
  FIDELITY_LAB_SAFE_MODULE_DOTS,
  FIDELITY_LAB_UNSAFE_MODULE_DOTS,
  fidelityLabLogoDataUri,
  fidelitySymbolRisk,
} from '../services/print-fidelity-lab.service.js';
import {
  linearBarcodeModules,
  qrGeometry,
  renderBarcodeDataUriSync,
} from '../infra/template/barcode-renderer.js';
import { buildApp } from '../app.js';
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

// ── The clinical label ────────────────────────────────────────────────────────

const THAI_NAME = 'นางสาวสมศรี ใจดี';
const HN_TEXT = 'HN 68-001234';
const ACCESSION = 'ACC2569001234';
const QR_PAYLOAD = 'ACC-2569-001234';
const COLLECTED_AT = '23/12/2569';

const DPI = 203;
const BARCODE_WIDTH_MM = 40;
const BARCODE_HEIGHT_MM = 12;
const QR_SIZE_MM = 14;
/** Where the label puts the symbols, in printable millimetres (paper minus 2 mm margins). */
const BARCODE_X_MM = 46;
const BARCODE_Y_MM = 26;
const QR_X_MM = 86;
const QR_Y_MM = 68;

const VALUES: Record<string, unknown> = {
  patient_name: THAI_NAME,
  hn: HN_TEXT,
  accession: ACCESSION,
  accession_qr: QR_PAYLOAD,
  collected_at: COLLECTED_AT,
};

type QuarterTurn = 0 | 90 | 180 | 270;

interface LabelOptions {
  /** The accession barcode's own quarter turn. */
  barcodeRotation: QuarterTurn;
  barcodeWidthMm?: number;
  barcodeY?: number;
}

function labelFields(options: LabelOptions): LabelDesignField[] {
  return [
    {
      id: 'f-name',
      key: 'patient_name',
      label: 'ชื่อผู้ป่วย',
      defaultValue: THAI_NAME,
      type: 'text',
      xMm: 4,
      yMm: 4,
      fontSize: 10,
      bold: true,
      color: '#000000',
      align: 'left',
      displayWidthMm: 40,
    },
    {
      id: 'f-hn',
      key: 'hn',
      label: 'HN',
      defaultValue: HN_TEXT,
      type: 'text',
      xMm: 4,
      yMm: 11,
      fontSize: 8,
      bold: false,
      color: '#000000',
      align: 'left',
      displayWidthMm: 30,
    },
    {
      id: 'f-collected',
      key: 'collected_at',
      label: 'Collected',
      defaultValue: COLLECTED_AT,
      type: 'date',
      xMm: 4,
      yMm: 17,
      fontSize: 8,
      bold: false,
      color: '#000000',
      align: 'left',
    },
    {
      id: 'f-barcode',
      key: 'accession',
      label: 'Accession',
      defaultValue: ACCESSION,
      type: 'barcode',
      barcodeSymbology: 'code128',
      barcodeWidthMm: options.barcodeWidthMm ?? BARCODE_WIDTH_MM,
      barcodeHeightMm: BARCODE_HEIGHT_MM,
      xMm: BARCODE_X_MM,
      yMm: options.barcodeY ?? BARCODE_Y_MM,
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
      rotation: options.barcodeRotation,
    },
    {
      id: 'f-qr',
      key: 'accession_qr',
      label: 'Accession QR',
      defaultValue: QR_PAYLOAD,
      type: 'qrcode',
      qrSizeMm: QR_SIZE_MM,
      xMm: QR_X_MM,
      yMm: QR_Y_MM,
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
      rotation: 180,
    },
    {
      id: 'f-logo',
      key: 'logo',
      label: 'Logo',
      defaultValue: '',
      type: 'image',
      boxWidthMm: 18,
      boxHeightMm: 9,
      imageDataUri: fidelityLabLogoDataUri(),
      xMm: 60,
      yMm: 4,
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
    },
  ];
}

/** The medical label: 100 x 75 mm at 203 dpi, 2 mm margins, one quarter-turned Code128. */
function medicalLabel(options: LabelOptions): LabelDesignProfile {
  return {
    code: 'LAB_MEDICAL_ROT_RASTER',
    name: 'Medical label 100 x 75',
    widthMm: 100,
    heightMm: 75,
    dpi: DPI,
    orientation: 'landscape',
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    fields: labelFields(options),
  };
}

function fieldOf(profile: LabelDesignProfile, key: string): LabelDesignField {
  const field = (profile.fields ?? []).find((candidate) => candidate.key === key);
  if (!field) throw new Error('the label has no field ' + key);
  return field;
}

/** The content box the renderer and the validator both judge, in printable millimetres. */
function contentBox(field: LabelDesignField): FieldContentBox {
  const isQr = field.type === 'qrcode';
  const widthMm = isQr
    ? field.qrSizeMm ?? 20
    : field.type === 'barcode' ? field.barcodeWidthMm ?? 28 : field.displayWidthMm ?? 0;
  const heightMm = isQr
    ? field.qrSizeMm ?? 20
    : field.type === 'barcode' ? field.barcodeHeightMm ?? 12 : 0;
  return {
    xMm: field.xMm,
    yMm: field.yMm,
    widthMm,
    heightMm,
    align: field.align,
    rotationDeg: field.rotation ?? 0,
  };
}

/** The oriented paper geometry and transform the profile validator judges fields with. */
function validationFrame(profile: LabelDesignProfile): { geometry: PaperGeometry; transform: RenderTransform } {
  return {
    geometry: getOrientedPaperGeometry({
      widthMm: profile.widthMm,
      heightMm: profile.heightMm,
      orientation: profile.orientation,
      marginTopMm: profile.marginTopMm,
      marginRightMm: profile.marginRightMm,
      marginBottomMm: profile.marginBottomMm,
      marginLeftMm: profile.marginLeftMm,
    }),
    transform: resolveRenderTransform({
      rotation: profile.rotation ?? 0,
      flipHorizontal: profile.flipHorizontal ?? false,
      flipVertical: profile.flipVertical ?? false,
    }),
  };
}

/** The four corners of a field's turned box on the printed page, in output millimetres. */
function outputCorners(profile: LabelDesignProfile, box: FieldContentBox): Array<{ xMm: number; yMm: number }> {
  const geometry = resolveLabelPageGeometry(profile);
  const mapped = printableToDesignPoint(geometry, box.xMm, box.yMm);
  return fieldContentCornersMm(box, mapped.xMm, mapped.yMm)
    .map((corner) => designToOutputPoint(geometry, corner.xMm, corner.yMm));
}

/** The same box in printer dots, padded and clamped, as a decode region. */
function outputRegionDots(
  profile: LabelDesignProfile,
  box: FieldContentBox,
  image: PbmImageLike,
  marginDots: number,
): Box {
  const geometry = resolveLabelPageGeometry(profile);
  const points = outputCorners(profile, box);
  const xs = points.map((point) => mmToDots(point.xMm, geometry.dpi));
  const ys = points.map((point) => mmToDots(point.yMm, geometry.dpi));
  return expandBox({
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  }, marginDots, image);
}

// ── The symbol encoder and the composed document ─────────────────────────────

/** Draws the field symbols exactly as the API does: bwip-js SVG at the field's real size. */
function renderFieldSymbol(request: LabelSymbolRequest): LabelSymbolImage | undefined {
  if (request.kind === 'barcode') {
    return {
      image: renderBarcodeDataUriSync(request.value, 'barcode', 'code128', { heightMm: request.heightMm }),
    };
  }
  return {
    image: renderBarcodeDataUriSync(request.value, 'qrcode'),
    quietZoneMm: qrGeometry(request.value, request.widthMm).quietZoneMm,
  };
}

function composeDocument(profile: LabelDesignProfile): string {
  return renderLabelDocumentHtml(profile, { values: VALUES, renderSymbol: renderFieldSymbol });
}

// ── The production raster path ────────────────────────────────────────────────

/**
 * This file opens Chromium when its first raster test needs it, not while the file
 * is collected. The API suite collects a hundred files at once, and every
 * collection-time `chromium.launch()` competes for the same cores, which pushed a
 * collection hook past Vitest's 10 s timeout on a loaded host. The availability
 * probe below is a file-system stat, and the launch happens under the test's own
 * timeout.
 */
function chromiumInstalled(): boolean {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

const CHROMIUM_INSTALLED = chromiumInstalled();
let launchedBrowser: Promise<Browser | null> | undefined;

function openBrowser(): Promise<Browser | null> {
  launchedBrowser ??= chromium.launch().catch(() => null);
  return launchedBrowser;
}

afterAll(async () => {
  const pending = launchedBrowser;
  if (!pending) return;
  const opened = await pending.catch(() => null);
  await opened?.close();
}, 120_000);

const rasterCache = new Map<string, Promise<PbmImageLike>>();

function rasteriseLabel(profile: LabelDesignProfile): Promise<PbmImageLike> {
  const key = JSON.stringify(profile);
  const cached = rasterCache.get(key);
  if (cached) return cached;
  const pending = (async (): Promise<PbmImageLike> => {
    const browser = await openBrowser();
    if (!browser) throw new Error('Chromium is unavailable');
    const native = await loadNativeRaster();
    const renderer = native.createNativeFallbackRenderer({
      run: createPlaywrightRasterRunner(browser, profile.dpi),
    });
    const policy = (profile.outputPolicy ?? 'actual') as LabelOutputPolicy;
    const result = await renderer.render({
      sourceMime: 'text/html',
      bytes: Buffer.from(composeDocument(profile), 'utf8'),
      page: nativePageGeometry(profile, profile.dpi, policy),
    });
    if (!result.ok || !result.image) {
      throw new Error('the production raster path failed: ' + String(result.message ?? result.reason));
    }
    return result.image;
  })();
  rasterCache.set(key, pending);
  return pending;
}

// ── Readers over the raster ───────────────────────────────────────────────────

/** Modules across the Code128 the encoder actually produced, read back from its own vector. */
function barcodeModuleCount(): number {
  return linearBarcodeModules(
    renderBarcodeDataUriSync(ACCESSION, 'barcode', 'code128', { heightMm: BARCODE_HEIGHT_MM }),
  );
}

/** The printed pitch of one barcode module if the turn resizes nothing: width / modules. */
function barcodeNominalPitchDots(widthMm: number = BARCODE_WIDTH_MM): number {
  return ((widthMm / barcodeModuleCount()) * DPI) / 25.4;
}

function qrModules(): number {
  return qrGeometry(QR_PAYLOAD, QR_SIZE_MM).modules;
}

function qrNominalPitchDots(): number {
  return ((QR_SIZE_MM / qrModules()) * DPI) / 25.4;
}

function readBarcode(
  image: PbmImageLike,
  profile: LabelDesignProfile,
  field: LabelDesignField,
): ReturnType<typeof decodeCode128> {
  const requiredDots = FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES
    * barcodeNominalPitchDots(field.barcodeWidthMm ?? BARCODE_WIDTH_MM);
  const region = outputRegionDots(profile, contentBox(field), image, Math.ceil(requiredDots) + 3);
  return decodeCode128(image, region, requiredDots);
}

function readQr(
  image: PbmImageLike,
  profile: LabelDesignProfile,
  field: LabelDesignField,
): { decode: ReturnType<typeof decodeQr>; bounds: Box | undefined } {
  const requiredDots = FIDELITY_LAB_QR_QUIET_ZONE_MODULES * qrNominalPitchDots();
  const region = outputRegionDots(profile, contentBox(field), image, Math.ceil(requiredDots) + 3);
  return { decode: decodeQr(image, region, Math.max(2, image.widthDots / 220)), bounds: darkBounds(image, region) };
}

function expectQuietZone(image: PbmImageLike, bounds: Box, requiredDots: number, label: string): void {
  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    expect(
      clearanceDots(image, bounds, side, requiredDots),
      label + ' ' + side + ' quiet zone must be at least ' + requiredDots.toFixed(2) + ' dots of pure white',
    ).toBeGreaterThanOrEqual(requiredDots);
  }
}

// ── 1. A turned symbol still prints and still decodes ────────────────────────

describe.skipIf(!CHROMIUM_INSTALLED)('a field turned on the label still prints and still decodes', () => {
  it('decodes a 90 degree Code128 and a 180 degree QR out of the 203 dpi printer raster', async () => {
    const profile = medicalLabel({ barcodeRotation: 90 });
    const image = await rasteriseLabel(profile);
    const geometry = resolveLabelPageGeometry(profile);

    // The bitmap really is the composed page on the printer's dot grid.
    expect(Math.abs(image.widthDots - mmToDots(geometry.page.widthMm, DPI))).toBeLessThanOrEqual(2);
    expect(Math.abs(image.heightDots - mmToDots(geometry.page.heightMm, DPI))).toBeLessThanOrEqual(2);

    // The document the raster came from carries the two turns as CSS on the fields
    // themselves - not as a page transform, which would move every field.
    const html = composeDocument(profile);
    expect(html).toContain('data-printops-field="accession"');
    expect(html).toContain('transform:rotate(90deg)');
    expect(html).toContain('data-printops-field="accession_qr"');
    expect(html).toContain('transform:rotate(180deg)');
    // The page layer carries no transform at all, so each turn belongs to its own
    // field: a page turn would move every field and prove nothing about field maths.
    const layerStyle = /<div data-printops-label-layer="true" style="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(layerStyle).not.toBe('');
    expect(layerStyle).not.toContain('transform:');

    // The Code128, turned a quarter: the bars now run across the page, so a reader
    // has to scan a column, and the payload and checksum are unchanged.
    const barcodeField = fieldOf(profile, 'accession');
    const barcode = readBarcode(image, profile, barcodeField);
    expect(barcode.ok, 'the 90 degree Code128 raster: ' + String(barcode.reason)).toBe(true);
    expect(barcode.text).toBe(ACCESSION);
    expect(barcode.modules).toBe(barcodeModuleCount());
    expect(barcode.scanAxis).toBe('column');
    expect(barcode.direction).toBe('forward');

    const barcodeBounds = barcode.bounds;
    const barcodePitch = barcode.pitchDots ?? 0;
    if (!barcodeBounds || !(barcodePitch > 0)) throw new Error('the turned Code128 raster has no measured bounds');
    // The turn kept the symbol's physical module: the least-squares pitch is the
    // configured width divided by the module count, quantised by the head.
    expect(Math.abs(barcodePitch - barcodeNominalPitchDots()) / barcodeNominalPitchDots()).toBeLessThan(0.02);
    expectQuietZone(
      image,
      barcodeBounds,
      FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * barcodePitch,
      'the 90 degree Code128',
    );

    // The QR, turned a half: the reader reconstructs the module grid from the
    // finder patterns, so the payload and the Reed-Solomon syndromes still check.
    const qrField = fieldOf(profile, 'accession_qr');
    const qr = readQr(image, profile, qrField);
    expect(qr.decode.ok, 'the 180 degree QR raster: ' + String(qr.decode.reason)).toBe(true);
    expect(qr.decode.text).toBe(QR_PAYLOAD);
    expect(qr.decode.syndromesOk).toBe(true);
    expect(qr.decode.size).toBe(qrModules());
    const qrPitch = qr.decode.pitchDots ?? 0;
    expect(Math.abs(qrPitch - qrNominalPitchDots()) / qrNominalPitchDots()).toBeLessThan(0.05);
    if (!qr.bounds) throw new Error('the turned QR raster has no dark pixels');
    expectQuietZone(
      image,
      qr.bounds,
      FIDELITY_LAB_QR_QUIET_ZONE_MODULES * qrPitch,
      'the 180 degree QR',
    );

    // eslint-disable-next-line no-console
    console.log(
      'raster ' + String(image.widthDots) + ' x ' + String(image.heightDots) + ' dots at ' + String(DPI) + ' dpi'
      + ' | Code128 ' + String(barcode.text) + ' ' + String(barcode.modules) + ' modules at '
      + barcodePitch.toFixed(4) + ' dots/module (nominal ' + barcodeNominalPitchDots().toFixed(4) + ')'
      + ' scan ' + String(barcode.scanAxis) + '/' + String(barcode.direction)
      + ' quiet zones of ' + (FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * barcodePitch).toFixed(2) + ' dots survive'
      + ' | QR ' + String(qr.decode.text) + ' ' + String(qr.decode.size) + ' modules at '
      + qrPitch.toFixed(4) + ' dots/module (nominal ' + qrNominalPitchDots().toFixed(4) + ')'
      + ' quiet zones of ' + (FIDELITY_LAB_QR_QUIET_ZONE_MODULES * qrPitch).toFixed(2) + ' dots survive',
    );
  }, 300_000);

  it('moves the symbol without resizing it: the printed module width is the upright one', async () => {
    const turnedProfile = medicalLabel({ barcodeRotation: 90 });
    const uprightProfile = medicalLabel({ barcodeRotation: 0 });
    const turnedImage = await rasteriseLabel(turnedProfile);
    const uprightImage = await rasteriseLabel(uprightProfile);

    const turned = readBarcode(turnedImage, turnedProfile, fieldOf(turnedProfile, 'accession'));
    const upright = readBarcode(uprightImage, uprightProfile, fieldOf(uprightProfile, 'accession'));
    expect(upright.ok, 'the upright Code128 raster: ' + String(upright.reason)).toBe(true);
    expect(upright.text).toBe(ACCESSION);
    expect(upright.scanAxis).toBe('row');
    expect(upright.direction).toBe('forward');

    const nominal = barcodeNominalPitchDots();
    const turnedPitch = turned.pitchDots ?? 0;
    const uprightPitch = upright.pitchDots ?? 0;
    expect(uprightPitch).toBeGreaterThan(0);
    expect(turnedPitch).toBeGreaterThan(0);
    // Both are the geometric module width of the same symbol at 203 dpi, and they
    // agree with each other: the turn is a move, not a resize.
    expect(Math.abs(uprightPitch - nominal) / nominal).toBeLessThan(0.02);
    expect(Math.abs(turnedPitch - nominal) / nominal).toBeLessThan(0.02);
    expect(Math.abs(turnedPitch - uprightPitch) / nominal).toBeLessThan(0.02);
    // The same module count, and the same printed length along the scan axis.
    expect(turned.modules).toBe(upright.modules);
    expect(turned.modules).toBe(barcodeModuleCount());
    expect(Math.abs((turned.widthDots ?? 0) - (upright.widthDots ?? 0))).toBeLessThanOrEqual(3);

    // eslint-disable-next-line no-console
    console.log(
      'module pitch: upright ' + uprightPitch.toFixed(4) + ' dots, turned 90 degrees ' + turnedPitch.toFixed(4)
      + ' dots, nominal ' + nominal.toFixed(4) + ' dots | printed length upright '
      + String(upright.widthDots) + ' dots, turned ' + String(turned.widthDots) + ' dots',
    );
  }, 300_000);
});

// ── 2. The negative cases the product must warn about ─────────────────────────

function login(app: Awaited<ReturnType<typeof buildApp>>['app']): Promise<string> {
  return app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email: 'admin@printerops.local', password: 'Dev-password1!' },
  }).then((response) => {
    expect(response.statusCode).toBe(200);
    return (response.json() as { token: string }).token;
  });
}

function paperPayload(profile: LabelDesignProfile, code: string): Record<string, unknown> {
  return {
    code,
    name: profile.name ?? code,
    widthMm: profile.widthMm,
    heightMm: profile.heightMm,
    marginTopMm: profile.marginTopMm,
    marginRightMm: profile.marginRightMm,
    marginBottomMm: profile.marginBottomMm,
    marginLeftMm: profile.marginLeftMm,
    dpi: profile.dpi,
    orientation: profile.orientation,
    unit: 'mm',
    fields: (profile.fields ?? []).map((field) => ({ ...field })),
  };
}

describe('a turned symbol whose rotated footprint leaves the printable area', () => {
  it('is refused with a diagnostic that names the field, and the raster really is clipped', async () => {
    // The barcode sits low on the label: upright its 12 mm height ends at 52 mm,
    // but turned a quarter about its anchor it reaches 80 mm on a sheet that
    // prints to 75 mm.
    const overflowingProfile = medicalLabel({ barcodeRotation: 90, barcodeY: 40 });
    const barcodeField = fieldOf(overflowingProfile, 'accession');
    const box = contentBox(barcodeField);
    const frame = validationFrame(overflowingProfile);

    // The shared footprint maths the canvas, the renderer and the validator share.
    expect(fieldContentFitsPaper(frame.geometry, frame.transform, box)).toBe(false);
    const bounds = fieldContentBounds(frame.geometry, frame.transform, box);
    expect(bounds.maxY).toBeGreaterThan(frame.geometry.heightMm);
    // ... while the upright field at the same anchor fits, so the turn is the cause.
    expect(fieldContentFitsPaper(frame.geometry, frame.transform, { ...box, rotationDeg: 0 })).toBe(true);

    const { app } = await buildApp();
    try {
      const token = await login(app);
      const refused = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: { authorization: 'Bearer ' + token },
        payload: paperPayload(overflowingProfile, 'LAB_MED_ROT_OVERFLOW'),
      });
      expect(refused.statusCode).toBe(400);
      const body = refused.json() as { error: string; issues: Array<{ field: string; message: string }> };
      expect(body.error).toBe('VALIDATION_ERROR');
      // The message names the field by id and states the size that does not fit.
      expect(body.issues[0]!.field).toBe('fields.f-barcode');
      expect(body.issues[0]!.message).toContain('field of 40.0 × 12.0 mm');
      expect(body.issues[0]!.message).toContain('after rotation');
      // eslint-disable-next-line no-console
      console.log('the validator said: ' + body.issues[0]!.field + ': ' + body.issues[0]!.message);

      // The label this suite decodes with is the one the validator accepts: the
      // warning is about the turned placement, never about turning a field at all.
      const accepted = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: { authorization: 'Bearer ' + token },
        payload: paperPayload(medicalLabel({ barcodeRotation: 90 }), 'LAB_MED_ROT_R90'),
      });
      expect(accepted.statusCode).toBe(201);
    } finally {
      await app.close();
    }

    // And the print really does fail: the page clips the turned symbol, so the
    // reader cannot find a checksum-valid Code128 in it. The dark pixels run to the
    // last row of the page, i.e. the symbol is cut off at the paper edge rather
    // than merely printed somewhere unexpected. The API half above needs no
    // browser, so only the bitmap half is conditional.
    if (!CHROMIUM_INSTALLED) return;
    const image = await rasteriseLabel(overflowingProfile);
    const clipped = readBarcode(image, overflowingProfile, barcodeField);
    expect(clipped.ok, 'a clipped turn must not print a scannable symbol').toBe(false);
    expect(clipped.reason).toBeTruthy();
    const clippedBounds = clipped.bounds;
    if (!clippedBounds) throw new Error('the clipped turn printed no dark pixels at all');
    expect(clippedBounds.bottom).toBeGreaterThanOrEqual(image.heightDots - 3);
    // The unturned field prints 40 mm of symbol; the page keeps less than that.
    const clippedLengthMm = dotsToMm(clippedBounds.bottom - clippedBounds.top + 1, DPI);
    expect(clippedLengthMm).toBeLessThan(BARCODE_WIDTH_MM);

    // eslint-disable-next-line no-console
    console.log(
      'turned 90 degrees at y 40 mm: the symbol runs to the page edge after ' + clippedLengthMm.toFixed(2)
      + ' mm of its ' + String(BARCODE_WIDTH_MM) + ' mm length | the raster reader said: ' + String(clipped.reason),
    );
  }, 300_000);
});

describe.skipIf(!CHROMIUM_INSTALLED)('the dot-domain warning is about a real print failure', () => {
  it('reports decodingRisk unsafe under one dot per module, and the raster merges the runs', async () => {
    // 15 mm of Code128 still turns and still fits the paper - and prints 0.89 dots
    // per module at 203 dpi, under the one-dot floor a decoder needs.
    const tightProfile = medicalLabel({ barcodeRotation: 90, barcodeWidthMm: 15 });
    const barcodeField = fieldOf(tightProfile, 'accession');
    const moduleCount = barcodeModuleCount();
    const moduleMm = 15 / moduleCount;

    // The rotated footprint is inside the paper, so the layout validator has
    // nothing to say; the dot-domain warning is what reports this one.
    const frame = validationFrame(tightProfile);
    expect(fieldContentFitsPaper(frame.geometry, frame.transform, contentBox(barcodeField))).toBe(true);

    const risk = fidelitySymbolRisk({
      id: barcodeField.id,
      symbology: 'code128',
      widthMm: 15,
      moduleCount,
      quietZoneMm: FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * moduleMm,
      dpi: DPI,
    });
    expect(risk.decodingRisk).toBe('unsafe');
    expect(risk.moduleDots).toBeLessThan(FIDELITY_LAB_UNSAFE_MODULE_DOTS);
    expect(risk.moduleDots).toBeCloseTo((moduleMm * DPI) / 25.4, 4);
    const safeWidthMm = Math.ceil(((FIDELITY_LAB_SAFE_MODULE_DOTS * moduleCount * 25.4) / DPI) * 10) / 10;
    expect(risk.recommendation).toContain('at least ' + String(safeWidthMm) + ' mm wide');
    expect(risk.recommendation).toContain('instead of 15 mm');
    expect(risk.recommendation).toContain('configured size is left unchanged');
    // The warning never resizes the mark: the field still prints at 15 mm.
    expect(risk.moduleMm).toBeCloseTo(moduleMm, 6);
    expect(contentBox(barcodeField).widthMm).toBe(15);

    // The raster proves it: at this pitch the reader cannot recover the modules,
    // so the checksum fails on the printed label.
    const image = await rasteriseLabel(tightProfile);
    const merged = readBarcode(image, tightProfile, barcodeField);
    expect(merged.ok, 'a sub-dot module must not decode').toBe(false);
    expect(merged.reason).toBeTruthy();

    // eslint-disable-next-line no-console
    console.log(
      'turned 90 degrees at 15 mm: ' + risk.moduleDots.toFixed(4) + ' dots per module (unsafe floor '
      + String(FIDELITY_LAB_UNSAFE_MODULE_DOTS) + ') | ' + String(risk.recommendation)
      + ' | the raster reader said: ' + String(merged.reason),
    );
  }, 300_000);
});

// ── 3. The page turn and the field turn compose ───────────────────────────────

/** One turned barcode on an otherwise empty sheet, for the composition tests. */
function compositionSheet(
  rotation: QuarterTurn,
  fieldRotation: QuarterTurn,
  policy: LabelOutputPolicy,
): LabelDesignProfile {
  return {
    code: 'LAB_COMPOSE_90_90',
    name: 'Composition sheet 100 x 75',
    widthMm: 100,
    heightMm: 75,
    dpi: DPI,
    orientation: 'landscape',
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    rotation,
    outputPolicy: policy,
    fields: [
      {
        id: 'f-barcode',
        key: 'accession',
        label: 'Accession',
        defaultValue: ACCESSION,
        type: 'barcode',
        barcodeSymbology: 'code128',
        barcodeWidthMm: BARCODE_WIDTH_MM,
        barcodeHeightMm: BARCODE_HEIGHT_MM,
        xMm: 50,
        yMm: 30,
        fontSize: 10,
        bold: false,
        color: '#000000',
        align: 'left',
        rotation: fieldRotation,
      },
    ],
  };
}

// Corners of the symbol box relative to the field anchor it turns about: the part of
// the placement the two rotations own. A quarter turn keeps the box axis-aligned, so
// these four corners are the whole footprint.
function relativeCorners(profile: LabelDesignProfile): Array<{ xMm: number; yMm: number }> {
  const geometry = resolveLabelPageGeometry(profile);
  const box = contentBox(fieldOf(profile, 'accession'));
  const mapped = printableToDesignPoint(geometry, box.xMm, box.yMm);
  const anchor = designToOutputPoint(geometry, mapped.xMm, mapped.yMm);
  return fieldContentCornersMm(box, mapped.xMm, mapped.yMm).map((corner) => {
    const point = designToOutputPoint(geometry, corner.xMm, corner.yMm);
    return { xMm: point.xMm - anchor.xMm, yMm: point.yMm - anchor.yMm };
  });
}

function cornerDeltaMm(
  first: Array<{ xMm: number; yMm: number }>,
  second: Array<{ xMm: number; yMm: number }>,
): number {
  return Math.max(...first.map((corner, index) => Math.max(
    Math.abs(corner.xMm - (second[index]?.xMm ?? Number.NaN)),
    Math.abs(corner.yMm - (second[index]?.yMm ?? Number.NaN)),
  )));
}

describe('paper rotation and field rotation compose rather than cancel or double-apply', () => {
  it('puts a 90 degree field on a 90 degree page where a 180 degree field prints upright', () => {
    const composed = compositionSheet(90, 90, 'rotate-media');
    const halfTurn = compositionSheet(0, 180, 'actual');

    const composedCorners = relativeCorners(composed);
    // A 90 degree page plus a 90 degree field is a half turn, corner by corner.
    const composedDelta = cornerDeltaMm(composedCorners, relativeCorners(halfTurn));
    expect(composedDelta).toBeLessThanOrEqual(0.01);
    // Not vacuous: the field turn is not swallowed (that would print the quarter
    // shape), and it is not applied twice (that would print the 270 shape).
    expect(cornerDeltaMm(composedCorners, relativeCorners(compositionSheet(90, 0, 'rotate-media'))))
      .toBeGreaterThan(1);
    expect(cornerDeltaMm(composedCorners, relativeCorners(compositionSheet(0, 270, 'actual'))))
      .toBeGreaterThan(1);

    // eslint-disable-next-line no-console
    console.log(
      '90 page + 90 field vs 0 page + 180 field: corner delta ' + composedDelta.toFixed(9) + ' mm'
      + ' | quarter-only and 270 deltas are '
      + cornerDeltaMm(composedCorners, relativeCorners(compositionSheet(90, 0, 'rotate-media'))).toFixed(3)
      + ' mm and '
      + cornerDeltaMm(composedCorners, relativeCorners(compositionSheet(0, 270, 'actual'))).toFixed(3)
      + ' mm',
    );
  });

  it.skipIf(!CHROMIUM_INSTALLED)('prints and decodes the same symbol both ways', async () => {
    // The print agrees with the geometry above: the same payload decodes from the same
    // physical symbol, read the same way, from a page turned a quarter plus a field
    // turned a quarter as from an upright page with a half-turned field.
    const composed = compositionSheet(90, 90, 'rotate-media');
    const halfTurn = compositionSheet(0, 180, 'actual');
    const composedImage = await rasteriseLabel(composed);
    const halfTurnImage = await rasteriseLabel(halfTurn);
    const composedGeometry = resolveLabelPageGeometry(composed);
    expect(Math.abs(composedImage.widthDots - mmToDots(composedGeometry.page.widthMm, DPI))).toBeLessThanOrEqual(2);
    expect(Math.abs(halfTurnImage.widthDots - mmToDots(resolveLabelPageGeometry(halfTurn).page.widthMm, DPI))).toBeLessThanOrEqual(2);

    const composedBarcode = readBarcode(composedImage, composed, fieldOf(composed, 'accession'));
    const halfTurnBarcode = readBarcode(halfTurnImage, halfTurn, fieldOf(halfTurn, 'accession'));
    expect(composedBarcode.ok, 'the composed 90 + 90 raster: ' + String(composedBarcode.reason)).toBe(true);
    expect(halfTurnBarcode.ok, 'the upright 180 raster: ' + String(halfTurnBarcode.reason)).toBe(true);
    expect(composedBarcode.text).toBe(ACCESSION);
    expect(halfTurnBarcode.text).toBe(ACCESSION);
    // A half turn keeps the bars vertical and reverses the scan: both prints read as
    // the same symbol, which a cancelled or doubled turn would not.
    expect(composedBarcode.scanAxis).toBe('row');
    expect(composedBarcode.direction).toBe('reversed');
    expect(halfTurnBarcode.scanAxis).toBe('row');
    expect(halfTurnBarcode.direction).toBe('reversed');
    // The same module width and printed length: the composition moves the symbol only.
    const composedPitch = composedBarcode.pitchDots ?? 0;
    const halfTurnPitch = halfTurnBarcode.pitchDots ?? 0;
    expect(composedPitch).toBeGreaterThan(0);
    expect(Math.abs(composedPitch - halfTurnPitch) / halfTurnPitch).toBeLessThan(0.02);
    expect(Math.abs((composedBarcode.widthDots ?? 0) - (halfTurnBarcode.widthDots ?? 0))).toBeLessThanOrEqual(3);

    // eslint-disable-next-line no-console
    console.log(
      'composed page ' + String(composedImage.widthDots) + ' x ' + String(composedImage.heightDots) + ' dots vs '
      + String(halfTurnImage.widthDots) + ' x ' + String(halfTurnImage.heightDots) + ' dots'
      + ' | decoded ' + String(composedBarcode.text) + ' and ' + String(halfTurnBarcode.text)
      + ' | module pitch ' + composedPitch.toFixed(4) + ' vs ' + halfTurnPitch.toFixed(4) + ' dots',
    );
  }, 300_000);
});
