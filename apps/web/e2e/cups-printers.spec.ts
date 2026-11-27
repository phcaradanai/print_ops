import { expect, test } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

const printer = {
  id: 'epson',
  name: 'epsonL6580',
  code: 'CUPS_epsonL6580',
  protocol: 'cups',
  isActive: true,
};

const copy = {
  en: {
    addDialog: 'Add CUPS printer',
    tabAdd: 'Add printer',
    tabQueues: 'Existing queues',
    tabConnection: 'Connection',
    serverAddress: 'Server address',
    connect: 'Connect and save',
    queue: 'CUPS queue',
    register: 'Register queue',
    guide: 'CUPS setup guide',
    guideBack: 'Back to CUPS setup',
    findRange: 'Printer address, range or CIDR',
    search: 'Search',
    createQueue: 'Create queue',
    mode: 'Add method',
    modeAddress: 'Enter the printer address (IP or device URI)',
    deviceUri: 'Device URI',
    manualQueue: 'Queue name (optional)',
    driverSearch: 'Search installed drivers',
    driverFind: 'Find',
    driver: 'Selected driver',
    addToCups: 'Add printer to CUPS',
    needSetup: 'Set up the connection first',
    goToConnection: 'Go to connection settings',
  },
  th: {
    addDialog: 'เพิ่มเครื่องพิมพ์ CUPS',
    tabAdd: 'เพิ่มเครื่องพิมพ์',
    tabQueues: 'คิวที่มีอยู่',
    tabConnection: 'การเชื่อมต่อ',
    serverAddress: 'ที่อยู่เซิร์ฟเวอร์',
    connect: 'เชื่อมต่อและบันทึก',
    queue: 'คิว CUPS',
    register: 'ลงทะเบียนคิว',
    guide: 'วิธีตั้งค่า CUPS',
    guideBack: 'กลับไปตั้งค่า CUPS',
    findRange: 'ที่อยู่เครื่องพิมพ์ ช่วง IP หรือ CIDR',
    search: 'ค้นหา',
    createQueue: 'สร้างคิว',
    mode: 'วิธีเพิ่มเครื่องพิมพ์',
    modeAddress: 'ระบุที่อยู่เครื่องพิมพ์ (IP หรือ device URI)',
    deviceUri: 'ที่อยู่เครื่องพิมพ์ (Device URI)',
    manualQueue: 'ชื่อคิว (ไม่บังคับ)',
    driverSearch: 'ค้นหาไดรเวอร์ที่ติดตั้ง',
    driverFind: 'ค้นหา',
    driver: 'ไดรเวอร์ที่เลือก',
    addToCups: 'เพิ่มเครื่องพิมพ์เข้า CUPS',
    needSetup: 'ตั้งค่าการเชื่อมต่อก่อน',
    goToConnection: 'ไปที่การตั้งค่าการเชื่อมต่อ',
  },
} as const;

for (const locale of ['en', 'th'] as const) {
  const text = copy[locale];
  for (const width of [1440, 1024, 390]) {
    test(`register a CUPS queue from Printers (${locale}, ${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      let registered = false;
      let server = 'old-cups:631';
      await installHarness(page, { locale, api: async (url, route, method) => {
        if (url.pathname === '/api/v1/print-flow/runtime-architecture') {
          await route.fulfill({ json: { runtimeMode: 'linux-server' } });
        } else if (url.pathname === '/api/printers') {
          await route.fulfill({ json: registered ? [printer] : [] });
        } else if (url.pathname === '/api/printers/cups-server') {
          if (method === 'PUT') server = route.request().postDataJSON().server;
          await route.fulfill({ json: { server } });
        } else if (url.pathname === '/api/printers/cups-admin') {
          await route.fulfill({ json: { configured: true, user: 'print', source: 'file' } });
        } else if (url.pathname === '/api/printers/cups-queues') {
          await route.fulfill({ json: server === 'cups:631' ? [{ name: printer.name, registered }] : [] });
        } else if (url.pathname === '/api/printers/cups-queues/epsonL6580' && method === 'POST') {
          registered = true;
          await route.fulfill({ status: 201, json: printer });
        } else return false;
        return true;
      } });

      await page.goto('/printers');
      await page.getByRole('button', { name: text.addDialog }).click();
      const dialog = page.getByRole('dialog', { name: text.addDialog });

      // The dialog opens on the task (add printer), not on setup.
      await expect(dialog.getByRole('tab', { name: text.tabAdd })).toHaveAttribute('aria-selected', 'true');
      await expect(dialog.getByRole('tab', { name: text.tabQueues })).toBeVisible();

      // Connection settings live on their own tab.
      await dialog.getByRole('tab', { name: text.tabConnection }).click();
      const serverField = dialog.getByRole('textbox', { name: text.serverAddress });
      await expect(serverField).toHaveValue('old-cups:631');
      await serverField.fill('cups:631');

      await dialog.getByRole('button', { name: text.guide }).click();
      const guide = page.getByRole('dialog', { name: text.guide });
      await expect(guide.getByRole('listitem')).toHaveCount(4);
      await expect(guide.getByText(/IPP Everywhere/)).toBeVisible();
      expect(await hasHorizontalPageScroll(page)).toBe(false);
      await guide.getByRole('button', { name: text.guideBack }).click();
      await expect(guide).toBeHidden();
      await expect(serverField).toHaveValue('cups:631');
      await dialog.getByRole('button', { name: text.connect }).click();

      // Registering an existing queue is its own small task.
      await dialog.getByRole('tab', { name: text.tabQueues }).click();
      await dialog.getByRole('combobox', { name: text.queue }).selectOption('epsonL6580');
      expect(await hasHorizontalPageScroll(page)).toBe(false);
      await dialog.getByRole('button', { name: text.register }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('row').filter({ hasText: 'CUPS_epsonL6580' })).toBeVisible();
    });
  }
}

test('find a network printer and let PrintOps create the CUPS queue (en, 1440)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const text = copy.en;
  const createRequests: Array<Record<string, unknown>> = [];
  const adminRequests: Array<Record<string, unknown>> = [];
  let adminConfigured = false;
  let created = false;
  await installHarness(page, { locale: 'en', api: async (url, route, method) => {
    if (url.pathname === '/api/v1/print-flow/runtime-architecture') {
      await route.fulfill({ json: { runtimeMode: 'linux-server' } });
    } else if (url.pathname === '/api/printers') {
      await route.fulfill({ json: created ? [printer] : [] });
    } else if (url.pathname === '/api/printers/cups-server') {
      await route.fulfill({ json: { server: 'cups:631' } });
    } else if (url.pathname === '/api/printers/cups-admin') {
      if (method === 'PUT') {
        adminRequests.push(route.request().postDataJSON());
        adminConfigured = true;
      }
      await route.fulfill({
        json: adminConfigured
          ? { configured: true, user: 'print', source: 'file' }
          : { configured: false, source: 'none' },
      });
    } else if (url.pathname === '/api/printers/cups-queues') {
      if (method === 'POST') {
        createRequests.push(route.request().postDataJSON());
        created = true;
        await route.fulfill({
          status: 201,
          json: {
            queue: 'PRINT_192_168_10_11',
            deviceUri: 'ipps://192.168.10.11:631/ipp/print',
            created: true,
            registered: true,
            printer,
            device: { host: '192.168.10.11', uri: 'ipps://192.168.10.11:631/ipp/print', secure: true, formats: [], driverless: true },
            readiness: { ready: false, reasons: ['cups-missing-filter-warning'], code: 'MISSING_FILTER' },
          },
        });
        return true;
      }
      await route.fulfill({ json: [] });
    } else if (url.pathname === '/api/printers/cups-scan') {
      await route.fulfill({
        json: {
          devices: [
            {
              host: '192.168.10.11',
              uri: 'ipps://192.168.10.11:631/ipp/print',
              secure: true,
              makeModel: 'EPSON L6580 Series',
              formats: ['image/urf', 'image/pwg-raster'],
              driverless: true,
            },
          ],
          failures: [{ host: '192.168.10.12', error: 'connection refused' }],
        },
      });
    } else return false;
    return true;
  } });

  await page.goto('/printers');
  await page.getByRole('button', { name: text.addDialog }).click();
  const dialog = page.getByRole('dialog', { name: text.addDialog });

  // Without an administrator account the dialog starts on the connection tab,
  // and the add tab explains what is missing instead of showing dead fields.
  await expect(dialog.getByRole('tab', { name: text.tabConnection })).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('tab', { name: text.tabAdd }).click();
  await expect(dialog.getByText(text.needSetup)).toBeVisible();
  await dialog.getByRole('button', { name: text.goToConnection }).click();

  await dialog.getByRole('button', { name: text.connect }).click();
  await expect.poll(() => adminRequests.length).toBe(0);
  await dialog.getByRole('textbox', { name: 'User name' }).fill('print');
  await dialog.getByRole('textbox', { name: 'Password' }).fill('print');
  await dialog.getByRole('button', { name: 'Save account' }).click();
  await expect.poll(() => adminRequests.length).toBe(1);
  expect(adminRequests[0]).toMatchObject({ user: 'print', password: 'print' });

  // Saving the account returns to the primary task.
  await expect(dialog.getByRole('tab', { name: text.tabAdd })).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('textbox', { name: text.findRange }).fill('192.168.10.11');
  await dialog.getByRole('button', { name: text.search }).click();
  await expect(dialog.getByText('EPSON L6580 Series')).toBeVisible();
  await expect(dialog.getByText('IPP Everywhere', { exact: true })).toBeVisible();
  const queueField = dialog.getByRole('textbox', { name: 'Queue name', exact: true });
  await expect(queueField).toHaveValue('PRINT_192_168_10_11');

  await dialog.getByRole('button', { name: text.createQueue, exact: true }).click();
  await expect.poll(() => createRequests.length).toBe(1);
  expect(createRequests[0]).toMatchObject({ host: '192.168.10.11', queue: 'PRINT_192_168_10_11' });
  await expect(dialog.getByText(/Created queue “PRINT_192_168_10_11”/)).toBeVisible();
  await expect(dialog.getByText(/missing the filter/)).toBeVisible();
  expect(await hasHorizontalPageScroll(page)).toBe(false);
});

test('add an Epson TM queue by address from the CUPS dialog (en, 1440)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const text = copy.en;
  const createRequests: Array<Record<string, unknown>> = [];
  await installHarness(page, { locale: 'en', api: async (url, route, method) => {
    if (url.pathname === '/api/v1/print-flow/runtime-architecture') {
      await route.fulfill({ json: { runtimeMode: 'linux-server' } });
    } else if (url.pathname === '/api/printers') {
      await route.fulfill({ json: [] });
    } else if (url.pathname === '/api/printers/cups-server') {
      await route.fulfill({ json: { server: 'cups:631' } });
    } else if (url.pathname === '/api/printers/cups-admin') {
      await route.fulfill({ json: { configured: true, user: 'print', source: 'file' } });
    } else if (url.pathname === '/api/printers/cups-queues' && method === 'POST') {
      createRequests.push(route.request().postDataJSON());
      await route.fulfill({
        status: 201,
        json: {
          queue: 'epsonTM-L100',
          deviceUri: 'escposack://192.168.10.164:9100',
          ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
          created: true,
          registered: true,
          printer,
          device: { host: '192.168.10.164', uri: 'escposack://192.168.10.164:9100', secure: false, formats: [], driverless: false },
          readiness: { ready: true, reasons: [] },
        },
      });
    } else if (url.pathname === '/api/printers/cups-queues') {
      await route.fulfill({ json: [] });
    } else if (url.pathname === '/api/printers/cups-ppds') {
      await route.fulfill({
        json: { ppds: [{ name: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd', makeModel: 'EPSON TM Thermal (203dpi)' }] },
      });
    } else return false;
    return true;
  } });

  await page.goto('/printers');
  await page.getByRole('button', { name: text.addDialog }).click();
  const dialog = page.getByRole('dialog', { name: text.addDialog });

  await dialog.getByRole('combobox', { name: text.mode }).selectOption('address');
  await expect(dialog.getByRole('combobox', { name: text.mode })).toHaveValue('address');
  await dialog.getByRole('textbox', { name: text.deviceUri }).fill('escposack://192.168.10.164:9100');
  await dialog.getByRole('textbox', { name: text.manualQueue }).fill('epsonTM-L100');
  await dialog.getByRole('textbox', { name: text.driverSearch }).fill('EPSON TM');
  await dialog.getByRole('button', { name: text.driverFind }).click();
  await dialog.getByRole('combobox', { name: text.driver }).selectOption('EPSON/tm-ba-thermal-rastertotmtr-203.ppd');
  await dialog.getByRole('button', { name: text.addToCups }).click();

  await expect.poll(() => createRequests.length).toBe(1);
  expect(createRequests[0]).toMatchObject({
    deviceUri: 'escposack://192.168.10.164:9100',
    queue: 'epsonTM-L100',
    ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
  });
  await expect(dialog.getByText(/Created queue “epsonTM-L100”/)).toBeVisible();
  expect(await hasHorizontalPageScroll(page)).toBe(false);
});

test('explains a rejected CUPS administrator account and links to the connection tab', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const text = copy.en;
  await installHarness(page, { locale: 'en', api: async (url, route, method) => {
    if (url.pathname === '/api/v1/print-flow/runtime-architecture') {
      await route.fulfill({ json: { runtimeMode: 'linux-server' } });
    } else if (url.pathname === '/api/printers') {
      await route.fulfill({ json: [] });
    } else if (url.pathname === '/api/printers/cups-server') {
      await route.fulfill({ json: { server: 'cups:631' } });
    } else if (url.pathname === '/api/printers/cups-admin') {
      await route.fulfill({ json: { configured: true, user: 'print', source: 'file' } });
    } else if (url.pathname === '/api/printers/cups-queues' && method === 'POST') {
      await route.fulfill({
        status: 403,
        json: {
          statusCode: 403,
          code: 'CUPS_ADMIN_REQUIRED',
          message: 'CUPS needs administrator credentials for CUPS-Add-Modify-Printer (HTTP 401)',
        },
      });
    } else if (url.pathname === '/api/printers/cups-queues') {
      await route.fulfill({ json: [] });
    } else if (url.pathname === '/api/printers/cups-ppds') {
      await route.fulfill({ json: { ppds: [] } });
    } else return false;
    return true;
  } });

  await page.goto('/printers');
  await page.getByRole('button', { name: text.addDialog }).click();
  const dialog = page.getByRole('dialog', { name: text.addDialog });

  await dialog.getByRole('combobox', { name: text.mode }).selectOption('address');
  await dialog.getByRole('textbox', { name: text.deviceUri }).fill('escposack://192.168.10.164:9100');
  await dialog.getByRole('button', { name: text.addToCups }).click();

  await expect(dialog.getByText('CUPS rejected the administrator account')).toBeVisible();
  await expect(dialog.getByText(/lpadmin/)).toBeVisible();
  await dialog.getByRole('button', { name: text.goToConnection }).click();
  await expect(dialog.getByRole('tab', { name: text.tabConnection })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('textbox', { name: 'User name' })).toBeVisible();
});
