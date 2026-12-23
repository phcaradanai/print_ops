/**
 * The report names the existing "flip" profile. Paper flipping and paper rotation are
 * the two states a plain fixture never exercises, so this spec drags fields in both.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { installHarness } from './support.js';

const base = {
  id: 'pp-flip',
  code: 'FLIP_100X75',
  name: 'Flip 100 x 75',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape' as const,
  unit: 'mm' as const,
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  outputPolicy: 'actual' as const,
  fields: [
    { id: 'f-header', key: 'header', label: 'Header', type: 'text', defaultValue: 'HEADER', xMm: 4, yMm: 4, fontSize: 14, bold: true, align: 'left', color: '#111111' },
    { id: 'f-footer', key: 'footer', label: 'Footer', type: 'text', defaultValue: 'FOOTER', xMm: 60, yMm: 60, fontSize: 10, bold: false, align: 'left', color: '#111111' },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

async function open(page: Page, profile: unknown): Promise<void> {
  await installHarness(page, {
    locale: 'en',
    api: (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/paper-profiles' && method === 'GET') {
        route.fulfill({ json: [profile] });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && (method === 'PUT' || method === 'POST')) {
        route.fulfill({ json: profile });
        return true;
      }
      return false;
    },
  });
  await page.goto('/paper-profiles');
  await page.getByRole('button', { name: /edit/i }).first().click();
  await page.locator('.pp-studio').waitFor();
}

async function drag(page: Page, id: string, dxPx: number, dyPx: number) {
  const box = await page.locator(`.pp-canvas-field[data-field-id="${id}"]`).boundingBox();
  if (!box) throw new Error(`${id} has no box`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const before = await page.locator(`.pp-canvas-field[data-field-id="${id}"]`).getAttribute('aria-label');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dxPx, y + dyPx, { steps: 10 });
  await page.mouse.up();
  const after = await page.locator(`.pp-canvas-field[data-field-id="${id}"]`).getAttribute('aria-label');
  return { before, after };
}

for (const variant of [
  { name: 'plain', patch: {} },
  { name: 'flipHorizontal', patch: { flipHorizontal: true } },
  { name: 'flipVertical', patch: { flipVertical: true } },
  { name: 'flipBoth', patch: { flipHorizontal: true, flipVertical: true } },
  { name: 'rotation90', patch: { rotation: 90 } },
  { name: 'rotation90+flip', patch: { rotation: 90, flipHorizontal: true } },
]) {
  test(`drag header on ${variant.name}`, async ({ page }) => {
    await open(page, { ...base, ...variant.patch });
    const { before, after } = await drag(page, 'f-header', 60, 45);
    console.log(`${variant.name}: ${before} -> ${after}`);
    expect(after, `${variant.name}: the header must move`).not.toEqual(before);
  });
}

test('drag a locked field must not move, and an anchored one must', async ({ page }) => {
  const locked = {
    ...base,
    fields: [
      { ...base.fields[0]!, locked: true },
      { ...base.fields[1]!, anchor: { preset: 'bottom-right', target: 'printable' } },
    ],
  };
  await open(page, locked);
  const lockedResult = await drag(page, 'f-header', 60, 45);
  console.log(`locked: ${lockedResult.before} -> ${lockedResult.after}`);
  expect(lockedResult.after).toEqual(lockedResult.before);
  const anchoredResult = await drag(page, 'f-footer', -80, -50);
  console.log(`anchored: ${anchoredResult.before} -> ${anchoredResult.after}`);
  expect(anchoredResult.after).not.toEqual(anchoredResult.before);
});
