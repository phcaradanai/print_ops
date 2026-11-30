import { expect, test } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

/**
 * Collapsible guidance, as an operator meets it in the built bundle.
 *
 * The unit suite (`collapsibleGuidance.test.tsx`) pins the DOM contract; this
 * spec proves the same behaviour end to end at the three widths the desktop
 * shell has to survive: the guide starts folded, its toggle is a button that
 * reports `aria-expanded`, one click reveals the copy, the action the operator
 * actually came for is already on screen without that click, and folding never
 * introduces a horizontal scrollbar.
 *
 * English only on purpose: the Thai pass over these same two pages already
 * exists (cups-printers.spec.ts and settings-linux.spec.ts, 1440/1024/390) and
 * asserts no sideways scroll, and the folded sections render in that pass too.
 */

const VIEWPORTS = [1440, 1024, 390] as const;

const RUNTIME = {
  runtimeMode: 'linux-server',
  executor: { owner: 'api-local-worker', mode: 'typescript-cups', enabled: true },
  discovery: { owner: 'go-runner', mode: 'platform-configured', jobsEnabled: false },
  invariant: { ok: true, code: 'SINGLE_EXECUTOR' },
  supportedProductionProtocols: [],
  deferredProtocols: ['ipp'],
};

const READINESS = {
  contractVersion: 1,
  applicationVersion: '0.1.73',
  status: 'DEGRADED',
  ota: { contract: 'printops-ota-v1', status: 'READY', requiredComponents: {} },
  checkedAt: '2026-11-30T10:00:00.000Z',
  components: {
    localApi: { state: 'READY', message: 'The local API is running.' },
    localPrintWorker: {
      state: 'DEGRADED',
      message: 'The local print worker is not running.',
      action: 'Start the local print worker.',
    },
  },
};

const PRINT_GUIDE_ITEM = 'Label printers that speak ZPL: Zebra, SATO, GoDEX, TSC in ZPL mode.';
const PRINT_GUIDE_NOTE =
  'This is guidance by device class, not a guarantee. Run the check below to see what this address actually answers.';

for (const width of VIEWPORTS) {
  test(`Printers folds the device-class guide at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installHarness(page, {
      locale: 'en',
      api: async (url, route) => {
        if (url.pathname === '/api/v1/print-flow/runtime-architecture') {
          await route.fulfill({ json: RUNTIME });
        } else if (url.pathname === '/api/printers') {
          await route.fulfill({ json: [] });
        } else if (url.pathname === '/api/printers/cups-server') {
          await route.fulfill({ json: { server: 'cups:631' } });
        } else if (url.pathname === '/api/printers/cups-admin') {
          await route.fulfill({ json: { configured: true, user: 'print', source: 'file' } });
        } else if (url.pathname === '/api/printers/cups-queues') {
          await route.fulfill({ json: [] });
        } else if (url.pathname.startsWith('/api/printers/cups-ppds')) {
          await route.fulfill({ json: { ppds: [] } });
        } else return false;
        return true;
      },
    });
    await page.goto('/printers');

    const guide = page.getByRole('button', { name: /Print without CUPS/ });
    await expect(guide).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText(PRINT_GUIDE_ITEM)).toBeHidden();

    // The check the operator came for, and the page actions, never hide behind
    // the fold.
    await expect(page.getByRole('textbox', { name: 'Printer IP address or host name' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check printer', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add CUPS printer', exact: true })).toBeVisible();
    expect(await hasHorizontalPageScroll(page), `printers ${width}px scrolls horizontally`).toBe(false);

    await guide.click();
    await expect(guide).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText(PRINT_GUIDE_ITEM)).toBeVisible();
    await expect(page.getByText(PRINT_GUIDE_NOTE)).toBeVisible();
    expect(await hasHorizontalPageScroll(page), `open guide ${width}px scrolls horizontally`).toBe(false);

    // Dismissible again: the noise this change removes was its permanence.
    await guide.click();
    await expect(guide).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText(PRINT_GUIDE_ITEM)).toBeHidden();
    expect(await hasHorizontalPageScroll(page), `re-folded ${width}px scrolls horizontally`).toBe(false);
  });

  test(`Settings folds the readiness detail at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installHarness(page, {
      locale: 'en',
      api: async (url, route) => {
        if (url.pathname === '/api/v1/print-flow/runtime-architecture') {
          await route.fulfill({ json: RUNTIME });
        } else if (url.pathname === '/api/v1/system/readiness') {
          await route.fulfill({ json: READINESS });
        } else if (url.pathname === '/api/v1/print-flow/nats-settings') {
          await route.fulfill({
            json: {
              settings: { enabled: false, url: '', clientId: '', subjectPrefix: 'printops.intake' },
              source: 'file',
            },
          });
        } else if (url.pathname === '/api/v1/print-flow/nats-status') {
          await route.fulfill({ json: { state: 'DISABLED', intakeReady: false, callbackPublishReady: false } });
        } else return false;
        return true;
      },
    });
    await page.goto('/settings');

    const readiness = page.getByRole('button', { name: /Operational readiness/ });
    await expect(readiness).toHaveAttribute('aria-expanded', 'false');

    // Summary first: the aggregate state and the freshness line are still on
    // the header row, outside the fold — including at 390px, where the header
    // stacks instead of overflowing.
    const readinessHeader = readiness.locator('xpath=..');
    await expect(
      page.getByText('Needs attention', { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await expect(readinessHeader.getByText(/^Updated:/)).toBeVisible();
    await expect(readinessHeader.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
    // Evidence folded: the per-component sentence is authored but not on screen.
    await expect(page.getByText('Local print worker', { exact: true })).toBeHidden();

    // The page's own controls stay where they were.
    await expect(page.getByRole('button', { name: 'Download database backup', exact: true })).toBeVisible();
    expect(await hasHorizontalPageScroll(page), `settings ${width}px scrolls horizontally`).toBe(false);

    await readiness.click();
    await expect(readiness).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('Local print worker', { exact: true })).toBeVisible();
    await expect(page.getByText('The local print worker is not running.')).toBeVisible();
    expect(await hasHorizontalPageScroll(page), `open readiness ${width}px scrolls horizontally`).toBe(false);
  });
}
