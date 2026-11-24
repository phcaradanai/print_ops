import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../app.js';
import type { JobRepositoryPort, PrinterRepositoryPort } from '@printerops/domain';
import { PRINT_FONT_FAMILY } from '@printerops/shared';

describe('Job Paper Preview API (App PrintOps & Web Control)', () => {
  let app: FastifyInstance;
  let jobRepo: JobRepositoryPort;
  let printerRepo: PrinterRepositoryPort;
  let ownerToken: string;
  let viewerToken: string;
  let devApiKey: string;
  let releasesDirectory: string;

  beforeEach(async () => {
    releasesDirectory = mkdtempSync(join(tmpdir(), 'printops-job-preview-'));
    process.env['PRINTOPS_RELEASES_DIR'] = releasesDirectory;
    process.env['DB_MODE'] = 'memory';
    process.env['PRINTOPS_DEV_SEED'] = 'true';

    const built = await buildApp();
    app = built.app;
    jobRepo = built.jobRepo;
    printerRepo = built.printerRepo;
    devApiKey = built.DEV_API_KEY;

    const ownerRes = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: {
        email: 'sysadmin@printerops.local',
        password: 'Dev-password1!',
      },
    });
    ownerToken = (ownerRes.json() as { token: string }).token;

    const viewerRes = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: {
        email: 'viewer@printerops.local',
        password: 'Dev-password1!',
      },
    });
    viewerToken = (viewerRes.json() as { token: string }).token;
  });

  afterEach(async () => {
    await app.close();
    delete process.env['PRINTOPS_RELEASES_DIR'];
    rmSync(releasesDirectory, { recursive: true, force: true });
  });

  async function seedPaperAndTemplate(opts: {
    paperCode: string;
    templateCode: string;
    engine: 'HTML' | 'ZPL';
    content: string;
  }) {
    const paperRes = await app.inject({
      method: 'POST',
      url: '/api/v1/paper-profiles',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        code: opts.paperCode,
        name: `Paper ${opts.paperCode}`,
        widthMm: 80,
        heightMm: 50,
        marginTopMm: 2,
        marginRightMm: 2,
        marginBottomMm: 2,
        marginLeftMm: 2,
        orientation: 'landscape',
        dpi: 203,
        unit: 'mm',
        fields: [
          { id: 'f1', key: 'patient_name', label: 'Patient', type: 'text', xMm: 4, yMm: 4, fontSize: 10, color: '#000000', align: 'left' },
          { id: 'f2', key: 'hn', label: 'HN', type: 'qrcode', xMm: 42, yMm: 10, qrSizeMm: 18, color: '#000000', align: 'left' },
        ],
      },
    });
    expect(paperRes.statusCode).toBe(201);
    const paper = paperRes.json() as { id: string; code: string };

    const tplRes = await app.inject({
      method: 'POST',
      url: '/api/v1/templates',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        templateCode: opts.templateCode,
        name: `Template ${opts.templateCode}`,
        engine: opts.engine,
        paperProfileId: paper.id,
        content: opts.content,
      },
    });
    expect(tplRes.statusCode).toBe(201);
    const tpl = tplRes.json() as { id: string; templateCode: string };

    const publishRes = await app.inject({
      method: 'POST',
      url: `/api/v1/templates/${tpl.id}/publish`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(publishRes.statusCode).toBe(200);

    return { paper, template: tpl };
  }

  it('returns exact stored HTML paper preview for GET /api/jobs/:id/preview while keeping /api/jobs/:id redacted', async () => {
    const { paper } = await seedPaperAndTemplate({
      paperCode: 'LBL_PREVIEW_80X50',
      templateCode: 'TPL_DRUG_PREVIEW',
      engine: 'HTML',
      content: `<div style="position:relative;width:80mm;height:50mm;font-family:${PRINT_FONT_FAMILY}"><span style="position:absolute;left:4mm;top:4mm">{{patient_name}}</span><span style="position:absolute;left:52mm;top:10mm">{{qrcode:hn}}</span></div>`,
    });

    const printer = await printerRepo.create({
      code: 'PREVIEW_PRINTER_01',
      name: 'Preview Test Printer',
      protocol: 'fake',
      connectionUri: 'fake://preview-1',
      allowedTemplates: [],
      metadata: {},
    });

    const printRes = await app.inject({
      method: 'POST',
      url: '/api/v1/print-jobs',
      headers: { 'x-api-key': devApiKey },
      payload: {
        request_id: 'REQ-PREVIEW-HTML-01',
        source_system: 'HIS',
        printer_code: printer.code,
        template_code: 'TPL_DRUG_PREVIEW',
        payload: { patient_name: 'สมชาย ใจดี', hn: 'HN-6500123' },
        copies: 1,
      },
    });
    expect(printRes.statusCode).toBe(201);
    const { print_job_id: jobId } = printRes.json() as { print_job_id: string };

    // Detail endpoint still redacts renderedPrintPayload
    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/jobs/${jobId}`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect((detailRes.json() as Record<string, unknown>)['renderedPrintPayload']).toBeUndefined();

    // VIEWER can read paper preview (read-only)
    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/jobs/${jobId}/preview`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json() as {
      jobId: string;
      available: boolean;
      source: string;
      renderedPreview?: string;
      engine?: string;
      templateCode?: string;
      paper?: { id?: string; widthMm: number; heightMm: number; dpi?: number };
    };
    expect(preview.jobId).toBe(jobId);
    expect(preview.available).toBe(true);
    expect(preview.source).toBe('stored-html');
    expect(preview.engine).toBe('HTML');
    expect(preview.templateCode).toBe('TPL_DRUG_PREVIEW');
    expect(preview.paper).toMatchObject({
      id: paper.id,
      widthMm: 80,
      heightMm: 50,
      dpi: 203,
    });
    expect(preview.renderedPreview).toContain('สมชาย ใจดี');
    expect(preview.renderedPreview).toContain('width:80mm;height:50mm');
    expect(preview.renderedPreview).toContain('data:image/svg+xml;base64,');
  });

  it('renders visual barcode preview for ZPL template jobs, raw text fallback, and honest PDF unavailable state', async () => {
    await seedPaperAndTemplate({
      paperCode: 'LBL_ZPL_80X50',
      templateCode: 'TPL_ZPL_PREVIEW',
      engine: 'ZPL',
      content: '^XA^FO20,20^FD{{patient_name}}^FS^FO20,60{{qrcode:hn}}^XZ',
    });

    const printer = await printerRepo.create({
      code: 'PREVIEW_PRINTER_01',
      name: 'Preview Test Printer',
      protocol: 'fake',
      connectionUri: 'fake://preview-1',
      allowedTemplates: [],
      metadata: {},
    });

    const zplRes = await app.inject({
      method: 'POST',
      url: '/api/v1/print-jobs',
      headers: { 'x-api-key': devApiKey },
      payload: {
        request_id: 'REQ-PREVIEW-ZPL-01',
        source_system: 'HIS',
        printer_code: printer.code,
        template_code: 'TPL_ZPL_PREVIEW',
        payload: { patient_name: 'Suda Test', hn: 'HN-990011' },
      },
    });
    expect(zplRes.statusCode).toBe(201);
    const { print_job_id: zplJobId } = zplRes.json() as { print_job_id: string };

    const zplPreviewRes = await app.inject({
      method: 'GET',
      url: `/api/jobs/${zplJobId}/preview`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(zplPreviewRes.statusCode).toBe(200);
    const zplPreview = zplPreviewRes.json() as {
      available: boolean;
      source: string;
      engine?: string;
      renderedPreview?: string;
    };
    expect(zplPreview.available).toBe(true);
    expect(zplPreview.source).toBe('rendered-template');
    expect(zplPreview.engine).toBe('ZPL');
    expect(zplPreview.renderedPreview).toContain('Suda Test');
    expect(zplPreview.renderedPreview).toContain('<img src="data:image/');

    // Raw text job with no template
    const rawJob = await jobRepo.create({
      id: 'job_raw_preview_1',
      traceId: 'trace_raw_1',
      correlationId: 'corr_raw_1',
      printerId: printer.id,
      printerCode: printer.code,
      createdBy: 'tester',
      mimeType: 'text/plain',
      copies: 1,
      duplex: false,
      colorMode: 'auto',
      renderedPrintPayload: 'RAW <SCRIPT> RECEIPT LINE 1\nTOTAL: 250 THB',
      metadata: {},
    });
    const rawPreviewRes = await app.inject({
      method: 'GET',
      url: `/api/jobs/${rawJob.id}/preview`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(rawPreviewRes.statusCode).toBe(200);
    const rawPreview = rawPreviewRes.json() as { available: boolean; source: string; renderedPreview?: string };
    expect(rawPreview.available).toBe(true);
    expect(rawPreview.source).toBe('stored-raw');
    expect(rawPreview.renderedPreview).toContain('RAW &lt;SCRIPT&gt; RECEIPT LINE 1');
    expect(rawPreview.renderedPreview).not.toContain('<SCRIPT>');

    // Binary PDF job without HTML preview
    const pdfJob = await jobRepo.create({
      id: 'job_pdf_preview_1',
      traceId: 'trace_pdf_1',
      correlationId: 'corr_pdf_1',
      printerId: printer.id,
      printerCode: printer.code,
      createdBy: 'tester',
      mimeType: 'application/pdf',
      copies: 1,
      duplex: false,
      colorMode: 'auto',
      documentBase64: Buffer.from('%PDF-1.4 fake').toString('base64'),
      metadata: {},
    });
    const pdfPreviewRes = await app.inject({
      method: 'GET',
      url: `/api/jobs/${pdfJob.id}/preview`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(pdfPreviewRes.statusCode).toBe(200);
    expect(pdfPreviewRes.json()).toMatchObject({
      jobId: pdfJob.id,
      available: false,
      source: 'unavailable',
      reasonCode: 'BINARY_PDF_UNSUPPORTED',
    });

    // Unknown job returns 404
    const notFoundRes = await app.inject({
      method: 'GET',
      url: '/api/jobs/non-existent-job/preview',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(notFoundRes.statusCode).toBe(404);
  });

  it('serves Web Control previews via station mirror and control-plane template fallback', async () => {
    const { paper } = await seedPaperAndTemplate({
      paperCode: 'WC_FALLBACK_80X50',
      templateCode: 'TPL_WC_FALLBACK',
      engine: 'HTML',
      content: `<div style="position:relative;width:80mm;height:50mm;font-family:${PRINT_FONT_FAMILY}"><span>{{patient_name}}</span><span>{{hn}}</span></div>`,
    });

    const announced = await app.inject({
      method: 'POST',
      url: '/api/v1/control/announce',
      payload: {
        installationId: 'inst_preview_01',
        hostname: 'ward-station-01',
        platform: 'windows-x64',
        appVersion: '0.1.59',
        schemaVersion: 11,
      },
    });
    expect(announced.statusCode).toBe(200);
    const { deviceId } = announced.json() as { deviceId: string };

    // Sync two remote jobs (no reachable IP on device -> triggers Tier 3 fallback)
    const syncRes = await app.inject({
      method: 'POST',
      url: `/api/v1/control/devices/${deviceId}/jobs`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        jobs: [
          {
            id: 'remote-job-with-tpl',
            deviceId,
            requestId: 'REQ-REMOTE-01',
            printerId: 'p-remote-1',
            printerCode: 'WARD_ZEBRA_1',
            templateCode: 'TPL_WC_FALLBACK',
            paperProfileCode: paper.code,
            status: 'UNVERIFIED',
            copies: 1,
            payload: { patient_name: 'คุณวิไล ใจงาม', hn: 'HN-778899' },
            createdAt: '2026-11-24T06:00:00.000Z',
          },
          {
            id: 'remote-job-missing-tpl',
            deviceId,
            requestId: 'REQ-REMOTE-02',
            printerId: 'p-remote-1',
            printerCode: 'WARD_ZEBRA_1',
            templateCode: 'TPL_ONLY_ON_STATION',
            status: 'SUCCESS',
            copies: 1,
            payload: { patient_name: 'Nobody' },
            createdAt: '2026-11-24T06:05:00.000Z',
          },
        ],
      },
    });
    expect(syncRes.statusCode).toBe(200);

    // Fallback succeeds using Web Control's template + synced job payload (VIEWER allowed via control:read)
    const fallbackRes = await app.inject({
      method: 'GET',
      url: `/api/v1/control/devices/${deviceId}/jobs/remote-job-with-tpl/preview`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(fallbackRes.statusCode).toBe(200);
    const fallback = fallbackRes.json() as {
      available: boolean;
      source: string;
      renderedPreview?: string;
      paper?: { widthMm: number; heightMm: number };
    };
    expect(fallback.available).toBe(true);
    expect(fallback.source).toBe('control-template-fallback');
    expect(fallback.paper).toMatchObject({ widthMm: 80, heightMm: 50 });
    expect(fallback.renderedPreview).toContain('คุณวิไล ใจงาม');
    expect(fallback.renderedPreview).toContain('data:image/svg+xml;base64,');

    // Missing template on Web Control returns honest unavailable response
    const missingRes = await app.inject({
      method: 'GET',
      url: `/api/v1/control/devices/${deviceId}/jobs/remote-job-missing-tpl/preview`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(missingRes.statusCode).toBe(200);
    expect(missingRes.json()).toMatchObject({
      jobId: 'remote-job-missing-tpl',
      available: false,
      source: 'unavailable',
      reasonCode: 'STATION_UNREACHABLE_TEMPLATE_MISSING',
    });

    // Station mirror endpoint GET /api/v1/control/local-jobs/:jobId/preview
    const printers = await printerRepo.findAll();
    const localJob = await jobRepo.create({
      id: 'local_mirror_preview_job',
      traceId: 'trace_mirror_1',
      correlationId: 'corr_mirror_1',
      printerId: printers[0]!.id,
      printerCode: printers[0]!.code,
      createdBy: 'tester',
      mimeType: 'text/html',
      copies: 1,
      duplex: false,
      colorMode: 'auto',
      renderedPrintPayload: '<div style="width:80mm;height:50mm">Station Mirror Label</div>',
      metadata: {
        paperProfile: { widthMm: 80, heightMm: 50, dpi: 203, orientation: 'portrait' },
      },
    });
    const mirrorRes = await app.inject({
      method: 'GET',
      url: `/api/v1/control/local-jobs/${localJob.id}/preview`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(mirrorRes.statusCode).toBe(200);
    expect(mirrorRes.json()).toMatchObject({
      jobId: localJob.id,
      available: true,
      source: 'stored-html',
    });
  });
});
