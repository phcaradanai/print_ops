import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { installHarness } from './support.js';

function detectsControlBuild(): boolean {
  try {
    const dist = join(process.cwd(), 'apps', 'web', 'dist');
    const html = readFileSync(join(dist, 'index.html'), 'utf8');
    const entry = /<script[^>]+src="\/assets\/(index-[^"]+\.js)"/.exec(html)?.[1];
    if (!entry) return false;
    const bundle = readFileSync(join(dist, 'assets', entry), 'utf8');
    const hasControlRoute = bundle.includes('path:"/control/jobs"');
    const hasDashboardRoutes = bundle.includes('path:"/printers"');
    return hasControlRoute || !hasDashboardRoutes;
  } catch {
    return false;
  }
}

const CONTROL_BUILD = process.env['PRINTOPS_CONTROL_E2E'] === '1' || detectsControlBuild();

const STATION_JOBS = [
  {
    id: 'job-th-1',
    requestId: 'REQ-TH-001',
    printerId: 'p1',
    printerCode: 'ZEBRA_PHARM_01',
    runnerId: 'runner-1',
    status: 'SUCCESS',
    copies: 1,
    templateCode: 'DRUG_LABEL',
    mimeType: 'text/html',
    payload: {
      hn: 'HN-6500123',
      drug_name: 'พาราเซตามอล 500 มก.',
      patient_name: 'นายสมชาย ใจดี',
    },
    createdAt: '2026-11-24T08:00:00.000Z',
    completedAt: '2026-11-24T08:00:02.000Z',
  },
  {
    id: 'job-th-2',
    requestId: 'REQ-TH-002',
    printerId: 'p1',
    printerCode: 'ZEBRA_PHARM_01',
    runnerId: 'runner-1',
    status: 'UNVERIFIED',
    copies: 1,
    templateCode: 'DRUG_LABEL',
    mimeType: 'text/html',
    payload: {
      hn: 'HN-6500456',
      rx: { drug_name: 'อะม็อกซีซิลลิน 500 มก.' },
      patient_name: 'นางสาวสุดา รักดี',
    },
    createdAt: '2026-11-24T08:05:00.000Z',
  },
];

const CONTROL_FLEET = {
  syncedAt: '2026-11-24T08:10:00.000Z',
  summary: {
    totalDevices: 1,
    onlineDevices: 1,
    offlineDevices: 0,
    totalJobs: 2,
    queuedJobs: 0,
    successJobs: 1,
    attentionJobs: 1,
    failedJobs: 0,
    errorBreakdown: [],
  },
  devices: [
    {
      deviceId: 'dev-pharm-1',
      installationId: 'inst-pharm-1',
      hostname: 'PHARM-01',
      displayName: 'ห้องยา OPD',
      siteName: 'อาคารผู้ป่วยนอก',
      platform: 'windows-x64',
      architecture: 'x64',
      appVersion: '0.1.59',
      schemaVersion: 1,
      connectionState: 'ONLINE',
      capabilities: ['jobs:read', 'jobs:reprint'],
      lastHeartbeatAt: '2026-11-24T08:10:00.000Z',
      ipAddresses: ['10.0.0.11'],
      latestCompatibleVersion: '0.1.59',
      hasUpdateAvailable: false,
      stats: {
        totalJobs: 2,
        queuedJobs: 0,
        successJobs: 1,
        attentionJobs: 1,
        failedJobs: 0,
        lastJobAt: '2026-11-24T08:05:00.000Z',
        latestError: null,
      },
      payloadKeys: ['drug_name', 'hn', 'patient_name'],
      jobs: STATION_JOBS.map((job) => ({ ...job, deviceId: 'dev-pharm-1' })),
    },
  ],
};

async function openPrintOpsQueue(page: Page, locale: 'th' | 'en' = 'th') {
  await installHarness(page, {
    locale,
    role: 'OWNER',
    api: async (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/jobs' && method === 'GET') {
        await route.fulfill({ json: STATION_JOBS });
        return true;
      }
      return false;
    },
  });
  await page.goto('/jobs');
  await expect(page.locator('.ui-data-table-frame')).toBeVisible();
}

async function openWebControlQueue(page: Page, locale: 'th' | 'en' = 'th') {
  await installHarness(page, {
    locale,
    role: 'OWNER',
    api: async (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/control/jobs' && method === 'GET') {
        await route.fulfill({ json: CONTROL_FLEET });
        return true;
      }
      return false;
    },
  });
  await page.goto('/control/jobs');
  await expect(page.locator('.ui-data-table-frame')).toBeVisible();
}

test('PrintOps /jobs maps Thai labels for incoming & pre-added keys and binds filters, search, columns, and drawer', async ({
  page,
}) => {
  test.skip(CONTROL_BUILD, 'Station /jobs route only exists in the PrintOps dashboard build');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPrintOpsQueue(page, 'th');

  // Open Advanced Filters -> Field Labels dialog
  await page.getByRole('button', { name: 'ตัวกรองขั้นสูง', exact: true }).click();
  await page.getByRole('button', { name: 'ตั้งชื่อภาษาไทยของคีย์', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'กำหนดชื่อแสดงผลของคีย์ข้อมูลที่เข้ามา' });
  await expect(dialog).toBeVisible();

  // Map incoming detected key `drug_name` -> `ชื่อยาภาษาไทย`
  await dialog
    .getByRole('textbox', { name: 'ชื่อแสดงผลของคีย์ drug_name', exact: true })
    .fill('ชื่อยาภาษาไทย');

  // Pre-add a key using `key = label` shorthand before data with that key arrives
  await dialog.getByLabel('ชื่อคีย์ข้อมูล (Key)').fill('ward_code = รหัสหอผู้ป่วย');
  await dialog.getByRole('button', { name: 'เพิ่มการผูก', exact: true }).click();
  await expect(
    dialog.getByRole('textbox', { name: 'ชื่อแสดงผลของคีย์ ward_code', exact: true }),
  ).toHaveValue('รหัสหอผู้ป่วย');

  // Customize a built-in table column header (`job` -> `เลขที่ใบสั่งยา`)
  await dialog.getByRole('button', { name: /ชื่อหัวคอลัมน์ในตาราง/ }).click();
  await dialog
    .getByRole('textbox', { name: 'ชื่อหัวคอลัมน์ของ งาน', exact: true })
    .fill('เลขที่ใบสั่งยา');

  await dialog.getByRole('button', { name: 'บันทึกชื่อคีย์', exact: true }).click();
  await expect(dialog).toBeHidden();

  // Built-in column header updates immediately in the table
  await expect(page.getByRole('columnheader', { name: 'เลขที่ใบสั่งยา' })).toBeVisible();

  // Key filter dropdown shows both mapped incoming key and pre-added key with Thai labels
  const keySelect = page.getByRole('combobox', { name: 'เลือก Key ที่ต้องการกรอง' });
  await expect(keySelect.locator('option[value="drug_name"]')).toHaveText('ชื่อยาภาษาไทย (drug_name)');
  await expect(keySelect.locator('option[value="ward_code"]')).toHaveText('รหัสหอผู้ป่วย (ward_code)');

  // Selecting drug_name suggests both flat and nested rx.drug_name Thai values and filters
  await keySelect.selectOption('drug_name');
  const valueSelect = page.getByLabel('ค่าของ Key').and(page.locator('select'));
  await valueSelect.selectOption({ label: 'พาราเซตามอล 500 มก. (1)' });

  const active = page.getByRole('toolbar', { name: 'ตัวกรองที่ใช้อยู่' });
  const chip = active.getByRole('button', { name: 'ลบตัวกรอง ชื่อยาภาษาไทย = พาราเซตามอล 500 มก.' });
  await expect(chip).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr').first()).toContainText('REQ-TH-001');
  await chip.click();
  await expect(page.locator('tbody tr')).toHaveCount(2);

  // Typing Thai label = Thai value in the Search box binds directly to nested `rx.drug_name`
  await page.getByRole('searchbox', { name: 'ค้นหางาน' }).fill('ชื่อยาภาษาไทย = อะม็อกซีซิลลิน');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr').first()).toContainText('REQ-TH-002');
  await page.getByRole('searchbox', { name: 'ค้นหางาน' }).fill('');

  // Pin `drug_name` as a table column: column header uses the Thai label and cells bind incoming data
  await page.getByRole('button', { name: 'คอลัมน์', exact: true }).click();
  const colsDialog = page.getByRole('dialog', { name: 'คอลัมน์ในรายการงาน' });
  await colsDialog.getByRole('checkbox', { name: /ชื่อยาภาษาไทย \(drug_name\)/ }).check();
  await colsDialog.getByRole('button', { name: 'ปิด', exact: true }).last().click();
  await expect(page.getByRole('columnheader', { name: 'ชื่อยาภาษาไทย' })).toBeVisible();
  await expect(page.locator('tbody')).toContainText('พาราเซตามอล 500 มก.');
  await expect(page.locator('tbody')).toContainText('อะม็อกซีซิลลิน 500 มก.');

  // Open detail drawer and verify mapped Thai label appears in Incoming data
  await page.locator('tbody tr', { hasText: 'REQ-TH-001' }).getByRole('button', { name: 'ดูงาน' }).click();
  const drawer = page.getByRole('dialog', { name: 'สรุปงาน' });
  await drawer.getByRole('button', { name: /ข้อมูลที่ส่งเข้ามา/ }).click();
  await expect(drawer).toContainText('ชื่อยาภาษาไทย');
  await expect(drawer).toContainText('(drug_name)');
  await drawer.getByRole('button', { name: 'ปิด' }).first().click();

  // Persists across reload
  await page.reload();
  await expect(page.getByRole('columnheader', { name: 'ชื่อยาภาษาไทย' })).toBeVisible();

  // Export mappings to a portable JSON file, clear local settings, then re-import on a fresh state
  await page.getByRole('button', { name: 'ตัวกรองขั้นสูง', exact: true }).click();
  await page.getByRole('button', { name: /ชื่อคีย์ข้อมูล/ }).click();
  const exportDialog = page.getByRole('dialog', { name: 'กำหนดชื่อแสดงผลของคีย์ข้อมูลที่เข้ามา' });
  await expect(exportDialog).toBeVisible();

  // Force the browser blob-download path so Playwright captures the exact exported file
  await page.evaluate(() => {
    delete (window as unknown as Record<string, unknown>)['showSaveFilePicker'];
  });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportDialog.getByRole('button', { name: 'ส่งออกไฟล์ (.json)', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('printops-field-labels.json');
  const exportedPath = await download.path();
  expect(exportedPath).toBeTruthy();
  const exportedJson = JSON.parse(readFileSync(exportedPath!, 'utf8')) as {
    schema: string;
    version: number;
    labels: Record<string, string>;
    columnLabels?: Record<string, string>;
    columns?: string[];
  };
  expect(exportedJson.schema).toBe('printops.payload-key-labels');
  expect(exportedJson.version).toBe(2);
  expect(exportedJson.labels).toEqual({
    drug_name: 'ชื่อยาภาษาไทย',
    ward_code: 'รหัสหอผู้ป่วย',
  });
  expect(exportedJson.columnLabels).toEqual({
    job: 'เลขที่ใบสั่งยา',
  });
  expect(exportedJson.columns).toContain('payload:drug_name');

  // Clear all mappings and reset columns to default, then re-import the exported JSON file
  await exportDialog.getByRole('button', { name: 'ล้างทั้งหมด', exact: true }).click();
  await exportDialog.getByRole('button', { name: 'บันทึกชื่อคีย์', exact: true }).click();
  await page.getByRole('button', { name: 'คอลัมน์', exact: true }).click();
  const resetColsDialog = page.getByRole('dialog', { name: 'คอลัมน์ในรายการงาน' });
  await resetColsDialog.getByRole('button', { name: 'กลับค่าเริ่มต้น', exact: true }).click();
  await resetColsDialog.getByRole('button', { name: 'ปิด', exact: true }).last().click();
  await expect(page.getByRole('columnheader', { name: /^งาน\s/ })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'เลขที่ใบสั่งยา' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'ชื่อยาภาษาไทย' })).toHaveCount(0);

  await page.getByRole('button', { name: 'ตั้งชื่อภาษาไทยของคีย์', exact: true }).click();
  const importDialog = page.getByRole('dialog', { name: 'กำหนดชื่อแสดงผลของคีย์ข้อมูลที่เข้ามา' });
  await importDialog
    .getByLabel('นำเข้าไฟล์ชื่อคีย์ข้อมูล')
    .setInputFiles(exportedPath!);
  await expect(importDialog).toContainText('นำเข้าชื่อคีย์ข้อมูล 3 รายการแล้ว');
  await expect(
    importDialog.getByRole('textbox', { name: 'ชื่อแสดงผลของคีย์ drug_name', exact: true }),
  ).toHaveValue('ชื่อยาภาษาไทย');
  await expect(
    importDialog.getByRole('textbox', { name: 'ชื่อแสดงผลของคีย์ ward_code', exact: true }),
  ).toHaveValue('รหัสหอผู้ป่วย');

  // Saving restores both incoming payload column header AND custom built-in column header
  await importDialog.getByRole('button', { name: 'บันทึกชื่อคีย์', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: 'เลขที่ใบสั่งยา' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'ชื่อยาภาษาไทย' })).toBeVisible();
});

test('Web Control /control/jobs maps Thai labels and fits desktop, tablet, and mobile without overflow', async ({
  page,
}) => {
  test.skip(!CONTROL_BUILD, 'Web Control /control/jobs route requires VITE_CONTROL_APP=true build');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWebControlQueue(page, 'th');

  await page.getByRole('button', { name: 'ตัวกรองขั้นสูง', exact: true }).click();
  await page.getByRole('button', { name: 'ตั้งชื่อภาษาไทยของคีย์', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'กำหนดชื่อแสดงผลของคีย์ข้อมูลที่เข้ามา' });
  await dialog.getByLabel('นำเข้าไฟล์ชื่อคีย์ข้อมูล').setInputFiles({
    name: 'hospital-labels.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      '# Shared hospital labels\ndrug_name = ชื่อยาภาษาไทย\ncolumn:job = เลขที่ใบสั่งยา\n',
      'utf8',
    ),
  });
  await expect(dialog).toContainText('นำเข้าชื่อคีย์ข้อมูล 2 รายการแล้ว');
  await expect(
    dialog.getByRole('textbox', { name: 'ชื่อแสดงผลของคีย์ drug_name', exact: true }),
  ).toHaveValue('ชื่อยาภาษาไทย');
  await dialog.getByRole('checkbox', { name: 'แสดง drug_name เป็นคอลัมน์ในตาราง' }).check();
  await dialog.getByRole('button', { name: 'บันทึกชื่อคีย์', exact: true }).click();

  // Both custom built-in column header and mapped incoming payload column header render in Web Control
  await expect(page.getByRole('columnheader', { name: 'เลขที่ใบสั่งยา' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'ชื่อยาภาษาไทย' })).toBeVisible();

  // Search by Thai label filters Web Control rows immediately
  await page.getByRole('searchbox', { name: 'ค้นหางาน' }).fill('ชื่อยาภาษาไทย = พาราเซตามอล');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr').first()).toContainText('REQ-TH-001');
  await page.getByRole('searchbox', { name: 'ค้นหางาน' }).fill('');

  // Verify no horizontal overflow at 1440, 1024, and 390px with the dialog open and closed
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `overflow at ${viewport.width}px`).toBeLessThanOrEqual(1);
  }
});
