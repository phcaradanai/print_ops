import { expect, test } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

const EMPTY_PROFILE_RESPONSE: unknown[] = [];

async function openPaperProfiles(page: import('@playwright/test').Page) {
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
  // An empty library now shows its empty state; open the editor the way an
  // operator does, through the New profile command.
  await page.getByRole('button', { name: /โปรไฟล์ใหม่|new profile/i }).first().click();
  await expect(page.locator('.pp-form-panel')).toBeVisible();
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
 * The Studio has two honest arrangements, and this suite proves both:
 *
 *  - at 1025px and wider the canvas and the inspector are sibling columns and
 *    must never overlap;
 *  - at 1024px and narrower the rail and the inspector become edge drawers that
 *    are *supposed* to paint over the canvas (that is how a phone keeps a canvas
 *    at all). There the claim is layering: the drawer paints above the canvas
 *    while open, and collapsing the drawers hands the canvas back.
 *
 * The old two-pane `.pp-main-layout` is gone, so an assertion that the form panel
 * is a column at 900px would now encode a layout the product no longer has.
 */

test.describe('Paper Profile screenshot regression', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
  });

  test('panels and command controls never paint over each other', async ({ page }) => {
    await openPaperProfiles(page);

    const header = page.locator('.pp-page-header');
    const pageToolbar = page.locator('.pp-page-header .pp-toolbar');
    await expect(header).toBeVisible();
    await expect(pageToolbar).toBeVisible();

    const toolbarBox = await pageToolbar.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.x).toBeGreaterThanOrEqual(0);
    expect(toolbarBox!.x + toolbarBox!.width).toBeLessThanOrEqual(901);

    const preview = page.locator('.pp-preview-panel');
    const form = page.locator('.pp-form-panel');
    await expect(preview).toBeVisible();
    await expect(form).toBeVisible();

    // At 900px the inspector is a drawer: it overlays the canvas by design, and
    // the drawer must be the thing painted on top at its own centre.
    const inspector = page.locator('.studio-shell__inspector');
    await expect(inspector).toBeVisible();
    const drawerPosition = await inspector.evaluate((element) => getComputedStyle(element).position);
    expect(drawerPosition, 'narrow inspector must be an edge drawer, not a squeezed column').toBe('absolute');
    const drawerBox = await inspector.boundingBox();
    expect(drawerBox).not.toBeNull();
    expect(
      await paintsAt(page, '.studio-shell__inspector', drawerBox!.x + drawerBox!.width / 2, drawerBox!.y + drawerBox!.height / 2),
      'inspector drawer is painted underneath the canvas',
    ).toBe(true);

    // Collapsing both drawers gives the canvas back: with no drawer over it the
    // centre point belongs to the canvas. Reopening the inspector restores the
    // form for the command-bar checks below.
    const railToggle = page.locator('.studio-shell__tools button[aria-expanded]').nth(0);
    const inspectorToggle = page.locator('.studio-shell__tools button[aria-expanded]').nth(1);
    const rail = page.locator('.studio-shell__rail');
    await inspectorToggle.click();
    await expect(inspector).toBeHidden();
    await railToggle.click();
    await expect(rail).toBeHidden();
    const canvas = page.locator('.studio-shell__canvas');
    const canvasBox = await canvas.boundingBox();
    expect(canvasBox).not.toBeNull();
    expect(
      await paintsAt(page, '.studio-shell__canvas', canvasBox!.x + canvasBox!.width / 2, canvasBox!.y + canvasBox!.height / 2),
      'canvas centre is still covered with both drawers collapsed',
    ).toBe(true);
    await inspectorToggle.click();
    await expect(form).toBeVisible();
    await railToggle.click();
    await expect(rail).toBeVisible();

    const previewPosition = await preview.evaluate((element) => getComputedStyle(element).position);
    expect(previewPosition, 'legacy sticky preview regression').not.toBe('sticky');

    await form.scrollIntoViewIfNeeded();
    const sectionIndex = page.locator('.pp-command-bar .pp-index');
    const commandActions = page.locator('.pp-command-bar .pp-command-actions');
    await expect(sectionIndex).toBeVisible();
    await expect(commandActions).toBeVisible();

    const indexBox = await sectionIndex.boundingBox();
    const actionsBox = await commandActions.boundingBox();
    expect(indexBox).not.toBeNull();
    expect(actionsBox).not.toBeNull();
    expect(boxesOverlap(indexBox!, actionsBox!), 'section navigation overlaps status/actions').toBe(false);

    const status = page.locator('.pp-command-status');
    const statusBox = await status.boundingBox();
    expect(statusBox).not.toBeNull();
    expect(statusBox!.width, 'save status collapsed under the icons').toBeGreaterThan(80);

    expect(await hasHorizontalPageScroll(page)).toBe(false);
    await page.screenshot({
      path: 'artifacts/browser/paper-profile-layout-regression-900x600.png',
      fullPage: false,
    });

    // Wide layout: both panels are columns again, so the original no-overlap
    // contract applies and is measured here.
    await page.setViewportSize({ width: 1280, height: 800 });
    const previewBox = await preview.boundingBox();
    const formBox = await form.boundingBox();
    expect(previewBox).not.toBeNull();
    expect(formBox).not.toBeNull();
    expect(boxesOverlap(previewBox!, formBox!), 'preview and form panels overlap in the column layout').toBe(false);
    expect(previewBox!.x, 'canvas should be the left column').toBeLessThan(formBox!.x);
    expect(await hasHorizontalPageScroll(page), 'wide editor scrolls sideways').toBe(false);
    await page.screenshot({
      path: 'artifacts/browser/paper-profile-layout-regression-1280x800.png',
      fullPage: false,
    });
  });

  test('very short windows scroll instead of collapsing or overlapping panels', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 360 });
    await openPaperProfiles(page);

    const shellScroll = await page.locator('.app-main').evaluate((shell) => {
      const initialTop = shell.scrollTop;
      const canScroll = shell.scrollHeight > shell.clientHeight;
      shell.scrollTop = shell.scrollHeight;
      const moved = shell.scrollTop > initialTop;
      return { canScroll, moved };
    });
    expect(shellScroll.canScroll, 'short viewport should leave the app shell scrollable').toBe(true);
    expect(shellScroll.moved, 'short viewport should allow reaching content below the editor').toBe(true);
    expect(await hasHorizontalPageScroll(page), 'short viewport scrolls sideways').toBe(false);

    // The overlay drawer is not an overlap defect; the column layout is where
    // overlap would be one, and 1280x360 still exercises the short height.
    await page.setViewportSize({ width: 1280, height: 360 });
    const preview = page.locator('.pp-preview-panel');
    const form = page.locator('.pp-form-panel');
    await expect(preview).toBeVisible();
    await expect(form).toBeVisible();
    const previewBox = await preview.boundingBox();
    const formBox = await form.boundingBox();
    expect(previewBox).not.toBeNull();
    expect(formBox).not.toBeNull();
    expect(boxesOverlap(previewBox!, formBox!), 'short viewport caused panel overlap').toBe(false);
    expect(await hasHorizontalPageScroll(page), 'short viewport scrolls sideways').toBe(false);
  });
});
