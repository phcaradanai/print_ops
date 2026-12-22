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
 * The readers below are written against the bitmap, not against bwip-js: a Code128
 * reader that collapses the run lengths of the scan line through the barcode,
 * estimates the module pitch from the symbol itself, matches every six-element
 * symbol against the Code128 table and verifies the checksum; and a QR reader that
 * finds the three finder patterns, fits an affine module grid from their measured
 * bits, samples the modules, reads the format word, unmasks and de-interleaves the
 * codewords, verifies the Reed–Solomon syndromes and decodes the payload. Both try
 * the direction/symmetry the raster was printed with, which is how a reader turns
 * its scan direction when the page was turned.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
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

// ── The production raster path (loaded dynamically, see host note above) ──────

interface PbmImageLike {
  widthDots: number;
  heightDots: number;
  bytesPerRow: number;
  data: Buffer;
}

interface RasterCommandOutcomeLike {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError?: { code: string; message: string } | undefined;
}

type RasterRunnerLike = (
  file: string,
  args: string[],
  timeoutMs?: number,
) => Promise<RasterCommandOutcomeLike>;

interface NativeRasterPageLike {
  widthMm: number;
  heightMm: number;
  printableWidthMm: number;
  printableHeightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  orientation: 'portrait' | 'landscape';
  rotated: boolean;
  rotationDeg?: 0 | 90 | 180 | 270;
  flipHorizontal: boolean;
  flipVertical: boolean;
  outputPolicy: string;
  dpi: number;
  gapMm: number;
  widthDots: number;
  heightDots: number;
}

interface NativeRasterResultLike {
  ok: boolean;
  image?: PbmImageLike;
  message?: string;
  reason?: string;
}

interface NativeRasterModule {
  createNativeFallbackRenderer(options: {
    run: RasterRunnerLike;
  }): {
    render(input: {
      sourceMime: string;
      bytes: Buffer;
      page: NativeRasterPageLike;
    }): Promise<NativeRasterResultLike>;
  };
}

let nativeRasterModule: Promise<NativeRasterModule> | undefined;

function loadNativeRaster(): Promise<NativeRasterModule> {
  // The adapters workspace does not re-export its raster internals and this app's
  // tsconfig cannot compile a file outside its `rootDir`, so the module is loaded by
  // URL at run time. Its shape is declared above from `native-fallback.ts`.
  const url = new URL(
    '../../../../packages/adapters/src/raw-tcp-9100/native-fallback.ts',
    import.meta.url,
  ).href;
  nativeRasterModule ??= import(/* @vite-ignore */ url) as Promise<NativeRasterModule>;
  return nativeRasterModule;
}

const browser: Browser | null = await chromium.launch().catch(() => null);
afterAll(async () => {
  await browser?.close();
});

// ── PNG → 1-bit raster (what pdftoppm produces) ────────────────────────────────

interface DecodedPng {
  width: number;
  height: number;
  dark: (x: number, y: number) => boolean;
}

function decodePng(bytes: Buffer): DecodedPng {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((value, index) => bytes[index] === value)) throw new Error('PNG signature is missing');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colourType = 0;
  const idat: Buffer[] = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8] ?? 0;
      colourType = data[9] ?? 0;
    }
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : colourType === 0 ? 1 : 0;
  if (channels === 0 || bitDepth !== 8) throw new Error('unsupported PNG ' + String(colourType) + '/' + String(bitDepth));
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows: Buffer[] = [];
  let previous = Buffer.alloc(stride);
  for (let row = 0; row < height; row += 1) {
    const start = row * (stride + 1);
    const filter = raw[start] ?? 0;
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    for (let index = 0; index < stride; index += 1) {
      const left = index >= channels ? line[index - channels]! : 0;
      const up = previous[index]!;
      const upLeft = index >= channels ? previous[index - channels]! : 0;
      const value = line[index]!;
      let restored = value;
      if (filter === 1) restored = value + left;
      else if (filter === 2) restored = value + up;
      else if (filter === 3) restored = value + ((left + up) >> 1);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        restored = value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      }
      line[index] = restored & 0xff;
    }
    previous = line;
    rows.push(line);
  }
  return {
    width,
    height,
    dark: (x, y) => {
      const line = rows[y];
      if (!line) return false;
      const base = x * channels;
      const luminance = channels === 1
        ? line[base]!
        : (line[base]! + line[base + 1]! + line[base + 2]!) / 3;
      return luminance < 128;
    },
  };
}

function encodePbm(image: DecodedPng): Buffer {
  const bytesPerRow = Math.ceil(image.width / 8);
  const data = Buffer.alloc(bytesPerRow * image.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      if (!image.dark(x, y)) continue;
      data[y * bytesPerRow + (x >> 3)] = data[y * bytesPerRow + (x >> 3)]! | (0x80 >> (x & 7));
    }
  }
  return Buffer.concat([Buffer.from('P4\n' + String(image.width) + ' ' + String(image.height) + '\n', 'ascii'), data]);
}

// ── The injected process runner: Playwright stands in for chromium/pdfinfo/pdftoppm ──

async function settleDocument(page: Page): Promise<void> {
  // `document.fonts.ready` settles the embedded print font; the page load event has
  // already settled the data-URI images.
  await page.evaluate(() => (globalThis as unknown as {
    document: { fonts: { ready: Promise<unknown> } };
  }).document.fonts.ready);
}

function createPlaywrightRasterRunner(target: Browser, dpi: number): RasterRunnerLike {
  let htmlUrl = '';
  let documentPage: Page | undefined;
  return async (file, args) => {
    if (file === 'chromium') {
      const pdfArgument = args.find((argument) => argument.startsWith('--print-to-pdf='));
      if (!pdfArgument) throw new Error('chromium was asked to print without a PDF path');
      const pdfPath = pdfArgument.slice('--print-to-pdf='.length);
      htmlUrl = args[args.length - 1] ?? '';
      // One page at the printer's device-pixel scale serves both the PDF and the
      // PBM: the PDF is the Chromium print, and the same page is then screenshotted
      // at `dpi / 96` device pixels per CSS pixel by the pdftoppm step.
      const page = await target.newPage({
        viewport: { width: 1600, height: 1600 },
        deviceScaleFactor: dpi / 96,
      });
      try {
        await page.goto(htmlUrl, { waitUntil: 'load' });
        await settleDocument(page);
        // `preferCSSPageSize` is what the CLI's `--print-to-pdf` does: the document's
        // own `@page` rule decides the page, not the default paper.
        const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
        writeFileSync(pdfPath, pdf);
        documentPage = page;
      } catch (error) {
        await page.close();
        throw error;
      }
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
    }
    if (file === 'pdfinfo') {
      const pdf = readFileSync(args[0] ?? '');
      const counts = [...pdf.toString('latin1').matchAll(/\/Count\s+(\d+)/g)]
        .map((match) => Number(match[1]));
      const pages = counts.length > 0 ? Math.max(...counts) : 1;
      return { exitCode: 0, stdout: 'Pages: ' + String(pages) + '\n', stderr: '', timedOut: false };
    }
    if (file === 'pdftoppm') {
      const dpiIndex = args.indexOf('-r');
      const dpi = Number(args[dpiIndex + 1]);
      const prefix = args[args.length - 1] ?? '';
      const page = documentPage ?? await target.newPage({
        viewport: { width: 1600, height: 1600 },
        deviceScaleFactor: dpi / 96,
      });
      documentPage = undefined;
      try {
        if (!page.url().startsWith('file:')) {
          await page.goto(htmlUrl, { waitUntil: 'load' });
          await settleDocument(page);
        }
        // The composed page element is the page the PDF has: screenshotting it at
        // `dpi / 96` device pixels per CSS pixel lands on the printer's dot grid.
        const png = await page.locator('[data-printops-label-page]').screenshot({ scale: 'device' });
        writeFileSync(prefix + '.pbm', encodePbm(decodePng(png)));
      } finally {
        await page.close();
      }
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
    }
    return {
      exitCode: null,
      stdout: '',
      stderr: 'unsupported command ' + file,
      timedOut: false,
      spawnError: { code: 'ENOENT', message: 'unsupported command ' + file },
    };
  };
}

// ── Sheet → printer raster ─────────────────────────────────────────────────────

function nativePageGeometry(
  profile: FidelityLabProfile,
  dpi: number,
  policy: LabelOutputPolicy,
): NativeRasterPageLike {
  const orientation: 'portrait' | 'landscape' = profile.orientation === 'portrait'
    ? 'portrait'
    : profile.orientation === 'landscape'
      ? 'landscape'
      : profile.widthMm > profile.heightMm ? 'landscape' : 'portrait';
  // `getOrientedPaperGeometry` swaps the stored sides when the declared orientation
  // does not match them; every profile here is already landscape, so no swap.
  const swap = (orientation === 'portrait' && profile.widthMm > profile.heightMm)
    || (orientation === 'landscape' && profile.widthMm < profile.heightMm);
  const widthMm = swap ? profile.heightMm : profile.widthMm;
  const heightMm = swap ? profile.widthMm : profile.heightMm;
  const dot = (mm: number) => Math.round((mm * dpi) / 25.4);
  const marginTopMm = profile.marginTopMm ?? 0;
  const marginRightMm = profile.marginRightMm ?? 0;
  const marginBottomMm = profile.marginBottomMm ?? 0;
  const marginLeftMm = profile.marginLeftMm ?? 0;
  return {
    widthMm,
    heightMm,
    printableWidthMm: widthMm - marginLeftMm - marginRightMm,
    printableHeightMm: heightMm - marginTopMm - marginBottomMm,
    marginTopMm,
    marginRightMm,
    marginBottomMm,
    marginLeftMm,
    orientation,
    rotated: swap,
    rotationDeg: (profile.rotation ?? 0) as 0 | 90 | 180 | 270,
    flipHorizontal: profile.flipHorizontal ?? false,
    flipVertical: profile.flipVertical ?? false,
    outputPolicy: policy,
    dpi,
    gapMm: profile.gapMm ?? 0,
    widthDots: dot(widthMm),
    heightDots: dot(heightMm),
  };
}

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

// ── Bitmap helpers ────────────────────────────────────────────────────────────

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function pbmDark(image: PbmImageLike, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= image.widthDots || y >= image.heightDots) return false;
  return ((image.data[y * image.bytesPerRow + (x >> 3)]! >> (7 - (x & 7))) & 1) === 1;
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

function expandBox(box: Box, marginDots: number, image: PbmImageLike): Box {
  return {
    left: Math.max(0, box.left - marginDots),
    right: Math.min(image.widthDots - 1, box.right + marginDots),
    top: Math.max(0, box.top - marginDots),
    bottom: Math.min(image.heightDots - 1, box.bottom + marginDots),
  };
}

function darkBounds(image: PbmImageLike, region: Box): Box | undefined {
  let left = Number.POSITIVE_INFINITY;
  let right = -1;
  let top = Number.POSITIVE_INFINITY;
  let bottom = -1;
  for (let y = Math.max(0, region.top); y <= Math.min(image.heightDots - 1, region.bottom); y += 1) {
    for (let x = Math.max(0, region.left); x <= Math.min(image.widthDots - 1, region.right); x += 1) {
      if (!pbmDark(image, x, y)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return left <= right ? { left, right, top, bottom } : undefined;
}

function countWhite(
  image: PbmImageLike,
  startX: number,
  startY: number,
  stepX: number,
  stepY: number,
  cap: number,
): number {
  let x = startX;
  let y = startY;
  let run = 0;
  while (run < cap && x >= 0 && y >= 0 && x < image.widthDots && y < image.heightDots
    && !pbmDark(image, x, y)) {
    run += 1;
    x += stepX;
    y += stepY;
  }
  return run;
}

/**
 * The narrowest pure-white run leaving `bounds` in one direction, in dots.
 *
 * Every pixel of the run is white by construction (the walk stops at the first dark
 * dot), so `>= required` is exactly "the quiet zone is at least that many dots and is
 * pure white in the bitmap".
 */
function clearanceDots(
  image: PbmImageLike,
  bounds: Box,
  side: 'left' | 'right' | 'top' | 'bottom',
  requiredDots: number,
): number {
  const cap = Math.max(8, Math.ceil(requiredDots) * 5);
  let narrowest = cap;
  if (side === 'left' || side === 'right') {
    for (let y = bounds.top; y <= bounds.bottom; y += 1) {
      const run = side === 'left'
        ? countWhite(image, bounds.left - 1, y, -1, 0, cap)
        : countWhite(image, bounds.right + 1, y, 1, 0, cap);
      if (run < narrowest) narrowest = run;
    }
    return narrowest;
  }
  for (let x = bounds.left; x <= bounds.right; x += 1) {
    const run = side === 'top'
      ? countWhite(image, x, bounds.top - 1, 0, -1, cap)
      : countWhite(image, x, bounds.bottom + 1, 0, 1, cap);
    if (run < narrowest) narrowest = run;
  }
  return narrowest;
}

// ── Code128 reader ────────────────────────────────────────────────────────────

/** Code 128 element widths for symbol values 0-106 (ISO/IEC 15417). */
const CODE128_ELEMENT_WIDTHS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const CODE128_PATTERNS = CODE128_ELEMENT_WIDTHS.map((pattern) => pattern.split('').map(Number));

function code128Text(start: number, payload: readonly number[]): string {
  let subset: 'A' | 'B' | 'C' = start === 105 ? 'C' : start === 103 ? 'A' : 'B';
  let text = '';
  for (const value of payload) {
    if (value === 99) { subset = 'C'; continue; }
    if (value === 100) { subset = 'B'; continue; }
    if (value === 101) { subset = 'A'; continue; }
    if (value > 95) throw new Error('unexpected Code128 function code ' + String(value));
    if (subset === 'C') text += String(value).padStart(2, '0');
    else if (subset === 'B') text += String.fromCharCode(value + 32);
    else text += String.fromCharCode(value < 64 ? value + 32 : value - 64);
  }
  return text;
}

function perRunCost(group: readonly number[], pattern: readonly number[], pitch: number): number {
  let cost = 0;
  for (let index = 0; index < group.length; index += 1) {
    cost += Math.abs((group[index] ?? 0) - (pattern[index] ?? 0) * pitch);
  }
  return cost;
}

/** Least-squares dots-per-module from every run edge and the module count each decoded symbol implies. */
function refinePitch(widths: readonly number[], values: readonly number[]): number {
  const moduleCounts: number[] = [0];
  const edges: number[] = [0];
  let modules = 0;
  for (const width of widths) {
    edges.push(edges[edges.length - 1]! + width);
  }
  for (const value of values) {
    for (const width of CODE128_PATTERNS[value] ?? []) {
      modules += width;
      moduleCounts.push(modules);
    }
  }
  for (const width of CODE128_PATTERNS[106] ?? []) {
    modules += width;
    moduleCounts.push(modules);
  }
  if (moduleCounts.length !== edges.length) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let index = 0; index < moduleCounts.length; index += 1) {
    const x = moduleCounts[index]!;
    const y = edges[index]!;
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  }
  const n = moduleCounts.length;
  const denominator = n * sumXX - sumX * sumX;
  if (denominator === 0) return 0;
  return (n * sumXY - sumX * sumY) / denominator;
}

interface Code128Decode {
  ok: boolean;
  text?: string;
  direction?: 'forward' | 'reversed';
  /** Measured dots per module after the decoded symbol pins every run to a module count. */
  pitchDots?: number;
  modules?: number;
  /** Quantised run lengths of the scan line, in printer dots. */
  histogram?: Record<number, number>;
  widthDots?: number;
  bounds?: Box;
  scanAxis?: 'row' | 'column';
  reason?: string;
  /** Reconstruction error of the accepted sequence; lower is a better fit. */
  cost?: number;
}

function histogramDots(widths: readonly number[]): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const width of widths) counts[width] = (counts[width] ?? 0) + 1;
  return counts;
}

/**
 * Decode run lengths as one Code128 symbol.
 *
 * Quantisation leaves every narrow element one or two dots wide, so a greedy match is
 * ambiguous. A small beam search keeps the best six table entries per six-element
 * symbol and accepts only a sequence whose start code, stop pattern and checksum all
 * agree, which is what a real reader does with its error detection.
 */
function decodeCode128Widths(widths: readonly number[]): Code128Decode {
  if (widths.length < 20 || widths.length % 2 === 0) {
    return { ok: false, reason: 'the scan line has ' + String(widths.length) + ' runs, which is not a symbol' };
  }
  const symbols = (widths.length - 7) / 6;
  if (!Number.isInteger(symbols) || symbols < 2) {
    return { ok: false, reason: 'the scan line has ' + String(widths.length) + ' runs, not 6k+7' };
  }
  const total = widths.reduce((sum, width) => sum + width, 0);
  const pitch = total / (symbols * 11 + 13);
  const candidates: Array<Array<{ value: number; cost: number }>> = [];
  for (let symbol = 0; symbol < symbols; symbol += 1) {
    const group = widths.slice(symbol * 6, symbol * 6 + 6);
    const scored: Array<{ value: number; cost: number }> = [];
    for (let value = 0; value < 106; value += 1) {
      scored.push({ value, cost: perRunCost(group, CODE128_PATTERNS[value] ?? [], pitch) });
    }
    scored.sort((first, second) => first.cost - second.cost);
    const cutoff = (scored[0]?.cost ?? 0) + 3;
    candidates.push(scored.filter((candidate) => candidate.cost <= cutoff).slice(0, 6));
  }
  const stopGroup = widths.slice(symbols * 6);
  const stopCost = perRunCost(stopGroup, CODE128_PATTERNS[106] ?? [], pitch);
  if (stopCost > 7 * pitch) {
    return { ok: false, reason: 'the last seven runs are not a Code128 stop pattern' };
  }
  let beam: Array<{ values: number[]; cost: number }> = [{ values: [], cost: 0 }];
  for (const group of candidates) {
    const next: Array<{ values: number[]; cost: number }> = [];
    for (const entry of beam) {
      for (const candidate of group) {
        next.push({ values: [...entry.values, candidate.value], cost: entry.cost + candidate.cost });
      }
    }
    next.sort((first, second) => first.cost - second.cost);
    beam = next.slice(0, 600);
  }
  const valid: Array<{ text: string; values: number[]; cost: number }> = [];
  for (const entry of beam) {
    const start = entry.values[0];
    if (start !== 103 && start !== 104 && start !== 105) continue;
    const checksum = entry.values[entry.values.length - 1] ?? -1;
    const payload = entry.values.slice(1, -1);
    const expected = payload.reduce((sum, value, position) => sum + value * (position + 1), start) % 103;
    if (expected !== checksum) continue;
    let text: string;
    try {
      text = code128Text(start, payload);
    } catch {
      continue;
    }
    valid.push({ text, values: entry.values, cost: entry.cost });
  }
  valid.sort((first, second) => first.cost - second.cost);
  const best = valid[0];
  if (!best) return { ok: false, reason: 'no checksum-valid Code128 sequence in the bitmap' };
  return {
    ok: true,
    text: best.text,
    pitchDots: refinePitch(widths, best.values),
    modules: symbols * 11 + 13,
    histogram: histogramDots(widths),
    widthDots: total,
    cost: best.cost,
  };
}

function extractWidths(
  image: PbmImageLike,
  axis: 'row' | 'column',
  index: number,
  from: number,
  to: number,
): number[] {
  const widths: number[] = [];
  let dark = false;
  for (let position = from; position < to; position += 1) {
    const value = axis === 'row' ? pbmDark(image, position, index) : pbmDark(image, index, position);
    if (widths.length === 0) {
      if (!value) continue;
      dark = true;
      widths.push(1);
      continue;
    }
    if (value === dark) widths[widths.length - 1] = widths[widths.length - 1]! + 1;
    else {
      dark = value;
      widths.push(1);
    }
  }
  while (widths.length > 0 && widths.length % 2 === 0) widths.pop();
  return widths;
}

function decodeCode128(
  image: PbmImageLike,
  region: Box,
  requiredDots: number,
): Code128Decode {
  const bounds = darkBounds(image, region);
  if (!bounds) return { ok: false, reason: 'no dark pixels where the barcode should be' };
  const wide = bounds.right - bounds.left >= bounds.bottom - bounds.top;
  const axis: 'row' | 'column' = wide ? 'row' : 'column';
  const perpendicular: [number, number] = wide ? [bounds.top, bounds.bottom] : [bounds.left, bounds.right];
  const along: [number, number] = wide ? [bounds.left, bounds.right] : [bounds.top, bounds.bottom];
  const limit = Math.max(0, image.widthDots - 1);
  const from = Math.max(0, along[0] - Math.ceil(requiredDots) - 6);
  const to = Math.min(wide ? limit : image.heightDots - 1, along[1] + Math.ceil(requiredDots) + 6);
  let lastReason = 'the barcode did not decode';
  for (const fraction of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    const index = Math.round(perpendicular[0] + (perpendicular[1] - perpendicular[0]) * fraction);
    const widths = extractWidths(image, axis, index, from, to);
    if (widths.length === 0) continue;
    const forward = decodeCode128Widths(widths);
    const reversed = decodeCode128Widths([...widths].reverse());
    // A line read from the wrong end can still satisfy the start-code and checksum
    // tests by chance, so the two orientations are compared instead of trusted in
    // order: the orientation the symbol was printed in reconstructs every run with
    // the smaller error.
    const best = [forward, reversed]
      .filter((candidate) => candidate.ok)
      .sort((first, second) => (first.cost ?? Number.POSITIVE_INFINITY) - (second.cost ?? Number.POSITIVE_INFINITY))[0];
    if (best) {
      return { ...best, direction: best === forward ? 'forward' : 'reversed', bounds, scanAxis: axis };
    }
    lastReason = forward.reason ?? reversed.reason ?? lastReason;
  }
  return { ok: false, reason: lastReason, bounds, scanAxis: axis };
}

// ── QR reader ─────────────────────────────────────────────────────────────────

const QR_ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const QR_FORMAT_EC_BITS: Record<'L' | 'M' | 'Q' | 'H', number> = { L: 1, M: 0, Q: 3, H: 2 };
const QR_BLOCKS: Record<number, Record<'L' | 'M' | 'Q' | 'H', readonly [number, number]>> = {
  1: { L: [19, 7], M: [16, 10], Q: [13, 13], H: [9, 17] },
  2: { L: [34, 10], M: [28, 16], Q: [22, 22], H: [16, 28] },
  3: { L: [55, 15], M: [44, 26], Q: [34, 18], H: [26, 22] },
};
const QR_ALIGNMENT_CENTRES: Record<number, readonly number[]> = { 1: [], 2: [6, 18], 3: [6, 22] };
const QR_MASKS: ReadonlyArray<(row: number, column: number) => boolean> = [
  (row, column) => (row + column) % 2 === 0,
  (row) => row % 2 === 0,
  (_row, column) => column % 3 === 0,
  (row, column) => (row + column) % 3 === 0,
  (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
  (row, column) => ((row * column) % 2) + ((row * column) % 3) === 0,
  (row, column) => (((row * column) % 2) + ((row * column) % 3)) % 2 === 0,
  (row, column) => (((row + column) % 2) + ((row * column) % 3)) % 2 === 0,
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let value = 1;
  for (let index = 0; index < 255; index += 1) {
    GF_EXP[index] = value;
    GF_LOG[value] = index;
    value <<= 1;
    if (value & 0x100) value ^= 0x11d;
  }
  for (let index = 255; index < 512; index += 1) GF_EXP[index] = GF_EXP[index - 255] ?? 0;
}

function gfMultiply(first: number, second: number): number {
  if (first === 0 || second === 0) return 0;
  return GF_EXP[((GF_LOG[first] ?? 0) + (GF_LOG[second] ?? 0)) % 255] ?? 0;
}

function qrFunctionMap(version: number): boolean[][] {
  const size = version * 4 + 17;
  const map = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (row: number, column: number) => {
    if (row >= 0 && row < size && column >= 0 && column < size) map[row]![column] = true;
  };
  for (let row = 0; row <= 8; row += 1) for (let column = 0; column <= 8; column += 1) mark(row, column);
  for (let row = 0; row <= 8; row += 1) for (let column = 0; column < 8; column += 1) mark(row, size - 1 - column);
  for (let row = size - 8; row < size; row += 1) for (let column = 0; column <= 8; column += 1) mark(row, column);
  for (let index = 0; index < size; index += 1) { mark(6, index); mark(index, 6); }
  for (const centreRow of QR_ALIGNMENT_CENTRES[version] ?? []) {
    for (const centreColumn of QR_ALIGNMENT_CENTRES[version] ?? []) {
      if (centreRow < 9 && centreColumn < 9) continue;
      if (centreRow < 9 && centreColumn > size - 10) continue;
      if (centreRow > size - 10 && centreColumn < 9) continue;
      for (let row = -2; row <= 2; row += 1) {
        for (let column = -2; column <= 2; column += 1) mark(centreRow + row, centreColumn + column);
      }
    }
  }
  return map;
}

function qrFormatWord(ecBits: number, mask: number): number {
  const value = (ecBits << 3) | mask;
  let bits = value << 10;
  for (let index = 14; index >= 10; index -= 1) if ((bits >> index) & 1) bits ^= 0x537 << (index - 10);
  return (((value << 10) | bits) ^ 0x5412) & 0x7fff;
}

function qrReadFormat(matrix: readonly boolean[][]): { level: 'L' | 'M' | 'Q' | 'H'; mask: number } | undefined {
  const places: ReadonlyArray<readonly [number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8],
    [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let word = 0;
  for (const [row, column] of places) word = (word << 1) | (matrix[row]?.[column] === true ? 1 : 0);
  for (const level of ['L', 'M', 'Q', 'H'] as const) {
    for (let mask = 0; mask < 8; mask += 1) {
      if (qrFormatWord(QR_FORMAT_EC_BITS[level], mask) === word) return { level, mask };
    }
  }
  return undefined;
}

function qrReadCodewords(matrix: readonly boolean[][], version: number, mask: number): number[] {
  const size = version * 4 + 17;
  const isFunction = qrFunctionMap(version);
  const maskFn = QR_MASKS[mask];
  if (!maskFn) throw new Error('QR mask ' + String(mask) + ' is outside 0-7');
  const bits: number[] = [];
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (const column of [right, right - 1]) {
        if (isFunction[row]?.[column] === true) continue;
        bits.push((matrix[row]?.[column] === true ? 1 : 0) ^ (maskFn(row, column) ? 1 : 0));
      }
    }
    upward = !upward;
  }
  const codewords: number[] = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    codewords.push(bits.slice(index, index + 8).reduce((word, bit) => (word << 1) | bit, 0));
  }
  return codewords;
}

function qrSyndromesZero(codewords: readonly number[], ecCount: number): boolean {
  for (let root = 0; root < ecCount; root += 1) {
    let sum = 0;
    for (let index = 0; index < codewords.length; index += 1) {
      sum ^= gfMultiply(codewords[index] ?? 0, GF_EXP[(root * (codewords.length - 1 - index)) % 255] ?? 0);
    }
    if (sum !== 0) return false;
  }
  return true;
}

function qrSegments(bitString: string): string {
  let cursor = 0;
  const read = (length: number): number => {
    if (cursor + length > bitString.length) throw new Error('QR bit stream ended inside a segment');
    const chunk = bitString.slice(cursor, cursor + length);
    cursor += length;
    return Number.parseInt(chunk, 2);
  };
  let text = '';
  for (;;) {
    if (bitString.length - cursor < 4) break;
    const mode = read(4);
    if (mode === 0) break;
    if (mode === 1) {
      const count = read(10);
      for (let left = count; left > 0; left -= 3) {
        if (left >= 3) text += String(read(10)).padStart(3, '0');
        else if (left === 2) text += String(read(7)).padStart(2, '0');
        else text += String(read(4));
      }
      continue;
    }
    if (mode === 2) {
      const count = read(9);
      for (let index = 0; index < count; index += 2) {
        if (index + 1 === count) {
          text += QR_ALNUM[read(6)] ?? '';
          continue;
        }
        const pair = read(11);
        text += (QR_ALNUM[Math.floor(pair / 45)] ?? '') + (QR_ALNUM[pair % 45] ?? '');
      }
      continue;
    }
    if (mode === 4) {
      const count = read(8);
      for (let index = 0; index < count; index += 1) text += String.fromCharCode(read(8));
      continue;
    }
    throw new Error('QR segment mode ' + String(mode) + ' is outside this reader');
  }
  return text;
}

interface FinderPattern {
  x: number;
  y: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  unit: number;
}

/** Scan rows for the 1:1:3:1:1 finder signature and confirm it down the centre column. */
function findFinderPatterns(image: PbmImageLike, region: Box): FinderPattern[] {
  const found: FinderPattern[] = [];
  for (let y = region.top; y <= region.bottom; y += 1) {
    const runs: Array<{ dark: boolean; start: number; width: number }> = [];
    for (let x = region.left; x <= region.right; x += 1) {
      const value = pbmDark(image, x, y);
      const last = runs[runs.length - 1];
      if (last && last.dark === value) last.width += 1;
      else runs.push({ dark: value, start: x, width: 1 });
    }
    for (let index = 0; index + 4 < runs.length; index += 1) {
      const window = runs.slice(index, index + 5);
      if (!window[0]?.dark || window[1]?.dark || !window[2]?.dark || window[3]?.dark || !window[4]?.dark) continue;
      const [a, b, c, d, e] = window.map((run) => run.width);
      const unit = ((a ?? 0) + (b ?? 0) + (c ?? 0) + (d ?? 0) + (e ?? 0)) / 7;
      if (unit < 1) continue;
      const tolerance = Math.max(1, unit * 0.7);
      if (Math.abs((a ?? 0) - unit) > tolerance || Math.abs((b ?? 0) - unit) > tolerance
        || Math.abs((c ?? 0) - 3 * unit) > tolerance * 1.7 || Math.abs((d ?? 0) - unit) > tolerance
        || Math.abs((e ?? 0) - unit) > tolerance) continue;
      const middle = window[2]!;
      const centreX = middle.start + middle.width / 2;
      const columnRuns: Array<{ dark: boolean; start: number; width: number }> = [];
      for (let columnY = Math.max(region.top, y - Math.round(unit * 5));
        columnY <= Math.min(region.bottom, y + Math.round(unit * 5)); columnY += 1) {
        const value = pbmDark(image, Math.round(centreX), columnY);
        const last = columnRuns[columnRuns.length - 1];
        if (last && last.dark === value) last.width += 1;
        else columnRuns.push({ dark: value, start: columnY, width: 1 });
      }
      for (let columnIndex = 0; columnIndex + 4 < columnRuns.length; columnIndex += 1) {
        const columnWindow = columnRuns.slice(columnIndex, columnIndex + 5);
        if (!columnWindow[0]?.dark || columnWindow[1]?.dark || !columnWindow[2]?.dark
          || columnWindow[3]?.dark || !columnWindow[4]?.dark) continue;
        const [va, vb, vc, vd, ve] = columnWindow.map((run) => run.width);
        const verticalUnit = ((va ?? 0) + (vb ?? 0) + (vc ?? 0) + (vd ?? 0) + (ve ?? 0)) / 7;
        const verticalTolerance = Math.max(1, verticalUnit * 0.7);
        if (Math.abs((va ?? 0) - verticalUnit) > verticalTolerance
          || Math.abs((vb ?? 0) - verticalUnit) > verticalTolerance
          || Math.abs((vc ?? 0) - 3 * verticalUnit) > verticalTolerance * 1.7
          || Math.abs((vd ?? 0) - verticalUnit) > verticalTolerance
          || Math.abs((ve ?? 0) - verticalUnit) > verticalTolerance) continue;
        const verticalMiddle = columnWindow[2]!;
        found.push({
          x: centreX,
          y: verticalMiddle.start + verticalMiddle.width / 2,
          left: window[0]!.start,
          right: window[4]!.start + window[4]!.width,
          top: columnWindow[0]!.start,
          bottom: columnWindow[4]!.start + columnWindow[4]!.width,
          unit: (unit + verticalUnit) / 2,
        });
        columnIndex = columnRuns.length;
        break;
      }
    }
  }
  return found;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function clusterFinders(finders: readonly FinderPattern[], radius: number): FinderPattern[] {
  const clusters: Array<{ members: FinderPattern[]; meanX: number; meanY: number }> = [];
  for (const finder of finders) {
    const near = clusters.find((cluster) => Math.abs(cluster.meanX - finder.x) <= radius
      && Math.abs(cluster.meanY - finder.y) <= radius);
    if (!near) {
      clusters.push({ members: [finder], meanX: finder.x, meanY: finder.y });
      continue;
    }
    near.members.push(finder);
    near.meanX = near.members.reduce((sum, member) => sum + member.x, 0) / near.members.length;
    near.meanY = near.members.reduce((sum, member) => sum + member.y, 0) / near.members.length;
  }
  return clusters
    .filter((cluster) => cluster.members.length >= 2)
    .map((cluster) => ({
      x: median(cluster.members.map((member) => member.x)),
      y: median(cluster.members.map((member) => member.y)),
      left: median(cluster.members.map((member) => member.left)),
      right: median(cluster.members.map((member) => member.right)),
      top: median(cluster.members.map((member) => member.top)),
      bottom: median(cluster.members.map((member) => member.bottom)),
      unit: median(cluster.members.map((member) => member.unit)),
    }));
}

function solve3(matrix: number[][], vector: readonly number[]): number[] | undefined {
  const size = 3;
  const augmented = matrix.map((row, index) => [...row, vector[index] ?? 0]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(augmented[row]?.[column] ?? 0) > Math.abs(augmented[pivot]?.[column] ?? 0)) pivot = row;
    }
    const swap = augmented[column]!;
    augmented[column] = augmented[pivot]!;
    augmented[pivot] = swap;
    const diagonal = augmented[column]?.[column] ?? 0;
    if (Math.abs(diagonal) < 1e-9) return undefined;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = (augmented[row]?.[column] ?? 0) / diagonal;
      for (let index = column; index <= size; index += 1) {
        augmented[row]![index] = (augmented[row]?.[index] ?? 0) - factor * (augmented[column]?.[index] ?? 0);
      }
    }
  }
  return [0, 1, 2].map((index) => (augmented[index]?.[3] ?? 0) / (augmented[index]?.[index] ?? 1));
}

interface AffineGrid {
  x: (u: number, v: number) => number;
  y: (u: number, v: number) => number;
  ux: { x: number; y: number };
  uy: { x: number; y: number };
  residual: number;
}

function fitAffine(pairs: ReadonlyArray<readonly [number, number, number, number]>): AffineGrid | undefined {
  const normal = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const rhsX = [0, 0, 0];
  const rhsY = [0, 0, 0];
  for (const [u, v, x, y] of pairs) {
    const basis = [u, v, 1];
    for (let row = 0; row < 3; row += 1) {
      for (let column = 0; column < 3; column += 1) {
        normal[row]![column] = (normal[row]?.[column] ?? 0) + (basis[row] ?? 0) * (basis[column] ?? 0);
      }
      rhsX[row] = (rhsX[row] ?? 0) + (basis[row] ?? 0) * x;
      rhsY[row] = (rhsY[row] ?? 0) + (basis[row] ?? 0) * y;
    }
  }
  const xParams = solve3(normal, rhsX);
  const yParams = solve3(normal, rhsY);
  if (!xParams || !yParams) return undefined;
  const x = (u: number, v: number) => (xParams[0] ?? 0) * u + (xParams[1] ?? 0) * v + (xParams[2] ?? 0);
  const y = (u: number, v: number) => (yParams[0] ?? 0) * u + (yParams[1] ?? 0) * v + (yParams[2] ?? 0);
  return {
    x,
    y,
    ux: { x: xParams[0] ?? 0, y: yParams[0] ?? 0 },
    uy: { x: xParams[1] ?? 0, y: yParams[1] ?? 0 },
    residual: pairs.reduce((sum, [u, v, expectedX, expectedY]) => sum
      + Math.abs(x(u, v) - expectedX) + Math.abs(y(u, v) - expectedY), 0),
  };
}

/**
 * Sample one module per grid cell, by majority of its centre and four points a
 * fifth of a module away.
 *
 * A single pixel per module assumes the fitted grid is exact; with a 2.7-dot module
 * at 203 dpi a half-dot fit error would silently flip modules at the far edge of the
 * symbol. The majority keeps the sample inside the module while tolerating that.
 */
function sampleQrMatrix(image: PbmImageLike, grid: AffineGrid, size: number): boolean[][] {
  const offsets: ReadonlyArray<readonly [number, number]> = [
    [0, 0], [-0.22, 0], [0.22, 0], [0, -0.22], [0, 0.22],
  ];
  const matrix: boolean[][] = [];
  for (let row = 0; row < size; row += 1) {
    const line: boolean[] = [];
    for (let column = 0; column < size; column += 1) {
      let dark = 0;
      for (const [du, dv] of offsets) {
        if (pbmDark(
          image,
          Math.round(grid.x(column + 0.5 + du, row + 0.5 + dv)),
          Math.round(grid.y(column + 0.5 + du, row + 0.5 + dv)),
        )) dark += 1;
      }
      line.push(dark >= 3);
    }
    matrix.push(line);
  }
  return matrix;
}

function rotateMatrix(matrix: readonly boolean[][], turns: number): boolean[][] {
  let current = matrix.map((row) => [...row]);
  for (let turn = 0; turn < turns; turn += 1) {
    const size = current.length;
    current = Array.from({ length: size }, (_unused, row) => Array.from(
      { length: size },
      (_alsoUnused, column) => current[size - 1 - column]?.[row] === true,
    ));
  }
  return current;
}

function mirrorMatrix(matrix: readonly boolean[][]): boolean[][] {
  return matrix.map((row) => [...row].reverse());
}

/** The eight ways a square module grid can be turned or mirrored by the print transform. */
function symmetries(matrix: readonly boolean[][]): Array<{ name: string; matrix: boolean[][] }> {
  const names = ['identity', 'rot90', 'rot180', 'rot270', 'flipH', 'flipH+rot90', 'flipH+rot180', 'flipH+rot270'];
  const transforms: Array<{ name: string; matrix: boolean[][] }> = [];
  for (let turn = 0; turn < 4; turn += 1) {
    transforms.push({ name: names[turn] ?? 'identity', matrix: rotateMatrix(matrix, turn) });
  }
  const mirrored = mirrorMatrix(matrix);
  for (let turn = 0; turn < 4; turn += 1) {
    transforms.push({ name: names[4 + turn] ?? 'flipH', matrix: rotateMatrix(mirrored, turn) });
  }
  return transforms;
}

interface QrDecode {
  ok: boolean;
  text?: string;
  size?: number;
  version?: number;
  level?: 'L' | 'M' | 'Q' | 'H';
  mask?: number;
  syndromesOk?: boolean;
  pitchDots?: number;
  symmetry?: string;
  residual?: number;
  reason?: string;
}

function tryDecodeQrMatrix(matrix: readonly boolean[][]): QrDecode {
  const size = matrix.length;
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 3) {
    return { ok: false, reason: 'the sampled grid is ' + String(size) + ' modules, not a version 1-3 QR' };
  }
  const format = qrReadFormat(matrix);
  if (!format) return { ok: false, reason: 'the QR format information does not match any level/mask pair' };
  const table = QR_BLOCKS[version];
  if (!table) return { ok: false, reason: 'QR version ' + String(version) + ' is outside this reader' };
  const [dataCodewords, ecCodewords] = table[format.level];
  const codewords = qrReadCodewords(matrix, version, format.mask);
  const total = dataCodewords + ecCodewords;
  if (codewords.length < total) return { ok: false, reason: 'the QR holds fewer codewords than its version declares' };
  const received = codewords.slice(0, total);
  const dataBits = received.slice(0, dataCodewords).map((word) => word.toString(2).padStart(8, '0')).join('');
  let text: string;
  try {
    text = qrSegments(dataBits);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  return {
    ok: true,
    text,
    size,
    version,
    level: format.level,
    mask: format.mask,
    syndromesOk: qrSyndromesZero(received, ecCodewords),
  };
}

function decodeQr(image: PbmImageLike, region: Box, radius: number): QrDecode {
  const finders = clusterFinders(findFinderPatterns(image, region), radius);
  if (finders.length < 3) {
    return { ok: false, reason: 'found ' + String(finders.length) + ' finder patterns, not three' };
  }
  let triple: [FinderPattern, FinderPattern, FinderPattern] | undefined;
  let bestLeg = 0;
  for (let a = 0; a < finders.length; a += 1) {
    for (let b = a + 1; b < finders.length; b += 1) {
      for (let c = b + 1; c < finders.length; c += 1) {
        const first = finders[a]!;
        const second = finders[b]!;
        const third = finders[c]!;
        const legs = [
          Math.hypot(first.x - second.x, first.y - second.y),
          Math.hypot(second.x - third.x, second.y - third.y),
          Math.hypot(first.x - third.x, first.y - third.y),
        ].sort((left, right) => left - right);
        if ((legs[0] ?? 0) > bestLeg) {
          bestLeg = legs[0] ?? 0;
          triple = [first, second, third];
        }
      }
    }
  }
  if (!triple) return { ok: false, reason: 'the three finder patterns are not a symbol' };
  // The corner of the right angle is the symbol's top-left finder; the other two are
  // the top-right and bottom-left finders in one of the two orders.
  let corner = triple[0];
  let first = triple[1];
  let second = triple[2];
  let bestOrthogonality = Number.POSITIVE_INFINITY;
  for (let index = 0; index < 3; index += 1) {
    const centre = triple[index]!;
    const otherFirst = triple[(index + 1) % 3]!;
    const otherSecond = triple[(index + 2) % 3]!;
    const v1 = { x: otherFirst.x - centre.x, y: otherFirst.y - centre.y };
    const v2 = { x: otherSecond.x - centre.x, y: otherSecond.y - centre.y };
    const orthogonality = Math.abs(v1.x * v2.x + v1.y * v2.y)
      / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
    if (orthogonality < bestOrthogonality) {
      bestOrthogonality = orthogonality;
      corner = centre;
      first = otherFirst;
      second = otherSecond;
    }
  }
  const legFirst = Math.hypot(first.x - corner.x, first.y - corner.y);
  const legSecond = Math.hypot(second.x - corner.x, second.y - corner.y);
  if (!(legFirst > 0) || !(legSecond > 0)) return { ok: false, reason: 'the finder patterns overlap' };
  const legMean = (legFirst + legSecond) / 2;
  const bboxPitch = triple.reduce(
    (sum, finder) => sum + ((finder.right - finder.left) + (finder.bottom - finder.top)) / 14,
    0,
  ) / 3;
  const estimated = Math.round(legMean / bboxPitch) + 7;
  const ux = { x: (first.x - corner.x) / legFirst, y: (first.y - corner.y) / legFirst };
  const vx = { x: (second.x - corner.x) / legSecond, y: (second.y - corner.y) / legSecond };
  let lastReason = 'the QR module grid could not be sampled';
  for (const size of [estimated - 1, estimated, estimated + 1]) {
    if (size < 21 || size > 33) continue;
    // The three finder centres are the symbol's own alignment reference: a grid
    // anchored on them is exact at every finder, while a least-squares fit over the
    // finder *bounding boxes* (which the dot threshold trims by up to a dot) is not.
    // At 203 dpi a module is under three dots, so that error is a whole module.
    const uPitch = legFirst / (size - 7);
    const vPitch = legSecond / (size - 7);
    const anchored: AffineGrid = {
      x: (u, v) => corner.x + (u - 3.5) * uPitch * ux.x + (v - 3.5) * vPitch * vx.x,
      y: (u, v) => corner.y + (u - 3.5) * uPitch * ux.y + (v - 3.5) * vPitch * vx.y,
      ux: { x: uPitch * ux.x, y: uPitch * ux.y },
      uy: { x: vPitch * vx.x, y: vPitch * vx.y },
      residual: 0,
    };
    // Fallback: fit every finder corner, for a print whose finders are not where a
    // similarity says they should be (a skewed or stretched page).
    const pairs: Array<readonly [number, number, number, number]> = [];
    const addFinder = (finder: FinderPattern, centreU: number, centreV: number) => {
      for (const du of [-3.5, 3.5]) {
        for (const dv of [-3.5, 3.5]) {
          const predictedX = finder.x + du * uPitch * ux.x + dv * vPitch * vx.x;
          const predictedY = finder.y + du * uPitch * ux.y + dv * vPitch * vx.y;
          // `left`/`right` are dark *pixel indices*, not module boundaries: the
          // threshold puts the geometric edge half a dot outside the first/last dark
          // pixel.
          pairs.push([
            centreU + du,
            centreV + dv,
            predictedX < finder.x ? finder.left - 0.5 : finder.right + 0.5,
            predictedY < finder.y ? finder.top - 0.5 : finder.bottom + 0.5,
          ]);
        }
      }
    };
    addFinder(corner, 3.5, 3.5);
    addFinder(first, size - 3.5, 3.5);
    addFinder(second, 3.5, size - 3.5);
    const fitted = fitAffine(pairs);
    for (const grid of [anchored, fitted]) {
      if (!grid) continue;
      const base = sampleQrMatrix(image, grid, size);
      for (const symmetry of symmetries(base)) {
        const decoded = tryDecodeQrMatrix(symmetry.matrix);
        if (decoded.ok && decoded.syndromesOk) {
          return {
            ...decoded,
            symmetry: symmetry.name,
            residual: grid.residual,
            pitchDots: (Math.hypot(grid.ux.x, grid.ux.y) + Math.hypot(grid.uy.x, grid.uy.y)) / 2,
          };
        }
        lastReason = decoded.reason ?? lastReason;
      }
    }
  }
  return { ok: false, reason: lastReason };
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
