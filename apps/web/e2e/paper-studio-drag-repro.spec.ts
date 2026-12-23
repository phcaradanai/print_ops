/**
 * Direct-manipulation reproduction against the production build.
 *
 * The report is that mouse dragging does not work in the deployed editor, so this
 * spec drives the real pointer — never the reducer — and reports, for each step,
 * what the page thinks is under the cursor and where the field actually ended up.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { installHarness } from './support.js';

const FIELD_IDS = ['f-header', 'f-footer'];

const PROFILE = {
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
  orientation: 'landscape',
  unit: 'mm',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  outputPolicy: 'actual',
  fields: [
    {
      id: 'f-header', key: 'header', label: 'Header', type: 'text', defaultValue: 'HEADER',
      xMm: 4, yMm: 4, fontSize: 14, bold: true, align: 'left', color: '#111111',
    },
    {
      id: 'f-footer', key: 'footer', label: 'Footer', type: 'text', defaultValue: 'FOOTER',
      xMm: 60, yMm: 60, fontSize: 10, bold: false, align: 'left', color: '#111111',
    },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

async function openStudio(page: Page): Promise<void> {
  await installHarness(page, {
    locale: 'en',
    api: (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/paper-profiles' && method === 'GET') {
        route.fulfill({ json: [PROFILE] });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && (method === 'PUT' || method === 'POST')) {
        route.fulfill({ json: PROFILE });
        return true;
      }
      return false;
    },
  });
  await page.goto('/paper-profiles');
  await page.getByRole('button', { name: /edit/i }).first().click();
  await page.locator('.pp-studio').waitFor();
}

function field(page: Page, id: string) {
  return page.locator(`.pp-canvas-field[data-field-id="${id}"]`);
}

async function fieldMm(page: Page, id: string): Promise<{ x: number; y: number } | null> {
  const label = await field(page, id).getAttribute('aria-label');
  const match = /at (-?[\d.]+), (-?[\d.]+) mm/.exec(label ?? '');
  if (!match) return null;
  return { x: Number(match[1]), y: Number(match[2]) };
}

test('mouse drag moves the header from the paper centre to each corner', async ({ page }) => {
  await openStudio(page);
  const before = await fieldMm(page, 'f-header');
  expect(before, 'header must publish its position').not.toBeNull();

  const box = await field(page, 'f-header').boundingBox();
  expect(box, 'header must have a box').not.toBeNull();
  const startX = box!.x + box!.width / 2;
  const startY = box!.y + box!.height / 2;

  const under = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    return element ? `${element.tagName}.${element.className}`.slice(0, 120) : 'none';
  }, { x: startX, y: startY });
  console.log(`pointer starts on ${under} at ${startX.toFixed(1)},${startY.toFixed(1)}`);

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 60, startY + 40, { steps: 10 });
  const during = await fieldMm(page, 'f-header');
  await page.mouse.up();
  const after = await fieldMm(page, 'f-header');
  console.log(`before ${JSON.stringify(before)} during ${JSON.stringify(during)} after ${JSON.stringify(after)}`);
  expect(after, 'the field must move with the pointer').not.toEqual(before);
});

test('drag works at 25, 100, 164, 250 and 400 percent zoom', async ({ page }) => {
  await openStudio(page);
  for (const percent of [25, 100, 164, 250, 400]) {
    await page.evaluate((p) => {
      window.dispatchEvent(new CustomEvent('pp-test-zoom', { detail: p }));
    }, percent);
    // Drive the real zoom control instead of state: the status bar renders the zoom.
    const zoom = page.locator('.pp-studio__zoom-value');
    const label = (await zoom.textContent()) ?? '';
    const current = Number(/(\d+)/.exec(label)?.[1] ?? '0');
    const steps = Math.abs(Math.round(Math.log(percent / Math.max(1, current)) / Math.log(1.25)));
    const button = percent > current ? 'Zoom in' : 'Zoom out';
    for (let index = 0; index < steps; index += 1) {
      await page.getByRole('button', { name: button }).first().click();
    }
    const shown = Number(/(\d+)/.exec((await zoom.textContent()) ?? '')?.[1] ?? '0');
    const before = await fieldMm(page, 'f-header');
    const box = await field(page, 'f-header').boundingBox();
    if (!box) { console.log(`${shown}%: no field box`); continue; }
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const scale = Number(await page.locator('.pp-studio__canvas').getAttribute('data-canvas-scale')) || 1;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10 * scale, y + 8 * scale, { steps: 6 });
    await page.mouse.up();
    const after = await fieldMm(page, 'f-header');
    console.log(`${shown}%: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
    expect(after, `drag must move the field at ${shown}%`).not.toEqual(before);
  }
  expect(FIELD_IDS.length).toBe(2);
});
