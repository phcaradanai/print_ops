import { expect, test, type Page } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

/**
 * Spatial Floating Dock, IT & Admin Drawer, Command Palette (Ctrl+K), and Mobile Drawer.
 *
 * Desktop (`>= 861px`) renders navigation inside `.spatial-dock` with the 5 core
 * operator routes, moving discovery/routing/webhooks/admin routes into the
 * `IT & Admin` slide-over drawer and global `CommandPalette`. Viewports
 * `<= 860px` keep the accessible off-canvas drawer.
 */

const jobs = [
  {
    id: 'spatial-job-0001',
    requestId: 'spatial-request-1',
    printerId: 'spatial-printer-1',
    printerCode: 'SPATIAL_A',
    runnerId: 'spatial-runner-1',
    status: 'SUCCESS',
    copies: 1,
    templateCode: 'SPATIAL_LABEL',
    sourceSystem: 'spatial-suite',
    createdAt: '2026-08-01T07:00:00.000Z',
  },
];

async function installSpatialHarness(page: Page) {
  await installHarness(page, {
    locale: 'en',
    role: 'OWNER',
    api: async (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/jobs' && method === 'GET') {
        await route.fulfill({ json: jobs });
        return true;
      }
      if (path === '/printers' && method === 'GET') {
        await route.fulfill({ json: [] });
        return true;
      }
      if (path === '/runners' && method === 'GET') {
        await route.fulfill({ json: [] });
        return true;
      }
      if (path === '/v1/sandbox/templates' && method === 'GET') {
        await route.fulfill({ json: [] });
        return true;
      }
      if (path === '/v1/paper-profiles' && method === 'GET') {
        await route.fulfill({ json: [] });
        return true;
      }
      if (path === '/v1/webhooks' && method === 'GET') {
        await route.fulfill({ json: [] });
        return true;
      }
      return false;
    },
  });
}

test.describe('spatial floating dock & navigation', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installSpatialHarness(page);
  });

  test('renders the 5 daily operator routes in the floating dock and moves admin tools into IT & Admin drawer', async ({ page }) => {
    await page.goto('/jobs');

    const dock = page.locator('.spatial-dock');
    await expect(dock).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Job Queue' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Printers' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Paper Profiles' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Templates' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Runners' })).toHaveCount(0);

    await expect(dock.locator('.spatial-live-pill')).toBeVisible();

    const itBtn = dock.getByRole('button', { name: 'IT & Admin' });
    await expect(itBtn).toHaveAttribute('aria-expanded', 'false');
    await itBtn.click();

    const itDialog = page.getByRole('dialog', { name: 'IT & System Administration' });
    await expect(itDialog).toBeVisible();
    await expect(itDialog.getByRole('link', { name: 'Runners' })).toBeVisible();

    await itDialog.getByRole('link', { name: 'Webhooks' }).click();
    await expect(page).toHaveURL(/\/webhooks$/);
    await expect(itDialog).toBeHidden();
    await expect(itBtn).toHaveClass(/spatial-dock__pill-btn--active/);
    expect(await hasHorizontalPageScroll(page)).toBe(false);
  });

  test('opens Command Palette with Ctrl+K, filters destinations, and navigates', async ({ page }) => {
    await page.goto('/jobs');
    await expect(page.locator('.spatial-dock')).toBeVisible();

    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Search / Jump' });
    await expect(palette).toBeVisible();

    const input = palette.getByRole('searchbox');
    await input.fill('Paper');
    await expect(palette.getByRole('option', { name: /Paper Profiles/ })).toBeVisible();
    await input.press('Enter');

    await expect(palette).toBeHidden();
    await expect(page).toHaveURL(/\/paper-profiles$/);
  });

  test('keeps the desktop canvas free of horizontal overflow at 1440, 1024, and 900', async ({ page }) => {
    await page.goto('/jobs');

    for (const width of [1440, 1024, 900]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(page.locator('.spatial-dock')).toBeVisible();
      expect(await hasHorizontalPageScroll(page), `floating dock at ${width}px`).toBe(false);
    }
  });

  test('uses the off-canvas mobile drawer cleanly at 390px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/jobs');

    await expect(page.locator('.spatial-dock')).toHaveCount(0);
    await expect(page.locator('.app-header')).toBeVisible();

    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    const drawerPanel = page.locator('#app-nav');
    await expect(drawerPanel).toHaveClass(/app-nav--open/);
    const drawer = page.getByRole('dialog', { name: 'Main navigation' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Job Queue' }).locator('.nav-link-label')).toBeVisible();
    const drawerWidth = (await drawerPanel.boundingBox())?.width ?? 0;
    expect(drawerWidth).toBeGreaterThan(200);

    await drawer.getByRole('button', { name: 'Close navigation menu' }).click();
    await expect(drawerPanel).not.toHaveClass(/app-nav--open/);
    await expect(page.getByRole('button', { name: 'Open navigation menu' })).toHaveAttribute('aria-expanded', 'false');
  });
});
