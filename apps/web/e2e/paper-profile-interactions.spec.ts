/**
 * Paper Profile Studio — professional interaction set.
 *
 * This suite proves the canvas editing gestures an operator expects from a
 * label designer actually work end to end against the *production* bundle
 * (`apps/web/dist`, served statically: see `playwright.config.ts`). It is a
 * behaviour suite, not a snapshot suite: every assertion is either an
 * accessible-state contract (`aria-pressed`, `aria-selected`, `role`), an
 * inspector number in millimetres, or a measured DOM geometry.
 *
 * Seed: the print-fidelity reference label — 100 x 75 mm at 203 dpi with zero
 * margins — carries the three fields the print work reports on:
 *   header   text    at (2, 2) mm
 *   footer   text    at (60, 60) mm
 *   barcode  code128 at (20, 30) mm, 28 x 12 mm
 * The editor stores field coordinates in printable-area millimetres; with zero
 * margins the canvas position and the stored number are the same value, so a
 * drag's committed X is directly comparable to the inspector.
 *
 * Canvas viewport note (and the reason every case frames the page first):
 * at 1440 x 900 the Studio's `.pp-canvas-viewport` measures 425 x 192 px, while
 * the sheet at 100% is 377.9 x 283.5 px. `useCanvasViewport` centres the sheet,
 * so the top ~46 px (and with it the header at y = 2 mm) is clipped even though
 * the page itself has room. Playwright cannot click a clipped field ("<div
 * class="pp-preview-stage"> intercepts pointer events"), which is a real
 * layout defect reported with this suite — tests therefore use the product's
 * own Fit page command (or pan, in the 100% drag case) before touching a field.
 *
 * Fixed in the harness, not asserted: `installHarness` serves the built
 * `index.html` for documents, answers the auth bootstrap/`/me`, and the
 * `paper-profiles` list is mocked with the reference profile.
 *
 * Missing interactions are recorded as `test.fixme` with a `MISSING:` comment:
 *   1. the layer rail does not reflect a multi-selection (only the primary row
 *      is `aria-selected`);
 *   2. there is no field context menu (no `onContextMenu` anywhere in the
 *      editor, so a right click opens the browser menu and no `role=menu`).
 */
import { expect, test, type Page } from '@playwright/test';
import { installHarness } from './support.js';

const PROFILE_NAME = 'Fidelity Lab 100 × 75';

/** The reported 100 x 75 mm / 203 dpi regression label, zero margins. */
const REFERENCE_FIELDS = [
  {
    id: 'f-header',
    key: 'header',
    label: 'Header',
    defaultValue: 'HEADER',
    type: 'text',
    xMm: 2,
    yMm: 2,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
  },
  {
    id: 'f-footer',
    key: 'footer',
    label: 'Footer',
    defaultValue: 'FOOTER',
    type: 'text',
    xMm: 60,
    yMm: 60,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
  },
  {
    id: 'f-barcode',
    key: 'barcode',
    label: 'Barcode',
    defaultValue: '1234567890',
    type: 'barcode',
    barcodeSymbology: 'code128',
    barcodeWidthMm: 28,
    barcodeHeightMm: 12,
    xMm: 20,
    yMm: 30,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
  },
];

const REFERENCE_PROFILE = {
  id: 'pp-fidelity-100x75',
  code: 'FIDELITY_LAB_100X75',
  name: PROFILE_NAME,
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  outputPolicy: 'actual',
  fields: REFERENCE_FIELDS,
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
};

const canvasField = (page: Page, id: string) =>
  page.locator(`.pp-preview-panel .pp-canvas-field[data-field-id="${id}"]`);

const xInput = (page: Page) => page.locator('.pp-props').getByLabel('X (mm)');
const yInput = (page: Page) => page.locator('.pp-props').getByLabel('Y (mm)');

async function openEditor(page: Page): Promise<void> {
  await installHarness(page, {
    locale: 'en',
    api: (url, route, method) => {
      // The production build maps `/v1/...` onto `/api/v1/...`.
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/paper-profiles' && method === 'GET') {
        route.fulfill({ json: [REFERENCE_PROFILE] });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && (method === 'PUT' || method === 'POST')) {
        route.fulfill({ status: method === 'POST' ? 201 : 200, json: REFERENCE_PROFILE });
        return true;
      }
      if (/artwork$/.test(path)) {
        route.fulfill({ status: 404, json: { error: 'NOT_FOUND', message: 'no artwork' } });
        return true;
      }
      return false;
    },
  });
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  await page.getByRole('button', { name: `Edit: ${PROFILE_NAME}` }).click();
  await expect(page.locator('.pp-form-panel')).toBeVisible();
  await expect(page.locator('.pp-canvas-field')).toHaveCount(REFERENCE_FIELDS.length);
}

/** The transformed sheet element (the document surface the fields live on). */
async function sheetBox(page: Page) {
  const box = await page.locator('.pp-canvas-viewport__content > div').first().boundingBox();
  if (!box) throw new Error('design canvas sheet is not rendered');
  return box;
}

/** The clipping box the viewport transform is measured against. */
async function viewportBox(page: Page) {
  const box = await page.locator('.pp-canvas-viewport').boundingBox();
  if (!box) throw new Error('design canvas viewport is not rendered');
  return box;
}

/** `px per millimetre` at the current zoom (1 mm == sheetWidth / 100 px). */
async function pixelsPerMm(page: Page): Promise<number> {
  return (await sheetBox(page)).width / 100;
}

/** The zoom percentage the Studio status bar states. */
async function zoomPercent(page: Page): Promise<number> {
  const text = await page.locator('[data-status="zoom"] .studio-status-bar__value').innerText();
  return Number.parseInt(text, 10);
}

async function blurActiveElement(page: Page): Promise<void> {
  await page.evaluate(() => {
    const element = document.activeElement;
    if (element instanceof HTMLElement) element.blur();
  });
}

/**
 * Frames the whole sheet through the product's Fit page command.
 *
 * Used by every case that needs to click fields: at the default 100% zoom the
 * 12rem viewport is shorter than the sheet and `useCanvasViewport` centres it,
 * which clips the top of the paper (the defect documented in the header).
 */
async function fitPage(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Reset zoom to fit' }).click();
  await expect.poll(async () => {
    const [sheet, viewport] = [await sheetBox(page), await viewportBox(page)];
    return sheet.width <= viewport.width - 2 && sheet.height <= viewport.height - 2;
  }).toBe(true);
  await expect.poll(() => zoomPercent(page), { message: 'Fit page must produce a positive zoom level' })
    .toBeGreaterThan(0);
}

async function dragFieldBy(page: Page, id: string, dxMm: number, dyMm: number): Promise<void> {
  const field = canvasField(page, id);
  const scale = await pixelsPerMm(page);
  const box = await field.boundingBox();
  if (!box) throw new Error(`field ${id} has no bounding box`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dxMm * scale, y + dyMm * scale, { steps: 8 });
  await page.mouse.up();
}

/**
 * Space + drag pans the viewport. Blurring first is required because Space is
 * also the activation key of a focused button: with a zoom control still
 * focused, the keyup re-runs that control and snaps the view back.
 */
async function spaceDrag(page: Page, from: { x: number; y: number }, dx: number, dy: number): Promise<void> {
  await blurActiveElement(page);
  await page.mouse.move(from.x, from.y);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Space');
}

const fieldLabels = (page: Page) =>
  page.locator('.pp-canvas-field').evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('aria-label')),
  );

/** The dashed alignment-guide lines drawn inside the sheet (two when a field is selected). */
async function alignmentGuides(page: Page) {
  return page.evaluate(() => {
    const field = document.querySelector('.pp-canvas-field');
    const sheet = field?.parentElement?.parentElement;
    if (!sheet) return [];
    // Read the *computed* border style: React writes the shorthand
    // (`border-left: 1px dashed var(--pp-canvas-guide)`) and a var() shorthand
    // does not expand into `style.borderLeftStyle`.
    return Array.from(sheet.querySelectorAll<HTMLElement>('div'))
      .map((element) => ({ element, style: getComputedStyle(element) }))
      .filter(({ style }) => style.borderLeftStyle === 'dashed' || style.borderTopStyle === 'dashed')
      .map(({ element, style }) => {
        const rect = element.getBoundingClientRect();
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          vertical: style.borderLeftStyle === 'dashed',
        };
      });
  });
}

/** The Geometry inspector's Design X, formatted to 0.01 mm (e.g. "12.00"). */
async function designGeometryX(page: Page): Promise<string | null> {
  const panel = page
    .locator('.pp-studio-inspector .ui-panel')
    .filter({ has: page.getByRole('heading', { name: 'Geometry inspector' }) });
  return panel.evaluate((root) => {
    const headings = Array.from(root.querySelectorAll('h3'));
    const design = headings.find((heading) => (heading.textContent ?? '').trim().startsWith('Design'));
    const section = design?.parentElement;
    if (!section) return null;
    const labels = Array.from(section.querySelectorAll('span'));
    const label = labels.find((span) => (span.textContent ?? '').trim() === 'X');
    return label?.nextElementSibling?.textContent?.trim() ?? null;
  });
}

test.describe('paper profile studio interactions', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('click selects a field, shift-click extends the selection and empty space clears it', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    const footer = canvasField(page, 'f-footer');
    const barcode = canvasField(page, 'f-barcode');

    await header.click();
    await expect(header).toHaveAttribute('aria-pressed', 'true');
    await expect(footer).toHaveAttribute('aria-pressed', 'false');
    // The layer rail has one row per field; the selected field's row says so.
    await expect(page.locator('.studio-layers__select[data-layer-id="f-header"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.studio-layers__select[aria-selected="true"]')).toHaveCount(1);
    await expect(xInput(page)).toHaveValue('2');

    await barcode.click({ modifiers: ['Shift'] });
    await expect(header).toHaveAttribute('aria-pressed', 'true');
    await expect(barcode).toHaveAttribute('aria-pressed', 'true');
    await expect(footer).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.pp-props')).toContainText('2 fields selected');

    // A plain click on empty canvas space clears the whole selection.
    const sheet = await sheetBox(page);
    await page.mouse.click(sheet.x - 10, sheet.y - 10);
    await expect(page.locator('.pp-canvas-field[aria-pressed="true"]')).toHaveCount(0);
    await expect(page.locator('.studio-layers__select[aria-selected="true"]')).toHaveCount(0);
    await expect(page.locator('.pp-props')).toContainText('Paper');
  });

  test('dragging on empty canvas selects every field the marquee touches', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const sheet = await sheetBox(page);
    const scale = sheet.width / 100;
    // From the stage just outside the paper's top-left corner across the
    // header (2, 2) and the barcode (20, 30); the footer at (60, 60) is outside
    // the rectangle that is drawn.
    const from = { x: sheet.x - 10, y: sheet.y - 10 };
    const to = { x: sheet.x + 50 * scale, y: sheet.y + 45 * scale };

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await expect(page.locator('.pp-marquee')).toBeVisible();
    const marquee = await page.locator('.pp-marquee').boundingBox();
    expect(marquee, 'the marquee rectangle must be drawn while dragging').not.toBeNull();
    expect(marquee!.width).toBeGreaterThan(50);
    expect(marquee!.height).toBeGreaterThan(40);

    await page.mouse.up();
    await page.mouse.move(0, 0);
    await expect(page.locator('.pp-marquee')).toHaveCount(0);
    await expect(canvasField(page, 'f-header')).toHaveAttribute('aria-pressed', 'true');
    await expect(canvasField(page, 'f-barcode')).toHaveAttribute('aria-pressed', 'true');
    await expect(canvasField(page, 'f-footer')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.pp-props')).toContainText('2 fields selected');
  });

  test('a 10 mm drag commits exactly 12.00 mm at 100%, 25% and the ~400% zoom detent', async ({ page }) => {
    await openEditor(page);
    const header = canvasField(page, 'f-header');
    const footer = canvasField(page, 'f-footer');
    // The canvas now opens fitted to its viewport; reset to 100% for this case.
    await page.keyboard.press('0');
    await expect(page.locator('.pp-canvas-zoom__value')).toHaveAttribute('aria-label', 'Zoom: 100%');

    // At 100% the sheet is taller than the clipped viewport (see file header):
    // pan it down until the header at y = 2 mm is inside the viewport, then
    // select and drag it. This is the document-space drag the operator makes.
    const sheet100 = await sheetBox(page);
    const viewport = await viewportBox(page);
    const clippedTop = Math.max(0, viewport.y + 8 - (sheet100.y + 2 * (sheet100.width / 100)));
    await spaceDrag(page, { x: sheet100.x + sheet100.width * 0.8, y: sheet100.y + sheet100.height * 0.66 }, 0, clippedTop + 4);
    await expect.poll(async () => {
      const [field, view] = [await header.boundingBox(), await viewportBox(page)];
      return Boolean(field && view && field.y >= view.y && field.y + field.height <= view.y + view.height);
    }).toBe(true);
    await header.click();
    await expect(header).toHaveAttribute('aria-pressed', 'true');

    await dragFieldBy(page, 'f-header', 10, 0);
    await expect(header).toHaveAttribute('aria-label', 'header at 12, 2 mm');
    await expect(xInput(page)).toHaveValue('12');
    await expect.poll(() => designGeometryX(page), { message: 'inspector X after the 100% drag' }).toBe('12.00');
    await expect(footer).toHaveAttribute('aria-label', 'footer at 60, 60 mm');

    // Undo restores the pre-drag document so the next zoom starts from x = 2 mm.
    await page.keyboard.press('Control+z');
    await expect(header).toHaveAttribute('aria-label', 'header at 2, 2 mm');

    // 25% — the zoom-out ladder clamps there; the small sheet still accepts
    // the same 10 mm pointer drag.
    for (let step = 0; step < 8; step += 1) await page.keyboard.press('-');
    await expect.poll(() => zoomPercent(page)).toBe(25);
    await dragFieldBy(page, 'f-header', 10, 0);
    await expect(header).toHaveAttribute('aria-label', 'header at 12, 2 mm');
    await expect(xInput(page)).toHaveValue('12');
    await expect.poll(() => designGeometryX(page), { message: 'inspector X after the 25% drag' }).toBe('12.00');
    await expect(footer).toHaveAttribute('aria-label', 'footer at 60, 60 mm');

    await page.keyboard.press('Control+z');
    await expect(header).toHaveAttribute('aria-label', 'header at 2, 2 mm');

    // ~400% — zoom steps are x1.25, so 400% is not a detent. Framing the
    // selected field lands at 767%; three steps down is 393%, the 400%
    // neighbourhood. The drag must still commit the same 12.00 mm.
    await page.locator('.pp-canvas-zoom').getByRole('button', { name: /^Zoom in · Selection/ }).click();
    await expect.poll(() => zoomPercent(page)).toBeGreaterThan(700);
    await blurActiveElement(page);
    for (let step = 0; step < 3; step += 1) await page.keyboard.press('-');
    const near400 = await zoomPercent(page);
    expect(near400, 'the 400% neighbourhood of the x1.25 zoom ladder').toBeGreaterThan(350);
    expect(near400).toBeLessThan(420);
    await dragFieldBy(page, 'f-header', 10, 0);
    await expect(header).toHaveAttribute('aria-label', 'header at 12, 2 mm');
    await expect(xInput(page)).toHaveValue('12');
    await expect.poll(() => designGeometryX(page), { message: 'inspector X after the ~400% drag' }).toBe('12.00');
    await expect(footer).toHaveAttribute('aria-label', 'footer at 60, 60 mm');
  });

  test('one drag is exactly one undo step and redo replays it', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    await header.click();
    await expect(xInput(page)).toHaveValue('2');

    await dragFieldBy(page, 'f-header', 10, 0);
    await expect(xInput(page)).toHaveValue('12');

    // One Ctrl+Z must land on the pre-drag value, never an intermediate frame.
    await page.keyboard.press('Control+z');
    await expect(xInput(page)).toHaveValue('2');
    await expect(header).toHaveAttribute('aria-label', 'header at 2, 2 mm');
    await expect.poll(() => designGeometryX(page)).toBe('2.00');

    await page.keyboard.press('Control+Shift+z');
    await expect(xInput(page)).toHaveValue('12');
    await expect(header).toHaveAttribute('aria-label', 'header at 12, 2 mm');
  });

  test('the corner grip resizes only the selected field', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const barcode = canvasField(page, 'f-barcode');
    const header = canvasField(page, 'f-header');
    const footer = canvasField(page, 'f-footer');
    await barcode.click();

    const widthInput = page.locator('.pp-props').getByLabel('Width (mm)');
    const heightInput = page.locator('.pp-props').getByLabel('Height (mm)');
    await expect(widthInput).toHaveValue('28');
    await expect(heightInput).toHaveValue('12');
    const scale = await pixelsPerMm(page);
    const barcodeBefore = await barcode.boundingBox();
    const headerBefore = await header.boundingBox();
    const footerBefore = await footer.boundingBox();
    if (!barcodeBefore || !headerBefore || !footerBefore) throw new Error('fields are not rendered');

    const grip = barcode.locator('.pp-resize-handle');
    await expect(grip).toBeVisible();
    const gripBox = await grip.boundingBox();
    if (!gripBox) throw new Error('resize grip is not rendered');
    const x = gripBox.x + gripBox.width / 2;
    const y = gripBox.y + gripBox.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 5 * scale, y + 5 * scale, { steps: 8 });
    await page.mouse.up();

    // The barcode's own width/height grow by 5 mm...
    await expect(widthInput).toHaveValue('33');
    await expect(heightInput).toHaveValue('17');
    const barcodeAfter = await barcode.boundingBox();
    if (!barcodeAfter) throw new Error('barcode disappeared after resize');
    expect(barcodeAfter.width).toBeGreaterThan(barcodeBefore.width + 5 * scale - 2);
    expect(barcodeAfter.height).toBeGreaterThan(barcodeBefore.height + 5 * scale - 2);
    await expect(barcode).toHaveAttribute('aria-label', 'barcode at 20, 30 mm');

    // ...and every other field keeps its exact box and anchor.
    const headerAfter = await header.boundingBox();
    const footerAfter = await footer.boundingBox();
    for (const [label, before, after] of [
      ['header', headerBefore, headerAfter],
      ['footer', footerBefore, footerAfter],
    ] as const) {
      expect(after, `${label} disappeared after the resize`).not.toBeNull();
      expect(Math.abs(after!.x - before.x), `${label} x moved when only the barcode resized`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(after!.y - before.y), `${label} y moved when only the barcode resized`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(after!.width - before.width), `${label} width changed when only the barcode resized`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(after!.height - before.height), `${label} height changed when only the barcode resized`).toBeLessThanOrEqual(0.5);
    }
    await expect(header).toHaveAttribute('aria-label', 'header at 2, 2 mm');
    await expect(footer).toHaveAttribute('aria-label', 'footer at 60, 60 mm');
  });

  test('arrow keys nudge 0.1 mm and Shift+arrow 1 mm for one field and a multi-selection', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    const barcode = canvasField(page, 'f-barcode');
    await header.click();
    await expect(xInput(page)).toHaveValue('2');

    await page.keyboard.press('ArrowRight');
    await expect(header).toHaveAttribute('aria-label', 'header at 2.1, 2 mm');
    await expect(xInput(page)).toHaveValue('2.1');

    await page.keyboard.press('Shift+ArrowRight');
    await expect(header).toHaveAttribute('aria-label', 'header at 3.1, 2 mm');
    await expect(xInput(page)).toHaveValue('3.1');

    // Shift-click makes a two-field selection; an arrow now moves both fields
    // by the same delta, and Shift+arrow moves both by 1 mm.
    await barcode.click({ modifiers: ['Shift'] });
    await expect(page.locator('.pp-props')).toContainText('2 fields selected');
    await page.keyboard.press('ArrowDown');
    await expect(header).toHaveAttribute('aria-label', 'header at 3.1, 2.1 mm');
    await expect(barcode).toHaveAttribute('aria-label', 'barcode at 20, 30.1 mm');

    await page.keyboard.press('Shift+ArrowDown');
    await expect(header).toHaveAttribute('aria-label', 'header at 3.1, 3.1 mm');
    await expect(barcode).toHaveAttribute('aria-label', 'barcode at 20, 31.1 mm');
  });

  test('dragging within 1 mm of another field snaps to its X and shows the alignment guide', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    const footer = canvasField(page, 'f-footer');
    await header.click();

    // A selected field always publishes its two guides (vertical X, horizontal Y).
    expect(await alignmentGuides(page)).toHaveLength(2);
    const scale = await pixelsPerMm(page);
    const headerBox = await header.boundingBox();
    const footerBox = await footer.boundingBox();
    if (!headerBox || !footerBox) throw new Error('fields are not rendered');
    const x = headerBox.x + headerBox.width / 2;
    const y = headerBox.y + headerBox.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    // Move the anchor to 58.5 mm — 1.5 mm shy of the footer's X = 60 mm, inside
    // the 2 mm snap threshold.
    await page.mouse.move(x + (58.5 - 2) * scale, y, { steps: 10 });
    await expect(header, 'the header must snap to the footer X while still dragging').toHaveAttribute(
      'aria-label',
      'header at 60, 2 mm',
    );
    const guidesDuringDrag = await alignmentGuides(page);
    expect(guidesDuringDrag).toHaveLength(2);
    const verticalGuide = guidesDuringDrag.find((guide) => guide.vertical);
    expect(verticalGuide, 'the vertical alignment guide must be visible while dragging').toBeDefined();
    expect(Math.abs(verticalGuide!.x - footerBox.x), 'the guide must sit on the footer X').toBeLessThanOrEqual(1);
    await page.mouse.up();

    await expect(header).toHaveAttribute('aria-label', 'header at 60, 2 mm');
    await expect(xInput(page)).toHaveValue('60');
    expect(await alignmentGuides(page)).toHaveLength(2);
  });

  test('clipboard, delete, lock and stacking commands operate on the selection', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    const footer = canvasField(page, 'f-footer');
    const fields = page.locator('.pp-canvas-field');
    await header.click();

    // Ctrl+D duplicates the selection (+1), Ctrl+C/Ctrl+V pastes (+1), Delete
    // removes the pasted field (-1).
    await expect(fields).toHaveCount(3);
    await page.keyboard.press('Control+d');
    await expect(fields).toHaveCount(4);
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await expect(fields).toHaveCount(5);
    await fields.last().click();
    await page.keyboard.press('Delete');
    await expect(fields).toHaveCount(4);

    // Locking the footer removes its resize grip and makes pointer drags inert.
    await footer.click();
    await page.locator('.pp-props').getByRole('button', { name: /^Lock position/ }).click();
    await expect(footer.locator('.pp-resize-handle')).toHaveCount(0);
    const lockedLabel = await footer.getAttribute('aria-label');
    const lockedBox = await footer.boundingBox();
    await dragFieldBy(page, 'f-footer', 10, 5);
    await expect(footer).toHaveAttribute('aria-label', lockedLabel ?? '');
    const lockedAfter = await footer.boundingBox();
    if (!lockedBox || !lockedAfter) throw new Error('footer is not rendered');
    expect(Math.abs(lockedAfter.x - lockedBox.x), 'a locked field must not move').toBeLessThanOrEqual(0.5);
    expect(Math.abs(lockedAfter.y - lockedBox.y), 'a locked field must not move').toBeLessThanOrEqual(0.5);
    await page.locator('.pp-props').getByRole('button', { name: /^Unlock position/ }).click();
    await expect(footer.locator('.pp-resize-handle')).toHaveCount(1);

    // Bring to front / send to back change the DOM stacking order (later fields
    // paint on top; the canvas renders in document order).
    const order = () =>
      page.locator('.pp-canvas-field').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-field-id')),
      );
    await footer.click();
    expect((await order()).at(-1)).not.toBe('f-footer');
    await page.locator('.pp-props').getByRole('button', { name: /^Bring to front/ }).click();
    await expect.poll(async () => (await order()).at(-1)).toBe('f-footer');
    await page.locator('.pp-props').getByRole('button', { name: /^Send to back/ }).click();
    await expect.poll(async () => (await order())[0]).toBe('f-footer');
  });

  test('ctrl+wheel zooms about the cursor, space drag pans and the zoom keyboard works', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const fittedZoom = await zoomPercent(page);
    const labelsBefore = await fieldLabels(page);

    // Space + drag moves the sheet, never a field: the document labels are
    // unchanged while the sheet's screen position changes.
    const viewport = await viewportBox(page);
    const sheetBeforePan = await sheetBox(page);
    await spaceDrag(page, { x: viewport.x + 20, y: viewport.y + 20 }, 60, 40);
    await expect.poll(async () => (await sheetBox(page)).x).toBeGreaterThan(sheetBeforePan.x + 55);
    const sheetAfterPan = await sheetBox(page);
    expect(Math.abs(sheetAfterPan.x - sheetBeforePan.x - 60), 'pan should move the sheet by the pointer dx').toBeLessThanOrEqual(2);
    expect(Math.abs(sheetAfterPan.y - sheetBeforePan.y - 40), 'pan should move the sheet by the pointer dy').toBeLessThanOrEqual(2);
    expect(await fieldLabels(page)).toEqual(labelsBefore);

    // Ctrl+wheel changes the on-screen size and keeps the document point under
    // the cursor fixed (within 2 screen px).
    await page.getByRole('button', { name: 'Reset zoom to fit' }).click();
    await expect.poll(() => zoomPercent(page)).toBe(fittedZoom);
    const beforeZoom = await sheetBox(page);
    const cursor = { x: beforeZoom.x + beforeZoom.width * 0.3, y: beforeZoom.y + beforeZoom.height * 0.4 };
    const documentPoint = (sheet: { x: number; y: number; width: number; height: number }) => ({
      x: (cursor.x - sheet.x) / (sheet.width / 100),
      y: (cursor.y - sheet.y) / (sheet.height / 75),
    });
    const documentBefore = documentPoint(beforeZoom);
    await blurActiveElement(page);
    await page.mouse.move(cursor.x, cursor.y);
    await page.keyboard.down('Control');
    for (let step = 0; step < 3; step += 1) await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await expect.poll(() => zoomPercent(page), { message: 'ctrl+wheel must change the zoom readout' }).toBeGreaterThan(fittedZoom);
    const afterZoom = await sheetBox(page);
    expect(afterZoom.width, 'the sheet should grow on screen when it is zoomed in').toBeGreaterThan(beforeZoom.width + 20);
    const documentAfter = documentPoint(afterZoom);
    const driftPx = Math.hypot(
      (documentAfter.x - documentBefore.x) * (beforeZoom.width / 100),
      (documentAfter.y - documentBefore.y) * (beforeZoom.height / 75),
    );
    expect(driftPx, 'the document point under the cursor must not drift more than 2 px').toBeLessThanOrEqual(2);

    // Shift+1 fits the page, then +, - and 0 are the Figma navigation keys.
    await blurActiveElement(page);
    await page.keyboard.press('Shift+1');
    await expect.poll(() => zoomPercent(page)).toBe(fittedZoom);
    await page.keyboard.press('+');
    await expect.poll(() => zoomPercent(page), '+ must zoom in').toBeGreaterThan(fittedZoom);
    await page.keyboard.press('-');
    await expect.poll(() => zoomPercent(page), '- must zoom back out').toBe(fittedZoom);
    await page.keyboard.press('0');
    await expect.poll(() => zoomPercent(page), '0 must reset the view to 100%').toBe(100);
  });

  test('editing X in the inspector moves the canvas field live', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    await header.click();
    const input = xInput(page);
    await expect(input).toHaveValue('2');
    await expect(yInput(page)).toHaveValue('2');

    // No Enter and no blur: the canvas follows the draft value keystroke by keystroke.
    await input.fill('4');
    await expect(header).toHaveAttribute('aria-label', 'header at 4, 2 mm');
    await expect.poll(() => designGeometryX(page)).toBe('4.00');
    const sheet = await sheetBox(page);
    const headerBox = await header.boundingBox();
    if (!headerBox) throw new Error('header is not rendered');
    expect(Math.abs((headerBox.x - sheet.x) / (sheet.width / 100) - 4)).toBeLessThanOrEqual(0.1);

    await input.fill('42');
    await input.press('Enter');
    await expect(header).toHaveAttribute('aria-label', 'header at 42, 2 mm');
    await expect(input).toHaveValue('42');
    await expect.poll(() => designGeometryX(page)).toBe('42.00');
    const sheetAt42 = await sheetBox(page);
    const headerAt42 = await header.boundingBox();
    if (!headerAt42) throw new Error('header is not rendered after the inspector edit');
    expect(Math.abs((headerAt42.x - sheetAt42.x) / (sheetAt42.width / 100) - 42)).toBeLessThanOrEqual(0.1);
    // Only the edited field moved.
    await expect(canvasField(page, 'f-footer')).toHaveAttribute('aria-label', 'footer at 60, 60 mm');
  });

  test('rotation 90 changes the Live Output document while the Design sheet stays upright', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const designBefore = await sheetBox(page);
    expect(designBefore.width / designBefore.height).toBeCloseTo(100 / 75, 1);

    // Baseline Live Output document: the production HTML for an unrotated label.
    await page.getByRole('tab', { name: 'Live Output' }).click();
    const frame = page.locator('iframe[data-printops-preview-html="true"]');
    await expect(frame).toBeVisible();
    await expect.poll(async () => (await frame.getAttribute('srcdoc'))?.length ?? 0).toBeGreaterThan(100);
    const srcdocBefore = await frame.getAttribute('srcdoc');
    expect(srcdocBefore).not.toBeNull();
    expect(srcdocBefore, 'an unrotated profile must not print a rotation').not.toContain('rotate(90deg)');
    const frameBefore = await frame.boundingBox();
    if (!frameBefore) throw new Error('live output iframe is not rendered');

    // Rotate the paper in the design view: this is a print transform only.
    await page.getByRole('tab', { name: 'Design' }).click();
    await page.getByRole('button', { name: /Rotate paper 90° right/ }).click();
    const designAfter = await sheetBox(page);
    expect(designAfter.width / designAfter.height, 'the design sheet stays 100 x 75 mm (upright)').toBeCloseTo(100 / 75, 1);
    const headerBox = await canvasField(page, 'f-header').boundingBox();
    if (!headerBox) throw new Error('header is not rendered in the design view');
    expect((headerBox.x - designAfter.x) / (designAfter.width / 100), 'header X in design mm').toBeCloseTo(2, 1);
    expect((headerBox.y - designAfter.y) / (designAfter.height / 75), 'header Y in design mm').toBeCloseTo(2, 1);

    // Live Output now prints the turned document.
    await page.getByRole('tab', { name: 'Live Output' }).click();
    await expect(frame).toBeVisible();
    await expect
      .poll(async () => (await frame.getAttribute('srcdoc'))?.includes('rotate(90deg)'), {
        message: 'live output srcdoc must carry the 90° print transform',
      })
      .toBe(true);
    const srcdocAfter = await frame.getAttribute('srcdoc');
    expect(srcdocAfter).not.toBe(srcdocBefore);
    expect(srcdocAfter, 'the @page stays the 100 x 75 mm media under the actual policy').toContain(
      '@page{size:100mm 75mm;margin:0}',
    );
    const frameAfter = await frame.boundingBox();
    if (!frameAfter) throw new Error('live output iframe disappeared after rotation');
    expect(Math.abs(frameAfter.width - frameBefore.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(frameAfter.height - frameBefore.height)).toBeLessThanOrEqual(1);
    await expect(page.locator('.print-preview__feed')).toContainText('90°');
  });

  // MISSING: the layer rail reflects only the primary selection — StudioLayersPanel
  // is handed `selected: editor.state.selectedFieldId === field.id`, so after a
  // Shift-click on a second field both canvas buttons say aria-pressed="true"
  // and the inspector says "2 fields selected", but exactly one layer row is
  // aria-selected (the last-toggled one). The requirement "layer list shows 2"
  // is not implemented; this test would fail today with
  //   Expected: 2  Received: 1  (locator('.studio-layers__row[data-selected]')).
  test('multi-selection is reflected in the layer rail', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    await header.click();
    await canvasField(page, 'f-barcode').click({ modifiers: ['Shift'] });
    await expect(header).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.studio-layers__row[data-selected]')).toHaveCount(2);
    await expect(page.locator('.studio-layers__select[aria-selected="true"]')).toHaveCount(2);
  });

  // MISSING: there is no field context menu. The editor has no `onContextMenu`
  // handler and no menu component (right-clicking a canvas field opens the
  // browser's own menu; `page.locator('[role="menu"]')` stays empty), so the
  // "right-click a field → expected actions → Delete" interaction cannot run.
  test('right-click opens a field context menu with the expected actions', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    await canvasField(page, 'f-header').click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Duplicate/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Delete|Remove/ })).toBeVisible();
    await menu.getByRole('menuitem', { name: /Delete|Remove/ }).click();
    await expect(page.locator('.pp-canvas-field')).toHaveCount(2);
  });

  test('canvas viewport and right inspector have generous uncrushed height at 1440x900', async ({ page }) => {
    await openEditor(page);
    const vpBox = await viewportBox(page);
    expect(vpBox.height, 'canvas viewport should expand beyond the old 192px collapse').toBeGreaterThanOrEqual(320);

    const formScroll = page.locator('.studio-shell__inspector .pp-form-scroll');
    const commandBar = page.locator('.studio-shell__inspector .pp-command-bar');
    const scrollBox = await formScroll.boundingBox();
    const barBox = await commandBar.boundingBox();
    expect(scrollBox).not.toBeNull();
    expect(barBox).not.toBeNull();
    expect(scrollBox!.height, 'form scroll must not be crushed into a narrow slit').toBeGreaterThanOrEqual(250);
    expect(scrollBox!.y, 'command bar must not cover the top of the form').toBeGreaterThanOrEqual(barBox!.y + barBox!.height - 1);
  });

  test('rotating a field clockwise cycles 0 -> 90 -> 180 -> 270 -> 0, stays on sheet, syncs Live Output, and undoes', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    await header.click();

    const rotateBtn = page.locator('.pp-props').getByRole('button', { name: 'Rotate field 90° clockwise' });
    const angleBtn = page.locator('.pp-props .pp-props__angle');

    await expect(header).toHaveAttribute('data-field-rotation', '0');
    await expect(angleBtn).toHaveText('0°');

    await rotateBtn.click();
    await expect(header).toHaveAttribute('data-field-rotation', '90');
    await expect(angleBtn).toHaveText('90°');

    await rotateBtn.click();
    await expect(header).toHaveAttribute('data-field-rotation', '180');
    await expect(angleBtn).toHaveText('180°');

    await rotateBtn.click();
    await expect(header).toHaveAttribute('data-field-rotation', '270');
    await expect(angleBtn).toHaveText('270°');

    const sheet = await sheetBox(page);
    const rotatedBox = await header.boundingBox();
    expect(rotatedBox).not.toBeNull();
    expect(rotatedBox!.height, 'wide text rotated 270° must be taller than it is wide').toBeGreaterThan(rotatedBox!.width);
    expect(rotatedBox!.x, 'rotated field must stay inside left edge of sheet').toBeGreaterThanOrEqual(sheet.x - 1);
    expect(rotatedBox!.y, 'rotated field must stay inside top edge of sheet').toBeGreaterThanOrEqual(sheet.y - 1);

    await page.getByRole('tab', { name: 'Live Output' }).click();
    const frame = page.locator('iframe[data-printops-preview-html="true"]');
    await expect.poll(async () => (await frame.getAttribute('srcdoc')) ?? '')
      .toContain('transform:rotate(270deg);');

    await page.getByRole('tab', { name: 'Design' }).click();
    await rotateBtn.click();
    await expect(header).toHaveAttribute('data-field-rotation', '0');
    await expect(angleBtn).toHaveText('0°');

    await page.keyboard.press('Control+z');
    await expect(header).toHaveAttribute('data-field-rotation', '270');
    await expect(angleBtn).toHaveText('270°');
  });

  test('canvas view rotation rotates the sheet for easier layout without changing print output', async ({ page }) => {
    await openEditor(page);
    const footer = canvasField(page, 'f-footer');
    const beforeSheet = await sheetBox(page);
    expect(beforeSheet.width, 'reference 100x75 sheet starts landscape').toBeGreaterThan(beforeSheet.height);

    const viewGroup = page.getByRole('group', { name: 'Canvas view rotation' });
    const rotateViewCw = viewGroup.getByRole('button', { name: 'Rotate canvas view 90° clockwise (display only)' });
    const viewAngle = viewGroup.locator('.pp-canvas-view-rotate__value');

    await expect(viewAngle).toHaveText('0°');
    await rotateViewCw.click();
    await expect(viewAngle).toHaveText('90°');
    await expect(page.locator('.pp-canvas-view-frame')).toHaveAttribute('data-canvas-view-rotation', '90');

    const rotatedSheet = await sheetBox(page);
    expect(rotatedSheet.height, 'rotated 90° view shows portrait aspect').toBeGreaterThan(rotatedSheet.width);

    // ArrowRight moves visually right on screen (+sx -> -y in doc space at 90° CW).
    await footer.click();
    const yBefore = Number(await yInput(page).inputValue());
    const xBefore = Number(await xInput(page).inputValue());
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => Number(await yInput(page).inputValue())).toBeCloseTo(yBefore - 1, 1);
    expect(Number(await xInput(page).inputValue())).toBeCloseTo(xBefore, 1);

    // Pointer drag rightward (+10 mm on screen) moves doc y by -10 mm.
    const box = await footer.boundingBox();
    expect(box).not.toBeNull();
    const pxPerMm = rotatedSheet.width / 75;
    const startX = box!.x + box!.width / 2;
    const startY = box!.y + box!.height / 2;
    const yDragStart = Number(await yInput(page).inputValue());
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 10 * pxPerMm, startY, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => Number(await yInput(page).inputValue())).toBeCloseTo(yDragStart - 10, 0);

    // View rotation must NOT affect Live Output geometry/transform.
    await page.getByRole('tab', { name: 'Live Output' }).click();
    const frame = page.locator('iframe[data-printops-preview-html="true"]');
    await expect.poll(async () => (await frame.getAttribute('srcdoc')) ?? '').not.toContain('data-printops-label-layer="true" style="position:absolute;left:50%;top:50%;width:100mm;height:75mm;margin-left:-50mm;margin-top:-37.5mm;transform:rotate');

    await page.getByRole('tab', { name: 'Design' }).click();
    await viewAngle.click();
    await expect(viewAngle).toHaveText('0°');
    await expect(page.locator('.pp-canvas-view-frame')).toHaveCount(0);
  });

  test('Live Output keeps full 100mm height at 1280x720 without squashing into internal scrollbars', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installHarness(page, {
      locale: 'en',
      api: (url, route, method) => {
        const path = url.pathname.replace(/^\/api/, '');
        if (path === '/v1/paper-profiles' && method === 'GET') {
          route.fulfill({
            json: [{
              ...REFERENCE_PROFILE,
              id: 'pp-portrait-75x100',
              code: 'PORTRAIT_75X100',
              name: 'Portrait 75 × 100',
              widthMm: 75,
              heightMm: 100,
              orientation: 'portrait',
            }],
          });
          return true;
        }
        if (/artwork$/.test(path)) {
          route.fulfill({ status: 404, json: { error: 'NOT_FOUND', message: 'no artwork' } });
          return true;
        }
        return false;
      },
    });
    await page.goto('/paper-profiles');
    await page.getByRole('button', { name: 'Edit: Portrait 75 × 100' }).click();
    await page.getByRole('tab', { name: 'Live Output' }).click();
    const paper = page.locator('.print-preview__paper');
    await expect(paper).toBeVisible();
    const paperRect = await paper.boundingBox();
    expect(paperRect).not.toBeNull();
    // 100mm at 96 CSS dpi is ~377.95px; it must not be squashed to ~359px.
    expect(paperRect!.height).toBeGreaterThanOrEqual(375);
  });
});
