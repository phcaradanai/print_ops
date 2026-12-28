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
  MAX_LABEL_PAGES,
  PRINT_FONT_FAMILY,
  PRINT_LINE_HEIGHT,
  resolveLabelGeometry,
  toLabelOutputPolicy,
  withPrintFontFace,
  wrapInLabelPage,
  type LabelGeometry,
  type LabelOutputPolicy,
} from '@printerops/shared';
import { captureCupsCommand } from '../cups/cups-command.js';
import type { RawPrinterLanguage } from './raw-printer-status.js';

/** Millimetres per inch, for dots-per-millimetre conversion. */
const MM_PER_INCH = 25.4;

/** Print resolutions a thermal 9100 device actually exposes (203/300 dpi typical). */
export const MIN_NATIVE_DPI = 72;
export const MAX_NATIVE_DPI = 600;
/**
 * Most labels one job may print (shared ceiling across all transports from @printerops/shared).
 */
export { MAX_LABEL_PAGES };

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
  /**
   * Quarter turns the design is printed with (`profile.rotation`), applied to the
   * composed page exactly as the HTML/CUPS paths do.
   */
  rotationDeg?: 0 | 90 | 180 | 270;
  /** Mirror the page horizontally (`profile.flipHorizontal`). */
  flipHorizontal: boolean;
  /** Mirror the page vertically (`profile.flipVertical`). */
  flipVertical: boolean;
  /**
   * How an over-sized transform is resolved (`profile.outputPolicy`). Always
   * resolved, so the raster path prints the same page as the HTML transports.
   */
  outputPolicy: LabelOutputPolicy;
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
  /** Printer calibration in dots, applied last by the page composition. */
  calibration?: { xOffsetDots: number; yOffsetDots: number } | undefined;
}

export type NativeRasterResult =
  | {
      ok: true;
      /** First page; kept for callers that print exactly one label. */
      image: PbmImage;
      /**
       * One raster per document page: a 9100 label job prints one label per page.
       * Optional so an injected renderer can report only the first page.
       */
      pages?: PbmImage[];
      sourceKind: NativeRasterSourceKind;
      renderer: 'chromium+pdftoppm' | 'pdftoppm';
      /** Scale used to fit the document onto one label; 1 when no shrink was needed. */
      scale?: number;
      /**
       * How many document pages were combined onto the single returned label.
       * Set when the layout needed more pages than the media is tall.
       */
      combinedPages?: number;
    }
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

        const htmlPath = join(workDir, 'page.html');
        const rotation = input.page.rotationDeg ?? 0;
        // The page composition (media-sized page + rotation/flip about its centre)
        // is the shared label model's job: a finished bitmap is never rotated here
        // for document sources, because that swapped its dimensions and made the
        // printer feed extra labels.
        const labelGeometry = resolveLabelGeometry({
          widthMm: input.page.widthMm,
          heightMm: input.page.heightMm,
          dpi: input.page.dpi,
          orientation: input.page.orientation,
          marginTopMm: input.page.marginTopMm,
          marginRightMm: input.page.marginRightMm,
          marginBottomMm: input.page.marginBottomMm,
          marginLeftMm: input.page.marginLeftMm,
          gapMm: input.page.gapMm,
          rotation,
          ...(input.page.flipHorizontal !== undefined ? { flipHorizontal: input.page.flipHorizontal } : {}),
          ...(input.page.flipVertical !== undefined ? { flipVertical: input.page.flipVertical } : {}),
          ...(input.calibration ? { calibration: input.calibration } : {}),
          ...(input.page.outputPolicy ? { outputPolicy: input.page.outputPolicy } : {}),
        });
        const writeDocument = async (scale: number): Promise<void> => {
          const html = sourceKind === 'html'
            ? htmlDocumentForContent(input.bytes.toString('utf8'), labelGeometry)
            : htmlDocumentForText(input.bytes.toString('utf8'), labelGeometry);
          await writeFile(htmlPath, html, 'utf8');
        };
        const printDocument = async (): Promise<NativeCommandOutcome> => {
          const outcome = await run('chromium', [
            '--headless',
            '--no-sandbox',
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--no-pdf-header-footer',
            `--user-data-dir=${join(workDir!, 'chromium')}`,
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
          chromiumOutcome = outcome;
          return outcome;
        };
        const readPdf = async (): Promise<Buffer | undefined> => {
          const pdf = await readFile(pdfPath).catch(() => undefined);
          return pdf && pdf.subarray(0, 5).toString('latin1') === '%PDF-' ? pdf : undefined;
        };
        /** Page count of the current PDF, or a typed failure. */
        const countPages = async (): Promise<{ ok: true; pages: number } | NativeRasterFailure> => {
          const info = await run('pdfinfo', [pdfPath], timeoutMs);
          const pages = parsePdfPageCount(info);
          if (pages !== undefined) return { ok: true, pages };
          const failure = rendererFailure(info, 'pdfinfo');
          if (failure) return failure;
          return {
            ok: false,
            errorCode: 'NATIVE_RENDER_FAILED',
            reason: 'pdfinfo-unreadable',
            message: 'pdfinfo could not report the page count of the rendered PDF.',
          };
        };

        let scale = 1;
        if (sourceKind !== 'pdf') {
          renderer = 'chromium+pdftoppm';
          await writeDocument(scale);
          const failure = rendererFailure(await printDocument(), 'chromium');
          if (failure) return failure;
        } else {
          await writeFile(pdfPath, input.bytes);
        }

        let pdf = await readPdf();
        if (!pdf) {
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

        const counted = await countPages();
        if (!counted.ok) return counted;
        let pageCount = counted.pages;
        if (pageCount > MAX_LABEL_PAGES) {
          return {
            ok: false,
            errorCode: 'NATIVE_RENDER_FAILED',
            reason: 'multi-page-too-large',
            message:
              `The document renders to ${pageCount} pages, so it would print ${pageCount} labels, but one ` +
              `9100 label job prints at most ${MAX_LABEL_PAGES}. Use a label-sized template, or print this ` +
              'document through CUPS or the Windows spooler.',
            detail: { pages: pageCount },
          };
        }

        /** Rasterise the current PDF: one PBM per page, turned to the profile. */
        const rasterize = async (total: number): Promise<PbmImage[] | NativeRasterFailure> => {
          const images: PbmImage[] = [];
          for (let page = 1; page <= total; page += 1) {
            const prefix = join(workDir!, `page-${page}`);
            const raster = await run('pdftoppm', [
              '-r', String(input.page.dpi),
              '-mono',
              ...(total > 1 ? ['-f', String(page), '-l', String(page)] : []),
              '-singlefile',
              pdfPath,
              prefix,
            ], timeoutMs);
            const failure = rendererFailure(raster, 'pdftoppm');
            if (failure) return failure;
            const pbmBytes = await readFile(`${prefix}.pbm`).catch(() => undefined);
            if (!pbmBytes) {
              return {
                ok: false,
                errorCode: 'NATIVE_RENDER_FAILED',
                reason: 'pbm-missing',
                message: `pdftoppm reported success but wrote no PBM raster for page ${page}.`,
              };
            }
            try {
              // Only a PDF is turned here: an HTML/text document already
              // carries the transform on its composed page.
              images.push(rotatePbm(parsePbm(pbmBytes), sourceKind === 'pdf' ? rotation : 0));
            } catch (error) {
              return {
                ok: false,
                errorCode: 'NATIVE_RENDER_FAILED',
                reason: 'pbm-invalid',
                message: `pdftoppm produced an unreadable PBM raster: ${safeMessage(error)}`,
              };
            }
          }
          return images;
        };

        // The document as laid out: every page becomes one label.
        const asLaidOut = await rasterize(pageCount);
        if (!Array.isArray(asLaidOut)) return asLaidOut;
        let chosen = asLaidOut;

        // Why the document is printed as laid out, one label per page, instead of
        // being shrunk onto one label: CSS `zoom` re-flows the document, and an
        // absolutely positioned design then lands outside the page and is clipped
        // away. A printed photo of a 2-page template showed only "footer" when the
        // shrink was applied — the header had silently disappeared. Losing half a
        // clinical label is worse than printing its second page on its own label,
        // so the layout is never altered here; the template has to fit the media.
        //
        // A trailing blank page is not a label: drop it rather than feeding blank
        // stock (the common "one line short" overflow ends with an empty page).
        while (chosen.length > 1 && inkOf(chosen[chosen.length - 1]!) === 0) chosen.pop();

        // A label job prints ONE label: a document that needs more pages than the
        // media is tall is combined onto that label instead of feeding one label
        // per page. Nothing is dropped and no CSS is re-flowed (which is what
        // clipped content earlier); every page is scaled down and stacked.
        // Deliberate repeating-row multi-page HTML (`<section data-printops-page="...">`)
        // emits N separate full-size labels so rows stay legible; accidental overflow
        // documents keep the legacy stack-onto-one-label fallback.
        const explicitMultipage = sourceKind === 'html'
          && /<section\b[^>]*\bdata-printops-page\b/i.test(input.bytes.toString('utf8'));
        const oneLabel = !explicitMultipage && chosen.length > 1 && chosen.length <= MAX_LABEL_PAGES
          ? composePbmPages(chosen, input.page.widthDots, input.page.heightDots)
          : undefined;
        return {
          ok: true,
          image: oneLabel ?? chosen[0]!,
          pages: oneLabel ? [oneLabel] : chosen,
          sourceKind,
          renderer,
          scale,
          ...(oneLabel ? { combinedPages: chosen.length } : {}),
        };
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
  // The paper profile can turn the design 90/180/270 degrees, and the CUPS and
  // Windows paths apply that turn to the HTML. The 9100 raster path used to
  // ignore it, so a station whose design said 270 printed an upright page — the
  // label did not match the preview. The turn is applied to the finished bitmap.
  const rotationDeg = normalizeRotation(
    positiveNumber(profileValue(profile, 'rotation') ?? metadata?.['rotation'])
    ?? positiveNumber(profileValue(profile, 'rotate') ?? metadata?.['rotate']),
  );
  // The mirrors and the output policy are part of the same page: leaving them
  // out here is how a flipped profile printed upright on a 9100 device while the
  // HTML transports printed it correctly.
  const flipHorizontal = booleanValue(profileValue(profile, 'flipHorizontal') ?? metadata?.['flipHorizontal']) ?? false;
  const flipVertical = booleanValue(profileValue(profile, 'flipVertical') ?? metadata?.['flipVertical']) ?? false;
  // The policy arrives on the snapshot, or on the geometry snapshot inside it
  // (snapshotPaperProfileGeometry also carries it). Anything unknown is `actual`.
  const geometrySnapshot = asRecord(profile?.['geometry']);
  const outputPolicy = toLabelOutputPolicy(
    profileValue(profile, 'outputPolicy')
    ?? profileValue(geometrySnapshot, 'outputPolicy')
    ?? metadata?.['outputPolicy'],
  );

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
      rotationDeg,
      flipHorizontal,
      flipVertical,
      outputPolicy,
      dpi,
      gapMm: nonNegative(profileValue(profile, 'gapMm') ?? metadata?.['gapMm']),
      widthDots: mmToDots(geometry.widthMm, dpi),
      heightDots: mmToDots(geometry.heightMm, dpi),
    },
  };
}

/** Whole-quarter turns only: a design rotated 45 degrees has no label meaning. */
export function normalizeRotation(value: number | undefined): 0 | 90 | 180 | 270 {
  if (value === undefined || !Number.isFinite(value)) return 0;
  if (value % 90 !== 0) return 0;
  const normalized = ((value % 360) + 360) % 360;
  return normalized === 90 || normalized === 180 || normalized === 270 ? normalized : 0;
}

/**
 * Turn a packed 1-bit raster by whole quarter turns.
 *
 * A 90 or 270 degree turn swaps the dimensions, so the caller must use the
 * returned width/height for the encoded label.
 */
export function rotatePbm(image: PbmImage, degrees: number): PbmImage {
  const turn = normalizeRotation(degrees);
  if (turn === 0) return image;
  const rows = image.heightDots;
  const columns = image.widthDots;
  const readBit = (x: number, y: number): number =>
    (image.data[y * image.bytesPerRow + (x >> 3)]! >> (7 - (x & 7))) & 1;

  const width = turn === 180 ? columns : rows;
  const height = turn === 180 ? rows : columns;
  const bytesPerRow = Math.ceil(width / 8);
  const data = Buffer.alloc(bytesPerRow * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source = turn === 90
        ? readBit(y, rows - 1 - x)
        : turn === 180
          ? readBit(columns - 1 - x, rows - 1 - y)
          : readBit(columns - 1 - y, x);
      if (!source) continue;
      const at = y * bytesPerRow + (x >> 3);
      data[at] = data[at]! | (0x80 >> (x & 7));
    }
  }
  return { widthDots: width, heightDots: height, bytesPerRow, data };
}

/** Printed (black) dots in a raster, used to compare a fitted page with the layout. */
export function inkOf(image: PbmImage): number {
  let ink = 0;
  for (const byte of image.data) ink += POPCOUNT[byte]!;
  return ink;
}

/** Read one pixel of a packed 1-bit raster (0 = paper, 1 = printed). */
function pixelAt(image: PbmImage, x: number, y: number): number {
  return (image.data[y * image.bytesPerRow + (x >> 3)]! >> (7 - (x & 7))) & 1;
}

function setPixel(image: PbmImage, x: number, y: number): void {
  const at = y * image.bytesPerRow + (x >> 3);
  image.data[at] = image.data[at]! | (0x80 >> (x & 7));
}

/**
 * Downscale a 1-bit raster by OR-ing each source box into one destination dot.
 *
 * Plain point sampling drops thin strokes — at 50% every second source column is
 * ignored, which breaks small text into unreadable fragments. OR-ing the box
 * keeps a stroke that exists anywhere in it, at the cost of slightly bolder text.
 */
export function scalePbm(image: PbmImage, scale: number): PbmImage {
  if (scale >= 1) return image;
  const width = Math.max(1, Math.round(image.widthDots * scale));
  const height = Math.max(1, Math.round(image.heightDots * scale));
  const bytesPerRow = Math.ceil(width / 8);
  const data = Buffer.alloc(bytesPerRow * height);
  const target: PbmImage = { widthDots: width, heightDots: height, bytesPerRow, data };
  for (let y = 0; y < height; y += 1) {
    const top = Math.floor(y / scale);
    const bottom = Math.min(image.heightDots, Math.max(top + 1, Math.ceil((y + 1) / scale)));
    for (let x = 0; x < width; x += 1) {
      const left = Math.floor(x / scale);
      const right = Math.min(image.widthDots, Math.max(left + 1, Math.ceil((x + 1) / scale)));
      let ink = 0;
      for (let sourceY = top; sourceY < bottom && ink === 0; sourceY += 1) {
        for (let sourceX = left; sourceX < right; sourceX += 1) {
          if (pixelAt(image, sourceX, sourceY)) { ink = 1; break; }
        }
      }
      if (ink) setPixel(target, x, y);
    }
  }
  return target;
}

/**
 * Fit several document pages onto one label by scaling each page down and
 * stacking them, so a two-page design prints one label with both halves.
 */
export function composePbmPages(pages: PbmImage[], widthDots: number, heightDots: number): PbmImage {
  const width = Math.max(1, Math.round(widthDots));
  const height = Math.max(1, Math.round(heightDots));
  const bytesPerRow = Math.ceil(width / 8);
  const label: PbmImage = { widthDots: width, heightDots: height, bytesPerRow, data: Buffer.alloc(bytesPerRow * height) };
  if (pages.length === 0) return label;

  const count = pages.length;
  // Scale so every page fits side by side in the label's width and the whole
  // stack fits its height.
  const scale = Math.min(
    1 / count,
    width / Math.max(...pages.map((page) => page.widthDots)),
    height / (count * Math.max(...pages.map((page) => page.heightDots))),
  );
  pages.forEach((page, index) => {
    const scaled = scalePbm(page, Math.max(scale, 1 / Math.max(width, height)));
    const left = Math.max(0, Math.floor((width - scaled.widthDots) / 2));
    const top = Math.floor((index * height) / count)
      + Math.max(0, Math.floor((height / count - scaled.heightDots) / 2));
    for (let y = 0; y < scaled.heightDots && top + y < height; y += 1) {
      for (let x = 0; x < scaled.widthDots && left + x < width; x += 1) {
        if (pixelAt(scaled, x, y)) setPixel(label, left + x, top + y);
      }
    }
  });
  return label;
}

const POPCOUNT = new Uint8Array(256);
for (let value = 1; value < 256; value += 1) POPCOUNT[value] = (value & 1) + POPCOUNT[value >> 1]!;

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

/** HTML content (already laid out at paper size) plus the print page rules. */
function htmlDocumentForContent(html: string, geometry: LabelGeometry, scale = 1): string {
  // A payload that is already a composed label page only needs the page rule;
  // applying the transform again would turn the design twice.
  if (html.includes('data-printops-label-page')) {
    return withScriptBlockedMeta(withPrintFontFace(`${html}${pageRule(geometry)}`));
  }
  return withScriptBlockedMeta(withPrintFontFace(
    wrapInLabelPage(html, geometry, { className: 'printops-raster-page' }) + pageRule(geometry),
  ));
}

/** The `@page` rule that makes Chromium emit one media-sized PDF page. */
function pageRule(geometry: LabelGeometry): string {
  return `<style>@page{size:${cssMm(geometry.page.widthMm)}mm ${cssMm(geometry.page.heightMm)}mm;margin:0}`
    + 'html,body{margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + '[data-printops-page]:not(:last-child){break-after:page;page-break-after:always}</style>';
}

/**
 * Plain text promoted to a print document: escaped, in a `<pre>` with the
 * embedded PrintOps font (Thai included) and inset by the paper margins so the
 * text stays inside the printable area.
 */
function htmlDocumentForText(text: string, geometry: LabelGeometry): string {
  const margin = [
    geometry.margins.topMm,
    geometry.margins.rightMm,
    geometry.margins.bottomMm,
    geometry.margins.leftMm,
  ].map((value) => cssMm(value)).join(' ');
  // Plain text fills the printable area of the media, then the page composition
  // applies the profile's rotation/flip exactly like an HTML job.
  const pre = `<pre style="margin:${margin};font-family:${PRINT_FONT_FAMILY};font-size:10pt;`
    + `line-height:${PRINT_LINE_HEIGHT};white-space:pre-wrap;overflow-wrap:anywhere;overflow:hidden">`
    + `${escapeHtml(text)}</pre>`;
  return withScriptBlockedMeta(withPrintFontFace(
    wrapInLabelPage(pre, geometry, { className: 'printops-raster-page' }) + pageRule(geometry),
  ));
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

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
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
