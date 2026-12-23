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
 * the full-bleed Studio opens the whole sheet fitted to its own canvas pane
 * (254% at 1440 x 900, where the pane is larger than the sheet at 100%), so a
 * field is never clipped on open. Every case still frames the page through the
 * product's own Fit page command before touching a field, so the drag maths is
 * measured against a known viewport state rather than whatever the pane size
 * happens to produce.
 *
 * Fixed in the harness, not asserted: `installHarness` serves the built
 * `index.html` for documents, answers the auth bootstrap/`/me`, and the
 * `paper-profiles` list is mocked with the reference profile.
 *
 * The two interactions this suite used to report as missing are now part of the
 * studio and are asserted here: the layers rail reflects the whole multi-selection
 * (`.pp-studio__layer[aria-selected]`) and a right click opens the field context
 * menu (`.pp-field-menu[role="menu"]`, rendered by `PreviewPanel`).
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

/**
 * The selection inspector's property panel.
 *
 * Scoped to the inspector on purpose: `PreviewPanel` still renders a second
 * `PropertiesPanel` inside the design pane, which the studio stylesheet hides
 * (`display: none`), so a bare `.pp-props` locator resolves twice.
 */
const props = (page: Page) => page.locator('.pp-studio__inspector .pp-props');
const xInput = (page: Page) => props(page).getByLabel('X (mm)');
const yInput = (page: Page) => props(page).getByLabel('Y (mm)');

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
  // The editing stage is the full-bleed Studio: one toolbar, a layers rail, a
  // canvas and the contextual inspector. The old page-level `.pp-form-panel`
  // column no longer exists.
  await expect(page.locator('.pp-studio')).toBeVisible();
  await expect(page.locator('.pp-studio__bar')).toHaveCount(1);
  await expect(page.locator('.pp-studio__inspector')).toBeVisible();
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
  // `[data-status="zoom"]` is the status bar's zoom *cluster* (read-out plus the
  // zoom in/out, Fit page and actual-size controls); the number itself is the
  // cluster's value node.
  const text = await page.locator('.pp-studio__zoom-value').innerText();
  const match = text.match(/(\d+)\s*%/);
  return match ? Number(match[1]) : Number.NaN;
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
 * The studio opens fitted already; pressing Fit page again must leave the whole
 * sheet inside the canvas pane, and at 1440 x 900 the pane is larger than the
 * sheet at 100%, so the fitted zoom is above 100% rather than below it.
 */
async function fitPage(page: Page): Promise<void> {
  await page.locator('.pp-studio__zoom').getByRole('button', { name: 'Fit page' }).click();
  await expect.poll(async () => {
    const [sheet, viewport] = [await sheetBox(page), await viewportBox(page)];
    return sheet.width <= viewport.width - 2 && sheet.height <= viewport.height - 2;
  }).toBe(true);
  // A canvas-first workspace fits the sheet to the pane: with both panels open the
  // 1440 x 900 design pane is wider than the 100 mm sheet at 100% physical scale,
  // so "fit" magnifies rather than shrinks, and never crops.
  await expect.poll(() => zoomPercent(page), { message: 'Fit page must frame the whole sheet' })
    .toBeGreaterThan(100);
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


/**
 * The snap guides the engine drew for the current gesture.
 *
 * A snap guide is a `.pp-canvas-snap-guide` line carrying the target it explains
 * on its data attributes; the two dashed lines a selected field always publishes
 * are its selection bounds, not snap explanations.
 */
async function snapGuides(page: Page) {
  return page.locator('.pp-preview-panel .pp-canvas-snap-guide').evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        axis: element.getAttribute('data-snap-axis') === 'x' ? ('x' as const) : ('y' as const),
        kind: element.getAttribute('data-snap-guide') ?? '',
        positionMm: Number(element.getAttribute('data-snap-position-mm')),
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      };
    }),
  );
}

/**
 * Switches the three coordinate snap targets off through the product's own UI.
 *
 * The six snap switches are canvas-wide and are edited in the inspector's paper
 * context (nothing selected); with a field selected the studio renders the same
 * disclosure read-only. With the coordinate targets off the pointer and the arrow
 * keys own the coordinate exactly, which is the contract the precision cases
 * below measure. The defaults are asserted first, so "off" is a product state the
 * operator can reach, not a test-only bypass.
 */
async function disableCoordinateSnapping(page: Page): Promise<void> {
  if ((await page.locator('.pp-studio__inspector .pp-props').count()) > 0) {
    const viewport = await viewportBox(page);
    await page.mouse.click(viewport.x + 4, viewport.y + 4);
    await expect(page.locator('.pp-studio__inspector .pp-props')).toHaveCount(0);
  }
  // The six switches live in one grid that the studio renders either open (paper
  // context) or inside a disclosure (field context). Target the grid, not the
  // wrapper, so either layout reaches the same controls and the same assertions.
  const details = page.locator('.pp-studio__inspector details.pp-props__details');
  if ((await details.count()) > 0) {
    if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) {
      await details.locator('summary').click();
    }
  }
  const switches = page.locator('.pp-studio__inspector .pp-props__toggle-grid');
  await expect(switches, 'the paper context must expose the canvas snap switches').toHaveCount(1);
  for (const label of ['Sheet edges', 'Printable edges', 'Other fields']) {
    const button = switches.getByRole('button', { name: label, exact: true });
    await expect(button, `${label} snapping must be on by default`).toHaveAttribute('aria-pressed', 'true');
    await button.click();
    await expect(button, `${label} snapping must switch off`).toHaveAttribute('aria-pressed', 'false');
  }
  // Grid snapping is off by default; assert it so the default set is explicit.
  await expect(switches.getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute('aria-pressed', 'false');
}

/**
 * The Geometry inspector's Design X, formatted to 0.01 mm (e.g. "12.00").
 *
 * The geometry read-out is the inspector's collapsed "Advanced geometry"
 * disclosure for a single selection, so it is opened first.
 */
async function designGeometryX(page: Page): Promise<string | null> {
  const disclosure = page.locator('.pp-studio__inspector details.pp-studio__disclosure');
  await expect(disclosure).toHaveCount(1);
  if (!(await disclosure.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await disclosure.locator('summary').click();
  }
  await expect(disclosure.locator('.pp-studio__disclosure-body')).toBeVisible();
  return disclosure.evaluate((root) => {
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
    await expect(page.locator('.pp-studio__layer[data-layer-id="f-header"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.pp-studio__layer[aria-selected="true"]')).toHaveCount(1);
    await expect(xInput(page)).toHaveValue('2');

    await barcode.click({ modifiers: ['Shift'] });
    await expect(header).toHaveAttribute('aria-pressed', 'true');
    await expect(barcode).toHaveAttribute('aria-pressed', 'true');
    await expect(footer).toHaveAttribute('aria-pressed', 'false');
    await expect(props(page)).toContainText('2 fields selected');

    // A plain click on empty canvas space clears the whole selection.
    const sheet = await sheetBox(page);
    await page.mouse.click(sheet.x - 10, sheet.y - 10);
    await expect(page.locator('.pp-canvas-field[aria-pressed="true"]')).toHaveCount(0);
    await expect(page.locator('.pp-studio__layer[aria-selected="true"]')).toHaveCount(0);
    // Nothing selected: the inspector is back to its paper context, and the
    // element property panel is unmounted.
    await expect(page.locator('.pp-studio__inspector .pp-studio__panel-head')).toContainText('Paper');
    await expect(props(page)).toHaveCount(0);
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
    await expect(props(page)).toContainText('2 fields selected');
  });

  test('a 10 mm drag commits exactly 12.00 mm at 100%, 25% and the ~400% zoom detent', async ({ page }) => {
    await openEditor(page);
    // A pointer drag is measured against the document, not against a snap line:
    // the coordinate snap targets are switched off so the drag commits the 10 mm
    // of pointer travel exactly at every zoom.
    await disableCoordinateSnapping(page);
    const header = canvasField(page, 'f-header');
    const footer = canvasField(page, 'f-footer');
    // The canvas now opens fitted to its viewport; reset to 100% for this case.
    await page.keyboard.press('0');
    await expect(page.locator('.pp-canvas-zoom__value')).toHaveAttribute('aria-label', 'Zoom: 100%');

    // At 100% the sheet fits the pane with room to spare; pan it a few pixels
    // anyway so the drag is exercised on a viewport that is not at its initial
    // fitted position (the document-space drag must not care either way).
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
    expect(await snapGuides(page), 'with the snap targets off no line explains a snap: the pointer coordinate stands')
      .toHaveLength(0);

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

    // ~400% — the zoom steps are x1.25 from the documented 100 % baseline (the `0`
    // key), so six steps up land at 381 %, the 400 % neighbourhood. (The old
    // zoom-to-selection button is not part of the status bar's zoom controls any
    // more.) The drag must still commit the same 12.00 mm.
    await page.keyboard.press('0');
    await expect.poll(() => zoomPercent(page), { message: 'the documented 0 key is the 100 % baseline' }).toBe(100);
    await blurActiveElement(page);
    // Zoom about the drag target (ctrl+wheel, x1.1 per event), so the field stays
    // under the pointer and therefore on screen: 14 events land at 380 %.
    const targetAt100 = await canvasField(page, 'f-header').boundingBox();
    if (!targetAt100) throw new Error('drag target is not rendered at 100 %');
    await page.mouse.move(targetAt100.x + targetAt100.width / 2, targetAt100.y + targetAt100.height / 2);
    await page.keyboard.down('Control');
    for (let step = 0; step < 14; step += 1) await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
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
    // Exact coordinates: one 10 mm drag, one undo step, whatever the zoom.
    await disableCoordinateSnapping(page);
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

    const widthInput = props(page).getByLabel('Width (mm)');
    const heightInput = props(page).getByLabel('Height (mm)');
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
    // Keyboard steps are exact millimetres: the snap targets are off so a nudge
    // on one axis cannot be captured by a line on the other.
    await disableCoordinateSnapping(page);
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
    await expect(props(page)).toContainText('2 fields selected');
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

    // A selected field always publishes its two guides (vertical X, horizontal Y);
    // nothing has snapped yet, so no snap-explanation line is drawn.
    expect(await alignmentGuides(page)).toHaveLength(2);
    expect(await snapGuides(page)).toHaveLength(0);
    const scale = await pixelsPerMm(page);
    const sheet = await sheetBox(page);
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

    // The snap engine aligns the *printed footprint*: all three moving edges are
    // candidates and the nearest line wins, so the committed anchor is a snapped
    // coordinate (here the nearer edge pair), never the raw pointer position.
    await expect(header, 'the header must snap while still dragging').not.toHaveAttribute(
      'aria-label',
      'header at 58.5, 2 mm',
    );
    const label = (await header.getAttribute('aria-label')) ?? '';
    const parsed = label.match(/header at (-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?) mm/);
    if (!parsed) throw new Error(`unexpected header aria-label: ${label}`);
    const snappedXMm = Number(parsed[1]);
    const snappedYMm = Number(parsed[2]);

    const guidesDuringDrag = await snapGuides(page);
    const verticalGuide = guidesDuringDrag.find((guide) => guide.axis === 'x');
    expect(verticalGuide, 'the vertical snap guide must be visible while dragging').toBeDefined();
    expect(verticalGuide!.kind, 'the header must snap to another field').toBe('field');
    const guideX = sheet.x + verticalGuide!.positionMm * scale;
    const printedBox = await header.locator('.pp-canvas-field__content').boundingBox();
    if (!printedBox) throw new Error('the printed header layer is not rendered');
    // The guide sits on the footer edge the header caught, and the header's
    // rendered footprint is on that same line: the snapped X is an alignment, not
    // a coincidence.
    const footerEdges = [footerBox.x, footerBox.x + footerBox.width / 2, footerBox.x + footerBox.width];
    expect(Math.min(...footerEdges.map((edge) => Math.abs(edge - guideX))), 'the guide must sit on a footer edge')
      .toBeLessThanOrEqual(1);
    const headerEdges = [printedBox.x, printedBox.x + printedBox.width / 2, printedBox.x + printedBox.width];
    expect(Math.min(...headerEdges.map((edge) => Math.abs(edge - guideX))), 'the header footprint must land on the guide')
      .toBeLessThanOrEqual(1);

    // The Y axis snaps too: the top edge was 2 mm from the printable top, inside
    // the same 2 mm threshold, and the engine drew the horizontal guide for it.
    expect(snappedYMm, 'the top edge must snap to the printable top').toBe(0);
    const horizontalGuide = guidesDuringDrag.find((guide) => guide.axis === 'y');
    expect(horizontalGuide, 'the horizontal snap guide must be visible while dragging').toBeDefined();
    expect(horizontalGuide!.positionMm).toBe(0);
    expect(printedBox.y, 'the printed top edge must sit on the guide').toBeCloseTo(sheet.y, 0);

    // While the drag lasts, the label and the inspector both state the committed
    // snapped coordinate.
    await expect(xInput(page)).toHaveValue(String(snappedXMm));
    await expect(yInput(page)).toHaveValue('0');
    await page.mouse.up();

    await expect(header).toHaveAttribute('aria-label', label);
    await expect(xInput(page)).toHaveValue(String(snappedXMm));
    await expect(footer).toHaveAttribute('aria-label', 'footer at 60, 60 mm');
    expect(await snapGuides(page), 'the snap line is released with the drag').toHaveLength(0);
    expect(await alignmentGuides(page), 'the selection keeps its own two guides').toHaveLength(2);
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
    await props(page).getByRole('button', { name: /^Lock position/ }).click();
    await expect(footer.locator('.pp-resize-handle')).toHaveCount(0);
    const lockedLabel = await footer.getAttribute('aria-label');
    const lockedBox = await footer.boundingBox();
    await dragFieldBy(page, 'f-footer', 10, 5);
    await expect(footer).toHaveAttribute('aria-label', lockedLabel ?? '');
    const lockedAfter = await footer.boundingBox();
    if (!lockedBox || !lockedAfter) throw new Error('footer is not rendered');
    expect(Math.abs(lockedAfter.x - lockedBox.x), 'a locked field must not move').toBeLessThanOrEqual(0.5);
    expect(Math.abs(lockedAfter.y - lockedBox.y), 'a locked field must not move').toBeLessThanOrEqual(0.5);
    await props(page).getByRole('button', { name: /^Unlock position/ }).click();
    await expect(footer.locator('.pp-resize-handle')).toHaveCount(1);

    // Bring to front / send to back change the DOM stacking order (later fields
    // paint on top; the canvas renders in document order).
    const order = () =>
      page.locator('.pp-canvas-field').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-field-id')),
      );
    await footer.click();
    expect((await order()).at(-1)).not.toBe('f-footer');
    await props(page).getByRole('button', { name: /^Bring to front/ }).click();
    await expect.poll(async () => (await order()).at(-1)).toBe('f-footer');
    await props(page).getByRole('button', { name: /^Send to back/ }).click();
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
    await page.locator('.pp-studio__zoom').getByRole('button', { name: 'Fit page' }).click();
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

    // Rotate the paper in the design view: this is a print transform only. The turn
    // lives in the paper inspector's transform group (the studio does not paint a
    // canvas toolbar), and nothing is selected here, so the paper context is shown.
    await page.getByRole('tab', { name: 'Design' }).click();
    await page.locator('.pp-studio__inspector').getByRole('button', { name: 'Rotate 90° clockwise' }).click();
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
    // The studio's output pane renders the production document with bare chrome
    // (no diagnostics strip), so the applied turn is stated by the canvas feed
    // read-out, which reads the same resolved transform as the document.
    await page.getByRole('tab', { name: 'Design' }).click();
    await expect(page.locator('.pp-feed-preview')).toHaveAttribute(
      'aria-label',
      /How the paper comes out of the printer: 90°/,
    );
  });

  // The studio's rail is fed `editor.selectedFieldIds`, so every member of a
  // multi-selection is aria-selected, not just the last-toggled field.
  test('multi-selection is reflected in the layer rail', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    const header = canvasField(page, 'f-header');
    await header.click();
    await canvasField(page, 'f-barcode').click({ modifiers: ['Shift'] });
    await expect(header).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.pp-studio__layer[aria-selected="true"]')).toHaveCount(2);
    await expect(page.locator('.pp-studio__layer[data-layer-id="f-header"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.pp-studio__layer[data-layer-id="f-barcode"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.pp-studio__layer[data-layer-id="f-footer"]')).toHaveAttribute('aria-selected', 'false');
  });

  // A right click on a field opens the studio's own context menu (`PreviewPanel`
  // owns the `onContextMenu` handler and the `.pp-field-menu` menu), so the
  // "right-click a field → expected actions → Remove" interaction runs.
  test('right-click opens a field context menu with the expected actions', async ({ page }) => {
    await openEditor(page);
    await fitPage(page);
    await canvasField(page, 'f-header').click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Duplicate/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Remove/ })).toBeVisible();
    await menu.getByRole('menuitem', { name: /Remove/ }).click();
    await expect(page.locator('.pp-canvas-field')).toHaveCount(2);
  });
});
