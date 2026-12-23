/**
 * Paper Profile Studio — responsive contract.
 *
 * The Studio is a full-bleed workspace: one toolbar, a resizable layers rail, a
 * canvas that owns the viewport, a resizable contextual inspector and a status
 * line. This spec measures that claim at every width the product targets,
 * instead of trusting the stylesheet.
 *
 * The measurements are deliberately about what the operator can see:
 *  - `document.documentElement.scrollWidth <= innerWidth + 1` (a 1px tolerance for
 *    sub-pixel rounding, not for design overflow), and no page-level scrolling at
 *    all while the studio is mounted;
 *  - the canvas is a real working area, not a sliver (> 240 x 240 CSS px), and the
 *    whole sheet is framed inside it;
 *  - the layer rail and the inspector actually disappear and come back: above
 *    720px they are columns that shrink, below 720px they are drawers over the
 *    canvas;
 *  - the three Studio views live in the toolbar, the output policy is offered in
 *    the inspector's Output section, the geometry read-out is the inspector's
 *    advanced-geometry disclosure;
 *  - the status bar states the physical size, the DPI and the zoom.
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
  await expect(page.locator('.pp-studio')).toBeVisible();
  await expect(page.locator('.pp-studio__bar')).toHaveCount(1);
  await expect(page.locator('.pp-studio__canvas')).toBeVisible();
}

/**
 * Press a panel's own collapse control and prove the panel leaves and returns.
 *
 * The studio has no `aria-expanded` chrome toggles: each panel owns a close
 * control in its header, and once collapsed it is unmounted and replaced by an
 * edge re-open control. The assertion is about the flip (open -> gone -> back),
 * not about a fixed default.
 */
function panelControl(page: Page, kind: 'rail' | 'inspector') {
  const panel = page.locator(kind === 'rail' ? '.pp-studio__rail' : '.pp-studio__inspector');
  return {
    panel,
    // The panel header's last control is its collapse button (the rail's header
    // also carries Add Field, so "last" is the stable, locale-independent handle).
    close: panel.locator('.pp-studio__panel-head button').last(),
    reopen: page.locator(kind === 'rail' ? '.pp-studio__reopen--start' : '.pp-studio__reopen--end'),
  };
}

async function expectPanelToggle(page: Page, kind: 'rail' | 'inspector', label: string): Promise<void> {
  const { panel, close, reopen } = panelControl(page, kind);
  // At phone widths the two drawers overlap and the inspector is mounted after the
  // rail, so it paints above it. Testing the rail therefore means collapsing the
  // inspector first (its own control is topmost) and restoring it afterwards; the
  // inspector's control is always reachable, so it needs no such preparation.
  const inspector = panelControl(page, 'inspector');
  const restoreInspector = kind === 'rail' && (await inspector.panel.count()) > 0;
  if (restoreInspector) {
    await inspector.close.click();
    await expect(inspector.panel).toHaveCount(0);
  }

  await expect(panel, `${label} is missing`).toBeVisible();
  await expect(close, `${label} collapse control is missing`).toBeVisible();
  // The panel header must fit its own controls: a collapse control that spills
  // outside the panel is not reliably reachable (the rail's right edge carries the
  // resize strip, and the canvas paints over anything past the panel).
  const [panelBox, closeBox] = [await panel.boundingBox(), await close.boundingBox()];
  expect(panelBox, `${label} has no box`).not.toBeNull();
  expect(closeBox, `${label} collapse control has no box`).not.toBeNull();
  expect(
    closeBox!.x + closeBox!.width,
    `${label} collapse control overflows its panel by ${Math.round(closeBox!.x + closeBox!.width - (panelBox!.x + panelBox!.width))} px`,
  ).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 2);
  await close.click();
  await expect(panel, `${label} did not collapse`).toHaveCount(0);
  await expect(reopen, `${label} re-open control is missing`).toBeVisible();
  await reopen.click();
  await expect(panel, `${label} did not re-open`).toBeVisible();
  await expect(reopen, `${label} re-open control stayed after re-open`).toHaveCount(0);

  if (restoreInspector) {
    await inspector.reopen.click();
    await expect(inspector.panel).toBeVisible();
  }
}

function boxesInside(
  outer: { x: number; y: number; width: number; height: number },
  inner: { x: number; y: number; width: number; height: number },
  tolerance = 2,
): boolean {
  return (
    inner.x >= outer.x - tolerance
    && inner.y >= outer.y - tolerance
    && inner.x + inner.width <= outer.x + outer.width + tolerance
    && inner.y + inner.height <= outer.y + outer.height + tolerance
  );
}

/**
 * Selects the first layer, reaching it past an overlapping inspector drawer.
 *
 * At phone widths the inspector drawer paints above the rail, so the operator
 * collapses it, picks the layer and re-opens it; the helper does the same and
 * leaves the inspector visible for the caller's assertions.
 */
async function selectFirstLayer(page: Page): Promise<void> {
  const inspector = page.locator('.pp-studio__inspector');
  const covered = await page.evaluate(() => {
    const layer = document.querySelector('.pp-studio__layer');
    if (!layer) return false;
    const rect = layer.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return !(hit && layer.contains(hit));
  });
  if (covered) {
    await inspector.locator('.pp-studio__panel-head button').last().click();
    await expect(inspector).toHaveCount(0);
  }
  await page.locator('.pp-studio__layer').first().click();
  if (covered) {
    await page.locator('.pp-studio__reopen--end').click();
    await expect(inspector).toBeVisible();
  }
}

for (const viewport of VIEWPORTS) {
  const tag = `${viewport.width}x${viewport.height}`;

  test(`studio fits ${tag} without horizontal overflow and keeps its chrome usable`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openStudio(page);

    // ── No page-level scroll: the studio is the viewport ─────────────────────
    expect(await hasHorizontalPageScroll(page), `page scrolls sideways at ${tag}`).toBe(false);
    const pageMetrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }));
    expect(pageMetrics.scrollWidth, `documentElement.scrollWidth at ${tag}`)
      .toBeLessThanOrEqual(pageMetrics.innerWidth + 1);
    // A full-bleed workspace never scrolls the document: its own regions scroll.
    expect(pageMetrics.scrollHeight, `documentElement.scrollHeight at ${tag}`)
      .toBeLessThanOrEqual(pageMetrics.innerHeight + 1);

    // ── The canvas is a real working area, and frames the whole sheet ────────
    const canvas = page.locator('.pp-studio__canvas');
    await expect(canvas, `canvas is missing at ${tag}`).toBeVisible();
    const canvasBox = await canvas.boundingBox();
    expect(canvasBox, `canvas has no box at ${tag}`).not.toBeNull();
    expect(canvasBox!.width, `canvas is too narrow at ${tag}`).toBeGreaterThan(240);
    expect(canvasBox!.height, `canvas is too short at ${tag}`).toBeGreaterThan(240);
    const paper = await page.locator('.pp-studio__pane--design .pp-canvas-viewport__content').first().boundingBox();
    expect(paper, `design paper has no box at ${tag}`).not.toBeNull();
    expect(
      boxesInside(canvasBox!, paper!),
      `the whole sheet is not framed inside the canvas at ${tag}`,
    ).toBe(true);

    // ── The layers rail and the inspector collapse and come back ─────────────
    await expectPanelToggle(page, 'rail', 'layer rail');
    await expectPanelToggle(page, 'inspector', 'inspector');

    // ── The three Studio views live in the toolbar ───────────────────────────
    const tabs = page.locator('.pp-studio__modes [role="tab"]');
    expect(await tabs.count(), `expected Design, Live Output and Split View at ${tag}`).toBe(3);
    for (let index = 0; index < (await tabs.count()); index += 1) {
      await expect(tabs.nth(index)).toBeVisible();
      expect((await tabs.nth(index).innerText()).trim().length, `mode tab ${index} has no label at ${tag}`).toBeGreaterThan(0);
    }

    // ── The output policy selector is the inspector's Output section ────────
    const inspector = page.locator('.pp-studio__inspector');
    await expect(inspector, `inspector is missing at ${tag}`).toBeVisible();
    const policy = inspector.locator('select').filter({ has: page.locator('option[value="actual"]') }).first();
    await expect(policy, `output policy selector is missing at ${tag}`).toBeVisible();
    expect(await policy.locator('option').count(), `output policy must offer four choices at ${tag}`).toBe(4);

    // ── The geometry read-out is the inspector's advanced-geometry disclosure ─
    await selectFirstLayer(page);
    await expect(inspector.locator('.pp-studio__panel-head')).toContainText('Element');
    const disclosure = inspector.locator('details.pp-studio__disclosure');
    await expect(disclosure, `advanced geometry disclosure is missing from the inspector at ${tag}`).toBeVisible();
    await disclosure.locator('summary').click();
    await expect(
      disclosure.locator('.pp-studio__disclosure-body'),
      `geometry inspector is missing from the disclosure at ${tag}`,
    ).toContainText('Geometry inspector');

    // ── Status bar states physical size, DPI and zoom ─────────────────────────
    const status = page.locator('.pp-studio__status');
    await expect(status, `status bar is missing at ${tag}`).toBeVisible();
    const sizeItem = status.locator('[data-status="size"]');
    const dpiItem = status.locator('[data-status="dpi"]');
    // `[data-status="zoom"]` is the status bar's zoom cluster (read-out + the
    // zoom in/out, Fit page and actual-size controls); the read-out is its value.
    const zoomItem = status.locator('.pp-studio__zoom-value');
    await expect(sizeItem).toBeVisible();
    await expect(dpiItem).toBeVisible();
    await expect(zoomItem).toBeVisible();
    const sizeText = (await sizeItem.innerText()).replace(/\s+/g, ' ').trim();
    const dpiText = (await dpiItem.innerText()).replace(/\s+/g, ' ').trim();
    const zoomText = (await zoomItem.innerText()).replace(/\s+/g, ' ').trim();
    // Physical size: two positive numbers joined by × (or x), with a mm unit.
    expect(sizeText, `status bar size does not state the physical size at ${tag}: "${sizeText}"`).toMatch(
      /(\d+(?:[.,]\d+)?)\s*[×x]\s*(\d+(?:[.,]\d+)?)\s*(mm|มม\.)/i,
    );
    expect(dpiText, `status bar DPI is not a numeric DPI at ${tag}: "${dpiText}"`).toMatch(/\b(1\d{2}|2\d{2}|3\d{2}|4\d{2}|6\d{2})\s*DPI\b/i);
    expect(zoomText, `status bar zoom is not a percentage at ${tag}: "${zoomText}"`).toMatch(/\d+\s*%/);

    // ── Visual record ───────────────────────────────────────────────────────
    await page.screenshot({ path: `artifacts/browser/paper-profile-studio-${tag}.png`, fullPage: false });

    // The canvas is reachable (topmost at its own centre) with both panels
    // collapsed: above 720px they are columns, so collapsing frees the space;
    // at 390px they are drawers, so collapsing hands the canvas back.
    // Collapse the topmost drawer first (the inspector paints above the rail).
    for (const kind of ['inspector', 'rail'] as const) {
      const { panel, close } = panelControl(page, kind);
      if (await panel.count()) await close.click();
    }
    const narrowCanvasBox = await canvas.boundingBox();
    expect(narrowCanvasBox, `canvas has no box at ${tag}`).not.toBeNull();
    const reachable = await page.evaluate(
      ({ x, y }) => {
        const hit = document.elementFromPoint(x, y);
        return Boolean(hit && hit.closest('.pp-studio__canvas'));
      },
      { x: narrowCanvasBox!.x + narrowCanvasBox!.width / 2, y: narrowCanvasBox!.y + narrowCanvasBox!.height / 2 },
    );
    expect(reachable, `canvas is not reachable with the panels collapsed at ${tag}`).toBe(true);
    await page.screenshot({ path: `artifacts/browser/paper-profile-studio-${tag}-canvas.png`, fullPage: false });
  });
}
