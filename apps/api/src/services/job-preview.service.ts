import type {
  ControlSyncedJob,
  Job,
  JobPreviewPaperInfo,
  JobPreviewResponse,
  PaperProfile,
  PaperProfileRepositoryPort,
  PrintTemplate,
  PrintTemplateRepositoryPort,
  RenderTransformOverrides,
  TemplateRendererPort,
} from '@printerops/domain';
import { paperProfileForCell } from '@printerops/domain';
import {
  getOrientedPaperGeometry,
  readRenderTransformOverrides,
  resolveRenderTransform,
  resolveRenderTransformFrame,
  withPrintFontFace,
} from '@printerops/shared';
import { extractSafeJobPayload } from '../routes/job-redaction.js';

const PREVIEWABLE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
]);

const TEXT_LIKE_MIMES = new Set([
  'text/plain',
  'application/zpl',
  'application/tspl',
  'application/dpl',
  'application/epl',
  'application/raw_text',
  'application/json_layout',
]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function finitePositive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function finiteNonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function stripInjectedPrintFontStyle(html: string): string {
  return html.replace(/<style\b[^>]*data-printops-font[^>]*>[\s\S]*?<\/style>/gi, '');
}

function extractBodyContent(html: string): string {
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  return bodyMatch ? bodyMatch[1]! : html;
}

function extractTransformFrameDimensions(html: string): { widthMm: number; heightMm: number } | undefined {
  const frameTag = /<div\b[^>]*data-printops-transform-frame\s*=\s*["']true["'][^>]*style\s*=\s*["']([^"']+)["']/i.exec(html)
    ?? /<div\b[^>]*style\s*=\s*["']([^"']+)["'][^>]*data-printops-transform-frame\s*=\s*["']true["']/i.exec(html);
  if (!frameTag) return undefined;
  const style = frameTag[1] ?? '';
  const widthMatch = /(?:^|;)\s*width\s*:\s*([0-9]+(?:\.[0-9]+)?)mm/i.exec(style);
  const heightMatch = /(?:^|;)\s*height\s*:\s*([0-9]+(?:\.[0-9]+)?)mm/i.exec(style);
  const widthMm = widthMatch ? Number(widthMatch[1]) : NaN;
  const heightMm = heightMatch ? Number(heightMatch[1]) : NaN;
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm) || widthMm <= 0 || heightMm <= 0) {
    return undefined;
  }
  return { widthMm, heightMm };
}

function readRenderWarnings(metadata: Record<string, unknown> | undefined): string[] {
  const raw = metadata?.['renderWarnings'];
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function transformOverridesForJob(job: Pick<Job, 'rotate' | 'flipHorizontal' | 'flipVertical'> & { metadata?: Record<string, unknown> }): RenderTransformOverrides {
  const metadataOverrides = readRenderTransformOverrides(job.metadata);
  return {
    ...metadataOverrides,
    ...(metadataOverrides.rotate === undefined && job.rotate !== undefined ? { rotate: job.rotate } : {}),
    ...(metadataOverrides.flipHorizontal === undefined && job.flipHorizontal !== undefined
      ? { flipHorizontal: job.flipHorizontal }
      : {}),
    ...(metadataOverrides.flipVertical === undefined && job.flipVertical !== undefined
      ? { flipVertical: job.flipVertical }
      : {}),
  };
}

function paperInfoFromProfile(
  paper: PaperProfile,
  overrides?: RenderTransformOverrides,
): JobPreviewPaperInfo {
  const cell = paperProfileForCell(paper);
  const oriented = getOrientedPaperGeometry(cell);
  const frame = resolveRenderTransformFrame(
    oriented.widthMm,
    oriented.heightMm,
    resolveRenderTransform(cell, overrides),
  );
  return {
    id: paper.id,
    code: paper.code,
    name: paper.name,
    widthMm: frame.width,
    heightMm: frame.height,
    orientation: paper.orientation,
    dpi: paper.dpi,
    marginTopMm: paper.marginTopMm,
    marginRightMm: paper.marginRightMm,
    marginBottomMm: paper.marginBottomMm,
    marginLeftMm: paper.marginLeftMm,
  };
}

function paperInfoFromMetadata(
  metadata: Record<string, unknown> | undefined,
  overrides?: RenderTransformOverrides,
): JobPreviewPaperInfo | undefined {
  const snap = asRecord(metadata?.['paperProfile']);
  if (!snap) return undefined;

  const geometry = asRecord(snap['geometry']);
  const layout = asRecord(geometry?.['layout']);
  const columns = typeof layout?.['columns'] === 'number' ? layout['columns'] : 1;
  const rawWidth = columns > 1 ? finitePositive(layout?.['cellWidthMm']) : finitePositive(snap['widthMm']);
  const rawHeight = columns > 1 ? finitePositive(layout?.['cellHeightMm']) : finitePositive(snap['heightMm']);
  if (!rawWidth || !rawHeight) return undefined;

  const orientation = snap['orientation'] === 'landscape' ? 'landscape' : 'portrait';
  const oriented = getOrientedPaperGeometry({
    widthMm: rawWidth,
    heightMm: rawHeight,
    orientation,
    marginTopMm: finiteNonNegative(snap['marginTopMm']) ?? 0,
    marginRightMm: finiteNonNegative(snap['marginRightMm']) ?? 0,
    marginBottomMm: finiteNonNegative(snap['marginBottomMm']) ?? 0,
    marginLeftMm: finiteNonNegative(snap['marginLeftMm']) ?? 0,
  });
  const frame = resolveRenderTransformFrame(
    oriented.widthMm,
    oriented.heightMm,
    resolveRenderTransform(
      {
        rotation: typeof snap['rotation'] === 'number' ? snap['rotation'] : 0,
        flipHorizontal: snap['flipHorizontal'] === true,
        flipVertical: snap['flipVertical'] === true,
      },
      overrides,
    ),
  );
  return {
    id: typeof snap['paperProfileId'] === 'string' ? snap['paperProfileId'] : undefined,
    code: typeof snap['code'] === 'string' ? snap['code'] : undefined,
    name: typeof snap['name'] === 'string' ? snap['name'] : undefined,
    widthMm: frame.width,
    heightMm: frame.height,
    orientation,
    dpi: finitePositive(snap['dpi']),
    marginTopMm: finiteNonNegative(snap['marginTopMm']),
    marginRightMm: finiteNonNegative(snap['marginRightMm']),
    marginBottomMm: finiteNonNegative(snap['marginBottomMm']),
    marginLeftMm: finiteNonNegative(snap['marginLeftMm']),
  };
}

function syntheticPaperFromInfo(info: JobPreviewPaperInfo): PaperProfile {
  const now = new Date(0);
  return {
    id: info.id ?? 'job-snapshot-paper',
    code: info.code ?? 'JOB_SNAPSHOT',
    name: info.name ?? 'Job Paper Snapshot',
    widthMm: info.widthMm,
    heightMm: info.heightMm,
    marginTopMm: info.marginTopMm ?? 0,
    marginRightMm: info.marginRightMm ?? 0,
    marginBottomMm: info.marginBottomMm ?? 0,
    marginLeftMm: info.marginLeftMm ?? 0,
    orientation: info.orientation ?? 'portrait',
    dpi: info.dpi ?? 203,
    unit: 'mm',
    fields: [],
    createdAt: now,
    updatedAt: now,
  };
}

function looksLikeHtml(content: string, mimeType?: string, engine?: string): boolean {
  if (mimeType?.toLowerCase().startsWith('text/html')) return true;
  if (engine === 'HTML') return true;
  const trimmed = content.trimStart();
  return /^<(?:!doctype|html|head|body|div|table|section|article|span|p|style)\b/i.test(trimmed);
}

function wrapHtmlInPaperFrame(html: string, paper?: JobPreviewPaperInfo): string {
  const cleanBody = stripInjectedPrintFontStyle(extractBodyContent(html));
  // Multi-page documents carry their own per-page section frames; wrapping them
  // in a single fixed-height overflow:hidden box would clip pages 2+.
  if (/<section\b[^>]*\bdata-printops-page=/i.test(cleanBody)) {
    return withPrintFontFace(
      `<div style="display:flex;flex-direction:column;gap:4mm;background:transparent;box-sizing:border-box">${cleanBody}</div>`,
    );
  }
  const frameStyle = paper
    ? `width:${paper.widthMm}mm;height:${paper.heightMm}mm;background:#fff;overflow:hidden;box-sizing:border-box`
    : `min-width:80mm;max-width:210mm;min-height:40mm;background:#fff;padding:4mm;box-sizing:border-box`;
  return withPrintFontFace(`<div style="${frameStyle}">${cleanBody}</div>`);
}

function wrapRawTextInPaperFrame(rawText: string, paper?: JobPreviewPaperInfo): string {
  const frameStyle = paper
    ? `width:${paper.widthMm}mm;height:${paper.heightMm}mm;border:1px solid #111;background:#fff;padding:4mm;font-family:monospace;white-space:pre-wrap;overflow:hidden;box-sizing:border-box`
    : `min-width:80mm;max-width:140mm;border:1px solid #111;background:#fff;padding:4mm;font-family:monospace;white-space:pre-wrap;overflow-wrap:anywhere;box-sizing:border-box`;
  return `<div style="${frameStyle}">${escapeHtml(rawText)}</div>`;
}

export class JobPreviewService {
  constructor(
    private readonly templates: PrintTemplateRepositoryPort,
    private readonly papers: PaperProfileRepositoryPort,
    private readonly renderer: TemplateRendererPort,
  ) {}

  async renderForJob(job: Job): Promise<JobPreviewResponse> {
    const templateCode = job.resolvedTemplateCode ?? job.templateCode;
    const overrides = transformOverridesForJob(job);
    const hasOverrides = Object.keys(overrides).length > 0;
    const storedWarnings = readRenderWarnings(job.metadata);

    const template = templateCode
      ? await this.templates.findByCode(templateCode)
      : undefined;

    const paper = await this.resolvePaperProfile(job.paperProfileId, template, job.metadata);
    const metaPaperInfo = paperInfoFromMetadata(job.metadata, overrides);
    let paperInfo: JobPreviewPaperInfo | undefined = paper
      ? paperInfoFromProfile(paper, overrides)
      : metaPaperInfo;

    // 1. Exact historical HTML snapshot when the job stored rendered HTML.
    //    Using renderedPrintPayload preserves what THIS job actually printed,
    //    even if the template was edited or deleted afterwards.
    if (job.renderedPrintPayload && looksLikeHtml(job.renderedPrintPayload, job.mimeType, template?.engine)) {
      if (!paperInfo) {
        const frameDims = extractTransformFrameDimensions(job.renderedPrintPayload);
        if (frameDims) {
          paperInfo = {
            widthMm: frameDims.widthMm,
            heightMm: frameDims.heightMm,
          };
        }
      }
      return {
        jobId: job.id,
        available: true,
        source: 'stored-html',
        renderedPreview: wrapHtmlInPaperFrame(job.renderedPrintPayload, paperInfo),
        engine: template?.engine ?? 'HTML',
        templateCode,
        mimeType: job.mimeType,
        paper: paperInfo,
        warnings: storedWarnings,
      };
    }

    // 2. Template-backed job (ZPL/TSPL/DPL/EPL/RAW_TEXT or HTML without stored
    //    renderedPrintPayload): render via SimpleTemplateRenderer.renderPreview
    //    so barcode/QR tokens render as real visual graphics in the exact paper box.
    if (template) {
      const effectivePaper = paper ?? (paperInfo ? syntheticPaperFromInfo(paperInfo) : undefined);
      if (effectivePaper) {
        const payload = extractSafeJobPayload(job);
        const preview = hasOverrides
          ? await this.renderer.renderPreview(template, payload, effectivePaper, overrides)
          : await this.renderer.renderPreview(template, payload, effectivePaper);
        return {
          jobId: job.id,
          available: true,
          source: 'rendered-template',
          renderedPreview: preview.renderedPreview,
          engine: template.engine,
          templateCode: template.templateCode,
          mimeType: job.mimeType,
          paper: paperInfoFromProfile(effectivePaper, overrides),
          warnings: preview.warnings,
        };
      }
    }

    // 3. Stored image document (PNG/JPEG/GIF/WebP/SVG base64).
    const normalizedMime = (job.mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (job.documentBase64 && PREVIEWABLE_IMAGE_MIMES.has(normalizedMime)) {
      const cleanB64 = job.documentBase64.replace(/\s+/g, '');
      const frameStyle = paperInfo
        ? `width:${paperInfo.widthMm}mm;height:${paperInfo.heightMm}mm;background:#fff;overflow:hidden;box-sizing:border-box;display:flex;align-items:center;justify-content:center`
        : `max-width:100%;background:#fff;padding:4mm;box-sizing:border-box`;
      return {
        jobId: job.id,
        available: true,
        source: 'stored-image',
        renderedPreview: `<div style="${frameStyle}"><img src="data:${normalizedMime};base64,${cleanB64}" alt="Printed document" style="display:block;max-width:100%;max-height:100%;object-fit:contain" /></div>`,
        templateCode,
        mimeType: job.mimeType,
        paper: paperInfo,
        warnings: storedWarnings,
      };
    }

    // 4. Stored raw text / native command stream (when template is unavailable or
    //    job was submitted directly without a template).
    if (job.renderedPrintPayload && job.renderedPrintPayload.trim().length > 0) {
      return {
        jobId: job.id,
        available: true,
        source: 'stored-raw',
        renderedPreview: wrapRawTextInPaperFrame(job.renderedPrintPayload, paperInfo),
        engine: template?.engine,
        templateCode,
        mimeType: job.mimeType,
        paper: paperInfo,
        warnings: storedWarnings,
      };
    }

    if (job.documentBase64 && (normalizedMime === 'text/html' || TEXT_LIKE_MIMES.has(normalizedMime))) {
      const decoded = Buffer.from(job.documentBase64, 'base64').toString('utf8');
      if (decoded.trim().length > 0) {
        const isHtmlDoc = looksLikeHtml(decoded, normalizedMime);
        return {
          jobId: job.id,
          available: true,
          source: isHtmlDoc ? 'stored-html' : 'stored-raw',
          renderedPreview: isHtmlDoc
            ? wrapHtmlInPaperFrame(decoded, paperInfo)
            : wrapRawTextInPaperFrame(decoded, paperInfo),
          engine: isHtmlDoc ? 'HTML' : template?.engine,
          templateCode,
          mimeType: job.mimeType,
          paper: paperInfo,
          warnings: storedWarnings,
        };
      }
    }

    // 5. Binary PDF or job with no previewable content.
    if (normalizedMime === 'application/pdf') {
      return {
        jobId: job.id,
        available: false,
        source: 'unavailable',
        templateCode,
        mimeType: job.mimeType,
        paper: paperInfo,
        warnings: storedWarnings,
        reasonCode: 'BINARY_PDF_UNSUPPORTED',
        reason: 'This job printed a binary PDF document, which cannot be rendered in the paper preview.',
      };
    }

    return {
      jobId: job.id,
      available: false,
      source: 'unavailable',
      templateCode,
      mimeType: job.mimeType,
      paper: paperInfo,
      warnings: storedWarnings,
      reasonCode: 'NO_PREVIEW_CONTENT',
      reason: 'No rendered document or template is available to preview for this job.',
    };
  }

  /**
   * Fallback preview for Web Control when a remote station cannot be reached
   * directly over HTTP: reconstructs the paper proof from the control plane's
   * own template/paper-profile catalog and the synced job's payload.
   */
  async renderForSyncedJob(job: ControlSyncedJob): Promise<JobPreviewResponse> {
    const templateCode = job.resolvedTemplateCode ?? job.templateCode;
    if (!templateCode) {
      return {
        jobId: job.id,
        available: false,
        source: 'unavailable',
        warnings: [],
        reasonCode: 'STATION_UNREACHABLE_NO_TEMPLATE',
        reason: 'The station could not be reached for the printed snapshot, and this job has no template code.',
      };
    }

    const template = await this.templates.findByCode(templateCode);
    if (!template) {
      return {
        jobId: job.id,
        available: false,
        source: 'unavailable',
        templateCode,
        warnings: [],
        reasonCode: 'STATION_UNREACHABLE_TEMPLATE_MISSING',
        reason: `The station could not be reached, and template '${templateCode}' is not stored on Web Control.`,
      };
    }

    const paper = await this.resolvePaperProfile(
      job.paperProfileId,
      template,
      job.paperProfileCode ? { code_profile: job.paperProfileCode } : undefined,
    );
    if (!paper) {
      return {
        jobId: job.id,
        available: false,
        source: 'unavailable',
        engine: template.engine,
        templateCode: template.templateCode,
        warnings: [],
        reasonCode: 'STATION_UNREACHABLE_PAPER_MISSING',
        reason: `Template '${templateCode}' has no matching paper profile on Web Control.`,
      };
    }

    const overrides = transformOverridesForJob(job);
    const hasOverrides = Object.keys(overrides).length > 0;
    const payload = job.payload ?? {};
    const preview = hasOverrides
      ? await this.renderer.renderPreview(template, payload, paper, overrides)
      : await this.renderer.renderPreview(template, payload, paper);

    return {
      jobId: job.id,
      available: true,
      source: 'control-template-fallback',
      renderedPreview: preview.renderedPreview,
      engine: template.engine,
      templateCode: template.templateCode,
      paper: paperInfoFromProfile(paper, overrides),
      warnings: preview.warnings,
    };
  }

  private async resolvePaperProfile(
    paperProfileId: string | undefined,
    template: PrintTemplate | undefined,
    metadata: Record<string, unknown> | undefined,
  ): Promise<PaperProfile | undefined> {
    if (paperProfileId) {
      const found = await this.papers.findById(paperProfileId);
      if (found) return found;
    }
    if (template?.paperProfileId) {
      const found = await this.papers.findById(template.paperProfileId);
      if (found) return found;
    }
    const metaPaper = asRecord(metadata?.['paperProfile']);
    const codeCandidate =
      (typeof metadata?.['code_profile'] === 'string' && metadata['code_profile'].trim())
      || (typeof metaPaper?.['code'] === 'string' && metaPaper['code'].trim())
      || undefined;
    if (codeCandidate) {
      const found = await this.papers.findByCode(codeCandidate);
      if (found) return found;
    }
    return undefined;
  }
}
