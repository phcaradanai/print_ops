/**
 * Paper Profile Studio — responsive contract.
 *
 * The Studio shell claims to be usable from a 390px phone to a 1920px desktop
 * without ever scrolling the page sideways: three columns at 1440+, drawers over
 * the canvas at 1024 and below, and a status bar that always states the physical
 * size and the DPI. This spec measures that claim at every width the product
 * targets, instead of trusting the stylesheet.
 *
 * The measurements are deliberately about what the operator can see:
 *  - `document.documentElement.scrollWidth <= innerWidth + 1` (a 1px tolerance for
 *    sub-pixel rounding, not for design overflow);
 *  - the canvas is a real working area, not a sliver (> 240 x 240 CSS px);
 *  - the layer rail and the inspector actually disappear and come back when their
 *    toggles are pressed (the narrow layout draws them as drawers, so "hidden"
 *    means out of the accessibility tree, not merely zero-width);
 *  - the status bar states both the physical size and the DPI.
 *
 * Every width is also captured to `artifacts/browser/` for the visual record.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
] as const;

const PROFILE = {
  id: 'pp-studio-0001',
  code: 'label_100x50_studio',
  name: 'Studio responsive label 100 × 50',
  widthMm: 100,
  heightMm: 50,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'portrait',
  unit: 'mm',
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
  fields: [
    { id: 'f-1', key: 'patient_name', label: 'Patient name', defaultValue: 'Somchai Jaidee', type: 'text', xMm: 3, yMm: 3, fontSize: 10, bold: false, color: '#000000', align: 'left' },
    { id: 'f-2', key: 'hn', label: 'Hospital number', defaultValue: 'HN-0001234', type: 'text', xMm: 3, yMm: 10, fontSize: 9, bold: false, color: '#000000', align: 'left' },
    { id: 'f-3', key: 'barcode', label: 'Specimen barcode', defaultValue: '1234567890', type: 'barcode', barcodeSymbology: 'code128', barcodeHeightMm: 10, xMm: 3, yMm: 18, fontSize: 9, bold: false, color: '#000000', align: 'left' },
    { id: 'f-4', key: 'qr', label: 'Sample QR', defaultValue: 'https://example.invalid/sample/1234', type: 'qrcode', qrSizeMm: 18, xMm: 78, yMm: 18, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  ],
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
      return false;
    },
  });
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  const row = page.locator('table tbody tr', { hasText: 'Studio responsive label' }).first();
  await row.locator('button').first().click();
  await expect(page.locator('.studio-shell')).toBeVisible();
}

/** True while the panel is removed from the accessibility tree (`hidden`). */
async function isPanelHidden(panel: Locator): Promise<boolean> {
  return panel.evaluate((element) => element.hasAttribute('hidden'));
}

/**
 * Press a chrome toggle and prove the panel it owns leaves and returns.
 * The initial state depends on the width and on the host's persisted
 * preference, so the assertion is about the flip, not a fixed default.
 */
async function expectPanelToggle(page: Page, toggle: Locator, panel: Locator, label: string): Promise<void> {
  await expect(toggle, `${label} toggle is missing`).toBeVisible();
  const startsHidden = await isPanelHidden(panel);

  await toggle.click();
  await expect.poll(() => isPanelHidden(panel), `${label} did not toggle`).toBe(!startsHidden);
  if (startsHidden) {
    await expect(panel, `${label} stayed hidden after expanding`).toBeVisible();
  } else {
    await expect(panel, `${label} stayed visible after collapsing`).toBeHidden();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', startsHidden ? 'true' : 'false');

  await toggle.click();
  await expect.poll(() => isPanelHidden(panel), `${label} did not toggle back`).toBe(startsHidden);
  await expect(toggle).toHaveAttribute('aria-expanded', startsHidden ? 'false' : 'true');
}

for (const viewport of VIEWPORTS) {
  const tag = `${viewport.width}x${viewport.height}`;

  test(`studio fits ${tag} without horizontal overflow and keeps its chrome usable`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openStudio(page);

    // ── No page-level horizontal scroll ──────────────────────────────────────
    expect(await hasHorizontalPageScroll(page), `page scrolls sideways at ${tag}`).toBe(false);
    const pageWidth = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
    expect(pageWidth.scroll, `documentElement.scrollWidth at ${tag}`).toBeLessThanOrEqual(pageWidth.inner + 1);

    // ── The canvas is a real working area ────────────────────────────────────
    const canvas = page.locator('.studio-shell__canvas');
    await expect(canvas, `canvas is missing at ${tag}`).toBeVisible();
    const canvasBox = await canvas.boundingBox();
    expect(canvasBox, `canvas has no box at ${tag}`).not.toBeNull();
    expect(canvasBox!.width, `canvas is too narrow at ${tag}`).toBeGreaterThan(240);
    expect(canvasBox!.height, `canvas is too short at ${tag}`).toBeGreaterThan(240);
    // The page itself must not be the canvas scroll port: the canvas owns it.
    const canvasOverflow = await canvas.evaluate((element) => getComputedStyle(element).overflowY);
    expect(['auto', 'scroll'], `canvas must own vertical scrolling at ${tag}`).toContain(canvasOverflow);

    // ── Layer rail and inspector toggle in and out ───────────────────────────
    const tools = page.locator('.studio-shell__tools');
    const toggles = tools.locator('button[aria-expanded]');
    expect(await toggles.count(), `expected rail and inspector toggles at ${tag}`).toBe(2);
    await expectPanelToggle(page, toggles.nth(0), page.locator('.studio-shell__rail'), 'layer rail');
    await expectPanelToggle(page, toggles.nth(1), page.locator('.studio-shell__inspector'), 'inspector');

    // ── The three Studio views and the output policy live in the title bar ──
    const tabs = page.locator('.studio-mode-switch [role="tab"]');
    expect(await tabs.count(), `expected Design, Live Output and Split View at ${tag}`).toBe(3);
    for (let index = 0; index < (await tabs.count()); index += 1) {
      await expect(tabs.nth(index)).toBeVisible();
      expect((await tabs.nth(index).innerText()).trim().length, `mode tab ${index} has no label at ${tag}`).toBeGreaterThan(0);
    }
    const policy = page.locator('.studio-shell__bar .studio-output-policy select');
    await expect(policy, `output policy selector is missing at ${tag}`).toBeVisible();
    expect(await policy.locator('option').count(), `output policy must offer four choices at ${tag}`).toBe(4);

    // ── The inspector stacks the geometry readout under the property form ──
    const inspector = page.locator('.studio-shell__inspector');
    // Drawer widths start collapsed; open it so the panel content can be asserted.
    const inspectorToggle = page.getByRole('button', { name: /toggle properties inspector/i });
    if ((await inspectorToggle.count()) > 0
      && (await inspectorToggle.first().getAttribute('aria-expanded')) === 'false') {
      await inspectorToggle.first().click();
      await expect(inspector).toBeVisible();
    }
    await expect(
      inspector.getByText(/geometry inspector/i).first(),
      `geometry inspector is missing from the inspector at ${tag}`,
    ).toBeVisible();

    // ── Status bar states physical size and DPI ──────────────────────────────
    const status = page.locator('.studio-status-bar');
    await expect(status, `status bar is missing at ${tag}`).toBeVisible();
    const sizeItem = status.locator('[data-status="size"]');
    const dpiItem = status.locator('[data-status="dpi"]');
    await expect(sizeItem).toBeVisible();
    await expect(dpiItem).toBeVisible();
    const sizeText = (await sizeItem.innerText()).replace(/\s+/g, ' ').trim();
    const dpiText = (await dpiItem.innerText()).replace(/\s+/g, ' ').trim();
    // Physical size: two positive numbers joined by × (or x), with a mm unit.
    expect(sizeText, `status bar size does not state the physical size at ${tag}: "${sizeText}"`).toMatch(
      /(\d+(?:[.,]\d+)?)\s*[×x]\s*(\d+(?:[.,]\d+)?)\s*(mm|มม\.)/i,
    );
    expect(dpiText, `status bar DPI is not a numeric DPI at ${tag}: "${dpiText}"`).toMatch(/\b(1\d{2}|2\d{2}|3\d{2}|4\d{2}|6\d{2})\s*DPI\b/i);

    // ── Visual record ───────────────────────────────────────────────────────
    await page.screenshot({ path: `artifacts/browser/paper-profile-studio-${tag}.png`, fullPage: false });

    // Narrow layouts draw the chrome as drawers, so the default-recorded state
    // can be mostly drawer. Record the canvas-first state too, and prove the
    // canvas is actually reachable (topmost at its own centre) once the
    // operator collapses the drawers.
    if (viewport.width <= 1024) {
      const railToggle = toggles.nth(0);
      const inspectorToggle = toggles.nth(1);
      if ((await railToggle.getAttribute('aria-expanded')) === 'true') await railToggle.click();
      if ((await inspectorToggle.getAttribute('aria-expanded')) === 'true') await inspectorToggle.click();
      const narrowCanvasBox = await canvas.boundingBox();
      expect(narrowCanvasBox, `canvas has no box at ${tag}`).not.toBeNull();
      const reachable = await page.evaluate(
        ({ x, y }) => {
          const hit = document.elementFromPoint(x, y);
          return Boolean(hit && hit.closest('.studio-shell__canvas'));
        },
        { x: narrowCanvasBox!.x + narrowCanvasBox!.width / 2, y: narrowCanvasBox!.y + narrowCanvasBox!.height / 2 },
      );
      expect(reachable, `canvas is not reachable with the drawers collapsed at ${tag}`).toBe(true);
      await page.screenshot({ path: `artifacts/browser/paper-profile-studio-${tag}-canvas.png`, fullPage: false });
    }
  });
}
