/**
 * Unsaved-changes guard, end to end, in the surface where losing work hurts
 * most: the paper-profile editor.
 *
 * `src/__tests__/unsavedChanges.test.tsx` owns the decision table (external,
 * new tab, download, hash, modified clicks) against the pure predicate. This
 * suite proves the wiring in the built bundle: an operator edits a profile, and
 * leaving the editor asks first — "Continue editing" leaves the work exactly
 * where it was, and "Discard changes" completes the exit they asked for.
 *
 * The Studio is embedded in the shell: the navigation rail and the top bar stay
 * visible beside and above the editor, so the sidebar links and the breadcrumb
 * are real exits an operator can take while editing. Every one of them has to be
 * guarded — the studio's own Back control asks with the studio prompt, and a
 * shell link (nav rail or breadcrumb) is stopped by the shared shell guard
 * (`UnsavedChangesProvider`, armed by `useUnsavedChangesGuard`) before the route
 * changes. This suite asserts both, and that a confirmed leave still completes.
 *
 * Known gap, deliberately not asserted here: the browser Back/Forward buttons
 * and programmatic `navigate()` calls are not intercepted — only a deliberate
 * exit and a reload/tab-close are. See the sprint report.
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
      if (method === 'GET' && (path === '/jobs' || path === '/v1/jobs' || path === '/printers' || path === '/v1/printers')) {
        route.fulfill({ json: [] });
        return true;
      }
      return false;
    },
  });
}

/** Opens the fixture profile in the studio and waits for the editing stage. */
async function openEditor(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installPaperProfileHarness(page);
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();

  const row = page.locator('table tbody tr', { hasText: 'Unsaved guard label' }).first();
  await row.locator('button').first().click();
  await expect(page.locator('.pp-studio')).toBeVisible();
  await expect(page.locator('.pp-studio__layer')).toHaveCount(FIELDS.length);
}

const profileNameInput = (page: Page) => page.locator('.pp-studio__inspector').getByRole('textbox', { name: 'Name' });

/** Makes a real edit: the editor's dirty flag is only set by a change. */
async function editProfile(page: Page) {
  const nameInput = profileNameInput(page);
  await nameInput.fill('Unsaved guard label (edited)');
  await expect(nameInput).toHaveValue('Unsaved guard label (edited)');
}

/** The studio's own discard prompt. */
const guardDialog = (page: Page) => page.getByRole('dialog', { name: 'Discard unsaved changes?' });
const backToLibrary = (page: Page) => page.locator('.pp-studio__back');

test.describe('unsaved-changes guard in the paper-profile editor', () => {
  test('asks before the studio Back control abandons an edited profile', async ({ page }) => {
    await openEditor(page);
    await editProfile(page);

    await backToLibrary(page).click();

    const dialog = guardDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('have not been saved');
    // Nothing was navigated: the operator is still looking at their edit.
    await expect(page).toHaveURL(/\/paper-profiles$/);
    await expect(page.locator('.pp-studio')).toBeVisible();
    // The modal marks the studio behind it inert, so role queries cannot reach the
    // inspector input while the prompt is open; the toolbar's document title states
    // the same edited name and is read directly.
    await expect(page.locator('.pp-studio__doc-name')).toHaveText('Unsaved guard label (edited)');

    // "Continue editing" is the safe exit and leaves the work untouched.
    await dialog.getByRole('button', { name: 'Continue editing' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/paper-profiles$/);
    await expect(profileNameInput(page)).toHaveValue('Unsaved guard label (edited)');

    // The operator may still decide to leave; then the exit completes.
    await backToLibrary(page).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Discard changes' }).click();
    await expect(dialog).toHaveCount(0);
    // Back in the library: the studio is unmounted and the library table is back.
    await expect(page.locator('.pp-studio')).toHaveCount(0);
    await expect(page.locator('table tbody tr', { hasText: 'Unsaved guard label' })).toHaveCount(1);
  });

  test('leaves a clean editor alone', async ({ page }) => {
    await openEditor(page);

    await backToLibrary(page).click();

    await expect(guardDialog(page)).toHaveCount(0);
    await expect(page.locator('.pp-studio')).toHaveCount(0);
    await expect(page.locator('table tbody tr', { hasText: 'Unsaved guard label' })).toHaveCount(1);
  });

  test('every exit from the editor is guarded, including the shell navigation', async ({ page }) => {
    await openEditor(page);
    await editProfile(page);

    // The shell chrome is intentionally visible around the editor: the rail and
    // the breadcrumb are routes, so both are live exits and both must be guarded.
    await expect(page.locator('.app-nav')).toBeVisible();
    await expect(page.locator('.app-topbar .app-breadcrumb__home')).toBeVisible();

    // Escape is not an exit: it only closes panels, never the editor.
    await page.keyboard.press('Escape');
    await expect(page.locator('.pp-studio')).toBeVisible();
    await expect(guardDialog(page)).toHaveCount(0);

    // Exit 1 — the studio's own Back control asks with the studio's prompt, and
    // "Continue editing" keeps the work and the route exactly where they were.
    await backToLibrary(page).click();
    await expect(guardDialog(page)).toBeVisible();
    await expect(page).toHaveURL(/\/paper-profiles$/);
    await guardDialog(page).getByRole('button', { name: 'Continue editing' }).click();
    await expect(guardDialog(page)).toHaveCount(0);

    // Exit 2 — a shell navigation link is stopped by the shared shell guard
    // instead of navigating, and the edit is still on screen behind the prompt.
    const shellGuard = page.getByRole('dialog', { name: 'Leave without saving?' });
    await page.locator('.app-nav a[href="/jobs"]').click();
    await expect(shellGuard).toBeVisible();
    await expect(page).toHaveURL(/\/paper-profiles$/);
    await expect(page.locator('.pp-studio')).toBeVisible();
    await shellGuard.getByRole('button', { name: 'Keep editing' }).click();
    await expect(shellGuard).toHaveCount(0);
    await expect(page).toHaveURL(/\/paper-profiles$/);
    await expect(profileNameInput(page)).toHaveValue('Unsaved guard label (edited)');

    // Exit 3 — the top bar's breadcrumb is a link too, and it is guarded the same.
    await page.locator('.app-topbar .app-breadcrumb__home').click();
    await expect(shellGuard).toBeVisible();
    await expect(page).toHaveURL(/\/paper-profiles$/);
    await shellGuard.getByRole('button', { name: 'Keep editing' }).click();
    await expect(shellGuard).toHaveCount(0);

    // The prompt is not a dead end: confirming it completes the exit the operator
    // asked for, and the edit is discarded with the unmounted editor.
    await page.locator('.app-nav a[href="/jobs"]').click();
    await expect(shellGuard).toBeVisible();
    await shellGuard.getByRole('button', { name: 'Leave and discard' }).click();
    await expect(shellGuard).toHaveCount(0);
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.locator('.pp-studio')).toHaveCount(0);
  });
});
