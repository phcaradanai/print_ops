import type {
  PaperProfile,
  PaperProfileField,
  PrintTemplate,
  RenderPrintPayloadResult,
  TemplatePreview,
  TemplateRendererPort,
  TemplateRenderWarning,
  BarcodeSymbology,
  RenderTransformOverrides,
} from '@printerops/domain';
import {
  fieldRotationUnsupportedWarning,
  formatRenderWarning,
  paperProfileForCell,
  repeatGroupUnsupportedWarning,
} from '@printerops/domain';
import {
  formatFieldValue,
  formatPayloadValue,
  hasFieldFormat,
  hasRepeatGroupMarker,
  labelSymbolHtml,
  mapPayloadPath,
  MAX_LABEL_PAGES,
  normaliseFieldRotation,
  PRINT_FONT_FAMILY,
  applyShrinkToFit,
  readPayloadPath,
  readPayloadText,
  RenderPageLimitExceededError,
  renderLabelPagesHtml,
  resolveLabelGeometry,
  withPrintFontFace,
  wrapInLabelPage,
  writePayloadPath,
  type LabelGeometry,
  type LabelSymbolImage,
  type LabelSymbolRequest,
} from '@printerops/shared';
import { qrGeometry, renderBarcodeDataUri, renderZplQrGraphic } from './barcode-renderer.js';
import { renderDatamaxDpl } from './datamax-dpl-renderer.js';
import { formatMillimetres, frameTsplLabel } from './tspl-label-framing.js';

type CompiledTemplate = {
  fields: string[];
  content: string;
};

/** `{{field}}` substitution. Keys can address nested objects and array items:
 *  `patient.hn`, `prescriptions[0].drug_name`, `prescriptions.0.drug_name` or built-ins `$page` / `$total_pages` / `$row_index`. */
const FIELD_PATTERN = /\{\{\s*([a-zA-Z0-9_.\-\[\]*$]+)\s*\}\}/g;

/**
 * Matches EITHER an explicit `{{barcode:key}}` / `{{qrcode:key}}` (optionally
 * `{{barcode:key:symbology}}`) token, OR a plain `{{key}}` token — in a single
 * pass, so replacement order and literal text in between are preserved
 * correctly. Capture groups: [1]=kind (explicit form only), [2]=key (explicit
 * form only), [3]=symbology (explicit form only), [4]=key (plain form only).
 */
const COMBINED_PATTERN =
  /\{\{\s*(?:(barcode|qrcode)\s*:\s*([a-zA-Z0-9_.\-\[\]*$]+)(?:\s*:\s*([a-zA-Z0-9_-]+))?|([a-zA-Z0-9_.\-\[\]*$]+))\s*\}\}/g;

const DEFAULT_BARCODE_WIDTH_MM = 28;
const DEFAULT_BARCODE_HEIGHT_MM = 12;
const DEFAULT_QR_SIZE_MM = 20;

function symbolCacheKey(req: Pick<LabelSymbolRequest, 'kind' | 'symbology' | 'widthMm' | 'heightMm' | 'value'>): string {
  return `${req.kind}|${req.symbology ?? ''}|${req.widthMm}x${req.heightMm}|${req.value}`;
}

async function renderRepeatGroupHtml(
  payload: Record<string, unknown>,
  paperProfile: PaperProfile,
  renderOptions?: RenderTransformOverrides,
): Promise<{ html: string; pageCount: number; warnings: string[] }> {
  const group = paperProfile.repeatGroups![0]!;
  const rawArray = group.arrayKey ? readPayloadPath(payload, group.arrayKey) : undefined;
  const items = Array.isArray(rawArray) ? rawArray : [];
  const rowsPerPage = Math.max(1, Math.floor(group.rowsPerPage));
  const totalPages = Math.max(1, Math.ceil(items.length / rowsPerPage));
  // Fail fast before encoding any barcode/QR bitmaps for oversized jobs.
  if (totalPages > MAX_LABEL_PAGES) {
    throw new RenderPageLimitExceededError(totalPages, MAX_LABEL_PAGES, items.length, rowsPerPage);
  }

  const symbolTargets = new Map<string, {
    kind: 'barcode' | 'qrcode';
    value: string;
    fieldKey: string;
    symbology?: BarcodeSymbology;
    widthMm: number;
    heightMm: number;
  }>();
  const queueSymbol = (field: PaperProfileField, rawValue: string | undefined) => {
    if (field.type !== 'barcode' && field.type !== 'qrcode') return;
    const value = rawValue || field.defaultValue || '';
    if (!value) return;
    const widthMm = field.type === 'barcode'
      ? (field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM)
      : (field.qrSizeMm ?? DEFAULT_QR_SIZE_MM);
    const heightMm = field.type === 'barcode'
      ? (field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM)
      : (field.qrSizeMm ?? DEFAULT_QR_SIZE_MM);
    const key = symbolCacheKey({
      kind: field.type,
      symbology: field.barcodeSymbology,
      widthMm,
      heightMm,
      value,
    });
    if (!symbolTargets.has(key)) {
      symbolTargets.set(key, {
        kind: field.type,
        value,
        fieldKey: field.key,
        ...(field.barcodeSymbology ? { symbology: field.barcodeSymbology } : {}),
        widthMm,
        heightMm,
      });
    }
  };

  const fields = paperProfile.fields ?? [];
  const staticFields = fields.filter((f) => f.repeatGroupId !== group.id);
  const rowFields = fields.filter((f) => f.repeatGroupId === group.id);

  for (let p = 0; p < totalPages; p += 1) {
    const pageNumber = p + 1;
    const pageContext: Record<string, unknown> = { ...payload, $page: pageNumber, $total_pages: totalPages };
    for (const field of staticFields) {
      queueSymbol(field, field.key ? readPayloadText(pageContext, field.key) : undefined);
    }
    const pageItems = items.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    for (let rowIdx = 0; rowIdx < pageItems.length; rowIdx += 1) {
      const globalRowIndex = p * rowsPerPage + rowIdx + 1;
      const item = pageItems[rowIdx];
      const rowContext: Record<string, unknown> = item !== null && typeof item === 'object' && !Array.isArray(item)
        ? { ...(item as Record<string, unknown>), $row_index: globalRowIndex, $page: pageNumber, $total_pages: totalPages }
        : { $value: item, $row_index: globalRowIndex, $page: pageNumber, $total_pages: totalPages };
      for (const field of rowFields) {
        queueSymbol(field, field.key ? readPayloadText(rowContext, field.key) : undefined);
      }
    }
  }

  const encoded = new Map<string, LabelSymbolImage>();
  const symbolWarnings: string[] = [];
  await Promise.all(
    Array.from(symbolTargets.entries()).map(async ([key, target]) => {
      try {
        const dataUri = await renderBarcodeDataUri(target.value, target.kind, target.symbology, {
          heightMm: target.heightMm,
          qrSizeMm: target.kind === 'qrcode' ? target.heightMm : undefined,
        });
        encoded.set(key, {
          image: dataUri,
          ...(target.kind === 'qrcode'
            ? { quietZoneMm: qrGeometry(target.value, target.heightMm).quietZoneMm }
            : {}),
        });
      } catch (err) {
        symbolWarnings.push(
          `Could not render ${target.kind} for '${target.fieldKey}': ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),
  );

  const transform = renderOptions
    ? {
      ...(renderOptions.rotate !== undefined ? { rotation: renderOptions.rotate } : {}),
      ...(renderOptions.flipHorizontal !== undefined ? { flipHorizontal: renderOptions.flipHorizontal } : {}),
      ...(renderOptions.flipVertical !== undefined ? { flipVertical: renderOptions.flipVertical } : {}),
    }
    : undefined;

  const result = renderLabelPagesHtml(
    {
      ...paperProfile,
      outputPolicy: paperProfile.outputPolicy ?? 'actual',
    },
    {
      values: payload,
      ...(transform && Object.keys(transform).length > 0 ? { transform } : {}),
      renderSymbol: (req) => encoded.get(symbolCacheKey(req)),
      className: 'printops-template-page',
      fallbackToLabel: false,
      applyFormat: true,
    },
  );
  return {
    html: result.html,
    pageCount: result.pageCount,
    warnings: [...result.warnings, ...symbolWarnings],
  };
}

interface BarcodeToken {
  /** The exact `{{...}}` text matched — used as the cache key. */
  raw: string;
  kind: 'barcode' | 'qrcode';
  key: string;
  symbology?: BarcodeSymbology;
  /** Bar height in mm, inherited from the matching paper-profile field (see
   *  `findBarcodeTokens`). Only meaningful for kind === 'barcode'. */
  heightMm?: number;
  /** Bounding-box width in mm, inherited from the matching paper-profile
   * field. Only meaningful for kind === 'barcode'. */
  widthMm?: number;
  /** Side length in mm, inherited from the matching paper-profile field. Only
   *  meaningful for kind === 'qrcode'. */
  sizeMm?: number;
}

/**
 * The label geometry this renderer composes its page from.
 *
 * Both the print payload and the preview call this, so the two can never
 * disagree about page size, orientation, rotation or flips. A per-job render
 * override wins over the profile value, exactly as before.
 */
function labelGeometryForProfile(
  paperProfile: PaperProfile,
  renderOptions?: RenderTransformOverrides,
): LabelGeometry {
  return resolveLabelGeometry({
    widthMm: paperProfile.widthMm,
    heightMm: paperProfile.heightMm,
    dpi: paperProfile.dpi,
    orientation: paperProfile.orientation,
    marginTopMm: paperProfile.marginTopMm,
    marginRightMm: paperProfile.marginRightMm,
    marginBottomMm: paperProfile.marginBottomMm,
    marginLeftMm: paperProfile.marginLeftMm,
    ...(paperProfile.gapMm !== undefined ? { gapMm: paperProfile.gapMm } : {}),
    rotation: renderOptions?.rotate ?? paperProfile.rotation ?? 0,
    flipHorizontal: renderOptions?.flipHorizontal ?? Boolean(paperProfile.flipHorizontal),
    flipVertical: renderOptions?.flipVertical ?? Boolean(paperProfile.flipVertical),
    // The stored policy is part of the print, not a preview nicety: `actual`
    // (the default) keeps 100% and reports overflow, `rotate-media` swaps the
    // page, and only `fit` may shrink the document.
    outputPolicy: paperProfile.outputPolicy ?? 'actual',
  });
}

function extractFields(content: string): string[] {
  return Array.from(new Set(Array.from(content.matchAll(FIELD_PATTERN)).map((m) => m[1] ?? '')));
}

/** Fills keys the caller omitted (or sent empty) with the paper-profile field's defaultValue. */
function withFieldDefaults(payload: Record<string, unknown>, paperProfile?: PaperProfile): Record<string, unknown> {
  let merged = payload;
  for (const f of paperProfile?.fields ?? []) {
    const key = f.key?.trim();
    if (!key || !f.defaultValue) continue;
    const v = readPayloadPath(merged, key);
    // Write the default where the path reads it, including inside object arrays.
    if (v == null || v === '') merged = writePayloadPath(merged, key, f.defaultValue);
  }
  return withFieldFormats(merged, paperProfile);
}

/** Applies each profile field's print format (prefix, date, number) to its payload value. */
function withFieldFormats(payload: Record<string, unknown>, paperProfile?: PaperProfile): Record<string, unknown> {
  let out = payload;
  for (const f of paperProfile?.fields ?? []) {
    const key = f.key?.trim();
    if (!key || !hasFieldFormat(f)) continue;
    out = mapPayloadPath(out, key, (v) => (
      v == null || v === '' || typeof v === 'object' ? v : formatFieldValue(f, String(v))
    ));
  }
  return out;
}

/**
 * Payload values are data. In HTML they are escaped, so "A&B" prints as written
 * and a value can't inject markup or script into the WebView2 print page.
 * Native command engines (ZPL/TSPL/RAW) take the value as-is.
 */
function valueText(engine: string, value: unknown): string {
  const text = formatPayloadValue(value) ?? '';
  return engine === 'HTML' ? escapeMultilineHtml(text) : text;
}

/** HTML collapses raw newlines; dynamic array values arrive one per line. */
function escapeMultilineHtml(raw: string): string {
  return escapeHtml(raw).replace(/\r\n|\r|\n/g, '<br>');
}

function renderContent(
  content: string,
  payload: Record<string, unknown>,
  engine: string,
  paperProfile?: PaperProfile,
): { rendered: string; warnings: string[] } {
  const warnings: string[] = [];
  const rendered = content.replace(FIELD_PATTERN, (_raw, field: string) => {
    const value = readPayloadPath(payload, field);
    const fieldDefault = paperProfile?.fields.find((entry) => entry.key.trim() === field)?.defaultValue;
    const text = formatPayloadValue(value) ?? (fieldDefault || undefined);
    if (text === undefined) {
      warnings.push(`Missing field: ${field}`);
      return '';
    }
    return engine === 'HTML' ? escapeMultilineHtml(text) : text;
  });
  return { rendered, warnings };
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

/**
 * Finds every barcode/QR token in `content` — both the explicit
 * `{{barcode:key}}` / `{{qrcode:key}}` syntax, and any plain `{{key}}` whose
 * key matches a field on the bound paper profile that is typed 'barcode' or
 * 'qrcode' (so a profile field you've already marked as a barcode "just
 * works" without rewriting the template).
 */
function findBarcodeTokens(content: string, paperProfile?: PaperProfile): Map<string, BarcodeToken> {
  const tokens = new Map<string, BarcodeToken>();
  for (const m of content.matchAll(COMBINED_PATTERN)) {
    const raw = m[0];
    if (tokens.has(raw)) continue;
    const [, kind, explicitKey, symbology, plainKey] = m;
    if (kind && explicitKey) {
      // An explicit {{barcode:key}} / {{qrcode:key}} token doesn't have to
      // name a paper-profile field at all (it can target any payload key),
      // but when a profile field of the same key exists, inherit its
      // configured real-world size so the template stays consistent with
      // whatever the operator set up visually in the paper profile editor.
      const matchingField = paperProfile?.fields.find((f) => f.key === explicitKey);
      tokens.set(raw, {
        raw,
        kind: kind as 'barcode' | 'qrcode',
        key: explicitKey,
        symbology: (symbology as BarcodeSymbology | undefined) ?? matchingField?.barcodeSymbology,
        heightMm: matchingField?.barcodeHeightMm,
        widthMm: matchingField ? (matchingField.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM) : undefined,
        sizeMm: matchingField?.qrSizeMm,
      });
      continue;
    }
    if (plainKey && paperProfile?.fields) {
      const field = paperProfile.fields.find((f) => f.key === plainKey);
      if (field && (field.type === 'barcode' || field.type === 'qrcode')) {
        tokens.set(raw, {
          raw,
          kind: field.type,
          key: plainKey,
          symbology: field.barcodeSymbology,
          heightMm: field.barcodeHeightMm,
          widthMm: field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM,
          sizeMm: field.qrSizeMm,
        });
      }
    }
  }
  return tokens;
}

/**
 * The profile fields a template actually prints, in profile order: every key
 * the template references, either as a plain `{{key}}` or as a
 * `{{barcode:key}}` / `{{qrcode:key}}` token.
 */
function templateProfileFields(
  content: string,
  tokens: Map<string, BarcodeToken>,
  paperProfile: PaperProfile,
): PaperProfileField[] {
  const referenced = new Set<string>(extractFields(content));
  for (const token of tokens.values()) referenced.add(token.key);
  return (paperProfile.fields ?? []).filter((field) => referenced.has(field.key.trim()));
}

/** Renders every distinct barcode token's image up front (barcode rendering
 * is async; the synchronous replace pass that follows just looks these up). */
async function resolveBarcodeImages(
  tokens: Map<string, BarcodeToken>,
  payload: Record<string, unknown>,
): Promise<Map<string, { dataUri?: string; quietZoneMm?: number; warning?: string }>> {
  const results = new Map<string, { dataUri?: string; quietZoneMm?: number; warning?: string }>();
  await Promise.all(
    Array.from(tokens.values()).map(async (tok) => {
      const value = readPayloadPath(payload, tok.key);
      const text = formatPayloadValue(value);
      if (text == null || text === '') {
        results.set(tok.raw, { warning: `Missing field: ${tok.key}` });
        return;
      }
      try {
        const dataUri = await renderBarcodeDataUri(text, tok.kind, tok.symbology, {
          heightMm: tok.heightMm,
          qrSizeMm: tok.sizeMm,
        });
        results.set(tok.raw, {
          dataUri,
          ...(tok.kind === 'qrcode'
            ? { quietZoneMm: qrGeometry(text, tok.sizeMm ?? 20).quietZoneMm }
            : {}),
        });
      } catch (err) {
        results.set(tok.raw, {
          warning: `Could not render ${tok.kind} for '${tok.key}': ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }),
  );
  return results;
}

/** Native ZPL command for a barcode/QR token. No `^FO` positioning is
 * emitted — exactly like every other ZPL field, the author positions it with
 * their own preceding `^FO x,y`, so `^FO50,50{{barcode:hn}}` works as written.
 * QR uses a device-DPI `^GF` bitmap because native `^BQ` only supports coarse
 * integer module magnification and cannot satisfy physical-size tolerance. */
function zplBarcodeCommand(token: BarcodeToken, value: string, dpi: number): string {
  const escaped = value.replace(/\^/g, '\\^').replace(/~/g, '\\~');
  if (token.kind === 'qrcode') {
    return renderZplQrGraphic(value, token.sizeMm ?? 20, dpi).command;
  }
  // ^BC (Code 128) is the one 1D symbology every ZPL-capable printer supports
  // out of the box; other symbologies chosen on the paper-profile field are
  // still honoured in the preview image, just not in the native ZPL command.
  return `^BCN,60,Y,N,N^FD${escaped}^FS`;
}

/**
 * Where a barcode/QR token's symbol lands on the printed page: an `<img>` at
 * the physical size the operator configured on the paper-profile field — never
 * at whatever raster pixel count bwip-js happened to produce.
 *
 * The markup itself is composed by @printerops/shared's `labelSymbolHtml`,
 * which is also what the paper-profile preview calls with the browser's own
 * symbol: one composer for the paper and the preview, so a 34 mm barcode on the
 * sheet is a 34 mm barcode on screen. The sizes below are the ones the token
 * inherited from the bound paper profile (see `findBarcodeTokens`).
 */
function imgTag(
  dataUri: string,
  kind: 'barcode' | 'qrcode',
  sizeMm?: { heightMm?: number; sizeMm?: number; quietZoneMm?: number },
  widthMm?: number,
  humanReadable?: string,
): string {
  return labelSymbolHtml(dataUri, kind, {
    // QR is square: one side length, taken from the configured symbol size.
    heightMm: kind === 'qrcode' ? (sizeMm?.sizeMm ?? 20) : (sizeMm?.heightMm ?? 12),
    ...(kind === 'barcode' && widthMm != null ? { widthMm } : {}),
    // Four-module quiet zone lives outside the requested symbol; putting it
    // inside the image box would recreate the measured undersize defect.
    ...(sizeMm?.quietZoneMm !== undefined ? { quietZoneMm: sizeMm.quietZoneMm } : {}),
    // The human-readable line lives inside the same fixed barcode box, so it
    // cannot change the bar position or overflow the label edge.
    ...(humanReadable != null ? { humanReadable } : {}),
  });
}

export class SimpleTemplateRenderer implements TemplateRendererPort {
  private cache = new Map<string, CompiledTemplate>();

  async compileTemplate(template: PrintTemplate): Promise<void> {
    const key = `${template.templateCode}:${template.version}`;
    this.cache.set(key, { fields: extractFields(template.content), content: template.content });
  }

  async validateTemplate(template: PrintTemplate): Promise<{ valid: boolean; warnings: string[] }> {
    const warnings: string[] = [];
    if (template.content.includes('<script')) warnings.push('HTML script tags are not allowed');
    if (template.content.includes('eval(')) warnings.push('Raw JavaScript eval is not allowed');
    return { valid: warnings.length === 0, warnings };
  }

  async renderPreview(
    template: PrintTemplate,
    payload: Record<string, unknown>,
    paperProfile: PaperProfile,
    renderOptions?: RenderTransformOverrides,
  ): Promise<TemplatePreview> {
    const t0 = Date.now();
    await this.compileTemplate(template);
    // Each job prints one cell of a multi-column layout, so preview that cell.
    const cell = paperProfileForCell(paperProfile);
    const print = await this.renderPrintPayload(template, payload, cell, renderOptions);
    const useRepeatDirect = template.engine === 'HTML'
      && Boolean(cell.repeatGroups?.length)
      && hasRepeatGroupMarker(template.content);
    const renderedPreview = useRepeatDirect
      ? print.renderedPrintPayload
      : await this.previewMarkup(template, withFieldDefaults(payload, cell), cell, renderOptions);
    return {
      templateCode: template.templateCode,
      paperProfile,
      samplePayload: payload,
      renderedPreview,
      renderedPrintPayload: print.renderedPrintPayload,
      warnings: print.warnings,
      ...(print.renderWarnings ? { renderWarnings: print.renderWarnings } : {}),
      pageCount: print.pageCount ?? 1,
      renderTimeMs: Date.now() - t0,
    };
  }

  async renderPrintPayload(
    template: PrintTemplate,
    payload: Record<string, unknown>,
    paperProfile: PaperProfile,
    renderOptions?: RenderTransformOverrides,
  ): Promise<RenderPrintPayloadResult> {
    const t0 = Date.now();
    const validation = await this.validateTemplate(template);
    const warnings = [...validation.warnings];
    const renderWarnings: TemplateRenderWarning[] = [];

    if (
      template.engine === 'HTML'
      && paperProfile.repeatGroups
      && paperProfile.repeatGroups.length > 0
      && hasRepeatGroupMarker(template.content)
    ) {
      const cell = paperProfileForCell(paperProfile);
      const multi = await renderRepeatGroupHtml(payload, cell, renderOptions);
      warnings.push(...multi.warnings);
      return {
        renderedPrintPayload: multi.html,
        warnings,
        ...(renderWarnings.length > 0 ? { renderWarnings } : {}),
        pageCount: multi.pageCount,
        renderTimeMs: Date.now() - t0,
      };
    }

    if (template.engine !== 'HTML' && paperProfile.repeatGroups && paperProfile.repeatGroups.length > 0) {
      for (const group of paperProfile.repeatGroups) {
        const warning = repeatGroupUnsupportedWarning(template.engine, group.name, group.arrayKey, group.id);
        warnings.push(formatRenderWarning(warning));
        renderWarnings.push(warning);
      }
    }

    payload = withFieldDefaults(payload, paperProfile);
    const tokens = findBarcodeTokens(template.content, paperProfile);
    // A native engine turns objects with its own operands; none of them can turn
    // an arbitrary angle, and only DPL has a field-level rotation here (see
    // renderDatamaxDpl). Anything else that meets a turned field reports it, once
    // per field, instead of printing it upright as if nothing was requested.
    if (template.engine !== 'HTML' && template.engine !== 'DPL') {
      for (const field of templateProfileFields(template.content, tokens, paperProfile)) {
        const turn = normaliseFieldRotation(field.rotation);
        if (turn === 0) continue;
        const warning = fieldRotationUnsupportedWarning(template.engine, field.key, turn);
        warnings.push(formatRenderWarning(warning));
        renderWarnings.push(warning);
      }
    }

    let rendered: string;
    if (template.engine === 'DPL') {
      const dpl = renderDatamaxDpl(template.content, payload, paperProfileForCell(paperProfile), renderOptions);
      rendered = dpl.dpl;
      warnings.push(...dpl.warnings);
      renderWarnings.push(...(dpl.renderWarnings ?? []));
    } else if (tokens.size === 0) {
      const r = renderContent(template.content, payload, template.engine, paperProfile);
      rendered = r.rendered;
      warnings.push(...r.warnings);
    } else if (template.engine === 'HTML') {
      // HTML is genuinely rendered/printed as markup, so embedding the real
      // image IS the print output — not just a preview convenience.
      const images = await resolveBarcodeImages(tokens, payload);
      rendered = this.substituteRaw(template.content, payload, tokens, template.engine, (tok) => {
        const img = images.get(tok.raw);
        if (!img?.dataUri) {
          if (img?.warning) warnings.push(img.warning);
          return '';
        }
        return imgTag(img.dataUri, tok.kind, {
          heightMm: tok.heightMm,
          sizeMm: tok.sizeMm,
          quietZoneMm: img.quietZoneMm,
        }, tok.widthMm, formatPayloadValue(readPayloadPath(payload, tok.key)) ?? '');
      }, paperProfile);
    } else if (template.engine === 'ZPL') {
      // Zebra printers decode ^BC/^BQ natively — emit the real command so it
      // prints as an actual scannable barcode, not the raw text value.
      rendered = this.substituteRaw(template.content, payload, tokens, template.engine, (tok) => {
        const value = readPayloadPath(payload, tok.key);
        const text = formatPayloadValue(value);
        if (text == null) {
          warnings.push(`Missing field: ${tok.key}`);
          return '';
        }
        return zplBarcodeCommand(tok, text, paperProfile.dpi);
      }, paperProfile);
    } else {
      // TSPL / EPL / RAW_TEXT / PDF_LIKE_PREVIEW / JSON_LAYOUT: substitute the
      // plain data value for barcode/qrcode tokens too (same as an ordinary
      // field). TSPL/EPL authors wrap it with their own native BARCODE
      // command exactly as they would with a plain {{field}}; RAW_TEXT/
      // JSON_LAYOUT have no barcode capability to target at all.
      rendered = this.substituteRaw(template.content, payload, tokens, template.engine, (tok) => {
        const value = readPayloadPath(payload, tok.key);
        const text = formatPayloadValue(value);
        if (text == null) {
          warnings.push(`Missing field: ${tok.key}`);
          return '';
        }
        return text;
      }, paperProfile);
    }

    if (template.engine === 'TSPL') {
      // An authored TSPL body with no SIZE/CLS/PRINT is a stream the device
      // buffers and never feeds: the socket write still succeeds, the job says
      // SUCCESS, and no label comes out. Frame it for the profile this job
      // prints on; a template that already frames itself is left untouched.
      const framing = frameTsplLabel(rendered, paperProfile);
      if (framing.added.length > 0) {
        warnings.push(
          `TSPL label framing added: ${framing.added.join(', ')} — the template did not include it.`,
        );
      }
      // The profile is the physical sticker the job is bound to; a template's
      // own SIZE is a copy that goes stale when the template is reused on
      // another roll. Printing at the profile size is what the operator asked
      // for, so the override is applied and named.
      if (framing.sizeOverride) {
        const { authoredWidthMm, authoredHeightMm, widthMm, heightMm } = framing.sizeOverride;
        warnings.push(
          `TSPL SIZE overridden: the template asked for `
          + `${formatMillimetres(authoredWidthMm)} × ${formatMillimetres(authoredHeightMm)} mm `
          + `but the paper profile is ${formatMillimetres(widthMm)} × ${formatMillimetres(heightMm)} mm, `
          + 'so the profile size was printed. Correct the template SIZE if the sticker is larger.',
        );
      }
      // TSPL positions are absolute dots, so a template authored for another
      // roll prints at whatever fraction of this sticker its coordinates cover
      // and the printer clips the rest. Say which of the two is happening.
      if (framing.extent) {
        const { maxXDots, maxYDots, labelWidthDots, labelHeightDots } = framing.extent;
        if (maxXDots > labelWidthDots + 2 || maxYDots > labelHeightDots + 2) {
          warnings.push(
            `TSPL content exceeds the label: coordinates reach ${maxXDots}×${maxYDots} dots but the `
            + `label is ${labelWidthDots}×${labelHeightDots} dots, so the printer clips it. `
            + 'Move the fields inside the label or bind a larger paper profile.',
          );
        } else if (maxXDots < labelWidthDots * 0.6 && maxYDots < labelHeightDots * 0.6) {
          warnings.push(
            `TSPL content only reaches ${maxXDots}×${maxYDots} dots of a ${labelWidthDots}×${labelHeightDots}-dot `
            + `label (${Math.round((maxXDots / labelWidthDots) * 100)}% × `
            + `${Math.round((maxYDots / labelHeightDots) * 100)}%), so the label looks half-empty. `
            + 'TSPL positions are printer dots (dpi ÷ 25.4 dots per millimetre, ≈ 8 at 203 dpi).',
          );
        }
      }
      rendered = framing.payload;
    }

    if (template.engine === 'HTML') {
      // The payload the printer receives: a media-sized page carrying the
      // profile transform once. Embedding the print font makes the printing
      // machine draw the same glyphs the canvas measured.
      rendered = withPrintFontFace(wrapInLabelPage(
        applyShrinkToFit(rendered),
        labelGeometryForProfile(paperProfile, renderOptions),
        { className: 'printops-template-page', fontFamilyCss: PRINT_FONT_FAMILY },
      ));
    }

    return {
      renderedPrintPayload: rendered,
      warnings,
      ...(renderWarnings.length > 0 ? { renderWarnings } : {}),
      pageCount: 1,
      renderTimeMs: Date.now() - t0,
    };
  }

  /** Unescaped substitution used for the actual print payload (raw ZPL/TSPL/
   * text must never be HTML-entity-escaped) and for HTML-engine preview
   * (the author's own markup is intentional and must pass through as-is). */
  private substituteRaw(
    content: string,
    payload: Record<string, unknown>,
    tokens: Map<string, BarcodeToken>,
    engine: string,
    onToken: (tok: BarcodeToken) => string,
    paperProfile?: PaperProfile,
  ): string {
    return content.replace(COMBINED_PATTERN, (raw, _kind, _explicitKey, _symbology, plainKey: string | undefined) => {
      const tok = tokens.get(raw);
      if (tok) return onToken(tok);
      const value = plainKey ? readPayloadPath(payload, plainKey) : undefined;
      const fieldDefault = plainKey
        ? paperProfile?.fields.find((entry) => entry.key.trim() === plainKey)?.defaultValue
        : undefined;
      const text = formatPayloadValue(value) ?? fieldDefault;
      return text == null ? '' : valueText(engine, text);
    });
  }

  /**
   * Builds the dashboard preview markup for a template + sample payload.
   *
   * Barcode/QR tokens ALWAYS render as a real, scannable graphic here —
   * regardless of engine — so an operator can visually verify a ZPL/TSPL
   * label's barcode before publishing, not just squint at raw command text.
   * Everything else is HTML-escaped for safe display (except for the HTML
   * engine, whose own markup is meant to render as-is, matching print mode).
   */
  private async previewMarkup(
    template: PrintTemplate,
    payload: Record<string, unknown>,
    paperProfile: PaperProfile,
    renderOptions?: RenderTransformOverrides,
  ): Promise<string> {
    const tokens = findBarcodeTokens(template.content, paperProfile);
    const images = tokens.size > 0
      ? await resolveBarcodeImages(tokens, payload)
      : new Map<string, { dataUri?: string; quietZoneMm?: number; warning?: string }>();

    const isHtml = template.engine === 'HTML';
    let body: string;

    if (isHtml) {
      body = tokens.size === 0
        ? renderContent(template.content, payload, template.engine, paperProfile).rendered
        : this.substituteRaw(template.content, payload, tokens, template.engine, (tok) => {
          const img = images.get(tok.raw);
          return img?.dataUri ? imgTag(img.dataUri, tok.kind, {
            heightMm: tok.heightMm,
            sizeMm: tok.sizeMm,
            quietZoneMm: img.quietZoneMm,
          }, tok.widthMm, formatPayloadValue(readPayloadPath(payload, tok.key)) ?? '') : '';
        }, paperProfile);
    } else if (tokens.size === 0) {
      body = escapeHtml(renderContent(template.content, payload, template.engine, paperProfile).rendered);
    } else {
      body = '';
      let lastIndex = 0;
      for (const m of template.content.matchAll(COMBINED_PATTERN)) {
        const idx = m.index ?? 0;
        body += escapeHtml(template.content.slice(lastIndex, idx));
        const tok = tokens.get(m[0]);
        if (tok) {
          const img = images.get(tok.raw);
          body += img?.dataUri ? imgTag(img.dataUri, tok.kind, {
            heightMm: tok.heightMm,
            sizeMm: tok.sizeMm,
            quietZoneMm: img.quietZoneMm,
          }, tok.widthMm, formatPayloadValue(readPayloadPath(payload, tok.key)) ?? '') : `<span class="tpl-preview-missing">[${escapeHtml(tok.kind)}: ${escapeHtml(tok.key)}]</span>`;
        } else {
          const plainKey = m[4];
          const value = plainKey ? readPayloadPath(payload, plainKey) : undefined;
          const fieldDefault = plainKey
            ? paperProfile?.fields.find((entry) => entry.key.trim() === plainKey)?.defaultValue
            : undefined;
          body += escapeHtml(formatPayloadValue(value) ?? fieldDefault ?? '');
        }
        lastIndex = idx + m[0].length;
      }
      body += escapeHtml(template.content.slice(lastIndex));
    }

    // One page model for every engine: the page is the media, and the profile's
    // rotation/flip is applied to that page exactly once (see
    // @printerops/shared `resolveLabelGeometry` + `wrapInLabelPage`).
    //
    // The previous code framed the output with the *rotated bounding box*
    // (75 x 100 mm for a quarter turn on a 100 x 75 mm label) while the printer's
    // page stayed 100 x 75 mm. The content was therefore clipped at one edge and
    // shifted — the exact reason a label designed at the canvas corners printed
    // somewhere else and at a different scale.
    const labelGeometry = labelGeometryForProfile(paperProfile, renderOptions);
    if (isHtml) {
      body = wrapInLabelPage(applyShrinkToFit(body), labelGeometry, {
        className: 'printops-template-page',
        fontFamilyCss: PRINT_FONT_FAMILY,
      });
    } else {
      // Command-engine preview text still gets the same page and transform, so a
      // previewed ZPL/TSPL/DPL template is framed exactly like the HTML engine.
      body = wrapInLabelPage(body, labelGeometry, {
        className: 'printops-template-page printops-template-page--text',
        fontFamilyCss: 'monospace',
      });
    }

    // Frame every engine's preview at the paper profile's true physical size
    // (real CSS mm units, box-sizing:border-box, clipped with
    // overflow:hidden) so what's on screen can be trusted as a print-size
    // reference. Previously only the non-HTML engines got this frame, so an
    // HTML template — the very engine the paper-profile "companion
    // template" generator itself produces (see template.routes.ts) —
    // previewed with no page boundary at all.
    //
    // HTML gets a bare same-size box with no padding/border of its own:
    // hand-authored markup, and the companion generator's own
    // `position:relative` box at this exact width/height, both already
    // manage their own spacing — adding padding here would just clip their
    // content instead of framing it.
    return withPrintFontFace(body);
  }
}
