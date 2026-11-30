/**
 * Operator cancel on Job Detail (audit S-02).
 *
 * Cancelling is a request against a live print, not a reprint: it must be
 * offered only while the server accepts one, and its two outcomes must be
 * reported word-for-word — `CANCELLED` means no page will come out;
 * `CANCEL_REQUESTED` means the request was recorded but the physical result is
 * still unknown.
 */
import { expect, test, type Page, type Route } from '@playwright/test';
import { installHarness } from './support.js';

const JOB_ID = 'synthetic-cancel-0001';

function makeJob(overrides: Record<string, unknown> = {}) {
  return {
    id: JOB_ID,
    requestId: 'synthetic-cancel-request-0001',
    printerId: 'synthetic-printer-0001',
    printerCode: 'CANCEL_FAKE_PRINTER',
    runnerId: 'synthetic-runner-0001',
    status: 'QUEUED',
    copies: 1,
    templateCode: 'SYNTHETIC_TEST_PAGE',
    mimeType: 'text/plain',
    createdAt: '2026-07-27T07:00:00.000Z',
    ...overrides,
  };
}

async function installCancelHarness(
  page: Page,
  options: {
    role?: 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';
    job: () => Record<string, unknown>;
    cancel: (route: Route) => Promise<void> | void;
  },
): Promise<void> {
  await installHarness(page, {
    locale: 'en',
    role: options.role ?? 'OPERATOR',
    api: async (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');

      if (path === `/jobs/${JOB_ID}` && method === 'GET') {
        await route.fulfill({ json: options.job() });
        return true;
      }
      if (path === `/jobs/${JOB_ID}/cancel` && method === 'POST') {
        await options.cancel(route);
        return true;
      }
      // Job Detail loads these beside the job; a young job has no trace yet.
      if (path === `/jobs/${JOB_ID}/trace` && method === 'GET') {
        await route.fulfill({ status: 404, json: { error: 'Trace not found' } });
        return true;
      }
      if (path.startsWith('/v1/callback-deliveries') && method === 'GET') {
        await route.fulfill({ json: [] });
        return true;
      }
      return false;
    },
  });
}

test('cancels a queued job and reports the guarantee explicitly', async ({ page }) => {
  let job = makeJob({ status: 'QUEUED' });

  await installCancelHarness(page, {
    job: () => job,
    cancel: async (route) => {
      job = { ...job, status: 'CANCELLED' };
      await route.fulfill({ status: 200, json: { ...job, cancel_outcome: 'CANCELLED' } });
    },
  });

  await page.goto(`/jobs/${JOB_ID}`);

  const cancelButton = page.getByRole('button', { name: 'Cancel Job' });
  await expect(cancelButton).toBeVisible();
  await cancelButton.click();

  const dialog = page.getByRole('dialog', { name: 'Cancel this job?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('If this job has not reached the printer yet');

  // Keep and confirm are separate choices, and the confirm is the explicit one.
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel this job' }).click();

  await expect(page.getByText('Job cancelled before printing.')).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('CANCELLED', { exact: true }).first()).toBeVisible();
  // Terminal now: offering Cancel would be an action the server refuses.
  await expect(page.getByRole('button', { name: 'Cancel Job' })).toHaveCount(0);
});

test('reports a best-effort cancellation as information, never as success', async ({ page }) => {
  const job = makeJob({ status: 'DISPATCHED' });

  await installCancelHarness(page, {
    job: () => job,
    cancel: async (route) => {
      // The executor owns the job now: the server only records the request and
      // leaves the status alone, because the physical result still decides.
      await route.fulfill({ status: 202, json: { ...job, cancel_outcome: 'CANCEL_REQUESTED' } });
    },
  });

  await page.goto(`/jobs/${JOB_ID}`);

  await page.getByRole('button', { name: 'Cancel Job' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel this job?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel this job' }).click();

  const notice = page
    .getByRole('status')
    .filter({ hasText: 'Cancellation requested. The printer result still decides whether a page comes out.' });
  await expect(notice).toBeVisible();
  // Informational, not an error.
  await expect(
    page.getByRole('alert').filter({ hasText: 'Cancellation requested' }),
  ).toHaveCount(0);

  await expect(dialog).toBeHidden();
  // The job is still live, so the control remains: the operator may need to
  // stop it again if the printer has not accepted the request.
  await expect(page.getByRole('button', { name: 'Cancel Job' })).toBeVisible();
});

test('withholds Cancel from a role without job:cancel and says why', async ({ page }) => {
  const job = makeJob({ status: 'QUEUED' });

  await installCancelHarness(page, {
    role: 'VIEWER',
    job: () => job,
    cancel: async (route) => {
      await route.fulfill({ status: 403, json: { error: 'Missing permission: job:cancel' } });
    },
  });

  await page.goto(`/jobs/${JOB_ID}`);

  await expect(page.getByRole('button', { name: 'Cancel Job' })).toHaveCount(0);
  await expect(page.getByText('Your role cannot do this. Ask an OWNER or ADMIN.')).toBeVisible();
});

test('keeps the dialog open and usable when the request fails', async ({ page }) => {
  const job = makeJob({ status: 'QUEUED' });

  await installCancelHarness(page, {
    job: () => job,
    cancel: async (route) => {
      await route.fulfill({
        status: 422,
        json: {
          error: 'VALIDATION_ERROR',
          message: "Cannot cancel job in status 'PRINTING'.",
        },
      });
    },
  });

  await page.goto(`/jobs/${JOB_ID}`);

  await page.getByRole('button', { name: 'Cancel Job' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel this job?' });
  await dialog.getByRole('button', { name: 'Cancel this job' }).click();

  // The server's own words, inside the dialog, with both choices still usable.
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Cannot cancel job in status 'PRINTING'.");
  await expect(dialog.getByRole('button', { name: 'Cancel this job' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
});

test('does not offer Cancel for a settled job, or disturb the UNVERIFIED safety message', async ({ page }) => {
  const job = makeJob({ status: 'UNVERIFIED' });

  await installCancelHarness(page, {
    job: () => job,
    cancel: async (route) => {
      await route.fulfill({ status: 422, json: { error: 'VALIDATION_ERROR', message: 'Not cancellable' } });
    },
  });

  await page.goto(`/jobs/${JOB_ID}`);

  await expect(page.getByText('May have printed\u00A0— not verified')).toBeVisible();
  await expect(page.getByText('Check the printer before reprinting')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel Job' })).toHaveCount(0);
});
