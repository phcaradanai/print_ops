/**
 * Unsaved-changes guard, end to end, in the surface where losing work hurts
 * most: the paper-profile editor.
 *
 * `src/__tests__/unsavedChanges.test.tsx` owns the decision table (external,
 * new tab, download, hash, modified clicks) against the pure predicate. This
 * suite proves the wiring in the built bundle: an operator edits a profile, the
 * sidebar link they click asks first, "Keep editing" leaves the editor exactly
 * where it was, and "Leave and discard" completes the navigation they asked for.
 *
 * Known gap, deliberately not asserted here: the browser Back/Forward buttons
 * and programmatic `navigate()` calls are not intercepted — only a link click
 * and a reload/tab-close are. See the sprint report.
 *
 * Runs against the production bundle (see `playwright.config.ts`), so the API
 * is mocked through `installHarness`.
 */
import { expect, test, type Page } from '@playwright/test';
import { installHarness } from './support.js';

type MockField = {
  id: string;
  key: string;
  label: string;
  defaultValue: string;
  type: 'text' | 'barcode';
  xMm: number;
  yMm: number;
  fontSize: number;
  bold: boolean;
  color: string;
  align: 'left';
};

const FIELDS: MockField[] = [
  {
    id: 'f-1', key: 'patient_name', label: 'Patient name', defaultValue: 'Somchai Jaidee',
    type: 'text', xMm: 4, yMm: 4, fontSize: 10, bold: false, color: '#000000', align: 'left',
  },
  {
    id: 'f-2', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: '1234567890',
    type: 'barcode', xMm: 4, yMm: 16, fontSize: 10, bold: false, color: '#000000', align: 'left',
  },
];

const PROFILE = {
  id: 'pp-unsaved-0001',
  code: 'unsaved_guard_label',
  name: 'Unsaved guard label',
  widthMm: 100,
  heightMm: 50,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'portrait',
  unit: 'mm',
  fields: FIELDS,
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
};

async function installPaperProfileHarness(page: Page) {
  await installHarness(page, {
    locale: 'en',
    role: 'OWNER',
    api: (url, route, method) => {
      // The production build maps `/v1/...` to `/api/v1/...`.
      const path = url.pathname.replace(/^\/api/, '');

      if (path === '/v1/paper-profiles' && method === 'GET') {
        route.fulfill({ json: [PROFILE] });
        return true;
      }
      if (path === '/v1/paper-profiles' && method === 'POST') {
        route.fulfill({ status: 201, json: PROFILE });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'PUT') {
        route.fulfill({ json: PROFILE });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'DELETE') {
        route.fulfill({ status: 204, json: {} });
        return true;
      }
      if (/artwork$/.test(path)) {
        // The editor tolerates a profile without imported artwork.
        route.fulfill({ status: 404, json: { error: 'NOT_FOUND', message: 'no artwork' } });
        return true;
      }
      // Destination pages after "leave" must render cleanly, not as a mocked-out
      // 501 error banner that could be mistaken for guard behaviour.
      if (method === 'GET' && (path === '/jobs' || path === '/printers' || path === '/v1/printers')) {
        route.fulfill({ json: [] });
        return true;
      }
      return false;
    },
  });
}

/** Opens the fixture profile in the editor and waits for a field row. */
async function openEditor(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installPaperProfileHarness(page);
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();

  const row = page.locator('table tbody tr', { hasText: 'Unsaved guard label' }).first();
  await row.locator('button').first().click();
  await expect(page.locator('.pp-field-row').first()).toBeVisible();
}

/** Makes a real edit: the editor's dirty flag is only set by a change. */
async function editFirstFieldLabel(page: Page) {
  const labelInput = page.locator('.pp-field-row').first().getByLabel('Label', { exact: true });
  await labelInput.fill('Patient name (edited)');
  await expect(labelInput).toHaveValue('Patient name (edited)');
}

const guardDialog = (page: Page) => page.getByRole('dialog', { name: 'Leave without saving?' });

test.describe('unsaved-changes guard in the paper-profile editor', () => {
  test('asks before a sidebar link abandons an edited profile', async ({ page }) => {
    await openEditor(page);
    await editFirstFieldLabel(page);

    const jobsLink = page.locator('a[href="/jobs"]').first();
    await jobsLink.click();

    const dialog = guardDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('unsaved changes');
    // Nothing was navigated: the operator is still looking at their edit.
    await expect(page).toHaveURL(/\/paper-profiles$/);
    await expect(page.locator('.pp-field-row').first()).toBeVisible();

    // "Keep editing" is the safe exit and leaves the work untouched.
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/paper-profiles$/);
    await expect(
      page.locator('.pp-field-row').first().getByLabel('Label', { exact: true }),
    ).toHaveValue('Patient name (edited)');

    // The operator may still decide to leave; then the navigation completes.
    await jobsLink.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Leave and discard' }).click();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(dialog).toHaveCount(0);
  });

  test('leaves a clean editor alone', async ({ page }) => {
    await openEditor(page);

    await page.locator('a[href="/jobs"]').first().click();

    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByRole('dialog', { name: 'Leave without saving?' })).toHaveCount(0);
  });

  test('guards the breadcrumb too, not just the sidebar', async ({ page }) => {
    await openEditor(page);
    await editFirstFieldLabel(page);

    await page.locator('.app-topbar .app-breadcrumb__home').click();

    await expect(guardDialog(page)).toBeVisible();
    await expect(page).toHaveURL(/\/paper-profiles$/);
  });
});
