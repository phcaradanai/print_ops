/**
 * FE-02A Paper Profile runtime UX suite.
 *
 * Written first as a *reproduction* harness: every check below measures something
 * an operator can see (a scrollbar that should not exist, a menu clipped by its
 * panel, a control that moves when hovered) rather than asserting a snapshot. A
 * failure here is a defect row in `docs/frontend/paper-profile-ux-audit.md`.
 *
 * Runs against the production bundle, so it exercises the same asset the Desktop
 * shell serves. It is Chromium, NOT WebView2 — see the audit doc for what that
 * does and does not prove.
 */
import { expect, test, type Page } from '@playwright/test';
import { DESKTOP_VIEWPORTS, hasHorizontalPageScroll, installHarness, overflowReport } from './support.js';
import { fitFontSizePt, getOrientedPaperGeometry, mapPrintablePointToVisual, printTextWidthMm } from '@printerops/shared';

const LONG_EN = 'Extremely long English field label that a hospital operator might realistically paste in';
const LONG_TH = 'ป้ายกำกับภาษาไทยที่ยาวมากซึ่งผู้ปฏิบัติงานในโรงพยาบาลอาจวางลงไปในช่องนี้จริง ๆ โดยไม่ได้ตั้งใจ';

type MockField = {
  id: string;
  key: string;
  label: string;
  defaultValue: string;
  type: 'text' | 'barcode' | 'qrcode' | 'date' | 'number';
  barcodeSymbology?: string;
  barcodeHeightMm?: number;
  qrSizeMm?: number;
  xMm: number;
  yMm: number;
  fontSize: number;
  bold: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
};

function field(index: number, overrides: Partial<MockField> = {}): MockField {
  return {
    id: `f-${index}`,
    key: `field_${index}`,
    label: `Field ${index}`,
    defaultValue: `Value ${index}`,
    type: 'text',
    xMm: 2 + (index % 4) * 8,
    yMm: 2 + Math.floor(index / 4) * 6,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
    ...overrides,
  };
}

/** 10 mixed fields, including the long labels the brief calls out. */
const MIXED_FIELDS: MockField[] = [
  field(1, { label: LONG_EN, defaultValue: 'A very long default sample value for truncation checks' }),
  field(2, { label: LONG_TH, defaultValue: 'ค่าตัวอย่างภาษาไทยที่ยาวมากสำหรับตรวจสอบการตัดข้อความ' }),
  field(3, { type: 'barcode', barcodeSymbology: 'code128', barcodeHeightMm: 12, defaultValue: '1234567890' }),
  field(4, { type: 'barcode', barcodeSymbology: 'ean13', barcodeHeightMm: 14, defaultValue: '4006381333931' }),
  field(5, { type: 'qrcode', qrSizeMm: 20, defaultValue: 'https://example.invalid/very/long/qr/payload' }),
  field(6, { type: 'date', defaultValue: '2026-07-30' }),
  field(7, { type: 'number', defaultValue: '123456.78' }),
  field(8, { align: 'center', bold: true, fontSize: 24 }),
  field(9, { align: 'right', color: '#d20f39' }),
  field(10, { label: 'ชื่อผู้ป่วย', defaultValue: 'นายทดสอบ ระบบพิมพ์' }),
];

for (const locale of ['en', 'th'] as const) {
  for (const width of [1440, 1024, 390]) {
    test(`resizing through a square preserves anchors ${locale} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await openEditor(page, { profiles: [profile({ widthMm: 80, heightMm: 81, orientation: 'portrait' })] }, locale);
      await editMixedProfile(page);
      const fields = page.locator('[data-field-id]');
      const positions = () => fields.evaluateAll((elements) => elements.map((el) => {
        const style = (el as HTMLElement).style;
        return { left: style.left, top: style.top };
      }));
      const before = await positions();
      // The paper's Height lives in the inspector's Dimensions section (nothing is
      // selected right after the studio opens); the old page-form control is gone.
      const height = page
        .locator('.pp-studio__inspector')
        .getByRole('spinbutton', { name: locale === 'en' ? 'Height (mm)' : 'ความสูง (mm)', exact: true });
      for (const value of ['80', '79', '81']) {
        await height.fill(value);
        await height.press('Enter');
        await expect(height).toHaveValue(value);
        expect(await positions()).toEqual(before);
      }
      await page.screenshot({ path: `artifacts/browser/resize-square-${locale}-${width}.png`, fullPage: true });
    });
  }
}

function profile(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pp-mixed-0001',
    code: 'label_100x50_mixed_long_code_value',
    name: 'Mixed field label 100 × 50 with a deliberately long profile name',
    widthMm: 100,
    heightMm: 50,
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    dpi: 203,
    orientation: 'portrait',
    unit: 'mm',
    fields: MIXED_FIELDS,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides,
  };
}

const PROFILES = [
  profile(),
  profile({ id: 'pp-empty-0002', code: 'label_50x25_empty', name: 'Empty 50 × 25', widthMm: 50, heightMm: 25, fields: [] }),
  profile({ id: 'pp-a4-0003', code: 'a4_portrait', name: 'A4 portrait', widthMm: 210, heightMm: 297, dpi: 300, fields: [field(1)] }),
  profile({ id: 'pp-a4l-0004', code: 'a4_landscape', name: 'A4 landscape', widthMm: 210, heightMm: 297, dpi: 300, orientation: 'landscape', fields: [field(1)] }),
];

interface ApiOverrides {
  /** Fails the profile list with this status instead of returning data. */
  listStatus?: number;
  listBody?: unknown;
  /** Fails the save with this status. */
  saveStatus?: number;
  saveBody?: unknown;
  deleteStatus?: number;
  deleteBody?: unknown;
  /** Called on each list request; return a payload to override. */
  profiles?: unknown[];
}

async function openEditor(page: Page, overrides: ApiOverrides = {}, locale: 'en' | 'th' = 'en') {
  let listCalls = 0;
  await installHarness(page, {
    locale,
    api: (url, route, method) => {
      // Production build maps `/v1/...` to `/api/v1/...`.
      const path = url.pathname.replace(/^\/api/, '');

      if (path === '/v1/paper-profiles' && method === 'GET') {
        listCalls += 1;
        if (overrides.listStatus) {
          route.fulfill({ status: overrides.listStatus, json: overrides.listBody ?? { error: 'INTERNAL', message: 'profile store unavailable' } });
          return true;
        }
        route.fulfill({ json: overrides.profiles ?? PROFILES });
        return true;
      }
      if (path === '/v1/paper-profiles' && method === 'POST') {
        route.fulfill({ status: overrides.saveStatus ?? 201, json: overrides.saveBody ?? profile() });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'PUT') {
        route.fulfill({ status: overrides.saveStatus ?? 200, json: overrides.saveBody ?? profile() });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'DELETE') {
        route.fulfill({ status: overrides.deleteStatus ?? 204, json: overrides.deleteBody ?? {} });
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
  return () => listCalls;
}

/** Loads the 10-mixed-field profile into the editor. */
async function editMixedProfile(page: Page) {
  const row = page.locator('table tbody tr', { hasText: 'Mixed field label' }).first();
  await row.locator('button').first().click();
  // The editing stage is the full-bleed studio. What used to be the form panel's
  // per-field cards is now: the layers rail lists every field, the canvas draws
  // every field, and the inspector shows the context of whatever is selected.
  await expect(page.locator('.pp-studio')).toBeVisible();
  await expect(page.locator('.pp-studio__inspector')).toBeVisible();
  await expect(page.locator('.pp-studio__layer')).toHaveCount(MIXED_FIELDS.length);
  await expect(page.locator('.pp-preview-panel .pp-canvas-field')).toHaveCount(MIXED_FIELDS.length);
}

/**
 * Switches the three coordinate snap targets off through the canvas switches.
 *
 * The six snapping switches are canvas-wide and are edited in the inspector's
 * paper context (no field selected); with a field selected the studio renders the
 * same disclosure read-only. With the coordinate targets off a keyboard step is
 * the exact millimetre the operator pressed, so the cases below can prove the
 * arrow-key step and the lock gate without a snap line moving the field on the
 * perpendicular axis.
 */
async function disableCoordinateSnapping(page: Page): Promise<void> {
  const props = page.locator('.pp-studio__inspector .pp-props');
  if ((await props.count()) > 0) {
    // Clicking the stage outside the sheet clears the selection, the same path an
    // operator uses to reach the paper context.
    const viewport = await page.locator('.pp-canvas-viewport').first().boundingBox();
    if (viewport) await page.mouse.click(viewport.x + 4, viewport.y + 4);
    await expect(props).toHaveCount(0);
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
  await expect(switches.getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute('aria-pressed', 'false');
}

/** Bounding boxes, with a helper for "is a inside b". */
async function box(page: Page, selector: string) {
  return page.locator(selector).first().boundingBox();
}

function contains(outer: { x: number; y: number; width: number; height: number }, inner: { x: number; y: number; width: number; height: number }, tolerance = 1) {
  return (
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    inner.x + inner.width <= outer.x + outer.width + tolerance &&
    inner.y + inner.height <= outer.y + outer.height + tolerance
  );
}

/**
 * Presets entry point.
 *
 * The preset menu is the shared `PresetMenu` component, hosted in the studio
 * toolbar's actions slot: its trigger is a button inside `.pp-studio__bar`
 * (beside Save) and the sheet it opens is `.pp-presets-menu` with role="menu".
 */
function presetEntryPoint(page: Page) {
  return page.locator('.pp-studio__bar').getByRole('button', { name: /preset/i }).first();
}

async function openPresetMenu(page: Page) {
  const trigger = presetEntryPoint(page);
  await expect(trigger, 'the studio toolbar must expose the Presets trigger').toHaveCount(1);
  await trigger.click();
  const menu = page.locator('.pp-presets-menu');
  await expect(menu).toBeVisible();
  return { trigger, menu };
}

for (const viewport of DESKTOP_VIEWPORTS) {
  const tag = `${viewport.width}x${viewport.height}`;

  test.describe(`paper profile editor ${tag}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport);
    });

    test(`no unintended horizontal page scroll ${tag}`, async ({ page }) => {
      await openEditor(page);
      await editMixedProfile(page);
      await page.screenshot({ path: `artifacts/browser/paper-profile-editor-${tag}.png`, fullPage: false });
      expect(await hasHorizontalPageScroll(page)).toBe(false);
    });

    test(`scroll ownership is explicit ${tag}`, async ({ page }) => {
      await openEditor(page);
      await editMixedProfile(page);

      // The inspector body is the studio's form scroll port (the old
      // `.pp-form-scroll` column no longer exists in the editing stage).
      const formScroll = await overflowReport(page, '.pp-studio__inspector-body');
      const stage = await overflowReport(page, '.pp-preview-stage');
      expect(formScroll, '.pp-studio__inspector-body must exist').not.toBeNull();
      expect(stage, '.pp-preview-stage must exist').not.toBeNull();

      // The form body owns vertical form scrolling and must not scroll sideways.
      expect(formScroll!.scrollsHorizontally).toBe(false);
      // The page itself must not also scroll the same content vertically.
      const bodyScrolls = await page.evaluate(
        () => document.documentElement.scrollHeight - document.documentElement.clientHeight > 1,
      );
      expect(bodyScrolls, 'application shell must not double-scroll the editor').toBe(false);
    });

    test(`preset menu is not clipped by the editor chrome ${tag}`, async ({ page }) => {
      await openEditor(page);
      await editMixedProfile(page);

      const { menu } = await openPresetMenu(page);
      await expect(menu).toBeVisible();

      const menuBox = await menu.boundingBox();
      const viewportBox = { x: 0, y: 0, width: viewport.width, height: viewport.height };
      expect(menuBox).not.toBeNull();

      await page.screenshot({ path: `artifacts/browser/paper-profile-presets-${tag}.png` });

      expect(contains(viewportBox, menuBox!), 'preset menu leaves the viewport').toBe(true);

      // "Not clipped" is a question about what is actually painted, not about
      // which box the menu sits inside: the menu is deliberately wider than the
      // panel, and the fix was to stop the panel clipping rather than to shrink
      // the menu. So hit-test the menu's own corners — if an overflow ancestor
      // still cut it, the element at that point is not the menu.
      const cut = await page.evaluate(() => {
        const menuEl = document.querySelector('.pp-presets-menu');
        if (!menuEl) return ['menu missing'];
        const r = menuEl.getBoundingClientRect();
        const probes: [string, number, number][] = [
          ['top-left', r.left + 3, r.top + 3],
          ['top-right', r.right - 3, r.top + 3],
          ['bottom-left', r.left + 3, r.bottom - 3],
          ['bottom-right', r.right - 3, r.bottom - 3],
          ['centre', r.left + r.width / 2, r.top + r.height / 2],
        ];
        return probes
          .filter(([, x, y]) => {
            const hit = document.elementFromPoint(x, y);
            return !(hit && (hit === menuEl || menuEl.contains(hit)));
          })
          .map(([name, x, y]) => {
            const hit = document.elementFromPoint(x, y);
            return `${name} covered by ${hit ? `${hit.tagName}.${hit.className}` : 'nothing'}`;
          });
      });
      expect(cut, cut.join('\n')).toEqual([]);
    });

    test(`hovering a toolbar action does not move the layout ${tag}`, async ({ page }) => {
      await openEditor(page);
      await editMixedProfile(page);

      const buttons = page.locator('.pp-studio__bar .ui-icon-button');
      const target = buttons.first();
      const neighbour = buttons.nth(1);

      // Measured relative to the toolbar, not the viewport: `hover()` scrolls the
      // target into view first, and a scrolled page would otherwise register as a
      // layout shift that no user ever sees.
      const offset = async () =>
        page.evaluate(() => {
          const toolbar = document.querySelector('.pp-studio__bar');
          const second = document.querySelectorAll('.pp-studio__bar .ui-icon-button')[1];
          if (!toolbar || !second) return null;
          const t = toolbar.getBoundingClientRect();
          const s = second.getBoundingClientRect();
          return { dx: s.left - t.left, dy: s.top - t.top, width: s.width, height: s.height };
        });

      const before = await offset();
      await target.hover();
      // Allow any transition to settle.
      await page.waitForTimeout(250);
      const after = await offset();

      expect(before).not.toBeNull();
      expect(after).not.toBeNull();
      expect(Math.abs(after!.dx - before!.dx), 'hover shifted the next control horizontally').toBeLessThanOrEqual(1);
      expect(Math.abs(after!.dy - before!.dy), 'hover shifted the next control vertically').toBeLessThanOrEqual(1);
      expect(Math.abs(after!.width - before!.width), 'hover resized the next control').toBeLessThanOrEqual(1);
      expect(Math.abs(after!.height - before!.height), 'hover resized the next control').toBeLessThanOrEqual(1);
    });

    // The toolbar now uses the shared IconButton, whose tooltip is the native
    // `title`: the OS positions it on screen, so the check is that each action
    // names itself for both pointer and assistive tech.
    test(`toolbar actions expose a tooltip and accessible name ${tag}`, async ({ page }) => {
      await openEditor(page);
      await editMixedProfile(page);
      const buttons = page.locator('.pp-studio__bar .ui-icon-button');
      expect(await buttons.count()).toBeGreaterThan(0);
      for (const button of await buttons.all()) {
        await expect(button).toHaveAttribute('title', /\S/);
        await expect(button).toHaveAttribute('aria-label', /\S/);
      }
    });

    test(`inspector controls do not overlap ${tag}`, async ({ page }) => {
      await openEditor(page);
      await editMixedProfile(page);

      // The per-field cards (`.pp-field-row`) are not part of the editing stage;
      // the same controls now live in the inspector, laid out row by row.
      const overlaps = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll(
          '.pp-studio__inspector .ui-grid, .pp-studio__inspector .pp-props__row, '
          + '.pp-studio__inspector .pp-studio__row, .pp-studio__inspector .pp-props__segmented',
        ));
        const found: string[] = [];
        for (const [rowIndex, row] of rows.entries()) {
          const controls = Array.from(
            row.querySelectorAll<HTMLElement>('input, select, button'),
          ).filter((el) => el.offsetParent !== null)
            // Segmented controls (rotation presets, align/distribute groups) draw
            // joined borders on purpose: adjacent buttons are expected to touch.
            .filter((el) => !el.closest('.pp-rotation-presets') && !el.closest('.pp-props__segmented'));
          for (let i = 0; i < controls.length; i += 1) {
            for (let j = i + 1; j < controls.length; j += 1) {
              const a = controls[i].getBoundingClientRect();
              const b = controls[j].getBoundingClientRect();
              const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (overlapX > 1 && overlapY > 1) {
                found.push(
                  `row ${rowIndex}: ${controls[i].tagName}.${controls[i].className || '-'} overlaps ${controls[j].tagName}.${controls[j].className || '-'}`,
                );
              }
            }
          }
        }
        return found;
      });
      expect(await page.locator('.pp-studio__inspector .ui-grid, .pp-studio__inspector .pp-studio__row').count())
        .toBeGreaterThan(0);
      expect(overlaps, overlaps.join('\n')).toEqual([]);
    });

    test(`numeric and text inputs are wide enough for their values ${tag}`, async ({ page }) => {
      await openEditor(page);
      await editMixedProfile(page);

      // Two different rules, because they are two different defects:
      //
      //  * a NUMBER input must show its whole value — the 50px boxes put the
      //    spinner on top of the digits, which is unreadable, not scrollable;
      //  * a TEXT input may hold more than it shows (that is what a text field
      //    does), but it must not be squeezed into a token width. 160px is the
      //    floor: below that even a short Thai label is unreadable.
      const problems = await page.evaluate(() => {
        const found: string[] = [];
        const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('.pp-studio__inspector input'));
        for (const el of inputs) {
          if (el.offsetParent === null || el.type === 'color' || el.type === 'checkbox') continue;
          const label = el.getAttribute('aria-label') ?? el.className;
          if (el.type === 'number' && el.scrollWidth - el.clientWidth > 2) {
            found.push(`${label}: numeric value "${el.value}" is clipped (${el.scrollWidth} > ${el.clientWidth})`);
          }
          if (el.type === 'number' && el.clientWidth < 70) {
            found.push(`${label}: numeric box is only ${el.clientWidth}px`);
          }
          if (el.type !== 'number' && el.clientWidth < 160) {
            found.push(`${label}: text box is only ${el.clientWidth}px`);
          }
        }
        return found;
      });
      expect(problems, problems.join('\n')).toEqual([]);
    });
  });
}

test.describe('paper profile controls', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  test('canvas properties follow the selection and rotation keeps the design upright', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);
    // The inspector is contextual: with nothing selected it names the paper and
    // offers the paper settings; selecting a field swaps it for that field's
    // properties (the element property panel only exists once there is a
    // selection). The canvas copy of the panel is hidden by the studio stylesheet.
    const inspector = page.locator('.pp-studio__inspector');
    const context = inspector.locator('.pp-studio__panel-head');
    const props = inspector.locator('.pp-props');
    await expect(context).toContainText('Paper');
    await expect(props).toHaveCount(0);
    await expect(inspector.getByRole('button', { name: 'Dimensions' })).toBeVisible();

    // Fixture fields overlap; the last one renders on top.
    const firstField = page.locator('.pp-canvas-field').last();
    await firstField.click();
    await expect(context).toContainText('Element');
    await expect(props.getByLabel('X (mm)')).toBeVisible();
    await expect(props.getByRole('button', { name: 'Bold' })).toBeVisible();

    // Rotate/flip are the paper inspector's transform group now (the studio does
    // not paint a canvas toolbar): deselect to reach them, turn the paper, then
    // pick the field back up for the resize step below.
    await firstField.focus();
    await page.keyboard.press('Escape');
    await expect(context).toContainText('Paper');
    await inspector.getByRole('button', { name: 'Rotate 90° clockwise' }).click();
    await expect(page.locator('.pp-feed-preview')).toContainText('90°');
    await expect(page.locator('[data-printops-transform-layer]')).toHaveCount(0);
    await firstField.click();
    await expect(props.getByLabel('X (mm)')).toBeVisible();
    await page.screenshot({ path: process.env.PP_SCREENSHOT ?? 'test-results/pp-properties.png' });

    // Drag the corner grip: a text field's box height scales its font size, so the
    // inspector's font-size value must grow.
    const sizeInput = props.getByLabel('Font size (pt)');
    const before = Number(await sizeInput.inputValue());
    const grip = firstField.locator('.pp-resize-handle');
    // The Studio canvas is its own scroll port, so bring the grip fully into
    // the visible area before taking the coordinates the drag will use.
    await grip.scrollIntoViewIfNeeded();
    await expect(grip).toBeVisible();
    const gripBox = await grip.boundingBox();
    expect(gripBox).not.toBeNull();
    const gripX = gripBox!.x + gripBox!.width / 2;
    const gripY = gripBox!.y + gripBox!.height / 2;
    await page.mouse.move(gripX, gripY);
    await page.mouse.down();
    await page.mouse.move(gripX, gripY + 40, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => Number(await sizeInput.inputValue())).toBeGreaterThan(before);
    await page.screenshot({ path: (process.env.PP_SCREENSHOT ?? 'test-results/pp-properties.png').replace('.png', '-resized.png') });

    await firstField.focus();
    await page.keyboard.press('Escape');
    await expect(context).toContainText('Paper');
    await expect(props).toHaveCount(0);
  });

  test('every select has a readable, opaque closed control', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);

    const problems = await page.evaluate(() => {
      const found: string[] = [];
      for (const select of Array.from(document.querySelectorAll<HTMLSelectElement>('select'))) {
        if (select.offsetParent === null) continue;
        const style = getComputedStyle(select);
        const label = select.getAttribute('aria-label') ?? select.className ?? select.name ?? 'select';
        if (style.backgroundColor === 'rgba(0, 0, 0, 0)' || style.backgroundColor === 'transparent') {
          found.push(`${label}: transparent background inherits whatever is behind it`);
        }
        if (style.boxSizing !== 'border-box') {
          found.push(`${label}: box-sizing is ${style.boxSizing}`);
        }
        if (select.scrollWidth - select.clientWidth > 2) {
          found.push(`${label}: selected value is clipped (${select.scrollWidth} > ${select.clientWidth})`);
        }
      }
      return found;
    });
    expect(problems, problems.join('\n')).toEqual([]);
  });

  test('selects are keyboard operable and keep native behaviour', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);

    // Located by the option it owns: the orientation label is not wired with
    // htmlFor, and matching on rendered option text picks up the glyph suffix.
    const orientation = page
      .locator('select')
      .filter({ has: page.locator('option[value="landscape"]') })
      .first();
    await orientation.focus();
    await expect(orientation).toBeFocused();
    // By value: the visible option text carries an orientation glyph.
    await orientation.selectOption('landscape');
    await expect(orientation).toHaveValue('landscape');
  });

  test('focus-visible is not colour-only on toolbar actions', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);
    // The first *enabled* icon action in the studio toolbar: undo/redo are disabled
    // on a freshly opened profile, the focus toggle never is.
    const button = page.locator('.pp-studio__bar .ui-icon-button:not(:disabled)').first();
    // Reach it by keyboard: :focus-visible (correctly) stays off for
    // programmatic focus that follows a mouse click.
    await button.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    const ring = await button.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        outlineWidth: style.outlineWidth,
        outlineStyle: style.outlineStyle,
        boxShadow: style.boxShadow,
      };
    });
    const hasRing =
      (ring.outlineStyle !== 'none' && parseFloat(ring.outlineWidth) > 0) || ring.boxShadow !== 'none';
    expect(hasRing, `no focus ring: ${JSON.stringify(ring)}`).toBe(true);
  });

  test('shift-click builds a selection that aligns on the rendered boxes', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);
    const props = page.locator('.pp-studio__inspector .pp-props');
    const canvas = page.locator('.pp-preview-panel');
    const fieldA = canvas.locator('[data-field-id="f-1"]');
    const fieldB = canvas.locator('[data-field-id="f-6"]');
    // Fixture fields overlap, so drive the pointer events directly instead of hit-testing.
    await fieldA.dispatchEvent('pointerdown', { button: 0 });
    await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerup')));
    await fieldB.dispatchEvent('pointerdown', { button: 0, shiftKey: true });
    await expect(props).toContainText('2 fields selected');
    await expect(fieldA).toHaveAttribute('aria-pressed', 'true');
    await expect(fieldB).toHaveAttribute('aria-pressed', 'true');

    const before = [(await fieldA.boundingBox())!.x, (await fieldB.boundingBox())!.x];
    const alignLeft = props.getByRole('button', { name: 'Align left edges' });
    await expect(alignLeft, 'the inspector align action must be enabled for a multi-selection').toBeEnabled();
    await alignLeft.click();
    await expect.poll(async () => {
      const [a, b] = [await fieldA.boundingBox(), await fieldB.boundingBox()];
      return Math.abs(a!.x - b!.x);
    }).toBeLessThan(1);
    // Both now sit on the leftmost original edge.
    expect((await fieldA.boundingBox())!.x).toBeCloseTo(Math.min(...before), 0);

    // One undo step restores both positions.
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => [(await fieldA.boundingBox())!.x, (await fieldB.boundingBox())!.x]).toEqual(before);
  });

  test('a locked field ignores arrow keys and alignment until unlocked', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);
    // Exact keyboard steps: with the snap targets off, the only thing that can
    // stop the arrow key from moving the field is the lock itself.
    await disableCoordinateSnapping(page);
    const props = page.locator('.pp-studio__inspector .pp-props');
    const field = page.locator('.pp-preview-panel [data-field-id="f-1"]');
    await field.dispatchEvent('pointerdown', { button: 0 });
    await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerup')));
    await props.getByRole('button', { name: /^Lock position/ }).click();
    const before = await field.boundingBox();
    await field.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(field.locator('.pp-resize-handle')).toHaveCount(0);
    expect((await field.boundingBox())!.x).toBeCloseTo(before!.x, 1);
    await props.getByRole('button', { name: /^Unlock position/ }).click();
    await field.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => (await field.boundingBox())!.x).not.toBeCloseTo(before!.x, 1);
  });

  test('dragging on empty canvas selects every field the marquee touches', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);
    const canvas = page.locator('.pp-preview-panel');
    const sheet = (await canvas.locator('.pp-canvas-field').first().evaluate((el) => {
      const r = el.parentElement!.parentElement!.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }));
    // From the stage just outside the paper's top-left corner to the paper's middle.
    const from = { x: sheet.x - 8, y: sheet.y - 8 };
    const to = { x: sheet.x + sheet.width / 2, y: sheet.y + sheet.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await expect(canvas.locator('.pp-marquee')).toBeVisible();
    await page.mouse.up();
    await expect(canvas.locator('.pp-marquee')).toHaveCount(0);

    const expected = await canvas.locator('.pp-canvas-field').evaluateAll((els, m) => els
      .filter((el) => {
        const b = el.getBoundingClientRect();
        return m.left <= b.right && b.left <= m.right && m.top <= b.bottom && b.top <= m.bottom;
      })
      .map((el) => el.getAttribute('data-field-id')).sort(), { left: from.x, top: from.y, right: to.x, bottom: to.y });
    expect(expected.length).toBeGreaterThan(1);
    const selected = await canvas.locator('.pp-canvas-field[aria-pressed="true"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-field-id')).sort());
    expect(selected).toEqual(expected);
    await expect(page.locator('.pp-studio__inspector .pp-props')).toContainText(`${expected.length} fields selected`);

    // A plain click on empty space clears it again.
    await page.mouse.click(from.x, from.y);
    await expect(canvas.locator('.pp-canvas-field[aria-pressed="true"]')).toHaveCount(0);
  });

  test('canvas text matches the print model: anchor, glyph width and shrink-to-fit', async ({ page }) => {
    // apps/api print-fidelity.browser.test.ts holds the printed HTML to the same
    // model and the same shared width function, so canvas == print.
    await openEditor(page);
    await editMixedProfile(page);
    const mixed = profile();
    const geometry = getOrientedPaperGeometry(mixed as Parameters<typeof getOrientedPaperGeometry>[0]);
    const canvas = page.locator('.pp-preview-panel');
    await page.evaluate(() => document.fonts.ready);
    const measure = (id: string) => canvas.locator(`[data-field-id="${id}"]`).evaluate((el) => {
      const sheet = el.parentElement!.parentElement!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const viewport = el.closest('[data-canvas-scale]');
      // Zoom is applied on top of the mm->px scale, so read the scale the canvas
      // actually applies instead of inferring one from a rendered box.
      const effectiveScale = Number(viewport?.getAttribute('data-canvas-scale') ?? 0) || (sheet.width / 100);
      const baseScale = Number(viewport?.getAttribute('data-canvas-base-scale') ?? 0) || (sheet.width / 100);
      return { left: r.left - sheet.left, top: r.top - sheet.top, width: r.width, effectiveScale, baseScale, fontSizePx: parseFloat(getComputedStyle(el).fontSize) };
    });

    for (const field of MIXED_FIELDS.filter((f) => f.type === 'text' || f.type === 'date' || f.type === 'number')) {
      const box = await measure(field.id);
      // Rect measurements are post-zoom; computed font-size stays at the base scale.
      const scale = box.effectiveScale;
      const point = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
      const leftMm = box.left / scale - geometry.marginLeftMm;
      const widthMm = box.width / scale;
      const anchorMm = field.align === 'center' ? leftMm + widthMm / 2 : field.align === 'right' ? leftMm + widthMm : leftMm;
      expect(Math.abs(anchorMm - point.xMm), `${field.id} anchor x`).toBeLessThan(0.1);
      expect(Math.abs(box.top / scale - geometry.marginTopMm - point.yMm), `${field.id} anchor y`).toBeLessThan(0.1);
      const sample = field.defaultValue || field.label || field.key;
      const model = printTextWidthMm(sample, field.fontSize, field.bold);
      expect(Math.abs(widthMm - model) / model, `${field.id} glyph width`).toBeLessThan(0.015);
    }

    // Turn on shrink-to-fit for the Thai name and check the canvas uses the shared fit.
    const target = MIXED_FIELDS.find((f) => f.id === 'f-10')!;
    await canvas.locator('[data-field-id="f-10"]').dispatchEvent('pointerdown', { button: 0 });
    await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerup')));
    const props = page.locator('.pp-studio__inspector .pp-props');
    const shrink = props.getByRole('button', { name: /Shrink text to fit/ });
    await expect(shrink).toBeDisabled();
    const widthInput = props.getByLabel('Display width (mm, 0 = auto)');
    await widthInput.fill('20');
    await widthInput.press('Enter');
    await expect(shrink).toBeEnabled();
    await shrink.click();
    await expect(shrink).toHaveAttribute('aria-pressed', 'true');
    const expectedPt = fitFontSizePt(target.defaultValue, target.fontSize, target.bold, 20);
    expect(expectedPt).toBeLessThan(target.fontSize);
    await expect.poll(async () => {
      const box = await measure('f-10');
      // Rect measurements are post-zoom; computed font-size stays at the base scale.
      const scale = box.effectiveScale;
      return Math.round((box.fontSizePx / box.baseScale) * (72 / 25.4) * 10) / 10;
    }).toBeCloseTo(expectedPt, 1);
  });

  test('QR uses its millimetre size and offers no text-only styling', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);

    // Select the QR field through the layers rail: the inspector then shows that
    // field's properties (the old per-field card in the form panel is gone).
    await page.locator('.pp-studio__layer', { hasText: 'Field 5' }).click();
    const props = page.locator('.pp-studio__inspector .pp-props');
    await expect(props.locator('.pp-field-type-badge')).toHaveText('QR');
    const qrSize = props.getByLabel('Size (mm)');
    await expect(qrSize).toBeEnabled();
    // Text-only styling is not offered for a QR field at all (the inspector only
    // renders the controls the selected type actually has).
    await expect(props.getByLabel('Font size (pt)')).toHaveCount(0);
    // Appearance (ink and background colour) is offered for every field type now,
    // so the colour pickers are not text-only styling. What a QR field must not
    // offer is the Text section: font size, alignment, bold and vertical alignment.
    await expect(props.getByLabel('Color', { exact: true })).toHaveCount(1);
    await expect(props.getByLabel('Background color', { exact: true })).toHaveCount(1);
    await expect(props.getByRole('group', { name: 'Vertical alignment inside the text box' })).toHaveCount(0);
    await expect(props.getByRole('button', { name: 'Bold' })).toHaveCount(0);
    await expect(props.getByRole('group', { name: 'Align', exact: true })).toHaveCount(0);

    // Measure the symbol on the design canvas, normalised by the canvas' own
    // px-per-mm scale: the QR is drawn at its millimetre size, and tripling the
    // millimetres scales the drawn symbol by 3/2. (The canvas pads the quiet zone
    // outside the symbol exactly as print does, so the box is wider than the size.)
    const fieldBox = page.locator('.pp-preview-panel .pp-canvas-field[data-field-id="f-5"]');
    const sizeMm = async () => {
      const scale = Number(await page.locator('.pp-preview-panel [data-canvas-scale]').first().getAttribute('data-canvas-scale'));
      const box = await fieldBox.boundingBox();
      return (box?.width ?? 0) / scale;
    };
    await expect.poll(async () => Math.round((await sizeMm()) * 10) / 10).toBeGreaterThan(20);
    const at20 = await sizeMm();
    await qrSize.fill('30');
    await expect.poll(async () => Math.round((await sizeMm() / at20) * 100) / 100).toBeCloseTo(1.5, 1);
  });
});

test.describe('paper profile popup layers', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 720 });
  });

  test('preset menu closes on Escape, outside click and selection', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);
    const { trigger, menu } = await openPresetMenu(page);

    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    await trigger.click();
    await expect(menu).toBeVisible();
    // Clicking another part of the editing chrome is an outside click.
    await page.locator('.pp-studio__doc-name').click();
    await expect(menu).toBeHidden();

    await trigger.click();
    await menu.getByRole('menuitem').first().click();
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('drawers fit the viewport and scroll internally', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);

    // The fields / appearance / import drawers moved from the page header into the
    // studio toolbar's overflow menu (`.pp-studio__menu`), the only chrome the
    // full-bleed studio leaves reachable.
    const studioMenu = page.locator('.pp-studio__menu');
    const sheet = studioMenu.locator('.pp-studio__menu-sheet');
    // <details> keeps the sheet in the DOM but not rendered while closed, so the
    // menu is reopened between drawers instead of assuming it stayed open.
    const openMenu = async () => {
      if (!(await studioMenu.evaluate((el) => (el as HTMLDetailsElement).open))) {
        await studioMenu.locator('summary').click();
      }
      await expect(sheet).toBeVisible();
    };
    await openMenu();
    for (const name of [/fields/i, /style|appearance/i, /import/i]) {
      await expect(
        studioMenu.getByRole('menuitem', { name }),
        `the studio overflow menu must offer a "${String(name)}" entry`,
      ).toHaveCount(1);
    }
    for (const name of [/fields/i, /style|appearance/i, /import/i]) {
      await openMenu();
      await studioMenu.getByRole('menuitem', { name }).first().click();
      const drawer = page.locator('.ui-drawer');
      await expect(drawer).toBeVisible();
      const drawerBox = await drawer.boundingBox();
      expect(drawerBox!.width).toBeLessThanOrEqual(1100);
      expect(await hasHorizontalPageScroll(page)).toBe(false);
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
    }
  });

  test('full preview keeps its controls reachable and locks the page behind it', async ({ page }) => {
    await openEditor(page);
    await editMixedProfile(page);

    // The expanded canvas is the studio's own "Expand canvas" command in the
    // canvas toolbar (the page-header full-screen button is no longer reachable).
    // The command lives in the studio toolbar's overflow menu: the design pane no
    // longer paints a canvas toolbar.
    await page.locator('.pp-studio__menu summary').click();
    await page.locator('.pp-studio__menu').getByRole('menuitem', { name: 'Expand canvas' }).click();
    const modal = page.locator('.paper-preview-modal').first();
    await expect(modal).toBeVisible();
    const bodyOverflow = await page.evaluate(() => document.body.style.overflow);
    expect(bodyOverflow).toBe('hidden');
    await page.screenshot({ path: 'artifacts/browser/paper-profile-full-preview-1100x720.png' });
    await page.keyboard.press('Escape');
    const restored = await page.evaluate(() => document.body.style.overflow);
    expect(restored, 'body overflow must be restored when the modal closes').not.toBe('hidden');
  });
});

test.describe('paper profile data failures', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  test('a failed profile list is visible, not silent', async ({ page }) => {
    await openEditor(page, { listStatus: 500 });
    // Something on screen has to say the list could not be loaded.
    await expect(page.getByRole('alert').first()).toBeVisible({ timeout: 5000 });
  });

  test('an empty list is distinguishable from a failed one', async ({ page }) => {
    await openEditor(page, { profiles: [] });
    await expect(page.getByText(/no paper profiles|nothing to show/i).first()).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a failed save shows the backend reason', async ({ page }) => {
    await openEditor(page, {
      saveStatus: 409,
      saveBody: { error: 'CONFLICT', message: 'paper profile code already exists' },
    });
    // A valid profile: the mixed fixture's overflowing fields are (rightly)
    // blocked by client validation before the request is ever sent.
    await page.locator('table tbody tr', { hasText: 'Empty 50 × 25' }).first().locator('button').first().click();
    // The studio's one toolbar owns Save (the old form-panel command bar is gone).
    // Save is only enabled for a dirty document, so the operator edits the name
    // first; what this test asserts is that the rejected save surfaces the reason.
    await page.locator('.pp-studio__inspector').getByRole('textbox', { name: 'Name' }).fill('Empty 50 × 25 (edited)');
    await page.locator('.pp-studio__bar button[data-save-status]').click();
    await expect(page.getByText(/paper profile code already exists/i)).toBeVisible({ timeout: 5000 });
  });

  test('a failed delete shows the backend reason', async ({ page }) => {
    await openEditor(page, {
      deleteStatus: 409,
      deleteBody: { error: 'CONFLICT', message: 'profile is referenced by a route policy' },
    });
    const row = page.locator('table tbody tr', { hasText: 'Mixed field label' }).first();
    await row.locator('button').nth(2).click();
    await page.getByRole('dialog').getByRole('button', { name: /delete/i }).click();
    await expect(page.getByText(/referenced by a route policy/i)).toBeVisible({ timeout: 5000 });
  });
});

test.describe('paper profile Thai locale', () => {
  test('long Thai content does not push the page sideways', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openEditor(page, {}, 'th');
    const row = page.locator('table tbody tr').first();
    await row.locator('button').first().click();
    await expect(page.locator('.pp-studio')).toBeVisible();
    await expect(page.locator('.pp-studio__layer')).toHaveCount(MIXED_FIELDS.length);
    await page.screenshot({ path: 'artifacts/browser/paper-profile-thai-1024x768.png' });
    expect(await hasHorizontalPageScroll(page)).toBe(false);
  });
});
