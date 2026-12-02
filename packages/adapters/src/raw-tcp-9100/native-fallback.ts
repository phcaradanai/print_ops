/**
 * Native raster fallback for raw TCP 9100 printers.
 *
 * Port 9100 has no page description language: whatever bytes reach the socket
 * are interpreted as native printer commands. A raw `text/html`, `text/plain`
 * or PDF payload therefore prints as literal markup or garbage. This module
 * turns such a document into a **printer-native bitmap stream** instead:
 *
 *   1. HTML / text / PDF  ->  PDF            (Chromium `--print-to-pdf`, skipped
 *                                            when the source already is a PDF)
 *   2. PDF                ->  page check     (`pdfinfo`; one page only)
 *   3. PDF                ->  PBM (P4)       (`pdftoppm -r <dpi> -mono`)
 *   4. PBM                ->  ZPL `^GFA`     or ESC/POS `GS v 0` raster
 *
 * Both binaries ship in the app image (`infra/docker/Dockerfile.app` installs
 * `chromium` and `poppler-utils`, which includes `pdfinfo`). When one of them
 * is missing the renderer returns `NATIVE_RENDER_UNAVAILABLE` - a typed
 * failure, never a silent raw write.
 *
 * Design rules
 * ------------
 * - **Never write non-native bytes.** A fallback failure returns before the
 *   job socket is touched; only the encoded native stream is delivered.
 * - **JavaScript cannot run.** The CLI switch for disabling JavaScript is not
 *   reliable across Chromium builds (a script still prints its written text),
 *   so the document carries a restrictive Content-Security-Policy meta instead:
 *   `script-src 'none'; object-src 'none'; base-uri 'none'`. It is injected
 *   into the document's `<head>` (or a created head / the document start) so it
 *   is parsed before any script element.
 * - **No network from the renderer.** Chromium runs with background networking,
 *   component updates, first-run/default-browser checks disabled and every HTTP
 *   request proxied to `127.0.0.1:9` (the discard port). A template's remote
 *   `img`/CSS reference therefore cannot SSRF from the print station; `data:`
 *   images still render because they are not proxied.
 * - **No native payload is rasterized.** A payload that starts with native
 *   printer commands (`^XA`, `~HI`, ESC/POS `ESC @`, TSPL `SIZE `/`CLS`, DPL
 *   `STX`, ...) fails with `native-payload-mislabelled` instead of being
 *   printed as a picture of its own commands.
 * - **Pure encoders.** `parsePbm`, `encodeZplRaster` and `encodeEscPosRaster`
 *   are synchronous, dependency-free and unit-tested against synthetic PBM, so
 *   the wire format is proven without Chromium or a printer.
 * - **Injected process runner.** `createNativeFallbackRenderer({ run })` lets
 *   tests stand in for `chromium` / `pdfinfo` / `pdftoppm`; the production
 *   default reuses the structured `execFile` capture from
 *   `../cups/cups-command.js` (same ENOENT / timeout / non-zero-exit
 *   classification as the CUPS path).
 * - **Copies once, and bounded.** Copies are encoded inside the stream
 *   (`^PQ<n>` in ZPL, the raster block repeated in ESC/POS); the adapter writes
 *   the buffer once and rejects anything outside 1..`MAX_NATIVE_COPIES` before
 *   rendering, so a stray copy count cannot allocate a gigabyte of raster.
 * - **Single page only.** `pdfinfo` proves the document has one page before
 *   `pdftoppm -singlefile` rasterizes it. A multi-page document fails with
 *   `multi-page-unsupported` rather than silently printing page 1 and reporting
 *   SUCCESS; port 9100 has no paged job protocol.
 *
 * TSPL decision (deliberate)
 * --------------------------
 * TSPL is **not** implemented here. The expected form would be
 *
 *     SIZE <w> mm,<h> mm
 *     GAP <gap> mm,0 mm
 *     CLS
 *     BITMAP 0,0,<bytesPerRow>,<height>,0,<hex>
 *     PRINT <copies>,1
 *
 * but the `BITMAP` argument order/units (row width in **bytes** vs dots), the
 * `mode` flag semantics and the practical limit on a single line carrying
 * hundreds of kilobytes of hex differ between TSPL/2 revisions and TSPL
 * clones. A wrong guess prints a corrupted label on real stock, and nothing in
 * this repo can verify the bytes against a device. The adapter therefore fails
 * TSPL jobs with `NATIVE_LANGUAGE_UNSUPPORTED` and an actionable message
 * (native TSPL template, CUPS, or Windows spooler) instead of risking a bad
 * print. Adding the encoder later only needs this module plus a hardware test.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  getOrientedPaperGeometry,
  PRINT_FONT_FAMILY,
  PRINT_LINE_HEIGHT,
  withPrintFontFace,
} from '@printerops/shared';
import { captureCupsCommand } from '../cups/cups-command.js';
import type { RawPrinterLanguage } from './raw-printer-status.js';

/** Millimetres per inch, for dots-per-millimetre conversion. */
const MM_PER_INCH = 25.4;

/** Print resolutions a thermal 9100 device actually exposes (203/300 dpi typical). */
export const MIN_NATIVE_DPI = 72;
export const MAX_NATIVE_DPI = 600;

/**
 * Sanity ceiling for one rasterized page (~2 MB of packed dots, ~4 MB of ZPL
 * hex). Beyond this a "raw 9100 label printer" is the wrong transport anyway.
 */
const MAX_RASTER_DOTS = 16_000_000;

/**
 * `GS v 0` carries the band height in two bytes and Epson documents a maximum
 * of 1662 dots per raster command, so a taller image is split into bands.
 */
const ESC_POS_MAX_RASTER_ROWS = 1_662;

/**
 * Highest copy count a bitmap job may carry.
 *
 * ESC/POS has no copy command, so a copy is a repeated raster band: an
 * unbounded count is an unbounded buffer (`100000` copies of one label is
 * roughly a gigabyte). ZPL would accept `^PQ1000000` but no operator means it.
 * The intake API already caps copies at 100, so this only rejects a bogus job
 * that bypassed intake.
 */
export const MAX_NATIVE_COPIES = 100;

/**
 * Restrictive policy injected into every rendered document.
 *
 * The Chromium CLI switch for disabling JavaScript is not dependable (a script
 * still runs and its written text prints), so the document itself forbids
 * scripts, plugins and a `<base>` override. The meta must be parsed before any
 * script, hence `withScriptBlockedMeta` places it in `<head>` (or a created
 * head, or the document start for a fragment).
 */
export const SCRIPT_BLOCKED_CSP =
  '<meta http-equiv="Content-Security-Policy" content="script-src \'none\'; object-src \'none\'; base-uri \'none\'">';

/**
 * Leading markup: a doctype, comment, or any start/end tag, matched against the
 * trimmed, lower-cased start of a payload. `<div class=...>` and `<!-- x -->`
 * count as HTML; `Ward 7 <b>bed</b>` does not, because it does not *start*
 * with a tag.
 */
const HTML_LEADING_MARKUP = /^<(!doctype|html|head|body|!--|\/?[a-z][\w:-]*[\s>\/])/i;

/** Default budget for one external renderer command. */
export const NATIVE_RENDER_TIMEOUT_MS = 45_000;

/** Typed failure codes the adapter reports for the non-native path. */
export type NativeFallbackErrorCode =
  | 'NATIVE_PROFILE_MISSING'
  | 'NATIVE_RENDER_UNAVAILABLE'
  | 'NATIVE_LANGUAGE_UNKNOWN'
  | 'NATIVE_LANGUAGE_UNSUPPORTED'
  | 'NATIVE_RENDER_FAILED';

/** Languages the raster encoders can emit. TSPL is deliberately absent. */
export type NativeRasterLanguage = 'zpl' | 'escpos';

/** A 1-bit raster: `1` bits are black dots, rows are byte-aligned, top to bottom. */
export interface PbmImage {
  widthDots: number;
  heightDots: number;
  bytesPerRow: number;
  /** Packed rows exactly as PBM P4 stores them (`bytesPerRow * heightDots` bytes). */
  data: Buffer;
}

/** Result of resolving `metadata.paperProfile` into a raster page. */
export type NativeGeometryResolution =
  | { ok: true; page: NativePageGeometry }
  | { ok: false; errorCode: 'NATIVE_PROFILE_MISSING'; message: string };

/** Page geometry used to render and encode one native raster label. */
export interface NativePageGeometry {
  /** Oriented media size, i.e. after `orientation` was applied. */
  widthMm: number;
  heightMm: number;
  /** Oriented printable area (media minus margins). */
  printableWidthMm: number;
  printableHeightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  orientation: 'portrait' | 'landscape';
  /** True when the stored profile dimensions were swapped to reach `orientation`. */
  rotated: boolean;
  /** Device resolution the bitmap is rendered at. */
  dpi: number;
  /** Die-cut gap between labels, when the profile records it. */
  gapMm: number;
  /** Raster width at `dpi` (full media width). */
  widthDots: number;
  /** Raster height at `dpi` (full media height). */
  heightDots: number;
}

/** What the source document actually is, after MIME + content sniffing. */
export type NativeRasterSourceKind = 'html' | 'text' | 'pdf';

/** One external renderer invocation, captured instead of thrown. */
export interface NativeCommandOutcome {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Set when the executable could not be started at all (ENOENT/EACCES/...). */
  spawnError?: { code: string; message: string };
}

/** Injectable process runner; tests replace it so no binary is needed. */
export type NativeCommandRunner = (
  file: string,
  args: string[],
  timeoutMs?: number,
) => Promise<NativeCommandOutcome>;

/**
 * Production runner. Reuses the CUPS client's structured capture: it reports
 * ENOENT, a timeout and a non-zero exit as data, so the renderer can tell a
 * broken image (`NATIVE_RENDER_UNAVAILABLE`) from a bad document.
 */
export const runNativeCommand: NativeCommandRunner = (file, args, timeoutMs) =>
  captureCupsCommand(file, args, undefined, timeoutMs ?? NATIVE_RENDER_TIMEOUT_MS);

export interface NativeRasterInput {
  /** MIME type the job was accepted with; only a hint, content is sniffed. */
  sourceMime: string;
  /** Raw document bytes (HTML text, plain text or a PDF). */
  bytes: Buffer;
  page: NativePageGeometry;
}

export type NativeRasterResult =
  | { ok: true; image: PbmImage; sourceKind: NativeRasterSourceKind; renderer: 'chromium+pdftoppm' | 'pdftoppm' }
  | {
      ok: false;
      errorCode: NativeFallbackErrorCode;
      /** Short machine-readable token, e.g. `chromium-missing`. */
      reason: string;
      message: string;
      detail?: Record<string, unknown>;
    };

/** The failure arm of `NativeRasterResult`. */
export type NativeRasterFailure = Extract<NativeRasterResult, { ok: false }>;

/** Renders a non-native document to a printer-ready 1-bit raster. */
export interface NativeFallbackRenderer {
  render(input: NativeRasterInput): Promise<NativeRasterResult>;
}

export interface NativeFallbackRendererOptions {
  /** Process runner; defaults to `runNativeCommand`. */
  run?: NativeCommandRunner;
  /** Budget for one renderer command. */
  timeoutMs?: number;
  /** Temp-directory factory, injected so tests can pin the location. */
  createWorkDir?: () => Promise<string>;
  /** Temp-directory cleanup, injected alongside `createWorkDir`. */
  removeWorkDir?: (dir: string) => Promise<void>;
}

/**
 * Build a renderer backed by `chromium` + `pdftoppm`.
 *
 * The two processes are the only external dependencies; every failure is
 * returned as a typed result and the temporary directory is always removed.
 */
export function createNativeFallbackRenderer(
  options: NativeFallbackRendererOptions = {},
): NativeFallbackRenderer {
  const run = options.run ?? runNativeCommand;
  const timeoutMs = options.timeoutMs ?? NATIVE_RENDER_TIMEOUT_MS;
  const createWorkDir = options.createWorkDir ?? (() => mkdtemp(join(tmpdir(), 'printops-native-')));
  const removeWorkDir = options.removeWorkDir ?? ((dir) => rm(dir, { recursive: true, force: true }));

  return {
    async render(input: NativeRasterInput): Promise<NativeRasterResult> {
      // A payload carrying native commands must be labelled with its native
      // MIME type and sent unchanged; rasterizing it would print a picture of
      // its own command text.
      if (looksLikeNativePrinterPayload(input.bytes)) {
        return {
          ok: false,
          errorCode: 'NATIVE_RENDER_FAILED',
          reason: 'native-payload-mislabelled',
          message:
            'This payload starts with raw printer commands (ZPL, TSPL or ESC/POS), not a document, so it ' +
            'cannot be rasterized. Label the job with its native MIME type (application/zpl, application/tspl, ' +
            'application/escpos, ...) so it is sent to the printer unchanged.',
        };
      }
      const sourceKind = classifyNativeFallbackSource(input.sourceMime, input.bytes);
      if (!sourceKind) {
        return {
          ok: false,
          errorCode: 'NATIVE_RENDER_FAILED',
          reason: 'unsupported-source',
          message:
            `A ${input.sourceMime || 'untyped'} payload is neither HTML, text nor a PDF, so it cannot be ` +
            'rasterized for a raw 9100 printer.',
        };
      }
      const dots = input.page.widthDots * input.page.heightDots;
      if (dots > MAX_RASTER_DOTS) {
        return {
          ok: false,
          errorCode: 'NATIVE_RENDER_FAILED',
          reason: 'page-too-large',
          message:
            `The paper profile renders to ${input.page.widthDots}x${input.page.heightDots} dots at ` +
            `${input.page.dpi} dpi, more than this transport can rasterize.`,
          detail: { widthDots: input.page.widthDots, heightDots: input.page.heightDots, dpi: input.page.dpi },
        };
      }

      let workDir: string | undefined;
      try {
        workDir = await createWorkDir();
        const pdfPath = join(workDir, 'page.pdf');
        let renderer: 'chromium+pdftoppm' | 'pdftoppm' = 'pdftoppm';
        let chromiumOutcome: NativeCommandOutcome | undefined;

        if (sourceKind !== 'pdf') {
          renderer = 'chromium+pdftoppm';
          const htmlPath = join(workDir, 'page.html');
          const html = sourceKind === 'html'
            ? htmlDocumentForContent(input.bytes.toString('utf8'), input.page)
            : htmlDocumentForText(input.bytes.toString('utf8'), input.page);
          await writeFile(htmlPath, html, 'utf8');
          chromiumOutcome = await run('chromium', [
            '--headless',
            '--no-sandbox',
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--no-pdf-header-footer',
            `--user-data-dir=${join(workDir, 'chromium')}`,
            // No script switch here: JavaScript is blocked by the document's
            // Content-Security-Policy meta (see withScriptBlockedMeta), because
            // the CLI switch is not honoured consistently across builds.
            '--disable-background-networking',
            '--disable-component-update',
            '--no-first-run',
            '--no-default-browser-check',
            // Dead proxy: remote img/CSS/fetch cannot reach the network (SSRF)
            // from the print station. data: URLs are not proxied and still work.
            '--proxy-server=127.0.0.1:9',
            `--print-to-pdf=${pdfPath}`,
            pathToFileURL(htmlPath).href,
          ], timeoutMs);
          const failure = rendererFailure(chromiumOutcome, 'chromium');
          if (failure) return failure;
        } else {
          await writeFile(pdfPath, input.bytes);
        }

        const pdf = await readFile(pdfPath).catch(() => undefined);
        if (!pdf || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
          const stderrHint = lastUsefulStderrLine(chromiumOutcome);
          return {
            ok: false,
            errorCode: 'NATIVE_RENDER_FAILED',
            reason: 'pdf-missing',
            message:
              sourceKind === 'pdf'
                ? 'The application/pdf payload is not a PDF document (no %PDF- header).'
                : 'Chromium did not produce a PDF for this document. The HTML may be malformed or too large.' +
                  (stderrHint ? ` Chromium reported: ${stderrHint}` : ''),
            ...(stderrHint ? { detail: { command: 'chromium', stderr: stderrHint } } : {}),
          };
        }

        // A label printer has no paged job protocol: refuse a multi-page
        // document instead of silently printing (and reporting SUCCESS for) the
        // first page only.
        const info = await run('pdfinfo', [pdfPath], timeoutMs);
        const pageCount = parsePdfPageCount(info);
        if (pageCount === undefined) {
          const failure = rendererFailure(info, 'pdfinfo');
          if (failure) return failure;
          return {
            ok: false,
            errorCode: 'NATIVE_RENDER_FAILED',
            reason: 'pdfinfo-unreadable',
            message: 'pdfinfo could not report the page count of the rendered PDF.',
          };
        }
        if (pageCount > 1) {
          return {
            ok: false,
            errorCode: 'NATIVE_RENDER_FAILED',
            reason: 'multi-page-unsupported',
            message:
              `The document renders to ${pageCount} pages, but raw 9100 label printing is single-page. ` +
              'Print it through CUPS or the Windows spooler, or split it into one job per label.',
            detail: { pages: pageCount },
          };
        }

        const prefix = join(workDir, 'page');
        const raster = await run('pdftoppm', [
          '-r', String(input.page.dpi),
          '-mono',
          '-singlefile',
          pdfPath,
          prefix,
        ], timeoutMs);
        const rasterFailure = rendererFailure(raster, 'pdftoppm');
        if (rasterFailure) return rasterFailure;

        const pbmBytes = await readFile(`${prefix}.pbm`).catch(() => undefined);
        if (!pbmBytes) {
          return {
            ok: false,
            errorCode: 'NATIVE_RENDER_FAILED',
            reason: 'pbm-missing',
            message: 'pdftoppm reported success but wrote no PBM raster for this page.',
          };
        }
        let image: PbmImage;
        try {
          image = parsePbm(pbmBytes);
        } catch (error) {
          return {
            ok: false,
            errorCode: 'NATIVE_RENDER_FAILED',
            reason: 'pbm-invalid',
            message: `pdftoppm produced an unreadable PBM raster: ${safeMessage(error)}`,
          };
        }
        return { ok: true, image, sourceKind, renderer };
      } catch (error) {
        return {
          ok: false,
          errorCode: 'NATIVE_RENDER_FAILED',
          reason: 'render-exception',
          message: `Rendering the ${input.sourceMime || 'untyped'} job to a printer bitmap failed: ${safeMessage(error)}`,
        };
      } finally {
        if (workDir) await removeWorkDir(workDir).catch(() => undefined);
      }
    },
  };
}

/**
 * Classify a document by MIME type and content.
 *
 * The MIME type alone is not trustworthy: `PDF_LIKE_PREVIEW` templates are
 * accepted as `application/pdf` while the renderer emits HTML/text, and a
 * `text/html` job may carry a bare fragment. A PDF signature wins, then HTML
 * (declared or sniffed), then anything that decodes as printable text; the
 * remainder returns `undefined` so the caller reports a typed failure rather
 * than printing escaped binary.
 */
export function classifyNativeFallbackSource(
  mimeType: string | undefined,
  bytes: Buffer,
): NativeRasterSourceKind | undefined {
  const head = asciiHead(bytes, 1024).trimStart().toLowerCase();
  if (head.startsWith('%pdf-')) return 'pdf';

  const mime = normalizeMime(mimeType);
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
  // Structured data is displayed as text, not interpreted as a document: an
  // XML/JSON payload keeps its literal markup instead of losing it as tags.
  if (isStructuredTextMime(mime)) return 'text';
  // A leading tag, comment, or closing tag is markup even without a doctype:
  // PDF_LIKE_PREVIEW / JSON_LAYOUT templates and bare HTML fragments start with
  // `<div>`, `<style>`, `<table>` or `<!-- ... -->`, not `<html>`.
  if (HTML_LEADING_MARKUP.test(head)) return 'html';
  if (isTextMime(mime)) return 'text';
  return looksLikePrintableText(bytes) ? 'text' : undefined;
}

/**
 * Resolve the paper profile snapshot into a raster page.
 *
 * `metadata.paperProfile` is written at intake and carries the media size, the
 * margins, the orientation and the device DPI; `getOrientedPaperGeometry`
 * applies the orientation exactly as the template renderer does, so the raster
 * covers the same physical area the HTML was laid out for. A job without that
 * snapshot is rejected: guessing 4x6" at 203 dpi would print a wrong-sized
 * label, which is worse than a clear failure.
 */
export function resolveNativePageGeometry(
  metadata: Record<string, unknown> | undefined,
): NativeGeometryResolution {
  const profile = asRecord(metadata?.['paperProfile']);
  const widthMm = positiveNumber(profileValue(profile, 'widthMm') ?? metadata?.['widthMm']);
  const heightMm = positiveNumber(profileValue(profile, 'heightMm') ?? metadata?.['heightMm']);
  if (widthMm === undefined || heightMm === undefined) {
    return missingProfile(
      'The job has no paper profile snapshot (metadata.paperProfile.widthMm / heightMm), so a ' +
      'text or HTML payload cannot be sized for this printer.',
    );
  }
  const rawDpi = positiveNumber(profileValue(profile, 'dpi') ?? metadata?.['dpi']);
  if (rawDpi === undefined) {
    return missingProfile(
      'The job paper profile snapshot has no dpi, so the bitmap cannot be scaled to the printer head.',
    );
  }
  const dpi = Math.round(rawDpi);
  if (dpi < MIN_NATIVE_DPI || dpi > MAX_NATIVE_DPI) {
    return missingProfile(
      `The paper profile dpi (${rawDpi}) is outside the raster range ${MIN_NATIVE_DPI}-${MAX_NATIVE_DPI} dpi ` +
      'a raw 9100 device prints at.',
    );
  }

  const marginTopMm = nonNegative(profileValue(profile, 'marginTopMm') ?? metadata?.['marginTopMm']);
  const marginRightMm = nonNegative(profileValue(profile, 'marginRightMm') ?? metadata?.['marginRightMm']);
  const marginBottomMm = nonNegative(profileValue(profile, 'marginBottomMm') ?? metadata?.['marginBottomMm']);
  const marginLeftMm = nonNegative(profileValue(profile, 'marginLeftMm') ?? metadata?.['marginLeftMm']);
  const declaredOrientation = stringValue(profileValue(profile, 'orientation') ?? metadata?.['orientation'])
    ?.trim()
    .toLowerCase();
  const orientation: 'portrait' | 'landscape' =
    declaredOrientation === 'portrait' || declaredOrientation === 'landscape'
      ? declaredOrientation
      : widthMm > heightMm ? 'landscape' : 'portrait';

  const geometry = getOrientedPaperGeometry({
    widthMm,
    heightMm,
    marginTopMm,
    marginRightMm,
    marginBottomMm,
    marginLeftMm,
    orientation,
  });
  if (geometry.printableWidthMm <= 0 || geometry.printableHeightMm <= 0) {
    return missingProfile(
      `The paper profile margins leave no printable area (${geometry.printableWidthMm}x` +
      `${geometry.printableHeightMm} mm).`,
    );
  }

  return {
    ok: true,
    page: {
      widthMm: geometry.widthMm,
      heightMm: geometry.heightMm,
      printableWidthMm: geometry.printableWidthMm,
      printableHeightMm: geometry.printableHeightMm,
      marginTopMm: geometry.marginTopMm,
      marginRightMm: geometry.marginRightMm,
      marginBottomMm: geometry.marginBottomMm,
      marginLeftMm: geometry.marginLeftMm,
      orientation,
      rotated: geometry.rotated,
      dpi,
      gapMm: nonNegative(profileValue(profile, 'gapMm') ?? metadata?.['gapMm']),
      widthDots: mmToDots(geometry.widthMm, dpi),
      heightDots: mmToDots(geometry.heightMm, dpi),
    },
  };
}

/** Convert a millimetre length to whole printer dots at `dpi`. */
export function mmToDots(mm: number, dpi: number): number {
  if (!Number.isFinite(mm) || !Number.isFinite(dpi) || mm <= 0 || dpi <= 0) return 1;
  return Math.max(1, Math.round((mm / MM_PER_INCH) * dpi));
}

/**
 * Copies actually encoded in a native stream; the adapter never re-sends it.
 *
 * The encoders are also callable directly, so they clamp defensively; the
 * adapter validates with `validateNativeCopies` first and fails the job instead
 * of silently changing its copy count.
 */
export function normalizeNativeCopies(copies: number): number {
  if (!Number.isFinite(copies)) return 1;
  const whole = Math.trunc(copies);
  if (whole < 1) return 1;
  return Math.min(whole, MAX_NATIVE_COPIES);
}

/**
 * Validate a copy count for a bitmap job.
 *
 * Returns a typed failure for anything outside `1..MAX_NATIVE_COPIES`; the
 * adapter calls this before rendering, so an absurd count never allocates a
 * raster buffer (ESC/POS repeats the band per copy).
 */
export function validateNativeCopies(copies: number): NativeRasterFailure | { ok: true; copies: number } {
  const whole = Number.isFinite(copies) ? Math.trunc(copies) : Number.NaN;
  if (Number.isInteger(whole) && whole >= 1 && whole <= MAX_NATIVE_COPIES) {
    return { ok: true, copies: whole };
  }
  return {
    ok: false,
    errorCode: 'NATIVE_RENDER_FAILED',
    reason: 'copies-too-large',
    message:
      `A bitmap job needs an integer copy count between 1 and ${MAX_NATIVE_COPIES}; this job asked for ` +
      `${Number.isFinite(copies) ? copies : 'an invalid number'}.`,
    detail: { copies: Number.isFinite(copies) ? copies : null, maxCopies: MAX_NATIVE_COPIES },
  };
}

/**
 * Parse a binary PBM (`P4`) raster.
 *
 * `pdftoppm -mono` writes `P4\n<width> <height>\n<binary>`; the header may also
 * carry `#` comments and arbitrary whitespace (hand-written test fixtures use
 * both), so the parser skips whitespace/comments between tokens and keeps only
 * the `bytesPerRow * height` payload bytes. Throws on anything it cannot read
 * with certainty - the caller turns that into `NATIVE_RENDER_FAILED`.
 */
export function parsePbm(bytes: Buffer): PbmImage {
  let index = 0;

  const skipWhitespaceAndComments = (): void => {
    for (;;) {
      while (index < bytes.byteLength && isPbmWhitespace(bytes[index])) index += 1;
      if (bytes[index] !== 0x23) return; // '#'
      while (index < bytes.byteLength && bytes[index] !== 0x0a && bytes[index] !== 0x0d) index += 1;
    }
  };

  const readNumber = (label: string): number => {
    skipWhitespaceAndComments();
    const start = index;
    while (index < bytes.byteLength) {
      const byte = bytes[index];
      if (byte === undefined || byte < 0x30 || byte > 0x39) break;
      index += 1;
    }
    if (start === index) throw new Error(`PBM header has no ${label} value`);
    const value = Number(bytes.subarray(start, index).toString('latin1'));
    if (!Number.isInteger(value) || value <= 0) throw new Error(`PBM ${label} must be a positive integer`);
    return value;
  };

  skipWhitespaceAndComments();
  if (bytes.subarray(index, index + 2).toString('latin1') !== 'P4') {
    throw new Error('PBM stream does not start with the P4 magic number');
  }
  index += 2;
  // The magic number must be followed by whitespace; without it a corrupt
  // header would be read as a (wrong) width instead of being rejected.
  const afterMagic = bytes[index];
  if (afterMagic === undefined || !isPbmWhitespace(afterMagic)) {
    throw new Error('PBM header has no whitespace after the P4 magic number');
  }

  const widthDots = readNumber('width');
  const heightDots = readNumber('height');
  // Exactly one whitespace byte ends the header; everything after it is raster data.
  const separator = bytes[index];
  if (separator === undefined || !isPbmWhitespace(separator)) {
    throw new Error('PBM header is not terminated by whitespace');
  }
  index += 1;

  const bytesPerRow = Math.ceil(widthDots / 8);
  const expected = bytesPerRow * heightDots;
  const available = bytes.byteLength - index;
  if (available < expected) {
    throw new Error(`PBM raster is truncated: ${available} of ${expected} bytes`);
  }
  return {
    widthDots,
    heightDots,
    bytesPerRow,
    data: bytes.subarray(index, index + expected),
  };
}

/**
 * Encode a 1-bit raster as a ZPL label.
 *
 * `^GFA` takes the uncompressed bitmap as hex, `1` bits being black, which is
 * exactly PBM's convention: no inversion or re-packing is needed. `^PQ` carries
 * the copy count, so the adapter writes the buffer once.
 */
export function encodeZplRaster(image: PbmImage, copies: number): Buffer {
  const totalBytes = image.bytesPerRow * image.heightDots;
  const count = normalizeNativeCopies(copies);
  const header =
    `^XA^PW${image.widthDots}^LL${image.heightDots}^LH0,0^FO0,0^GFA,${totalBytes},${totalBytes},` +
    `${image.bytesPerRow},`;
  const footer = `^FS^PQ${count}^XZ`;
  return Buffer.concat([
    Buffer.from(header, 'ascii'),
    Buffer.from(image.data.toString('hex').toUpperCase(), 'ascii'),
    Buffer.from(footer, 'ascii'),
  ]);
}

/**
 * Encode a 1-bit raster as ESC/POS.
 *
 * `ESC @` initialises the device, then `GS v 0 0 xL xH yL yH <data>` prints one
 * raster band. ESC/POS has no copy command, so the band sequence is repeated
 * once per copy - still inside the single buffer the adapter writes.
 */
export function encodeEscPosRaster(image: PbmImage, copies: number): Buffer {
  const count = normalizeNativeCopies(copies);
  const parts: Buffer[] = [Buffer.from([0x1b, 0x40])];
  for (let copy = 0; copy < count; copy += 1) {
    for (let row = 0; row < image.heightDots; row += ESC_POS_MAX_RASTER_ROWS) {
      const rowCount = Math.min(ESC_POS_MAX_RASTER_ROWS, image.heightDots - row);
      parts.push(escPosRasterBand(image, row, rowCount));
    }
  }
  return Buffer.concat(parts);
}

/** Encode `image` in the given native language. */
export function encodeNativeRaster(
  image: PbmImage,
  language: NativeRasterLanguage,
  copies: number,
): Buffer {
  return language === 'zpl' ? encodeZplRaster(image, copies) : encodeEscPosRaster(image, copies);
}

/** Native languages this module can encode from a raster. */
export function canRasterizeLanguage(language: RawPrinterLanguage): language is NativeRasterLanguage {
  return language === 'zpl' || language === 'escpos';
}

/** One `GS v 0` band: 8-byte header plus `rowCount` whole rows. */
function escPosRasterBand(image: PbmImage, startRow: number, rowCount: number): Buffer {
  const header = Buffer.alloc(8);
  header[0] = 0x1d; // GS
  header[1] = 0x76; // v
  header[2] = 0x30; // '0'
  header[3] = 0x00; // mode: normal size
  header[4] = image.bytesPerRow & 0xff;
  header[5] = (image.bytesPerRow >> 8) & 0xff;
  header[6] = rowCount & 0xff;
  header[7] = (rowCount >> 8) & 0xff;
  const start = startRow * image.bytesPerRow;
  return Buffer.concat([header, image.data.subarray(start, start + rowCount * image.bytesPerRow)]);
}

/** The stylesheet shared with the CUPS/Windows HTML path, so a label looks the same. */
function pageStyleSheet(page: NativePageGeometry): string {
  return `<style>@page{size:${cssMm(page.widthMm)}mm ${cssMm(page.heightMm)}mm;margin:0}` +
    'html,body{margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
    'html{contain:paint}' +
    `body{position:relative;left:${cssMm(page.marginLeftMm)}mm;top:${cssMm(page.marginTopMm)}mm}` +
    '</style>';
}

/** HTML content (already laid out at paper size) plus the print page rules. */
function htmlDocumentForContent(html: string, page: NativePageGeometry): string {
  return withScriptBlockedMeta(withPrintFontFace(`${html}${pageStyleSheet(page)}`));
}

/**
 * Plain text promoted to a print document: escaped, in a `<pre>` with the
 * embedded PrintOps font (Thai included) and inset by the paper margins so the
 * text stays inside the printable area.
 */
function htmlDocumentForText(text: string, page: NativePageGeometry): string {
  const margin = [
    cssMm(page.marginTopMm),
    cssMm(page.marginRightMm),
    cssMm(page.marginBottomMm),
    cssMm(page.marginLeftMm),
  ].map((value) => `${value}mm`).join(' ');
  const style = '<style>@page{size:' + cssMm(page.widthMm) + 'mm ' + cssMm(page.heightMm) + 'mm;margin:0}' +
    'html,body{margin:0;padding:0;background:#fff}' +
    `pre{margin:${margin};font-family:${PRINT_FONT_FAMILY};font-size:10pt;line-height:${PRINT_LINE_HEIGHT};` +
    'white-space:pre-wrap;overflow-wrap:anywhere;overflow:hidden}' +
    '</style>';
  // Keep the font `<style>` hoisted in front of our own rules.
  return withScriptBlockedMeta(withPrintFontFace(`${style}<pre>${escapeHtml(text)}</pre>`));
}

/**
 * Inject the script-blocking CSP meta into a document.
 *
 * Placement rules, in order:
 *   1. inside `<head>` (immediately after the opening tag) when the document
 *      has one;
 *   2. otherwise a `<head>` is created right after `<html ...>`;
 *   3. otherwise the meta is prepended to the fragment.
 *
 * The policy must be parsed before any `<script>`, so a document with a script
 * ahead of its head (invalid, but possible) falls back to the earliest
 * candidate that precedes that script.
 */
export function withScriptBlockedMeta(html: string): string {
  const headTag = /<head\b[^>]*>/i.exec(html);
  const htmlTag = /<html\b[^>]*>/i.exec(html);
  const scriptAt = html.toLowerCase().indexOf('<script');

  const candidates: Array<{ index: number; wrapHead: boolean }> = [];
  if (headTag?.index !== undefined) {
    candidates.push({ index: headTag.index + headTag[0].length, wrapHead: false });
  }
  if (htmlTag?.index !== undefined) {
    candidates.push({ index: htmlTag.index + htmlTag[0].length, wrapHead: true });
  }
  // A fragment may still start with a doctype (or an XML declaration): keep it
  // first so the document does not drop into quirks mode.
  candidates.push({ index: documentStartIndex(html), wrapHead: false });
  // Last resort: the very start, which also guarantees the policy precedes any
  // script that appears earlier than every candidate above.
  candidates.push({ index: 0, wrapHead: false });

  const position = candidates.find((candidate) => scriptAt === -1 || scriptAt >= candidate.index)
    ?? { index: 0, wrapHead: false };
  const meta = position.wrapHead ? `<head>${SCRIPT_BLOCKED_CSP}</head>` : SCRIPT_BLOCKED_CSP;
  return `${html.slice(0, position.index)}${meta}${html.slice(position.index)}`;
}

/** Index after a leading doctype / XML declaration (and its whitespace). */
function documentStartIndex(html: string): number {
  const prolog = /^\s*(?:(?:<!doctype\b[^>]*>|<\?xml\b[^?]*\?>)\s*)*/i.exec(html);
  return prolog?.[0].length ?? 0;
}

/**
 * True when the payload starts with native printer commands.
 *
 * Such bytes are a mislabelled native job (`application/zpl` / `application/tspl`
 * / `application/escpos`), not a document: rasterizing them would print a
 * picture of the command text. The ZPL/`~H` prefixes and the ESC/POS / DPL
 * control bytes are unambiguous. The ASCII TSPL keywords are matched as command
 * lines (`SIZE `, `GAP `, `TEXT ` with an argument, `CLS` alone on its line) so
 * a plain-text label that merely starts with the word "CLS" is not rejected.
 */
export function looksLikeNativePrinterPayload(bytes: Buffer): boolean {
  if (bytes.byteLength === 0) return false;
  // DPL frames every label with STX; ESC/POS raster/text jobs start with ESC @.
  if (bytes[0] === 0x02) return true;
  if (bytes[0] === 0x1b && bytes[1] === 0x40) return true;
  // Command files often open with a UTF-8 BOM or a blank line; ignore both.
  const head = asciiHead(bytes, 32).trimStart();
  if (/^(?:\^XA|\^XZ|\^FO|~HI|~HS)/.test(head)) return true;
  return /^(?:SIZE\s|GAP\s|TEXT\s|CLS(?:\r?\n|$))/.test(head);
}

/** Latin-1 view of the first `length` bytes, with a leading UTF-8 BOM removed. */
function asciiHead(bytes: Buffer, length: number): string {
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  return bytes.subarray(start, start + length).toString('latin1');
}

/** `Pages: N` from `pdfinfo`, or `undefined` when the output has no page count. */
export function parsePdfPageCount(outcome: NativeCommandOutcome): number | undefined {
  if (outcome.exitCode !== 0 || outcome.spawnError) return undefined;
  const match = /^\s*Pages:\s*(\d+)\s*$/m.exec(outcome.stdout);
  if (!match?.[1]) return undefined;
  const pages = Number(match[1]);
  return Number.isInteger(pages) && pages > 0 ? pages : undefined;
}

/** Last non-empty stderr line, for a diagnosable render failure. */
export function lastUsefulStderrLine(outcome: NativeCommandOutcome | undefined): string | undefined {
  if (!outcome?.stderr) return undefined;
  const lines = outcome.stderr
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f]/g, ' ').trim())
    .filter((line) => line.length > 0);
  const last = lines[lines.length - 1];
  if (!last) return undefined;
  return last.length > 300 ? `${last.slice(0, 297)}...` : last;
}

/** Map a failed renderer process onto a typed fallback failure (or `undefined` when healthy). */
function rendererFailure(
  outcome: NativeCommandOutcome,
  binary: 'chromium' | 'pdfinfo' | 'pdftoppm',
): NativeRasterFailure | undefined {
  const detail = {
    command: binary,
    exitCode: outcome.exitCode,
    timedOut: outcome.timedOut,
    ...(outcome.stderr.trim() ? { stderr: outcome.stderr.trim().slice(0, 500) } : {}),
  };
  if (outcome.spawnError) {
    const { code, message } = outcome.spawnError;
    const missing = code === 'ENOENT' || /not found|no such file/i.test(message);
    if (missing) {
      return {
        ok: false,
        errorCode: 'NATIVE_RENDER_UNAVAILABLE',
        reason: `${binary}-missing`,
        message:
          `The ${binary} binary is not installed in this PrintOps image, so HTML/text/PDF jobs cannot be ` +
          'rasterized for a raw 9100 printer. Install chromium + poppler-utils, or print through CUPS / the ' +
          'Windows spooler.',
        detail,
      };
    }
    return {
      ok: false,
      errorCode: 'NATIVE_RENDER_FAILED',
      reason: `${binary}-not-executable`,
      message: `The ${binary} binary exists but could not be executed: ${message}`,
      detail,
    };
  }
  if (outcome.timedOut) {
    return {
      ok: false,
      errorCode: 'NATIVE_RENDER_FAILED',
      reason: `${binary}-timeout`,
      message: `${binary} did not finish rendering the document before the timeout.`,
      detail,
    };
  }
  if (outcome.exitCode !== 0) {
    const output = (outcome.stderr || outcome.stdout).trim().slice(0, 500);
    return {
      ok: false,
      errorCode: 'NATIVE_RENDER_FAILED',
      reason: `${binary}-failed`,
      message: `${binary} failed with exit code ${outcome.exitCode ?? 'unknown'}${output ? `: ${output}` : ''}`,
      detail,
    };
  }
  return undefined;
}

function missingProfile(message: string): NativeGeometryResolution {
  return { ok: false, errorCode: 'NATIVE_PROFILE_MISSING', message };
}

function profileValue(
  profile: Record<string, unknown> | undefined,
  key: string,
): unknown {
  return profile?.[key];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
}

function nonNegative(value: unknown): number {
  const numeric = positiveNumber(value);
  return numeric === undefined ? 0 : numeric;
}

function normalizeMime(mimeType: string | undefined): string {
  return typeof mimeType === 'string' ? mimeType.split(';')[0]?.trim().toLowerCase() ?? '' : '';
}

function isTextMime(mime: string): boolean {
  return mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime.endsWith('+json') ||
    mime.endsWith('+xml') ||
    mime === 'raw_text';
}

/** MIME types whose content is data to display literally, never layout to render. */
function isStructuredTextMime(mime: string): boolean {
  return mime === 'application/json' ||
    mime === 'application/xml' ||
    mime.endsWith('+json') ||
    mime.endsWith('+xml');
}

/** True when the bytes are plausibly printable text (no NULs, valid UTF-8). */
function looksLikePrintableText(bytes: Buffer): boolean {
  if (bytes.byteLength === 0) return false;
  if (bytes.includes(0x00)) return false;
  return !bytes.toString('utf8').includes('\uFFFD');
}

function isPbmWhitespace(byte: number | undefined): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x0b || byte === 0x0c;
}

function cssMm(value: number): string {
  return Number(value.toFixed(4)).toString();
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character);
}

function safeMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}
