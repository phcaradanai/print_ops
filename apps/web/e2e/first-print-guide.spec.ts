import { expect, test, type Route } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

const EMPTY_FACTS = ['/jobs', '/printers', '/runners', '/v1/templates', '/v1/paper-profiles', '/v1/printer-template-bindings'];

async function emptyDashboard(url: URL, route: Route, method: string): Promise<boolean> {
  if (method !== 'GET') return false;
  const path = url.pathname.replace(/^\/api/, '');
  if (EMPTY_FACTS.includes(path)) {
    await route.fulfill({ json: [] });
    return true;
  }
  return false;
}

test.describe('first print guide', () => {
  test('names the four steps and links straight to the first one (Thai, 1440)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installHarness(page, { locale: 'th', role: 'OWNER', api: emptyDashboard });
    await page.goto('/');

    const guide = page.getByRole('region', { name: 'ขั้นตอนเริ่มต้นสำหรับการพิมพ์ใบแรก' });
    await expect(guide).toBeVisible();
    await expect(guide.getByText('เริ่มพิมพ์ใบแรก')).toBeVisible();
    await expect(guide.getByText('เสร็จแล้ว 0 จาก 4 ขั้น')).toBeVisible();
    await expect(guide.getByRole('button', { name: 'ไปที่เครื่องพิมพ์' })).toBeVisible();
    await expect(guide.getByRole('button', { name: 'ไปที่ Paper Profiles' })).toBeVisible();
    expect(await hasHorizontalPageScroll(page)).toBe(false);
    await page.screenshot({ path: 'test-results/first-print-guide-1440-th.png', fullPage: true });
  });

  test('keeps the same card legible at 390px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installHarness(page, { locale: 'th', role: 'OWNER', api: emptyDashboard });
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'ขั้นตอนเริ่มต้นสำหรับการพิมพ์ใบแรก' })).toBeVisible();
    expect(await hasHorizontalPageScroll(page)).toBe(false);
    await page.screenshot({ path: 'test-results/first-print-guide-390-th.png', fullPage: true });
  });

  test('disappears once every prerequisite exists (English)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installHarness(page, {
      locale: 'en',
      role: 'OWNER',
      api: async (url, route, method) => {
        if (method !== 'GET') return false;
        const path = url.pathname.replace(/^\/api/, '');
        if (path === '/jobs' || path === '/runners') {
          await route.fulfill({ json: [] });
          return true;
        }
        if (path === '/printers') {
          await route.fulfill({ json: [{ id: 'p1', code: 'P1', isActive: true }] });
          return true;
        }
        if (path === '/v1/templates' || path === '/v1/paper-profiles' || path === '/v1/printer-template-bindings') {
          await route.fulfill({ json: [{}] });
          return true;
        }
        return false;
      },
    });
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'First print setup steps' })).toHaveCount(0);
    await expect(page.getByText('Get to your first print')).toHaveCount(0);
  });
});
