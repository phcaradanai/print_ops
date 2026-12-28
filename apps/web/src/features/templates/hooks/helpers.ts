import type { ReactNode } from 'react';
import { qrQuietZoneMm, renderBarcodeSvg, type BarcodeKind, type BarcodeSymbology } from '../../../lib/barcode.js';
import type { PaperProfileOption, SampleMode } from '../model/types.js';
import {
  formatPayloadValue,
  getOrientedPaperGeometry,
  hasRepeatGroupMarker,
  readPayloadPath,
  RenderPageLimitExceededError,
  renderLabelPagesHtml,
  resolveRenderTransform,
  resolveRenderTransformFrame,
  wrapHtmlWithRenderTransform,
  writePayloadPath,
  type LabelDesignProfile,
} from '@printerops/shared';

export const ENGINES = ['RAW_TEXT', 'DPL', 'ZPL', 'HTML', 'JSON_LAYOUT', 'TSPL', 'EPL', 'PDF_LIKE_PREVIEW'] as const;

export type TemplateIconName =
  | 'back' | 'barcode' | 'braces' | 'check' | 'close' | 'code' | 'delete'
  | 'duplicate' | 'edit' | 'expand' | 'label' | 'more'
  | 'next' | 'pdf' | 'plus' | 'preview' | 'printer' | 'qrcode' | 'refresh'
  | 'save' | 'search' | 'sortAsc' | 'sortDesc' | 'terminal' | 'text';

export const ENGINE_ICON: Record<typeof ENGINES[number], TemplateIconName> = {
  RAW_TEXT: 'text',
  DPL: 'printer',
  ZPL: 'label',
  HTML: 'code',
  JSON_LAYOUT: 'braces',
  TSPL: 'printer',
  EPL: 'terminal',
  PDF_LIKE_PREVIEW: 'pdf',
};

const DEFAULT_BARCODE_HEIGHT_MM = 12;
const DEFAULT_BARCODE_WIDTH_MM = 28;
const DEFAULT_QR_SIZE_MM = 20;
const COMBINED_PREVIEW_PATTERN = /\{\{\s*(?:(barcode|qrcode)\s*:\s*([a-zA-Z0-9_.\-\[\]*$]+)|([a-zA-Z0-9_.\-\[\]*$]+))\s*\}\}/g;

function isDynamicArrayKey(key: string): boolean {
  return key.includes('*') || key.includes('[]');
}

function setSampleValue(payload: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  return isDynamicArrayKey(key) ? { ...payload, [key]: value } : writePayloadPath(payload, key, value);
}

export function placeholdersOf(content: string): string[] {
  return Array.from(new Set(
    Array.from(content.matchAll(COMBINED_PREVIEW_PATTERN))
      .map((match) => match[2] ?? match[3] ?? '')
      .filter(Boolean),
  ));
}

function defaultSampleFor(key: string): string {
  const now = new Date();
  switch (key) {
    case 'label': return 'TEST Sample Label';
    case 'barcode': return '123456789012';
    case 'date': return now.toLocaleDateString();
    case 'time': return now.toLocaleTimeString();
    case 'seq': return '0001';
    case 'hn_masked': return 'HN***';
    default: return key.toUpperCase();
  }
}

export function buildSample(
  mode: SampleMode,
  content: string,
  profile?: PaperProfileOption,
): Record<string, unknown> {
  if (mode === 'empty') return {};
  let payload: Record<string, unknown> = {};
  if (mode === 'profile') {
    if (!profile) return {};
    const group = profile.repeatGroups?.[0];
    for (const field of profile.fields ?? []) {
      if (group && field.repeatGroupId === group.id) continue;
      if (field.key && !field.key.startsWith('$')) {
        payload = setSampleValue(payload, field.key, field.defaultValue || field.label || field.key);
      }
    }
    if (group && group.arrayKey) {
      const members = (profile.fields ?? []).filter((f) => f.repeatGroupId === group.id);
      const makeRow = (n: number) => Object.fromEntries(
        members
          .filter((f) => f.key && !f.key.startsWith('$'))
          .map((f) => [f.key, f.defaultValue || f.label || `${f.key} ${n}`]),
      );
      payload = writePayloadPath(payload, group.arrayKey, [makeRow(1), makeRow(2)]);
    }
    return payload;
  }
  const fieldsByKey = new Map((profile?.fields ?? []).filter((field) => field.key).map((field) => [field.key, field]));
  for (const key of placeholdersOf(content)) {
    const field = fieldsByKey.get(key);
    payload = setSampleValue(
      payload,
      key,
      field ? (field.defaultValue || field.label || defaultSampleFor(key)) : defaultSampleFor(key),
    );
  }
  for (const extra of ['label', 'barcode', 'date', 'time', 'seq', 'hn_masked']) {
    if (!(extra in payload)) payload = setSampleValue(payload, extra, defaultSampleFor(extra));
  }
  return payload;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function localPreview(
  content: string,
  engine: string,
  sample: Record<string, unknown>,
  profile?: PaperProfileOption,
): string {
  function resolveToken(explicitKind: BarcodeKind | undefined, key: string): { html: string; raw: boolean } {
    const field = profile?.fields.find((f) => f.key === key);
    const kind = explicitKind ?? (field?.type === 'barcode' || field?.type === 'qrcode' ? field.type : undefined);
    const raw = readPayloadPath(sample, key) ?? (key in sample ? sample[key] : undefined);
    const value = formatPayloadValue(raw) ?? field?.defaultValue;
    if (kind) {
      if (value == null) return { html: `[${kind}: ${key}]`, raw: false };
      const svg = renderBarcodeSvg(String(value), kind, field?.barcodeSymbology);
      if (svg) {
        const heightMm = kind === 'qrcode' ? (field?.qrSizeMm ?? DEFAULT_QR_SIZE_MM) : (field?.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM);
        const widthMm = kind === 'qrcode' ? heightMm : (field ? (field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM) : undefined);
        const widthCss = widthMm != null ? `${widthMm}mm` : 'auto';
        const quietMm = kind === 'qrcode' ? (qrQuietZoneMm(String(value), heightMm) ?? 0) : 0;
        const sizedSvg = svg.replace('<svg ', `<svg style="display:block;height:100%;width:100%;object-fit:contain" `);
        return {
          html: `<span class="tpl-preview-barcode" style="display:inline-block;height:${heightMm}mm;width:${widthCss};padding:${quietMm}mm;background:#fff;line-height:0;vertical-align:middle">${sizedSvg}</span>`,
          raw: true,
        };
      }
      return { html: `[${kind}: ${String(value)}]`, raw: false };
    }
    return { html: value ?? '', raw: false };
  }

  const isHtml = engine === 'HTML';
  if (
    isHtml
    && profile?.widthMm
    && profile?.heightMm
    && profile.repeatGroups
    && profile.repeatGroups.length > 0
    && hasRepeatGroupMarker(content)
  ) {
    try {
      const rendered = renderLabelPagesHtml(profile as unknown as LabelDesignProfile, {
        values: sample,
        fallbackToLabel: true,
        applyFormat: true,
        renderSymbol: (req) => {
          const svg = renderBarcodeSvg(req.value, req.kind, req.symbology as BarcodeSymbology | undefined);
          if (!svg) return undefined;
          const bytes = new TextEncoder().encode(svg);
          let binary = '';
          for (const byte of bytes) binary += String.fromCharCode(byte);
          const quietZoneMm = req.kind === 'qrcode' ? qrQuietZoneMm(req.value, req.heightMm) : undefined;
          return {
            image: `data:image/svg+xml;base64,${btoa(binary)}`,
            ...(quietZoneMm !== undefined ? { quietZoneMm } : {}),
          };
        },
      });
      return rendered.html;
    } catch (error) {
      if (error instanceof RenderPageLimitExceededError) {
        return `<div style="padding:4mm;font-family:sans-serif;font-size:10pt;color:#92400e;background:#fef3c7">${escapeHtml(error.message)}</div>`;
      }
      throw error;
    }
  }
  let body: string;

  if (isHtml) {
    // Values are data, escaped like the server's print render; only barcode markup is raw.
    body = content.replace(COMBINED_PREVIEW_PATTERN, (_raw, kind: BarcodeKind | undefined, explicitKey: string | undefined, plainKey: string | undefined) => {
      const token = resolveToken(kind, (explicitKey ?? plainKey)!);
      return token.raw ? token.html : escapeHtml(token.html).replace(/\r\n|\r|\n/g, '<br>');
    });
  } else {
    let out = '';
    let lastIndex = 0;
    for (const m of content.matchAll(COMBINED_PREVIEW_PATTERN)) {
      const idx = m.index ?? 0;
      out += escapeHtml(content.slice(lastIndex, idx));
      const key = (m[2] ?? m[3])!;
      const { html, raw } = resolveToken(m[1] as BarcodeKind | undefined, key);
      out += raw ? html : escapeHtml(html);
      lastIndex = idx + m[0].length;
    }
    out += escapeHtml(content.slice(lastIndex));
    body = `<pre class="tpl-preview-raw">${out}</pre>`;
  }

  // Same real-physical-size frame as the server-rendered preview (see
  // previewMarkup() in simple-template-renderer.ts) — without this, the
  // LOCAL (unsaved-draft) preview never had any page-size reference at all,
  // for either engine. That matters here specifically: this is what renders
  // while actively editing a template, before there's anything saved to
  // fetch a server preview for. No paper profile selected yet means no real
  // size to frame against, so fall back to the unframed body as before.
  if (profile?.widthMm && profile?.heightMm) {
    // A multi-column profile prints one cell per job (paperProfileForCell on the server).
    const cell = profile.layout && profile.layout.columns > 1 ? profile.layout : null;
    const geometry = getOrientedPaperGeometry({
      widthMm: cell ? cell.cellWidthMm : profile.widthMm,
      heightMm: cell ? cell.cellHeightMm : profile.heightMm,
      marginTopMm: cell ? 0 : profile.marginTopMm ?? 0,
      marginRightMm: cell ? 0 : profile.marginRightMm ?? 0,
      marginBottomMm: cell ? 0 : profile.marginBottomMm ?? 0,
      marginLeftMm: cell ? 0 : profile.marginLeftMm ?? 0,
      orientation: profile.orientation ?? (profile.widthMm > profile.heightMm ? 'landscape' : 'portrait'),
    });
    const transform = resolveRenderTransform(profile);
    const transformFrame = resolveRenderTransformFrame(geometry.widthMm, geometry.heightMm, transform);
    const previewBody = isHtml
      ? wrapHtmlWithRenderTransform(body, geometry.widthMm, geometry.heightMm, transform)
      : body;
    const frameStyle = isHtml
      ? `width:${transformFrame.width}mm;height:${transformFrame.height}mm;background:#fff;overflow:hidden;box-sizing:border-box`
      : `width:${geometry.widthMm}mm;height:${geometry.heightMm}mm;border:1px solid #111;background:#fff;padding:4mm;overflow:hidden;box-sizing:border-box`;
    return `<div style="${frameStyle}">${previewBody}</div>`;
  }
  return body;
}
