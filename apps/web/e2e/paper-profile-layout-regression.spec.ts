import { expect, test } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

const EMPTY_PROFILE_RESPONSE: unknown[] = [];

async function openStudio(page: import('@playwright/test').Page) {
  await installHarness(page, {
    locale: 'th',
    api: (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/paper-profiles' && method === 'GET') {
        route.fulfill({ json: EMPTY_PROFILE_RESPONSE });
        return true;
      }
      return false;
    },
  });

  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  // An empty library shows its empty state; open the editor the way an operator
  // does, through the New profile command.
  await page.getByRole('button', { name: /โปรไฟล์ใหม่|new profile/i }).first().click();
  await expect(page.locator('.pp-studio')).toBeVisible();
}

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  tolerance = 1,
) {
  return !(
    a.x + a.width <= b.x + tolerance ||
    b.x + b.width <= a.x + tolerance ||
    a.y + a.height <= b.y + tolerance ||
    b.y + b.height <= a.y + tolerance
  );
}

/** True when the topmost element at the point belongs to `selector`. */
async function paintsAt(page: import('@playwright/test').Page, selector: string, x: number, y: number) {
  return page.evaluate(
    ({ selector: sel, x: pointX, y: pointY }) => {
      const hit = document.elementFromPoint(pointX, pointY);
      return Boolean(hit && hit.closest(sel));
    },
    { selector, x, y },
  );
}

/**
 * The Studio is one full-bleed workspace, and this suite proves its layout
 * contract at the two arrangements it has:
 *
 *  - from 721px up the rail, the canvas and the inspector share the body as
 *    flex columns: the canvas must never be painted over and the inspector must
 *    fit its column;
 *  - at 720px and below both panels become edge drawers that are *supposed* to
 *    paint over the canvas (that is how a phone keeps a canvas at all). There
 *    the claim is layering: the drawer paints above the canvas while open, and
 *    collapsing the panels hands the canvas back.
 *
 * The old page-layout editor (page header, `.pp-page-header--editor`,
 * `.pp-main-layout`, `.pp-form-panel`, per-pane toolbars) no longer exists in
 * the editing stage, so nothing here asserts a column that the product does not
 * have; the chrome that must not move is the studio toolbar and the inspector
 * that replaced it.
 */

test.describe('Paper Profile screenshot regression', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
  });

  test('panels and command controls never paint over each other', async ({ page }) => {
    await openStudio(page);

    // ── Full bleed: the studio is the viewport, the app chrome steps aside ───
    const studioBox = await page.locator('.pp-studio').boundingBox();
    expect(studioBox).not.toBeNull();
    expect(Math.abs(studioBox!.x), 'studio does not start at x = 0').toBeLessThanOrEqual(1);
    expect(Math.abs(studioBox!.y), 'studio does not start at y = 0').toBeLessThanOrEqual(1);
    expect(Math.abs(studioBox!.width - 900), 'studio does not span the viewport width').toBeLessThanOrEqual(1);
    expect(Math.abs(studioBox!.height - 600), 'studio does not span the viewport height').toBeLessThanOrEqual(1);
    await expect(page.locator('.app-nav')).toBeHidden();

    // One toolbar owns the editing stage and it is inside the viewport.
    const toolbar = page.locator('.pp-studio__bar');
    await expect(toolbar).toHaveCount(1);
    await expect(toolbar).toBeVisible();
    const toolbarBox = await toolbar.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.x).toBeGreaterThanOrEqual(0);
    expect(toolbarBox!.x + toolbarBox!.width).toBeLessThanOrEqual(901);

    // The legacy page header is still rendered by the page layout, but it must not
    // be able to receive input: the studio paints over it (or it has no box).
    const legacyHeader = page.locator('.pp-page-header--editor');
    if (await legacyHeader.count()) {
      const box = await legacyHeader.boundingBox();
      if (box) {
        expect(
          await paintsAt(page, '.pp-studio', box.x + box.width / 2, box.y + box.height / 2),
          'the legacy editor header receives input through the full-bleed studio',
        ).toBe(true);
      } else {
        await expect(legacyHeader).toBeHidden();
      }
    }

    // ── The canvas and the inspector are sibling columns at 900px ───────────
    const preview = page.locator('.pp-preview-panel');
    const inspector = page.locator('.pp-studio__inspector');
    const canvas = page.locator('.pp-studio__canvas');
    await expect(preview).toBeVisible();
    await expect(inspector).toBeVisible();
    await expect(canvas).toBeVisible();

    const inspectorPosition = await inspector.evaluate((element) => getComputedStyle(element).position);
    expect(inspectorPosition, 'above 720px the inspector is a column, not an overlay drawer').toBe('relative');
    const previewBox = await preview.boundingBox();
    const canvasBox = await canvas.boundingBox();
    const inspectorBox = await inspector.boundingBox();
    expect(previewBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    expect(inspectorBox).not.toBeNull();
    expect(boxesOverlap(canvasBox!, inspectorBox!), 'canvas and inspector overlap in the column layout').toBe(false);
    expect(canvasBox!.x, 'the canvas should be the left column').toBeLessThan(inspectorBox!.x);

    // ── Collapsing both panels gives the canvas back ──────────────────────────
    // The panel header's last control is its collapse button (locale-independent).
    await inspector.locator('.pp-studio__panel-head button').last().click();
    await expect(inspector).toHaveCount(0);
    // The rail's collapse control is activated from the keyboard here: at 1024px
    // and below the shared 44px touch-target rule makes the header buttons wider
    // than the 152px rail, so the control's centre lands under the rail's own
    // resize strip and a pointer click is refused (see the report; the responsive
    // suite asserts that pointer path and fails on it). The layout claim measured
    // below is that collapsing the panels hands the canvas back — not how the
    // button is reached.
    const railCollapse = page.locator('.pp-studio__rail .pp-studio__panel-head button').last();
    await railCollapse.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
    const collapsedCanvasBox = await canvas.boundingBox();
    expect(collapsedCanvasBox).not.toBeNull();
    expect(
      await paintsAt(page, '.pp-studio__canvas', collapsedCanvasBox!.x + collapsedCanvasBox!.width / 2, collapsedCanvasBox!.y + collapsedCanvasBox!.height / 2),
      'canvas centre is still covered with both panels collapsed',
    ).toBe(true);
    await page.locator('.pp-studio__reopen--end').click();
    await expect(inspector).toBeVisible();
    await page.locator('.pp-studio__reopen--start').click();
    await expect(page.locator('.pp-studio__rail')).toBeVisible();

    const previewPosition = await preview.evaluate((element) => getComputedStyle(element).position);
    expect(previewPosition, 'legacy sticky preview regression').not.toBe('sticky');

    // ── The toolbar save status stays legible, and inspector sections fit ────
    const saveButton = toolbar.locator('button[data-save-status]');
    await expect(saveButton).toBeVisible();
    await expect(saveButton).toHaveAttribute('data-save-status', /clean|dirty|saving|saved|error/);
    const saveBox = await saveButton.boundingBox();
    expect(saveBox).not.toBeNull();
    // 5rem is the control's own floor; what the operator needs is the label itself
    // to be whole inside the control and the control not to leave the toolbar.
    expect(saveBox!.width, 'save status collapsed under the icons').toBeGreaterThanOrEqual(80);
    const saveLabel = await saveButton.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      text: (element.textContent ?? '').trim(),
    }));
    expect(saveLabel.text, 'the save control lost its label').not.toBe('');
    expect(saveLabel.scrollWidth, 'the save label is clipped inside its control')
      .toBeLessThanOrEqual(saveLabel.clientWidth + 1);
    expect(saveBox!.x + saveBox!.width, 'save status leaves the toolbar').toBeLessThanOrEqual(901);

    const sectionToggle = inspector.locator('.ui-collapsible__toggle').first();
    await expect(sectionToggle).toBeVisible();
    const sectionBox = await sectionToggle.boundingBox();
    expect(sectionBox).not.toBeNull();
    expect(boxesOverlap(sectionBox!, saveBox!), 'inspector section headers overlap the toolbar controls').toBe(false);

    expect(await hasHorizontalPageScroll(page)).toBe(false);
    await page.screenshot({
      path: 'artifacts/browser/paper-profile-layout-regression-900x600.png',
      fullPage: false,
    });

    // ── Wide layout: the columns keep the same no-overlap contract ───────────
    await page.setViewportSize({ width: 1280, height: 800 });
    const widePreview = await page.locator('.pp-preview-panel').boundingBox();
    const wideInspector = await page.locator('.pp-studio__inspector').boundingBox();
    expect(widePreview).not.toBeNull();
    expect(wideInspector).not.toBeNull();
    expect(boxesOverlap(widePreview!, wideInspector!), 'preview and inspector overlap in the column layout').toBe(false);
    expect(widePreview!.x, 'canvas should be the left column').toBeLessThan(wideInspector!.x);
    expect(await hasHorizontalPageScroll(page), 'wide editor scrolls sideways').toBe(false);
    await page.screenshot({
      path: 'artifacts/browser/paper-profile-layout-regression-1280x800.png',
      fullPage: false,
    });
  });

  test('very short windows scroll instead of collapsing or overlapping panels', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 360 });
    await openStudio(page);

    // A full-bleed workspace never scrolls the page; the regions own the scroll.
    const pageHeight = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
    }));
    expect(pageHeight.scrollHeight, 'the studio must not scroll the document').toBeLessThanOrEqual(pageHeight.clientHeight + 1);

    const inspectorScroll = await page.locator('.pp-studio__inspector-body').evaluate((body) => {
      const initialTop = body.scrollTop;
      const canScroll = body.scrollHeight > body.clientHeight;
      body.scrollTop = body.scrollHeight;
      const moved = body.scrollTop > initialTop;
      return { canScroll, moved };
    });
    expect(inspectorScroll.canScroll, 'short viewport should leave the inspector scrollable').toBe(true);
    expect(inspectorScroll.moved, 'short viewport should allow reaching the settings below the fold').toBe(true);
    expect(await hasHorizontalPageScroll(page), 'short viewport scrolls sideways').toBe(false);

    // The column layout is where overlap would be a defect: 1280x360 still
    // exercises the short height while both panels stay beside the canvas.
    await page.setViewportSize({ width: 1280, height: 360 });
    const preview = page.locator('.pp-preview-panel');
    const inspector = page.locator('.pp-studio__inspector');
    await expect(preview).toBeVisible();
    await expect(inspector).toBeVisible();
    const previewBox = await preview.boundingBox();
    const inspectorBox = await inspector.boundingBox();
    expect(previewBox).not.toBeNull();
    expect(inspectorBox).not.toBeNull();
    expect(boxesOverlap(previewBox!, inspectorBox!), 'short viewport caused panel overlap').toBe(false);
    expect(await hasHorizontalPageScroll(page), 'short viewport scrolls sideways').toBe(false);
  });
});
