/**
 * The paper form → the shared label model.
 *
 * The editor, its print preview and every print transport resolve their numbers
 * through `resolveLabelGeometry` in @printerops/shared, so the canvas cannot
 * disagree with the paper. This module is only the adapter between the form the
 * editor holds and that model — it never does geometry of its own.
 */

import {
  isTilingLayout,
  pageOrientationForCell,
  renderLabelDocumentHtml,
  RenderPageLimitExceededError,
  renderLabelPagesDocumentHtml,
  resolveLabelGeometry,
  summarizeLabelOutput,
  type LabelCalibrationDots,
  type LabelDesignProfile,
  type LabelGeometry,
  type LabelOutputPolicy,
  type LabelOutputSummary,
  type LabelSymbolImage,
  type LabelSymbolRenderer,
  type LabelSymbolRequest,
} from '@printerops/shared';
import { qrQuietZoneMm, renderBarcodeSvg, type BarcodeSymbology } from '../../../lib/barcode.js';
import type { DynamicField, PaperForm, PaperProfile } from './types.js';

export interface PaperGeometrySource {
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  dpi: number;
  orientation: PaperForm['orientation'];
  gapMm?: number;
  rotation?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  layout?: PaperForm['layout'];
  outputPolicy?: 'actual' | 'rotate-media' | 'fit' | 'crop';
}

export interface ResolvePaperGeometryOptions {
  /** Printer calibration in dots; stored per printer × profile × dpi. */
  calibration?: Partial<LabelCalibrationDots> | undefined;
  /** Per-job transform preview (what a reprocessed job would print). */
  transform?: { rotation?: number; flipHorizontal?: boolean; flipVertical?: boolean } | undefined;
  /** Explicit output policy; defaults to the profile's own, then to 'actual'. */
  outputPolicy?: 'actual' | 'rotate-media' | 'fit' | 'crop' | undefined;
}

/**
 * The geometry of one printed label.
 *
 * A multi-column profile prints one cell per job, so `design` is that cell and
 * the page is its size; a single-column profile's page is the media. Both cases
 * come out of the same resolver, which is why the preview can be trusted.
 */
export function resolveFormGeometry(
  form: PaperGeometrySource,
  options: ResolvePaperGeometryOptions = {},
): LabelGeometry {
  // One cell per job only while the switch is ON; a switched-off profile prints
  // the whole printable area (the shared model applies the same rule).
  const cellOnly = isTilingLayout(form.layout);
  const cellWidthMm = form.layout?.cellWidthMm ?? form.widthMm;
  const cellHeightMm = form.layout?.cellHeightMm ?? form.heightMm;
  return resolveLabelGeometry({
    widthMm: cellOnly ? cellWidthMm : form.widthMm,
    heightMm: cellOnly ? cellHeightMm : form.heightMm,
    dpi: form.dpi,
    // A cell is its own media: the page must be the cell the canvas draws, not
    // the transposed page the sheet's stored orientation implies. Reusing the
    // sheet orientation printed a 47 x 71 mm cell as 71 x 47 mm.
    orientation: cellOnly
      ? pageOrientationForCell({
          widthMm: form.widthMm,
          heightMm: form.heightMm,
          orientation: form.orientation,
          cellWidthMm,
          cellHeightMm,
        })
      : form.orientation,
    marginTopMm: cellOnly ? 0 : form.marginTopMm,
    marginRightMm: cellOnly ? 0 : form.marginRightMm,
    marginBottomMm: cellOnly ? 0 : form.marginBottomMm,
    marginLeftMm: cellOnly ? 0 : form.marginLeftMm,
    ...(form.gapMm !== undefined ? { gapMm: form.gapMm } : {}),
    rotation: options.transform?.rotation ?? form.rotation ?? 0,
    flipHorizontal: options.transform?.flipHorizontal ?? Boolean(form.flipHorizontal),
    flipVertical: options.transform?.flipVertical ?? Boolean(form.flipVertical),
    ...(options.calibration ? { calibration: options.calibration } : {}),
    // Physical dimensions are authoritative: 'actual' unless the operator chose
    // another policy on the profile or for this preview.
    outputPolicy: options.outputPolicy ?? form.outputPolicy ?? 'actual',
  });
}

/**
 * Encoded symbols, keyed by everything the drawing depends on: the value (what
 * the vector encodes) and the nominal size (a QR's quiet zone is measured from
 * it). The preview rebuilds on every edit, and an unchanged barcode must not be
 * re-encoded per keystroke.
 */
const symbolCache = new Map<string, LabelSymbolImage | undefined>();

function svgDataUri(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/**
 * The symbols the Live Output draws.
 *
 * The shared page renderer owns the physical box (see `LabelSymbolRequest`: the
 * millimetres it asks for are the paper profile's own), so this function only
 * encodes the value — with the browser build of bwip-js that the design canvas
 * and the expanded dialog already draw with — and returns it as a data URI, the
 * same shape the API's printed `<img>` carries.
 */
export function renderPreviewSymbol(request: LabelSymbolRequest): LabelSymbolImage | undefined {
  const cacheKey = `${request.kind}|${request.symbology ?? ''}|${request.widthMm}x${request.heightMm}|${request.value}`;
  if (symbolCache.has(cacheKey)) return symbolCache.get(cacheKey);
  const svg = renderBarcodeSvg(
    request.value,
    request.kind,
    request.symbology as BarcodeSymbology | undefined,
  );
  // A QR's quiet zone is four modules measured *outside* the configured square;
  // without it the symbol is not scannable against the edge of the label.
  const quietZoneMm = svg && request.kind === 'qrcode'
    ? qrQuietZoneMm(request.value, request.heightMm)
    : undefined;
  const image = svg
    ? { image: svgDataUri(svg), ...(quietZoneMm !== undefined ? { quietZoneMm } : {}) }
    : undefined;
  symbolCache.set(cacheKey, image);
  if (symbolCache.size > 512) symbolCache.clear();
  return image;
}

/** Same resolver, for a saved profile (its fields included). */
export function resolveProfileGeometry(
  profile: PaperProfile,
  options: ResolvePaperGeometryOptions = {},
): LabelGeometry {
  return resolveFormGeometry(profile, options);
}

/** The profile shape the shared page renderer needs. */
export function profileForRendering(form: PaperForm, fields: DynamicField[]): LabelDesignProfile {
  return {
    ...form,
    // A multi-column reduction happens inside the renderer; passing the layout
    // keeps that decision in one place.
    fields: fields as unknown as LabelDesignProfile['fields'],
  };
}

export interface PrintPreviewOptions extends ResolvePaperGeometryOptions {
  /** Sample payload, so the document shows real content instead of placeholders. */
  values?: Record<string, unknown> | undefined;
  /**
   * Draws the barcode/QR symbols. Defaults to `renderPreviewSymbol` — the
   * browser encoder — so the Live Output contains the same symbol the paper
   * does; pass `null` for a deliberately symbol-free document.
   */
  renderSymbol?: LabelSymbolRenderer | null | undefined;
}

export interface PrintPreviewModel {
  geometry: LabelGeometry;
  summary: LabelOutputSummary;
  /** The exact document the printer receives — the preview renders this verbatim. */
  html: string;
  /** Individual standalone HTML page documents (1..N) for page-by-page preview. */
  pageDocuments: string[];
  pageCount: number;
  warnings: string[];
  pageLimitExceeded?: { pageCount: number; maxPages: number };
  issues: LabelGeometry['issues'];
}

/**
 * Build the print preview from the *production* renderer.
 *
 * The HTML here is byte-identical to what an HTML transport (CUPS, the Windows
 * spooler, or Chromium rasterising for raw 9100) is handed, so the preview cannot
 * be a decorative lookalike.
 */
export function buildPrintPreview(
  form: PaperForm,
  fields: DynamicField[],
  options: PrintPreviewOptions = {},
): PrintPreviewModel {
  const profile = profileForRendering(form, fields);
  const geometry = resolveFormGeometry(form, options);
  // Barcode/QR fields are drawn, not typed: without an encoder they would be an
  // empty box in the iframe while the paper prints a symbol. The browser
  // encoder is the default, so the Live Output and the printed label agree.
  const renderSymbol = options.renderSymbol === null
    ? undefined
    : options.renderSymbol ?? renderPreviewSymbol;
  const pageOptions = {
    ...(options.values ? { values: options.values } : {}),
    ...(options.calibration ? { calibration: options.calibration } : {}),
    ...(options.transform ? { transform: options.transform } : {}),
    ...(options.outputPolicy ? { outputPolicy: options.outputPolicy } : {}),
    ...(renderSymbol ? { renderSymbol } : {}),
  };
  try {
    const rendered = renderLabelPagesDocumentHtml(profile, {
      ...pageOptions,
      fallbackToLabel: true,
      applyFormat: true,
    });
    return {
      geometry,
      summary: summarizeLabelOutput(geometry),
      html: rendered.html,
      pageDocuments: rendered.pageDocuments,
      pageCount: rendered.pageCount,
      warnings: rendered.warnings,
      issues: geometry.issues,
    };
  } catch (error) {
    if (error instanceof RenderPageLimitExceededError) {
      const fallbackDoc = renderLabelDocumentHtml({ ...profile, repeatGroups: undefined }, pageOptions);
      return {
        geometry,
        summary: summarizeLabelOutput(geometry),
        html: fallbackDoc,
        pageDocuments: [fallbackDoc],
        pageCount: error.pageCount,
        warnings: [error.message],
        pageLimitExceeded: { pageCount: error.pageCount, maxPages: error.maxPages },
        issues: geometry.issues,
      };
    }
    throw error;
  }
}
