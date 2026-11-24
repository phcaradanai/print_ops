import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { PaperProfile, PrintTemplate } from '@printerops/domain';
import { PRINT_FONT_FAMILY } from '@printerops/shared';
import { SimpleTemplateRenderer } from '../../api/src/infra/template/simple-template-renderer.js';
import { hasHorizontalPageScroll, installHarness } from './support.js';

function detectsControlBuild(): boolean {
  const assetsDir = join(process.cwd(), 'apps', 'web', 'dist', 'assets');
  try {
    for (const file of readdirSync(assetsDir)) {
      if (!file.endsWith('.js')) continue;
      const bundle = readFileSync(join(assetsDir, file), 'utf8');
      if (bundle.includes('path:"/control/jobs"')) return true;
    }
  } catch {
    return false;
  }
  return false;
}

const IS_CONTROL_BUILD = detectsControlBuild();

const now = new Date(0);
const PAPER: PaperProfile = {
  id: 'paper-preview-e2e',
  code: 'DRUG_80X50',
  name: 'สติกเกอร์ยา 80×50 มม.',
  widthMm: 80,
  heightMm: 50,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  fields: [],
  createdAt: now,
  updatedAt: now,
};

const TEMPLATE: PrintTemplate = {
  id: 'tpl-preview-e2e',
  templateCode: 'DRUG_LABEL_V1',
  name: 'Drug Label',
  engine: 'HTML',
  paperProfileId: PAPER.id,
  version: 1,
  status: 'PUBLISHED',
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: now,
  updatedAt: now,
  content:
    `<div style="position:relative;width:80mm;height:50mm;font-family:${PRINT_FONT_FAMILY};line-height:1.25">` +
    '<div style="position:absolute;left:4mm;top:4mm;font-size:11pt;font-weight:700">{{patient_name}}</div>' +
    '<div style="position:absolute;left:4mm;top:14mm;font-size:9pt">HN: {{hn}} · {{drug_name}}</div>' +
    '<div style="position:absolute;left:54mm;top:24mm">{{qrcode:hn}}</div>' +
    '</div>',
};

async function buildMockPreview(source: 'stored-html' | 'control-template-fallback') {
  const rendered = await new SimpleTemplateRenderer().renderPreview(
    TEMPLATE,
    { patient_name: 'นายสมชาย ใจดี', hn: 'HN-6500123', drug_name: 'Paracetamol 500mg' },
    PAPER,
  );
  return {
    jobId: 'job-preview-001',
    available: true,
    source,
    renderedPreview: rendered.renderedPreview,
    engine: 'HTML',
    templateCode: TEMPLATE.templateCode,
    mimeType: 'text/html',
    paper: {
      id: PAPER.id,
      code: PAPER.code,
      name: PAPER.name,
      widthMm: PAPER.widthMm,
      heightMm: PAPER.heightMm,
      orientation: PAPER.orientation,
      dpi: PAPER.dpi,
    },
    warnings: [],
  };
}

test.describe('App PrintOps Job Queue paper preview (/jobs)', () => {
  test.skip(IS_CONTROL_BUILD, 'App PrintOps /jobs route only exists in the standard dashboard build');

  for (const locale of ['th', 'en'] as const) {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ] as const) {
      test(`opens printed paper preview from row and drawer at ${viewport.width}px (${locale})`, async ({ page }) => {
        const previewPayload = await buildMockPreview('stored-html');
        const jobs = [
          {
            id: 'job-preview-001',
            requestId: 'REQ-PAPER-001',
            printerId: 'p1',
            printerCode: 'ZEBRA_OPD_01',
            runnerId: 'runner-1',
            status: 'SUCCESS',
            copies: 2,
            templateCode: TEMPLATE.templateCode,
            mimeType: 'text/html',
            payload: { patient_name: 'นายสมชาย ใจดี', hn: 'HN-6500123' },
            createdAt: '2026-11-24T06:00:00.000Z',
            completedAt: '2026-11-24T06:00:01.000Z',
          },
          {
            id: 'job-preview-pdf',
            requestId: 'REQ-PAPER-PDF',
            printerId: 'p2',
            printerCode: 'LASER_A4_01',
            runnerId: 'runner-1',
            status: 'SUCCESS',
            copies: 1,
            mimeType: 'application/pdf',
            createdAt: '2026-11-24T05:50:00.000Z',
          },
        ];

        await page.setViewportSize(viewport);
        await installHarness(page, {
          locale,
          role: 'VIEWER',
          api: async (url, route, method) => {
            const path = url.pathname.replace(/^\/api/, '');
            if (path === '/jobs' && method === 'GET') {
              await route.fulfill({ json: jobs });
              return true;
            }
            if (path === '/jobs/job-preview-001/preview' && method === 'GET') {
              await route.fulfill({ json: previewPayload });
              return true;
            }
            if (path === '/jobs/job-preview-pdf/preview' && method === 'GET') {
              await route.fulfill({
                json: {
                  jobId: 'job-preview-pdf',
                  available: false,
                  source: 'unavailable',
                  mimeType: 'application/pdf',
                  warnings: [],
                  reasonCode: 'BINARY_PDF_UNSUPPORTED',
                },
              });
              return true;
            }
            return false;
          },
        });

        await page.goto('/jobs');
        await expect(page.locator('.ui-data-table-frame')).toBeVisible();

        const previewBtnLabel = locale === 'th' ? 'ตัวอย่างกระดาษ' : 'Preview paper';
        const viewBtnLabel = locale === 'th' ? 'ดูงาน' : 'View job';
        const closeLabel = locale === 'th' ? 'ปิด' : 'Close';

        // 1. Open paper preview directly from the queue row
        await page.getByRole('button', { name: previewBtnLabel }).first().click();

        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        const sheet = dialog.locator('.wcj-paper-preview-sheet');
        await expect(sheet.getByText('นายสมชาย ใจดี')).toBeVisible();
        await expect(sheet.getByText('HN: HN-6500123 · Paracetamol 500mg')).toBeVisible();
        await expect.poll(() =>
          sheet.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
        ).toBe(true);

        // Zoom controls work without overflowing horizontally
        const zoomInLabel = locale === 'th' ? 'ขยาย' : 'Zoom in';
        await dialog.getByRole('button', { name: zoomInLabel }).click();
        expect(await hasHorizontalPageScroll(page)).toBe(false);

        mkdirSync('artifacts/browser/job-paper-preview', { recursive: true });
        await page.screenshot({
          path: `artifacts/browser/job-paper-preview/app-queue-${viewport.width}-${locale}.png`,
          fullPage: true,
        });

        await dialog.getByRole('button', { name: closeLabel }).last().click();
        await expect(dialog).toBeHidden();

        // 2. Open preview from inside JobDetailDrawer (only check on 1440px to keep suite fast)
        if (viewport.width === 1440) {
          await page.getByRole('button', { name: viewBtnLabel }).first().click();
          const drawer = page.locator('.wcj-detail-drawer');
          await expect(drawer).toBeVisible();
          await drawer.getByRole('button', { name: previewBtnLabel }).click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await expect(page.locator('.wcj-paper-preview-sheet').getByText('นายสมชาย ใจดี')).toBeVisible();
          await page.getByRole('dialog').getByRole('button', { name: closeLabel }).last().click();

          // 3. Honest unavailable state for binary PDF job
          await page.getByRole('button', { name: previewBtnLabel }).nth(1).click();
          const unavailableTitle = locale === 'th' ? 'ไม่สามารถแสดงตัวอย่างกระดาษได้' : 'Paper preview is unavailable';
          await expect(page.getByRole('dialog').getByText(unavailableTitle)).toBeVisible();
          await page.getByRole('dialog').getByRole('button', { name: closeLabel }).last().click();
        }
      });
    }
  }
});

test.describe('Web Control Incoming Jobs paper preview (/control/jobs)', () => {
  test.skip(!IS_CONTROL_BUILD, 'Web Control /control/jobs only exists in the VITE_CONTROL_APP=true build');

  for (const locale of ['th', 'en'] as const) {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ] as const) {
      test(`opens printed paper preview on /control/jobs at ${viewport.width}px (${locale})`, async ({ page }) => {
        const previewPayload = await buildMockPreview('control-template-fallback');
        const fleet = {
          generatedAt: '2026-11-24T06:10:00.000Z',
          totals: {
            devices: 1,
            onlineDevices: 1,
            totalJobs: 1,
            activeJobs: 0,
            failedJobs: 0,
            unverifiedJobs: 1,
            successJobs: 0,
          },
          errorBreakdown: [],
          devices: [
            {
              deviceId: 'dev-opd-1',
              installationId: 'inst-opd-1',
              hostname: 'opd-pc-01',
              displayName: 'OPD Counter #1',
              siteId: 'clinic-fl2',
              connectionState: 'ONLINE',
              appVersion: '0.1.59',
              lastHeartbeatAt: '2026-11-24T06:09:00.000Z',
              counts: { total: 1, active: 0, success: 0, failed: 0, unverified: 1 },
              errorBreakdown: [],
              jobs: [
                {
                  id: 'job-preview-001',
                  deviceId: 'dev-opd-1',
                  requestId: 'REQ-WC-001',
                  printerId: 'p1',
                  printerCode: 'ZEBRA_OPD_01',
                  templateCode: TEMPLATE.templateCode,
                  status: 'UNVERIFIED',
                  copies: 1,
                  payload: { patient_name: 'นายสมชาย ใจดี', hn: 'HN-6500123' },
                  createdAt: '2026-11-24T06:00:00.000Z',
                },
              ],
            },
          ],
        };

        await page.setViewportSize(viewport);
        await installHarness(page, {
          locale,
          role: 'VIEWER',
          api: async (url, route, method) => {
            if (url.pathname === '/api/v1/control/jobs' && method === 'GET') {
              await route.fulfill({ json: fleet });
              return true;
            }
            if (url.pathname === '/api/v1/control/devices/dev-opd-1/jobs/job-preview-001/preview' && method === 'GET') {
              await route.fulfill({ json: previewPayload });
              return true;
            }
            return false;
          },
        });

        await page.goto('/control/jobs');
        await expect(page.locator('.ui-data-table-frame')).toBeVisible();

        const previewBtnLabel = locale === 'th' ? 'ตัวอย่างกระดาษ' : 'Preview paper';
        const closeLabel = locale === 'th' ? 'ปิด' : 'Close';

        await page.getByRole('button', { name: previewBtnLabel }).first().click();

        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByText('OPD Counter #1')).toBeVisible();
        await expect(dialog.locator('.wcj-paper-preview-sheet').getByText('นายสมชาย ใจดี')).toBeVisible();
        const fallbackNote = locale === 'th'
          ? 'ไม่สามารถติดต่อเครื่องปลายทางโดยตรงได้'
          : 'The station could not be reached directly';
        await expect(dialog.getByText(fallbackNote)).toBeVisible();
        expect(await hasHorizontalPageScroll(page)).toBe(false);

        mkdirSync('artifacts/browser/job-paper-preview', { recursive: true });
        await page.screenshot({
          path: `artifacts/browser/job-paper-preview/web-control-${viewport.width}-${locale}.png`,
          fullPage: true,
        });

        await dialog.getByRole('button', { name: closeLabel }).last().click();
        await expect(dialog).toBeHidden();
      });
    }
  }
});
