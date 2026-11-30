import { expect, test, type Page } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

/**
 * Collapsible desktop navigation rail.
 *
 * The collapsed rail is a *desktop* affordance: the drawer stays the only
 * navigation below the rail breakpoint (861px), so the mobile case asserts the
 * opposite of the desktop case — no collapse control, no collapsed modifier and
 * a full-width labelled drawer. Selectors are role/name based, except the
 * collapse modifier class itself, which is the state the CSS keys off.
 */

const COLLAPSE_LABEL = 'Collapse navigation menu';
const EXPAND_LABEL = 'Expand navigation menu';
const COLLAPSE_KEY = 'printops-nav-collapsed';

const jobs = [
  {
    id: 'sidebar-job-0001', requestId: 'sidebar-request-1', printerId: 'sidebar-printer-1',
    printerCode: 'SIDEBAR_A', runnerId: 'sidebar-runner-1', status: 'SUCCESS', copies: 1,
    templateCode: 'SIDEBAR_LABEL', sourceSystem: 'sidebar-suite', createdAt: '2026-08-01T07:00:00.000Z',
  },
];

async function installSidebarHarness(page: Page) {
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
      if (path === '/v1/sandbox/templates' && method === 'GET') {
        await route.fulfill({ json: [] });
        return true;
      }
      if (path === '/v1/paper-profiles' && method === 'GET') {
        await route.fulfill({ json: [] });
        return true;
      }
      return false;
    },
  });
}

const navRail = (page: Page) => page.getByRole('navigation', { name: 'Main navigation' });
const storedCollapsed = (page: Page) => page.evaluate((key) => localStorage.getItem(key), COLLAPSE_KEY);

async function navWidth(page: Page): Promise<number> {
  const box = await navRail(page).boundingBox();
  return box?.width ?? 0;
}

test.describe('collapsible desktop sidebar', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installSidebarHarness(page);
  });

  test('collapses to an icon rail, persists across a reload and expands again', async ({ page }) => {
    await page.goto('/jobs');

    const collapse = page.getByRole('button', { name: COLLAPSE_LABEL });
    await expect(collapse).toBeVisible();
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    const expandedWidth = await navWidth(page);
    expect(expandedWidth).toBeGreaterThan(150);

    await collapse.click();

    // The same control flips its label and reports the collapsed state.
    const expand = page.getByRole('button', { name: EXPAND_LABEL });
    await expect(expand).toBeVisible();
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expect(expand).toHaveAttribute('aria-controls', 'app-nav');

    // Labels leave the rail; every destination keeps its accessible name.
    const rail = navRail(page);
    const jobLink = rail.getByRole('link', { name: 'Job Queue' });
    await expect(jobLink).toBeVisible();
    // The visible label inside the link is what the rail hides.
    await expect(jobLink.locator('.nav-link-label')).toBeHidden();
    await expect(rail.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    expect(await navWidth(page)).toBeLessThanOrEqual(96);

    // The session card compacts instead of overflowing; logout stays reachable.
    const signOut = rail.getByRole('button', { name: 'Sign out' });
    await expect(signOut).toBeVisible();
    expect((await signOut.boundingBox())?.width ?? 0).toBeLessThanOrEqual(80);

    expect(await storedCollapsed(page)).toBe('true');
    expect(await hasHorizontalPageScroll(page)).toBe(false);

    await page.reload();

    // The preference survives the reload: still collapsed, toggle still offered.
    await expect(page.getByRole('button', { name: EXPAND_LABEL })).toHaveAttribute('aria-expanded', 'false');
    expect(await navWidth(page)).toBeLessThanOrEqual(96);
    expect(await hasHorizontalPageScroll(page)).toBe(false);

    await page.getByRole('button', { name: EXPAND_LABEL }).click();

    await expect(page.getByRole('button', { name: COLLAPSE_LABEL })).toHaveAttribute('aria-expanded', 'true');
    await expect(jobLink.locator('.nav-link-label')).toBeVisible();
    expect(await navWidth(page)).toBeGreaterThan(150);
    expect(await storedCollapsed(page)).toBe('false');
  });

  test('keeps the canvas free of horizontal overflow at 1440 and 1024', async ({ page }) => {
    await page.goto('/jobs');

    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await hasHorizontalPageScroll(page), `expanded at ${width}px`).toBe(false);

      await page.getByRole('button', { name: COLLAPSE_LABEL }).click();
      await expect(page.getByRole('button', { name: EXPAND_LABEL })).toBeVisible();
      expect(await hasHorizontalPageScroll(page), `collapsed at ${width}px`).toBe(false);
      expect(await navWidth(page)).toBeLessThanOrEqual(96);

      await page.getByRole('button', { name: EXPAND_LABEL }).click();
      await expect(page.getByRole('button', { name: COLLAPSE_LABEL })).toBeVisible();
      expect(await hasHorizontalPageScroll(page), `re-expanded at ${width}px`).toBe(false);
    }
  });

  test('leaves the mobile drawer untouched', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // A preference saved on desktop must not leak into the drawer layout.
    await page.addInitScript((key) => localStorage.setItem(key, 'true'), COLLAPSE_KEY);
    await page.goto('/jobs');

    await expect(page.locator('.app-shell')).not.toHaveClass(/app-shell--nav-collapsed/);
    await expect(page.getByRole('button', { name: COLLAPSE_LABEL })).toHaveCount(0);
    await expect(page.getByRole('button', { name: EXPAND_LABEL })).toHaveCount(0);

    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    const drawerPanel = page.locator('#app-nav');
    await expect(drawerPanel).toHaveClass(/app-nav--open/);
    const drawer = page.getByRole('dialog', { name: 'Main navigation' });
    await expect(drawer).toBeVisible();
    // Full labelled drawer, not the icon rail.
    await expect(drawer.getByRole('link', { name: 'Job Queue' }).locator('.nav-link-label')).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Job Queue' })).toBeVisible();
    const drawerWidth = (await drawerPanel.boundingBox())?.width ?? 0;
    expect(drawerWidth).toBeGreaterThan(200);

    await drawer.getByRole('button', { name: 'Close navigation menu' }).click();
    // The closed drawer slides out rather than being removed, so the state is
    // the open class / aria-expanded pair, not DOM presence.
    await expect(drawerPanel).not.toHaveClass(/app-nav--open/);
    await expect(page.getByRole('button', { name: 'Open navigation menu' })).toHaveAttribute('aria-expanded', 'false');
  });
});
