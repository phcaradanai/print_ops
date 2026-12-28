import { expect, test } from '@playwright/test';
import { installHarness } from './support.js';

const SUMMARY_PROFILE = {
  id: 'pp-summary-repeat',
  code: 'summary',
  name: 'Summary Repeat 75x100',
  widthMm: 75,
  heightMm: 100,
  gapMm: 0,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  dpi: 203,
  orientation: 'portrait',
  unit: 'mm',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  outputPolicy: 'actual',
  repeatGroups: [{
    id: 'rg_items',
    name: 'รายการยา',
    arrayKey: 'items',
    rowPitchMm: 4.5,
    rowsPerPage: 12,
    direction: 'auto',
  }],
  fields: [
    { id: 'pg', key: '$page', label: 'Page', defaultValue: '', prefix: 'หน้า ', type: 'text', xMm: 8, yMm: 20, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
    { id: 'tp', key: '$total_pages', label: 'Total', defaultValue: '', prefix: '/ ', type: 'text', xMm: 8, yMm: 10, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
    { id: 'seq', repeatGroupId: 'rg_items', key: '$row_index', label: 'ลำดับ', defaultValue: '', type: 'text', xMm: 21.1, yMm: 96.2, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
    { id: 'drug', repeatGroupId: 'rg_items', key: 'drug_name', label: 'ชื่อยา', defaultValue: '', type: 'text', xMm: 21.1, yMm: 77.9, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270, displayWidthMm: 66, shrinkToFit: true },
  ],
  createdAt: '2026-12-28T00:00:00.000Z',
  updatedAt: '2026-12-28T00:00:00.000Z',
};

const SAMPLE_PAYLOAD_15 = JSON.stringify({
  items: Array.from({ length: 15 }, (_, idx) => ({ drug_name: `Drug ${idx + 1}` })),
}, null, 2);

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
] as const;

for (const locale of ['en', 'th'] as const) {
  test(`repeating row ghost rows and 2-page print preview (${locale})`, async ({ page }) => {
    await installHarness(page, {
      locale,
      api: async (url, route, method) => {
        const path = url.pathname.replace(/^\/api/, '');
        if (path === '/v1/paper-profiles' && method === 'GET') {
          await route.fulfill({ json: [SUMMARY_PROFILE] });
          return true;
        }
        if (path === `/v1/paper-profiles/${SUMMARY_PROFILE.id}/artwork`) {
          await route.fulfill({ status: 404, json: { error: 'ARTWORK_NOT_FOUND' } });
          return true;
        }
        if (path === '/v1/printers' && method === 'GET') {
          await route.fulfill({ json: [] });
          return true;
        }
        return false;
      },
    });

    await page.setViewportSize(VIEWPORTS[0]);
    await page.goto('/paper-profiles');
    const row = page.locator('table tbody tr', { hasText: 'Summary Repeat 75x100' }).first();
    await row.locator('button').first().click();
    await expect(page.locator('.pp-studio')).toBeVisible();

    // Ghost rows render 11 copies (rowsPerPage 12 - 1) per member column on the canvas.
    await expect(page.locator('[data-repeat-source-field="seq"]')).toHaveCount(11);
    await expect(page.locator('[data-repeat-source-field="drug"]')).toHaveCount(11);

    // Open Sample JSON preview disclosure and paste 15 items.
    const sampleSummary = locale === 'en' ? 'Sample JSON preview' : 'ข้อมูล JSON ตัวอย่างสำหรับพรีวิว';
    await page.getByText(sampleSummary).click();
    await page.getByLabel(sampleSummary).fill(SAMPLE_PAYLOAD_15);

    // Switch to Split View so Print Preview shows pagination controls next to the canvas.
    const splitLabel = locale === 'en' ? 'Split View' : 'มุมมองแยก';
    const splitTab = page.getByRole('tab', { name: splitLabel });
    await splitTab.click();

    const pagination = page.getByTestId('print-preview-pagination');
    await expect(pagination).toBeVisible();
    await expect(pagination).toContainText(locale === 'en' ? 'Page 1 / 2' : 'หน้า 1 / 2');

    const previewFrame = page.locator('iframe[data-printops-preview-html="true"]');
    const page1Src = await previewFrame.getAttribute('srcdoc');
    expect(page1Src).toContain('Drug 1');
    expect(page1Src).toContain('Drug 12');

    await pagination.getByRole('button', { name: locale === 'en' ? 'Next' : 'ถัดไป' }).click();
    await expect(pagination).toContainText(locale === 'en' ? 'Page 2 / 2' : 'หน้า 2 / 2');
    const page2Src = await previewFrame.getAttribute('srcdoc');
    expect(page2Src).toContain('Drug 13');
    expect(page2Src).toContain('Drug 15');

    // No horizontal overflow at 1440, 1024, or 390.
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${locale} ${vp.width}x${vp.height} overflow`).toBeLessThanOrEqual(1);
    }
  });

  test(`JobPaperPreviewDialog preserves data-printops-page and paginates 2 pages (${locale})`, async ({ page }) => {
    const multipageHtml = [
      '<section data-printops-page="1"><div data-printops-label-page="true"><span>Page 1 · Drug 1</span><span>Drug 12</span></div></section>',
      '<section data-printops-page="2"><div data-printops-label-page="true"><span>Page 2 · Drug 13</span><span>Drug 15</span></div></section>',
    ].join('');

    await installHarness(page, {
      locale,
      role: 'VIEWER',
      api: async (url, route, method) => {
        const path = url.pathname.replace(/^\/api/, '');
        if (path === '/jobs' && method === 'GET') {
          await route.fulfill({
            json: [{
              id: 'job-multipage-001',
              requestId: 'REQ-MULTI-001',
              printerId: 'p1',
              printerCode: 'ZEBRA_OPD_01',
              runnerId: 'runner-1',
              status: 'SUCCESS',
              copies: 1,
              templateCode: 'summary',
              mimeType: 'text/html',
              payload: { items: JSON.parse(SAMPLE_PAYLOAD_15).items },
              createdAt: '2026-12-28T06:00:00.000Z',
              completedAt: '2026-12-28T06:00:01.000Z',
            }],
          });
          return true;
        }
        if (path === '/jobs/job-multipage-001/preview' && method === 'GET') {
          await route.fulfill({
            json: {
              jobId: 'job-multipage-001',
              available: true,
              source: 'stored-html',
              renderedPreview: multipageHtml,
              engine: 'HTML',
              templateCode: 'summary',
              mimeType: 'text/html',
              paper: {
                id: SUMMARY_PROFILE.id,
                code: SUMMARY_PROFILE.code,
                name: SUMMARY_PROFILE.name,
                widthMm: SUMMARY_PROFILE.widthMm,
                heightMm: SUMMARY_PROFILE.heightMm,
                orientation: SUMMARY_PROFILE.orientation,
                dpi: SUMMARY_PROFILE.dpi,
              },
              warnings: [],
            },
          });
          return true;
        }
        return false;
      },
    });

    await page.setViewportSize(VIEWPORTS[0]);
    await page.goto('/jobs');
    await expect(page.locator('.ui-data-table-frame')).toBeVisible();

    const previewBtnLabel = locale === 'th' ? 'ตัวอย่างกระดาษ' : 'Preview paper';
    await page.getByRole('button', { name: previewBtnLabel }).first().click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const pagination = dialog.locator('.wcj-paper-preview-pagination');
    await expect(pagination).toBeVisible();
    await expect(pagination).toContainText(locale === 'en' ? 'Page 1 / 2' : 'หน้า 1 / 2');

    const sheet = dialog.locator('.wcj-paper-preview-sheet');
    await expect(sheet).toContainText('Drug 12');
    await expect(sheet).not.toContainText('Drug 13');
    await expect(sheet.locator('[data-printops-label-page="true"]')).toHaveCount(1);

    await pagination.getByRole('button', { name: locale === 'en' ? 'Next' : 'ถัดไป' }).click();
    await expect(pagination).toContainText(locale === 'en' ? 'Page 2 / 2' : 'หน้า 2 / 2');
    await expect(sheet).toContainText('Drug 13');
    await expect(sheet).toContainText('Drug 15');
    await expect(sheet).not.toContainText('Drug 12');
  });
}
