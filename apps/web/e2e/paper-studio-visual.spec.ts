/**
 * Paper Studio — visual acceptance and measurement matrix.
 *
 * Scope: this suite only *observes* the redesigned Studio — embedded in the
 * PrintOps shell, filling its content region — as it is rendered by the
 * production bundle in `apps/web/dist`. It changes no application source, no
 * other spec, no translation and no package.
 *
 * What is captured and measured:
 *   1. Design / Output / Split at 1024x768, 1280x800, 1440x900 and 1920x1080,
 *      plus the panels-hidden (focus) state at 1440x900. One full-page PNG per
 *      state under `artifacts/browser/studio-redesign/`.
 *   2. For every state: the `.app-main` (shell content), `.pp-studio` and
 *      `.pp-studio__canvas` boxes, whether the editor box *is* the content box,
 *      rendered paper box in each visible pane (design:
 *      `.pp-preview-stage .pp-canvas-viewport__content`, output:
 *      `.print-preview__paper`), the paper fraction of the window width,
 *      window height and canvas area, whether the whole paper sits inside its
 *      pane (2 px tolerance), the document scrollWidth/scrollHeight against the
 *      viewport, the single toolbar count, and the status-bar read-outs (size,
 *      dots, dpi, zoom, selection, print scale) plus its linked-scale control.
 *   3. The inspector in its three contexts, the advanced-geometry disclosure and
 *      the calibration modal at 1440x900.
 *   4. Selection persistence across a mode switch, and the Split divider drag
 *      (moderate drag plus a far drag that probes the fixed paper scale).
 *   5. Thai locale at 1024x768 for wrapping/clipping inspection.
 *
 * The acceptance verdict is computed from those measurements and printed as a
 * table; the numbers and verdicts are written to `measurements.json` next to the
 * PNGs. `report.md` summarises them and the visual defects seen in the PNGs.
 *
 * Harness: `./support.js` installs the synthetic token, a pinned locale and the
 * `page.route` mocks for `/api/v1/paper-profiles` (plus artwork/versions 404s).
 */
import { expect, test, type Page, type Route } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installHarness } from './support.js';

const OUT_DIR = join('artifacts', 'browser', 'studio-redesign');
mkdirSync(OUT_DIR, { recursive: true });

type Mode = 'design' | 'output' | 'split';
type Locale = 'en' | 'th';

const VIEWPORTS = [
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
] as const;
const MODES: Mode[] = ['design', 'output', 'split'];
const MODE_LABEL: Record<Mode, string> = {
  design: 'Design', output: 'Live Output', split: 'Split View',
};

/** The reference profile the Studio is measured against: 100 x 75 mm, 203 dpi, landscape. */
const REFERENCE_PROFILE = {
  id: 'pp-studio-visual-0001',
  code: 'label_100x75_reference',
  name: 'Reference regression label 100 x 75',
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
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
  fields: [
    { id: 'f-header', key: 'header', label: 'Header text', defaultValue: 'LAB HEADER', type: 'text', xMm: 2, yMm: 2, fontSize: 10, bold: true, color: '#000000', align: 'left' },
    { id: 'f-footer', key: 'footer', label: 'Footer text', defaultValue: 'Footer line', type: 'text', xMm: 60, yMm: 60, fontSize: 8, bold: false, color: '#000000', align: 'left' },
    { id: 'f-barcode', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: '1234567890', type: 'barcode', barcodeSymbology: 'code128', barcodeHeightMm: 10, xMm: 2, yMm: 12, fontSize: 9, bold: false, color: '#000000', align: 'left' },
    { id: 'f-qr', key: 'sample_qr', label: 'Sample QR', defaultValue: 'https://example.invalid/sample/1234', type: 'qrcode', qrSizeMm: 14, xMm: 78, yMm: 40, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  ],
};

// ── Types ─────────────────────────────────────────────────────────────────────

interface Box { x: number; y: number; w: number; h: number }

interface PaneReport {
  pane: 'design' | 'output';
  paperSelector: string;
  paneBox: Box | null;
  stageBox: Box | null;
  paperBox: Box | null;
  paperAspectRatio: number | null;
  expectedAspectRatio: number;
  aspectDistorted: boolean | null;
  paperFracCanvasArea: number | null;
  paperFracWindowWidth: number | null;
  paperFracWindowHeight: number | null;
  insidePane: boolean | null;
  insideStage: boolean | null;
  insideCanvas: boolean | null;
  occludedByRailFraction: number | null;
  occludedByInspectorFraction: number | null;
  stageScrolls: { x: boolean; y: boolean } | null;
  stageBoxPaddingPx: number | null;
}

interface StatusReport {
  visible: boolean;
  text: string;
  /** `[data-status]` entries: the six read-outs, plus the linked-scale control. */
  items: {
    key: string;
    text: string;
    box: Box | null;
    tag: string;
    /** `aria-pressed` for control entries; `null` for read-outs. */
    pressed: string | null;
  }[];
  box: Box | null;
  /** Share of the status bar's own width covered by something else at mid-height. */
  occludedFraction: number;
  occluders: string[];
  clipped: boolean;
}

interface Row {
  width: number;
  height: number;
  mode: Mode;
  focus: boolean;
  locale: Locale;
  screenshot: string | null;
  studioBox: Box | null;
  canvasBox: Box | null;
  canvasFracWindowArea: number | null;
  canvasFracWindowWidth: number | null;
  canvasFracWindowHeight: number | null;
  panes: PaneReport[];
  barCount: number;
  barBoxes: Box[];
  aboveCanvasBars: { selector: string; count: number; boxes: Box[] }[];
  aboveCanvasBarTotal: number;
  doc: {
    scrollWidth: number; scrollHeight: number; clientWidth: number; clientHeight: number;
    bodyScrollWidth: number; bodyScrollHeight: number; innerWidth: number; innerHeight: number;
    horizontalScroll: boolean; verticalScroll: boolean;
  };
  status: StatusReport;
  html: {
    ppStudioAttr: string | null;
    appNav: { display: string; visible: boolean; box: Box | null } | null;
    appTopbar: { display: string; visible: boolean } | null;
    appBreadcrumb: { display: string; visible: boolean } | null;
  };
  /**
   * The application shell the editor is embedded in.
   *
   * The studio is no longer a fullscreen overlay: the navigation rail and the
   * global top bar stay on screen and the editor fills the shell's content
   * region (`.app-main`) exactly. These measurements are what proves that, so
   * the acceptance can be about the content box instead of the window.
   */
  shell: {
    contentBox: Box | null;
    nav: { visible: boolean; box: Box | null };
    topbar: { visible: boolean; box: Box | null };
    /** Editor box equals the content box within 1px on every edge. */
    editorFillsContent: boolean;
    /** Canvas area as a share of the shell content box area. */
    canvasFracContentArea: number | null;
    /** Visible toolbars *inside the editor* (`.pp-studio__bar` ∪ `[role="toolbar"]`). */
    editorBarCount: number;
    editorBarBoxes: Box[];
  };
  /** The legacy properties panel that the canvas pane still renders below the stage. */
  canvasExtraPanel: { box: Box | null; heightFractionOfCanvas: number | null; text: string } | null;
  designStageHeightPx: number | null;
  designCanvasZoom: string | null;
  designCanvasScale: string | null;
  designPreviewPanelBox: Box | null;
  /** Canvas height the design pane leaves unused below its preview panel. */
  designUnusedCanvasHeightPx: number | null;
  /** Window width the canvas leaves unused on its right (focus-mode grid bug). */
  unusedWidthPx: number | null;
  /** The status zoom cluster: present, and reading the scale the canvas reports. */
  statusZoom: {
    clusterVisible: boolean;
    readout: number | null;
    canvasPercent: number | null;
    matches: boolean;
  };
  previewHeaderDisplay: string | null;
  inspectorOverflows: OverflowReport[];
  toolbarOverflows: OverflowReport[];
}

interface OverflowReport { tag: string; cls: string; text: string; scrollWidth: number; clientWidth: number }

interface State {
  rows: Row[];
  interactions: Record<string, unknown>;
  thai: Row | null;
  screenshots: string[];
  acceptance?: unknown;
}

const STATE: State = { rows: [], interactions: {}, thai: null, screenshots: [] };

// ── Harness ───────────────────────────────────────────────────────────────────

async function mountHarness(page: Page, locale: Locale = 'en'): Promise<void> {
  await installHarness(page, {
    locale,
    api: async (url: URL, route: Route, method: string) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/paper-profiles' && method === 'GET') {
        await route.fulfill({ json: [REFERENCE_PROFILE] });
        return true;
      }
      if (method === 'PUT' && /^\/v1\/paper-profiles\/[^/]+$/.test(path)) {
        await route.fulfill({ json: REFERENCE_PROFILE });
        return true;
      }
      if (/artwork$/.test(path)) {
        await route.fulfill({ status: 404, json: { error: 'NOT_FOUND', message: 'no artwork' } });
        return true;
      }
      if (/\/versions$/.test(path)) {
        await route.fulfill({ json: [] });
        return true;
      }
      return false;
    },
  });
}

async function openStudio(page: Page, locale: Locale = 'en'): Promise<void> {
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  const editPattern = locale === 'th' ? /^แก้ไข/ : /^Edit:/;
  await page.getByRole('button', { name: editPattern }).first().click();
  await expect(page.locator('.pp-studio')).toBeVisible();
  await expect(page.locator('.pp-studio__bar')).toHaveCount(1);
  await expect(page.locator('.pp-studio__canvas')).toBeVisible();
  // Let the canvas viewport centre itself, the print iframe paint, and fonts settle.
  await page.waitForTimeout(600);
}

async function setMode(page: Page, mode: Mode): Promise<void> {
  await page.locator('.pp-studio__modes').getByRole('tab', { name: MODE_LABEL[mode], exact: true }).click();
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', mode);
  await expect(page.locator(`.pp-studio__modes [role="tab"][data-mode="${mode}"]`)).toHaveAttribute('aria-selected', 'true');
  // The split layout and the output pane's fit-zoom react to a resize; wait one frame plus paint.
  await page.waitForTimeout(400);
}

async function shot(page: Page, name: string): Promise<string> {
  const file = `${name}.png`;
  await page.screenshot({ path: join(OUT_DIR, file), fullPage: true, animations: 'disabled' });
  if (!STATE.screenshots.includes(file)) STATE.screenshots.push(file);
  return file;
}

/**
 * The status read-outs the acceptance is about, by name.
 *
 * The bar also carries a control the acceptance does not read (the linked-scale
 * toggle, `data-status="linked-scale"`). It is validated as a control instead of
 * being counted, so the product's new toggle did not have to weaken the check into
 * "any six items": each required read-out must still be present and non-empty.
 */
const REQUIRED_STATUS_KEYS = ['size', 'dots', 'dpi', 'zoom', 'selection', 'policy'] as const;

function assertStatusBar(row: Row, where: string): void {
  const byKey = new Map(row.status.items.map((item) => [item.key, item]));
  for (const key of REQUIRED_STATUS_KEYS) {
    const item = byKey.get(key);
    expect(item, `${where}: status "${key}" read-out present`).toBeDefined();
    expect((item?.text ?? '').trim().length, `${where}: status "${key}" read-out not empty`).toBeGreaterThan(0);
  }
  // The zoom read-out is the canvas scale, stated as a number.
  const zoomItem = byKey.get('zoom');
  const zoomMatch = /(\d+)\s*%/.exec(zoomItem?.text ?? '');
  expect(zoomMatch, `${where}: status zoom read-out states a percentage (got "${zoomItem?.text ?? ''}")`).not.toBeNull();
  expect(Number(zoomMatch?.[1]), `${where}: status zoom read-out is the canvas scale`)
    .toBe(row.statusZoom.canvasPercent);
  expect(row.statusZoom.clusterVisible, `${where}: status zoom cluster present`).toBe(true);
  expect(row.statusZoom.matches, `${where}: status zoom read-out matches canvas data-canvas-zoom`).toBe(true);
  // Anything else in the bar must be a real toggle, not an unreadable read-out.
  // The exception is the zoom cluster's own value node: it is a labelled read-out
  // nested inside the labelled "zoom" group (`data-status="zoom-value"`), and it
  // is asserted to state the canvas percentage rather than to be a control.
  for (const extra of row.status.items.filter((item) => !(REQUIRED_STATUS_KEYS as readonly string[]).includes(item.key))) {
    if (extra.key === 'zoom-value') {
      expect(extra.tag, `${where}: the zoom cluster's value node is a read-out`).toBe('span');
      expect(extra.pressed, `${where}: the zoom cluster's value node is not a toggle`).toBeNull();
      expect(Number(/(\d+)\s*%/.exec(extra.text)?.[1]), `${where}: the zoom cluster's value node states the canvas percentage (got "${extra.text}")`)
        .toBe(row.statusZoom.canvasPercent);
      continue;
    }
    expect(extra.tag, `${where}: extra status item "${extra.key}" is a control`).toBe('button');
    expect(['true', 'false'], `${where}: extra status item "${extra.key}" has aria-pressed`).toContain(extra.pressed);
  }
}

/**
 * Drag the split divider to `targetX` in small steps.
 *
 * A single large jump lands the pointer on the Live Output iframe, whose sandboxed
 * document takes the rest of the gesture: the pointermove no longer reaches the
 * window listener that owns the split, and the browser stops acknowledging input
 * until the test times out. Small steps keep the pointer on the gutter (the app
 * puts the divider's leading edge under it), and the loop stops as soon as the app
 * clamps the split, so the pointer never steps off the divider.
 */
async function dragDivider(page: Page, targetX: number, stepPx = 3): Promise<void> {
  const divider = page.locator('.pp-studio__divider');
  const before = await divider.boundingBox();
  expect(before, 'split divider has a box before the drag').not.toBeNull();
  const y = before!.y + before!.height / 2;
  let x = before!.x + before!.width / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const direction = targetX >= x ? 1 : -1;
  let steps = 0;
  while (Math.abs(targetX - x) > 0.5 && steps < 700) {
    steps += 1;
    x += direction * Math.min(stepPx, Math.abs(targetX - x));
    await page.mouse.move(x, y);
    const now = await divider.boundingBox();
    // The divider's leading edge tracks the pointer; when it stops, the split is clamped.
    if (!now || Math.abs(now.x - x) > 1) break;
  }
  await page.mouse.up();
}

function persist(): void {
  const payload = {
    generatedAt: new Date().toISOString(),
    referenceProfile: {
      widthMm: REFERENCE_PROFILE.widthMm,
      heightMm: REFERENCE_PROFILE.heightMm,
      dpi: REFERENCE_PROFILE.dpi,
      orientation: REFERENCE_PROFILE.orientation,
      marginsMm: {
        top: REFERENCE_PROFILE.marginTopMm, right: REFERENCE_PROFILE.marginRightMm,
        bottom: REFERENCE_PROFILE.marginBottomMm, left: REFERENCE_PROFILE.marginLeftMm,
      },
      fields: REFERENCE_PROFILE.fields.map((field) => ({
        id: field.id, key: field.key, type: field.type, xMm: field.xMm, yMm: field.yMm,
      })),
    },
    viewports: VIEWPORTS,
    modes: MODES,
    matrix: STATE.rows,
    thai: STATE.thai,
    interactions: STATE.interactions,
    screenshots: STATE.screenshots,
    acceptance: STATE.acceptance ?? null,
  };
  writeFileSync(join(OUT_DIR, 'measurements.json'), JSON.stringify(payload, null, 2));
}

// ── Measurement ───────────────────────────────────────────────────────────────

interface RowMeta { width: number; height: number; mode: Mode; focus: boolean; locale: Locale }

async function measureState(page: Page, meta: RowMeta): Promise<Row> {
  const raw = await page.evaluate(() => {
    const boxOf = (el: Element | null): Box | null => {
      if (!el) return null;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: Number(rect.x.toFixed(2)),
        y: Number(rect.y.toFixed(2)),
        w: Number(rect.width.toFixed(2)),
        h: Number(rect.height.toFixed(2)),
      };
    };
    const q = (selector: string): Element | null => document.querySelector(selector);
    const qa = (selector: string): Element[] => Array.from(document.querySelectorAll(selector));
    const area = (box: Box | null): number => (box ? box.w * box.h : 0);
    const interArea = (a: Box | null, b: Box | null): number => {
      if (!a || !b) return 0;
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      return w > 0 && h > 0 ? w * h : 0;
    };
    const inside = (inner: Box | null, outer: Box | null, tolerance = 2): boolean | null => {
      if (!inner || !outer) return null;
      return inner.x >= outer.x - tolerance
        && inner.y >= outer.y - tolerance
        && inner.x + inner.w <= outer.x + outer.w + tolerance
        && inner.y + inner.h <= outer.y + outer.h + tolerance;
    };

    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;
    const studioBox = boxOf(q('.pp-studio'));
    const canvasBox = boxOf(q('.pp-studio__canvas'));
    const railBox = boxOf(q('.pp-studio__rail'));
    const inspectorBox = boxOf(q('.pp-studio__inspector'));
    const statusEl = q('.pp-studio__status');
    const statusBox = boxOf(statusEl);

    const paneDefs: { pane: 'design' | 'output'; paneSelector: string; stageSelector: string; paperSelector: string; expectedAspectRatio: number }[] = [
      {
        pane: 'design',
        paneSelector: '.pp-studio__pane--design',
        stageSelector: '.pp-studio__pane--design .pp-preview-stage',
        paperSelector: '.pp-studio__pane--design .pp-preview-stage .pp-canvas-viewport__content',
        expectedAspectRatio: 100 / 75,
      },
      {
        pane: 'output',
        paneSelector: '.pp-studio__pane--output',
        stageSelector: '.pp-studio__pane--output .print-preview__stage',
        paperSelector: '.pp-studio__pane--output .print-preview__paper',
        expectedAspectRatio: 100 / 75,
      },
    ];

    const panes = paneDefs.flatMap((def) => {
      const paneElement = q(def.paneSelector);
      const paneBox = boxOf(paneElement);
      if (!paneElement || !paneBox) return [];
      const stageElement = q(def.stageSelector);
      const stageBox = boxOf(stageElement);
      const paperBox = boxOf(q(def.paperSelector));
      const paperArea = area(paperBox);
      const stagePadding = stageElement ? parseFloat(getComputedStyle(stageElement).paddingLeft) : null;
      return [{
        pane: def.pane,
        paperSelector: def.paperSelector,
        paneBox,
        stageBox,
        paperBox,
        paperAspectRatio: paperBox ? Number((paperBox.w / paperBox.h).toFixed(3)) : null,
        expectedAspectRatio: Number(def.expectedAspectRatio.toFixed(3)),
        aspectDistorted: paperBox
          ? Math.abs(paperBox.w / paperBox.h - def.expectedAspectRatio) / def.expectedAspectRatio > 0.05
          : null,
        paperFracCanvasArea: paperArea > 0 && canvasBox ? Number((paperArea / area(canvasBox)).toFixed(4)) : null,
        paperFracWindowWidth: paperBox ? Number((paperBox.w / windowWidth).toFixed(4)) : null,
        paperFracWindowHeight: paperBox ? Number((paperBox.h / windowHeight).toFixed(4)) : null,
        insidePane: inside(paperBox, paneBox),
        insideStage: inside(paperBox, stageBox),
        insideCanvas: inside(paperBox, canvasBox),
        occludedByRailFraction: paperArea > 0 ? Number((interArea(paperBox, railBox) / paperArea).toFixed(4)) : null,
        occludedByInspectorFraction: paperArea > 0 ? Number((interArea(paperBox, inspectorBox) / paperArea).toFixed(4)) : null,
        stageScrolls: stageElement ? {
          x: stageElement.scrollWidth - stageElement.clientWidth > 1,
          y: stageElement.scrollHeight - stageElement.clientHeight > 1,
        } : null,
        stageBoxPaddingPx: Number.isFinite(stagePadding) ? stagePadding : null,
      }];
    });

    const barElements = qa('.pp-studio__bar').filter((el) => boxOf(el) !== null);
    const barSelectorGroups = [
      '.pp-studio__bar',
      '[role="toolbar"]',
      '.pp-preview-header',
      '.pp-preview-stage__meta',
      '.app-topbar',
      '.app-breadcrumb',
    ];
    const aboveCanvasBars = barSelectorGroups.map((selector) => {
      const boxes = qa(selector).map(boxOf).filter((box): box is Box => box !== null);
      return { selector, count: boxes.length, boxes };
    });
    // The toolbar is both .pp-studio__bar and [role="toolbar"]; count the union so
    // the acceptance ("exactly one bar above the canvas") is about elements, not selectors.
    const aboveCanvasUnion = new Set<Element>();
    for (const selector of barSelectorGroups) {
      for (const element of qa(selector)) aboveCanvasUnion.add(element);
    }
    const aboveCanvasUniqueCount = Array.from(aboveCanvasUnion).filter((element) => {
      const box = boxOf(element);
      return box !== null && box.y + box.h <= (canvasBox?.y ?? 0) + 1;
    }).length;

    const overflowScan = (rootSelector: string): OverflowReport[] => {
      const root = q(rootSelector);
      if (!root) return [];
      const found: OverflowReport[] = [];
      for (const element of Array.from(root.querySelectorAll('*'))) {
        const box = boxOf(element);
        if (!box) continue;
        const style = getComputedStyle(element);
        if (element.scrollWidth - element.clientWidth <= 1) continue;
        if (style.overflow === 'visible' && style.whiteSpace !== 'nowrap') continue;
        found.push({
          tag: element.tagName.toLowerCase(),
          cls: (element.getAttribute('class') ?? '').split(' ')[0],
          text: ((element.textContent ?? '') as string).replace(/\s+/g, ' ').trim().slice(0, 60),
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        });
        if (found.length >= 12) break;
      }
      return found;
    };

    const statusItems = qa('.pp-studio__status [data-status]').map((el) => ({
      key: el.getAttribute('data-status') ?? '',
      text: (el.textContent ?? '').trim(),
      box: boxOf(el),
      tag: el.tagName.toLowerCase(),
      pressed: el.getAttribute('aria-pressed'),
    }));
    let sampled = 0;
    let occluded = 0;
    const occluders = new Set<string>();
    if (statusBox && statusEl) {
      const y = statusBox.y + statusBox.h / 2;
      for (let x = statusBox.x + 2; x < statusBox.x + statusBox.w - 2; x += 6) {
        sampled += 1;
        const element = document.elementFromPoint(x, y);
        if (!element || !statusEl.contains(element)) {
          occluded += 1;
          if (element) {
            occluders.add(`${element.tagName.toLowerCase()}.${(element.getAttribute('class') ?? '').split(' ')[0]}`);
          } else {
            occluders.add('none');
          }
        }
      }
    }
    const statusScroll = statusEl as HTMLElement | null;
    const status = {
      visible: statusBox !== null,
      text: ((statusEl?.textContent ?? '') as string).replace(/\s+/g, ' ').trim(),
      items: statusItems,
      box: statusBox,
      occludedFraction: sampled > 0 ? Number((occluded / sampled).toFixed(4)) : 0,
      occluders: Array.from(occluders).slice(0, 6),
      clipped: Boolean(statusScroll && statusScroll.scrollWidth - statusScroll.clientWidth > 1),
    };

    const docElement = document.documentElement;
    const doc = {
      scrollWidth: docElement.scrollWidth,
      scrollHeight: docElement.scrollHeight,
      clientWidth: docElement.clientWidth,
      clientHeight: docElement.clientHeight,
      bodyScrollWidth: document.body.scrollWidth,
      bodyScrollHeight: document.body.scrollHeight,
      innerWidth: windowWidth,
      innerHeight: windowHeight,
      horizontalScroll: docElement.scrollWidth - docElement.clientWidth > 1,
      verticalScroll: docElement.scrollHeight - docElement.clientHeight > 1,
    };

    const navElement = q('.app-nav');
    const topbarElement = q('.app-topbar');
    const breadcrumbElement = q('.app-breadcrumb');
    const describe = (el: Element | null) => (el ? {
      display: getComputedStyle(el).display,
      visible: boxOf(el) !== null,
    } : null);
    const html = {
      ppStudioAttr: docElement.getAttribute('data-pp-studio'),
      appNav: navElement ? { ...describe(navElement)!, box: boxOf(navElement) } : null,
      appTopbar: describe(topbarElement),
      appBreadcrumb: describe(breadcrumbElement),
    };

    // Toolbars that belong to the editor itself. The shell's top bar and
    // breadcrumb are deliberately *not* in this set — they are chrome the editor
    // is embedded under, not toolbars above the canvas (the fullscreen era hid
    // them, so the old union could treat them as bars).
    const editorRoot = q('.pp-studio');
    const editorBarUnion = new Set<Element>();
    if (editorRoot) {
      for (const element of Array.from(editorRoot.querySelectorAll('.pp-studio__bar, [role="toolbar"]'))) {
        editorBarUnion.add(element);
      }
    }
    const editorBarBoxes = Array.from(editorBarUnion)
      .map(boxOf)
      .filter((box): box is Box => box !== null);
    const shell = {
      contentBox: boxOf(q('.app-main')),
      nav: navElement ? { visible: boxOf(navElement) !== null, box: boxOf(navElement) } : { visible: false, box: null },
      topbar: topbarElement ? { visible: boxOf(topbarElement) !== null, box: boxOf(topbarElement) } : { visible: false, box: null },
      editorBarCount: editorBarBoxes.length,
      editorBarBoxes,
    };

    const extraPanelElement = q('.pp-studio__canvas .pp-props');
    const extraPanelBox = boxOf(extraPanelElement);
    const canvasExtraPanel = extraPanelElement ? {
      box: extraPanelBox,
      heightFractionOfCanvas: extraPanelBox && canvasBox ? Number((extraPanelBox.h / canvasBox.h).toFixed(4)) : null,
      text: ((extraPanelElement.textContent ?? '') as string).replace(/\s+/g, ' ').trim().slice(0, 160),
    } : null;

    const designStage = q('.pp-studio__pane--design .pp-preview-stage');
    const designContent = q('.pp-studio__pane--design .pp-canvas-viewport__content') as HTMLElement | null;

    return {
      studioBox,
      canvasBox,
      panes,
      barCount: barElements.length,
      barBoxes: barElements.map(boxOf).filter((box): box is Box => box !== null),
      aboveCanvasBars,
      doc,
      status,
      html,
      shell,
      canvasExtraPanel,
      designStageHeightPx: designStage ? Number(designStage.getBoundingClientRect().height.toFixed(1)) : null,
      designCanvasZoom: designContent?.dataset.canvasZoom ?? null,
      designCanvasScale: designContent?.dataset.canvasBaseScale ?? null,
      designPreviewPanelBox: boxOf(q('.pp-studio__pane--design .pp-preview-panel')),
      statusZoom: (() => {
        // The floating canvas pill is gone from the studio ('.pp-canvas-zoom' is
        // hidden); the viewport scale is now stated by the status-bar zoom cluster.
        // The honest assertion is that the cluster is visible and reads exactly the
        // scale the canvas itself reports in 'data-canvas-zoom'.
        const cluster = q('.pp-studio__status .pp-studio__zoom');
        const valueElement = q('.pp-studio__status .pp-studio__zoom-value');
        const match = /(\d+)/.exec(valueElement?.textContent ?? '');
        const rawZoom = Number(designContent?.dataset.canvasZoom ?? Number.NaN);
        // Mirror canvasZoomPercent(clampCanvasZoom(zoom)), the app's own read-out math.
        const clamped = Number.isFinite(rawZoom) && rawZoom > 0
          ? Math.max(0.25, Math.min(8, Math.round(rawZoom * 1000) / 1000))
          : 1;
        const canvasPercent = Number.isFinite(rawZoom) ? Math.round(clamped * 100) : null;
        const readout = match ? Number(match[1]) : null;
        return {
          clusterVisible: boxOf(cluster) !== null,
          readout,
          canvasPercent,
          matches: boxOf(cluster) !== null && readout !== null && canvasPercent !== null && readout === canvasPercent,
        };
      })(),
      previewHeaderDisplay: (() => {
        const element = q('.pp-studio .pp-preview-header');
        return element ? getComputedStyle(element).display : null;
      })(),
      inspectorOverflows: overflowScan('.pp-studio__inspector'),
      toolbarOverflows: overflowScan('.pp-studio__bar'),
      aboveCanvasUniqueCount,
    };
  });

  const windowWidth = raw.doc.innerWidth;
  const windowHeight = raw.doc.innerHeight;
  const canvasArea = raw.canvasBox ? raw.canvasBox.w * raw.canvasBox.h : 0;
  const canvasFracWindowArea = canvasArea > 0 ? Number((canvasArea / (windowWidth * windowHeight)).toFixed(4)) : null;
  const canvasFracWindowWidth = raw.canvasBox ? Number((raw.canvasBox.w / windowWidth).toFixed(4)) : null;
  const canvasFracWindowHeight = raw.canvasBox ? Number((raw.canvasBox.h / windowHeight).toFixed(4)) : null;

  const aboveCanvasBarTotal = raw.aboveCanvasUniqueCount as number;
  const shellContentBox = raw.shell.contentBox as Box | null;
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const editorFillsContent = Boolean(shellContentBox && raw.studioBox)
    && near(raw.studioBox!.x, shellContentBox!.x)
    && near(raw.studioBox!.y, shellContentBox!.y)
    && near(raw.studioBox!.w, shellContentBox!.w)
    && near(raw.studioBox!.h, shellContentBox!.h);
  const shellCanvasFracContentArea = shellContentBox && raw.canvasBox
    ? Number((canvasArea / (shellContentBox.w * shellContentBox.h)).toFixed(4))
    : null;
  const designUnusedCanvasHeightPx = raw.canvasBox && raw.designPreviewPanelBox
    ? Number(Math.max(0, (raw.canvasBox.y + raw.canvasBox.h) - (raw.designPreviewPanelBox.y + raw.designPreviewPanelBox.h)).toFixed(1))
    : null;
  const unusedWidthPx = raw.canvasBox && raw.studioBox
    ? Number(Math.max(0, (raw.studioBox.x + raw.studioBox.w) - (raw.canvasBox.x + raw.canvasBox.w)).toFixed(1))
    : null;

  return {
    ...meta,
    screenshot: null,
    studioBox: raw.studioBox,
    canvasBox: raw.canvasBox,
    canvasFracWindowArea,
    canvasFracWindowWidth,
    canvasFracWindowHeight,
    panes: raw.panes as PaneReport[],
    barCount: raw.barCount,
    barBoxes: raw.barBoxes,
    aboveCanvasBars: raw.aboveCanvasBars,
    aboveCanvasBarTotal,
    doc: raw.doc,
    status: raw.status as StatusReport,
    html: raw.html,
    shell: {
      contentBox: shellContentBox,
      nav: raw.shell.nav as Row['shell']['nav'],
      topbar: raw.shell.topbar as Row['shell']['topbar'],
      editorFillsContent,
      canvasFracContentArea: shellCanvasFracContentArea,
      editorBarCount: raw.shell.editorBarCount as number,
      editorBarBoxes: raw.shell.editorBarBoxes as Box[],
    },
    canvasExtraPanel: raw.canvasExtraPanel,
    designStageHeightPx: raw.designStageHeightPx,
    designCanvasZoom: raw.designCanvasZoom,
    designCanvasScale: raw.designCanvasScale,
    designPreviewPanelBox: raw.designPreviewPanelBox,
    designUnusedCanvasHeightPx,
    unusedWidthPx,
    statusZoom: raw.statusZoom as Row['statusZoom'],
    previewHeaderDisplay: raw.previewHeaderDisplay,
    inspectorOverflows: raw.inspectorOverflows as OverflowReport[],
    toolbarOverflows: raw.toolbarOverflows as OverflowReport[],
  };
}

// ── 1. Viewport x mode matrix + focus state ───────────────────────────────────

test('matrix: Design / Output / Split at every width, plus the focus state at 1440', async ({ page }) => {
  test.setTimeout(300_000);
  await mountHarness(page, 'en');

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openStudio(page);
    for (const mode of MODES) {
      await setMode(page, mode);

      const row = await measureState(page, {
        width: viewport.width, height: viewport.height, mode, focus: false, locale: 'en',
      });

      // A missing paper box is a measurement failure, not a verdict about the paper.
      const expectedPanes = mode === 'split' ? 2 : 1;
      expect(row.panes.length, `${viewport.width}x${viewport.height} ${mode}: visible panes`).toBe(expectedPanes);
      for (const pane of row.panes) {
        expect(pane.paperBox, `${viewport.width}x${viewport.height} ${mode}: ${pane.pane} paper box`).not.toBeNull();
      }
      assertStatusBar(row, `${viewport.width}x${viewport.height} ${mode}`);

      row.screenshot = await shot(page, `${viewport.width}x${viewport.height}-${mode}`);
      STATE.rows.push(row);
      persist();
    }
  }

  // Focus (panels hidden) at 1440x900: the same Design mode with both panels gone.
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  await setMode(page, 'design');
  await page.getByRole('button', { name: 'Hide panels (focus canvas)' }).click();
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-focus', 'true');
  await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
  await expect(page.locator('.pp-studio__inspector')).toHaveCount(0);
  await page.waitForTimeout(400);
  const focusRow = await measureState(page, {
    width: 1440, height: 900, mode: 'design', focus: true, locale: 'en',
  });
  focusRow.screenshot = await shot(page, '1440x900-design-focus');
  STATE.rows.push(focusRow);
  persist();

  // Additional diagnostic: one panel closed. The body keeps a three-column grid,
  // so the remaining canvas does not necessarily span the row.
  await page.getByRole('button', { name: 'Show panels' }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Toggle layer rail' }).click();
  await page.waitForTimeout(600);
  const railClosedRow = await measureState(page, {
    width: 1440, height: 900, mode: 'design', focus: false, locale: 'en',
  });
  railClosedRow.screenshot = await shot(page, '1440x900-rail-closed');
  await page.locator('.pp-studio__reopen--start').click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Toggle properties inspector' }).click();
  await page.waitForTimeout(600);
  const inspectorClosedRow = await measureState(page, {
    width: 1440, height: 900, mode: 'design', focus: false, locale: 'en',
  });
  inspectorClosedRow.screenshot = await shot(page, '1440x900-inspector-closed');
  STATE.interactions.panelClose = { railClosed: railClosedRow, inspectorClosed: inspectorClosedRow };
  persist();
});

// ── 2. Inspector contexts, advanced geometry, calibration modal ──────────────

test('inspector contexts, advanced geometry and the calibration modal at 1440x900', async ({ page }) => {
  test.setTimeout(180_000);
  await mountHarness(page, 'en');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  await setMode(page, 'design');

  const head = page.locator('.pp-studio__inspector .pp-studio__panel-head');
  const canvasField = (id: string) => page.locator(`.pp-studio__pane--design [data-field-id="${id}"]`);
  const selectionStatus = page.locator('.pp-studio__status [data-status="selection"]');

  // (a) No selection: the inspector is the Paper context.
  await expect(head).toContainText('Paper');
  await expect(selectionStatus).toHaveText('Nothing selected');
  const contextPaperScreenshot = await shot(page, '1440x900-inspector-paper');

  // (b) One element.
  await canvasField('f-header').click();
  await expect(head).toContainText('Element');
  await expect(selectionStatus).toHaveText('1 selected');
  await expect(page.locator('.pp-studio__inspector-body')).toContainText('Header text');
  const contextElementScreenshot = await shot(page, '1440x900-inspector-element');

  // (c) Multi-selection through a Shift-click.
  await canvasField('f-barcode').click({ modifiers: ['Shift'] });
  await expect(selectionStatus).toHaveText('2 selected');
  await expect(head).toContainText('Selection');
  await expect(page.locator('.pp-studio__inspector-body')).toContainText('2 fields selected');
  const contextMultiScreenshot = await shot(page, '1440x900-inspector-multi');

  // (d) Advanced geometry: needs exactly one selected element, so pick the footer
  // (plain click on a member of the group keeps the group, as in Figma).
  await canvasField('f-footer').click();
  await expect(head).toContainText('Element');
  const disclosure = page.locator('.pp-studio__inspector details.pp-studio__disclosure');
  await expect(disclosure).toBeVisible();
  await expect(disclosure).not.toHaveAttribute('open', '');
  await disclosure.locator('summary').click();
  await expect(disclosure).toHaveAttribute('open', '');
  await expect(disclosure.locator('.pp-studio__disclosure-body')).toBeVisible();
  const advancedScreenshot = await shot(page, '1440x900-inspector-advanced');

  // (e) Calibration modal from the inspector's own link.
  const calibrationLink = page.locator('.pp-studio__inspector .pp-studio__link', { hasText: 'Printer calibration' });
  await calibrationLink.click();
  const dialog = page.locator('.pp-studio-dialog');
  await expect(dialog).toBeVisible();
  const dialogPanel = dialog.locator('.pp-studio-dialog__panel');
  await expect(dialogPanel).toBeVisible();
  await page.waitForTimeout(300);
  const dialogPanelBox = await dialogPanel.boundingBox();
  const dialogBodyBox = await dialog.locator('.pp-studio-dialog__body').boundingBox();
  const calibrationScreenshot = await shot(page, '1440x900-calibration-modal');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  STATE.interactions.inspector = {
    paperContext: 'Paper',
    elementContext: 'Element',
    multiContext: 'Selection',
    advancedOpen: true,
    contextPaperScreenshot,
    contextElementScreenshot,
    contextMultiScreenshot,
    advancedScreenshot,
    calibrationScreenshot,
    calibDialogPanelBox: dialogPanelBox,
    calibrationDialogBodyBox: dialogBodyBox,
  };
  persist();
});

// ── 3. Selection persists across modes; the split divider drags ───────────────

test('selection survives a mode switch and the Split divider can be dragged', async ({ page }) => {
  test.setTimeout(180_000);
  await mountHarness(page, 'en');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  await setMode(page, 'design');

  const head = page.locator('.pp-studio__inspector .pp-studio__panel-head');
  await page.locator('.pp-studio__pane--design [data-field-id="f-header"]').click();
  await expect(head).toContainText('Element');
  await expect(page.locator('.pp-studio__inspector-body')).toContainText('Header text');

  await setMode(page, 'split');
  await expect(head).toContainText('Element');
  await expect(page.locator('.pp-studio__inspector-body')).toContainText('Header text');
  await expect(page.locator('.pp-studio__status [data-status="selection"]')).toHaveText('1 selected');
  const nameElement = page.locator('.pp-studio__inspector-body .pp-props__header strong').first();
  const nameText = ((await nameElement.textContent()) ?? '').trim();
  const nameBox = await nameElement.boundingBox();
  const nameOverflow = await nameElement.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  const persisted = nameText.includes('Header text');
  const selectionScreenshot = await shot(page, '1440x900-split-selection');

  const divider = page.locator('.pp-studio__divider');
  await expect(divider).toBeVisible();
  const dividerBefore = await divider.boundingBox();
  expect(dividerBefore).not.toBeNull();
  const beforeRow = await measureState(page, {
    width: 1440, height: 900, mode: 'split', focus: false, locale: 'en',
  });

  // A moderate drag, to the *left* of centre. Split View now shares one display
  // scale by default: shrinking the design pane makes that shared scale refit, so
  // the output pane (which follows it) still shows the whole sheet, undistorted.
  // Dragging right instead leaves the output sheet wider than its pane, which the
  // extreme case below records on purpose.
  await dragDivider(page, dividerBefore!.x + dividerBefore!.width / 2 - 80);
  await page.waitForTimeout(500);
  const dividerAfter = await divider.boundingBox();
  expect(dividerAfter).not.toBeNull();
  const dividerMoved = Math.abs(dividerAfter!.x - dividerBefore!.x) > 20;
  const afterRow = await measureState(page, {
    width: 1440, height: 900, mode: 'split', focus: false, locale: 'en',
  });
  const afterScreenshot = await shot(page, '1440x900-split-after-drag');

  // A far drag past the point where the output pane is narrower than the paper:
  // recorded to show what the fixed physical scale does when a pane shrinks.
  const canvasBox = await page.locator('.pp-studio__canvas').boundingBox();
  await dragDivider(page, canvasBox!.x + canvasBox!.width - 12);
  await page.waitForTimeout(500);
  const extremeRow = await measureState(page, {
    width: 1440, height: 900, mode: 'split', focus: false, locale: 'en',
  });
  const extremeScreenshot = await shot(page, '1440x900-split-extreme');

  STATE.interactions.selection = {
    persisted,
    inspectorName: {
      text: nameText,
      box: nameBox,
      scrollWidth: nameOverflow.scrollWidth,
      clientWidth: nameOverflow.clientWidth,
      visuallyClipped: nameOverflow.scrollWidth - nameOverflow.clientWidth > 1,
    },
    selectedField: 'Header text',
    modeAfterSwitch: 'split',
    inspectorAfterSwitch: 'Element',
    screenshot: selectionScreenshot,
  };
  STATE.interactions.split = {
    dividerBefore,
    dividerAfter,
    dividerMoved,
    beforeRow,
    afterRow,
    afterScreenshot,
    extremeRow,
    extremeScreenshot,
  };
  persist();
});

// ── 4. Thai locale at 1024x768 ────────────────────────────────────────────────

test('Thai locale at 1024x768 (design)', async ({ page }) => {
  test.setTimeout(120_000);
  await mountHarness(page, 'th');
  await page.setViewportSize({ width: 1024, height: 768 });
  await openStudio(page, 'th');
  // The studio mounts in Design; the segmented control is localised (ออกแบบ), so the
  // English-by-name tab helper is deliberately not used here.
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', 'design');
  await page.waitForTimeout(400);
  const row = await measureState(page, {
    width: 1024, height: 768, mode: 'design', focus: false, locale: 'th',
  });
  row.screenshot = await shot(page, '1024x768-design-th');
  STATE.thai = row;
  persist();
});

// ── 5. Acceptance verdicts, printed table, final JSON ────────────────────────

function loadPersisted(): { rows: Row[]; interactions: Record<string, unknown>; thai: Row | null } {
  try {
    const parsed = JSON.parse(readFileSync(join(OUT_DIR, 'measurements.json'), 'utf8')) as {
      matrix: Row[]; interactions: Record<string, unknown>; thai: Row | null;
    };
    return { rows: parsed.matrix ?? [], interactions: parsed.interactions ?? {}, thai: parsed.thai ?? null };
  } catch {
    return { rows: [], interactions: {}, thai: null };
  }
}

test('acceptance verdicts and measurement table', async () => {
  test.setTimeout(60_000);
  const persisted = loadPersisted();
  const rows = STATE.rows.length > 0 ? STATE.rows : persisted.rows;
  const interactions = Object.keys(STATE.interactions).length > 0 ? STATE.interactions : persisted.interactions;
  const thai = STATE.thai ?? persisted.thai;

  const rowAt = (width: number, height: number, mode: Mode, focus = false) =>
    rows.find((row) => row.width === width && row.height === height && row.mode === mode && row.focus === focus) ?? null;
  const design1440 = rowAt(1440, 900, 'design');
  const paperFrac1440 = design1440?.panes.find((pane) => pane.pane === 'design')?.paperFracCanvasArea ?? null;
  const canvasFrac1440 = design1440?.canvasFracWindowArea ?? null;
  // The editor is embedded in the shell now, so the canvas is measured against
  // the shell's content box (`.app-main`), not the whole window. At 1440x900 the
  // content box is 1240x844 and the canvas 832x774 — 61.5%.
  const canvasFracContent1440 = design1440?.shell?.canvasFracContentArea ?? null;
  const editorFillsContent1440 = design1440?.shell?.editorFillsContent === true;

  const allRowsComplete = rows.length === VIEWPORTS.length * MODES.length + 1;
  const paperInsideEveryPane = allRowsComplete && rows.every((row) => row.panes.length > 0 && row.panes.every((pane) => pane.insidePane === true));
  // One toolbar inside the editor, and the shell's top bar still visible above it.
  // Counting the shell chrome as a canvas toolbar was the fullscreen-era reading.
  const singleToolbar = allRowsComplete && rows.every((row) =>
    row.shell?.editorBarCount === 1 && row.shell?.topbar?.visible === true);
  const noPageScroll = allRowsComplete && rows.every((row) => !row.doc.horizontalScroll && !row.doc.verticalScroll);
  // The shell is intentionally visible: the editor fills the content box and the
  // page still does not scroll.
  const shellVisibleAndEmbedded = allRowsComplete && rows.every((row) =>
    row.html.ppStudioAttr === 'on'
    && row.shell?.nav?.visible === true
    && row.shell?.editorFillsContent === true
    && !row.doc.horizontalScroll && !row.doc.verticalScroll);
  const statusComplete = allRowsComplete && rows.every((row) => {
    const keys = row.status.items.map((item) => item.key);
    const wanted = ['size', 'dots', 'dpi', 'zoom', 'selection', 'policy'];
    return wanted.every((key) => keys.includes(key) && (row.status.items.find((item) => item.key === key)?.text ?? '').length > 0);
  });
  const selection = interactions['selection'] as { persisted?: boolean; inspectorAfterSwitch?: string } | undefined;
  const split = interactions['split'] as {
    dividerMoved?: boolean;
    afterRow?: Row;
    extremeRow?: Row;
  } | undefined;
  const splitBothPapersVisible = Boolean(split?.dividerMoved)
    && Boolean(split?.afterRow?.panes.every((pane) => pane.insidePane === true && pane.aspectDistorted === false));
  const splitExtremeClipped = Boolean(split?.extremeRow?.panes.some((pane) => pane.aspectDistorted === true || pane.insidePane === false));

  const checks = [
    {
      id: 'A1',
      label: '1440x900 Design paper covers >= 35% of the canvas area',
      pass: paperFrac1440 !== null && paperFrac1440 >= 0.35,
      detail: paperFrac1440 === null ? 'not measured' : `${(paperFrac1440 * 100).toFixed(2)}% of the canvas area (threshold 35%)`,
    },
    {
      id: 'A2',
      label: '1440x900 canvas is >= 60% of the shell content box, and the editor box is that content box',
      pass: canvasFracContent1440 !== null && canvasFracContent1440 >= 0.60 && editorFillsContent1440,
      detail: canvasFracContent1440 === null
        ? 'not measured'
        : `${(canvasFracContent1440 * 100).toFixed(2)}% of the shell content box (threshold 60%); `
          + `editor box ${editorFillsContent1440 ? 'equals' : 'does not equal'} the content box`
          + (canvasFrac1440 === null ? '' : ` (window share ${(canvasFrac1440 * 100).toFixed(2)}%)`),
    },
    {
      id: 'A3',
      label: 'Complete paper inside its pane (2px, no scrolling) in Design, Output and both Split panes — floating-panel occlusion is A10',
      pass: paperInsideEveryPane,
      detail: rows.map((row) => `${row.width}x${row.height}-${row.mode}:${row.panes.map((pane) => pane.insidePane === true ? 'in' : 'OUT').join('/') || 'none'}`).join(' '),
    },
    {
      id: 'A4',
      label: 'Exactly one toolbar inside the editor, with the shell top bar still visible',
      pass: singleToolbar,
      detail: rows.map((row) => `${row.width}x${row.height}-${row.mode}:${row.shell?.editorBarCount ?? '?'} editor bar(s), top bar ${row.shell?.topbar?.visible ? 'visible' : 'HIDDEN'}`).join(' '),
    },
    {
      id: 'A5',
      label: 'No page scroll (scrollWidth/scrollHeight vs viewport)',
      pass: noPageScroll,
      detail: rows.map((row) => `${row.width}x${row.height}-${row.mode}:${row.doc.scrollWidth}x${row.doc.scrollHeight}/${row.doc.clientWidth}x${row.doc.clientHeight}`).join(' '),
    },
    {
      id: 'A6',
      label: 'html[data-pp-studio="on"], .app-nav visible, editor box == .app-main box, page does not scroll',
      pass: shellVisibleAndEmbedded,
      detail: rows.map((row) => `${row.width}x${row.height}: attr=${row.html.ppStudioAttr ?? 'none'}, nav ${row.shell?.nav?.visible ? 'visible' : 'HIDDEN'}, editor ${row.shell?.editorFillsContent ? '= content box' : '!= content box'}, ${row.doc.horizontalScroll || row.doc.verticalScroll ? 'SCROLLS' : 'no scroll'}`).join(' '),
    },
    {
      id: 'A7',
      label: 'Switching mode keeps the selection (Design -> Split, inspector still names it)',
      pass: selection?.persisted === true,
      detail: String(selection?.inspectorAfterSwitch ?? 'not measured'),
    },
    {
      id: 'A8',
      label: 'The Split divider drags and both papers stay fully visible afterwards',
      pass: splitBothPapersVisible,
      detail: split?.afterRow
        ? split.afterRow?.panes.map((pane) => `${pane.pane}:${pane.paperBox?.w.toFixed(1)}x${pane.paperBox?.h.toFixed(1)} inside=${pane.insidePane} aspect=${pane.paperAspectRatio}`).join(' ')
        : 'not measured',
    },
    {
      id: 'A10',
      label: 'The paper is not covered by the floating rail/inspector at any width',
      pass: rows.every((row) => row.panes.every((pane) => (pane.occludedByRailFraction ?? 0) + (pane.occludedByInspectorFraction ?? 0) < 0.01)),
      detail: rows.flatMap((row) => row.panes.map((pane) => ({ row, pane }))).filter(({ pane }) => (pane.occludedByRailFraction ?? 0) + (pane.occludedByInspectorFraction ?? 0) >= 0.01).map(({ row, pane }) => `${row.width}x${row.height}-${row.mode}/${pane.pane}: ${(((pane.occludedByRailFraction ?? 0) + (pane.occludedByInspectorFraction ?? 0)) * 100).toFixed(0)}% covered`).join(', ') || 'none',
    },
    {
      id: 'A11',
      label: 'The status bar is not covered by the floating rail/inspector at any width',
      pass: rows.every((row) => row.status.occludedFraction < 0.01),
      detail: rows.filter((row) => row.status.occludedFraction >= 0.01).map((row) => `${row.width}x${row.height}-${row.mode}: ${(row.status.occludedFraction * 100).toFixed(0)}% covered by ${row.status.occluders.slice(0, 2).join(',')}`).join(', ') || 'none',
    },
    {
      id: 'A9',
      label: 'Status bar states size, dots, dpi, zoom, selection and policy',
      pass: statusComplete,
      detail: design1440?.status.items.map((item) => item.text).join(' · ') ?? 'not measured',
    },
  ];

  // ── Printed measurement table ─────────────────────────────────────────────
  const pad = (value: string | number, width: number) => String(value).padEnd(width);
  console.log('');
  console.log('PAPER STUDIO VISUAL MEASUREMENTS (production bundle apps/web/dist)');
  console.log('');
  console.log([
    pad('viewport', 10), pad('mode', 8), pad('canvas', 13), pad('canvas%area', 11),
    pad('design paper', 14), pad('output paper', 14), pad('paper%canvas', 13), pad('paper%(win w/h)', 15),
    pad('inside', 8), pad('bars', 5), pad('hscroll', 8), pad('status', 6),
  ].join(' '));
  console.log('-'.repeat(148));
  for (const row of rows) {
    const design = row.panes.find((pane) => pane.pane === 'design');
    const output = row.panes.find((pane) => pane.pane === 'output');
    const fmt = (box: Box | null | undefined) => (box ? `${box.w.toFixed(0)}x${box.h.toFixed(0)}` : '-');
    const inside = row.panes.map((pane) => `${pane.pane[0]}${pane.insidePane === true ? 'ok' : pane.insidePane === false ? 'OUT' : '?'}`).join(',');
    console.log([
      pad(`${row.width}x${row.height}${row.focus ? '*' : ''}`, 10),
      pad(row.mode, 8),
      pad(row.canvasBox ? `${row.canvasBox.w.toFixed(0)}x${row.canvasBox.h.toFixed(0)}` : '-', 13),
      pad(row.shell?.canvasFracContentArea == null ? '-' : `${(row.shell.canvasFracContentArea * 100).toFixed(1)}%`, 11),
      pad(design?.paperBox ? fmt(design.paperBox) : '-', 14),
      pad(output?.paperBox ? fmt(output.paperBox) : '-', 14),
      pad(design?.paperFracCanvasArea === null || design?.paperFracCanvasArea === undefined ? '-' : `${(design.paperFracCanvasArea * 100).toFixed(1)}%`, 13),
      pad(design?.paperFracWindowWidth === null || design?.paperFracWindowWidth === undefined ? '-' : `${(design.paperFracWindowWidth * 100).toFixed(0)}x${((design.paperFracWindowHeight ?? 0) * 100).toFixed(0)}%`, 15),
      pad(inside || '-', 8),
      pad(`${row.shell?.editorBarCount ?? '?'}${row.shell?.editorFillsContent ? '=' : '!'}`, 5),
      pad(row.doc.horizontalScroll ? 'YES' : 'no', 8),
      pad(row.status.visible ? 'ok' : 'MISSING', 6),
    ].join(' '));
  }
  console.log('');
  console.log('STATUS BAR TEXT');
  for (const row of rows) {
    console.log(`  ${row.width}x${row.height}-${row.mode}${row.focus ? '-focus' : ''}: ${row.status.items.map((item) => item.text).join(' | ')}`);
  }
  console.log('');
  console.log('ACCEPTANCE');
  for (const check of checks) {
    console.log(`  ${check.pass ? 'PASS' : 'FAIL'}  ${check.id}  ${check.label}`);
    console.log(`        ${check.detail}`);
  }
  console.log('');
  const afterSummary = split?.afterRow
    ? split.afterRow.panes.map((pane) => `${pane.pane}:${pane.paperBox?.w.toFixed(1)}x${pane.paperBox?.h.toFixed(1)}`).join(', ')
    : 'not measured';
  const narrowDesign = rowAt(1024, 768, 'design');
  const narrowDesignPane = narrowDesign?.panes.find((pane) => pane.pane === 'design');
  const focusRow = rows.find((row) => row.focus) ?? null;
  const panelClose = interactions['panelClose'] as { railClosed?: Row; inspectorClosed?: Row } | undefined;
  const railClosed = panelClose?.railClosed ?? null;
  console.log('OBSERVED DEFECT SIGNALS');
  console.log(`  1024x768 Design: stage ${narrowDesign?.designStageHeightPx ?? '?'}px tall, paper ${narrowDesignPane?.paperBox ? `${narrowDesignPane.paperBox.w.toFixed(0)}x${narrowDesignPane.paperBox.h.toFixed(0)}` : '?'} at zoom ${narrowDesign?.designCanvasZoom ?? '?'}, ${narrowDesign?.designUnusedCanvasHeightPx ?? '?'}px of the canvas left empty below the preview panel`);
  console.log(`  In-canvas duplicate paper form (canvas .pp-props): ${rows.filter((row) => row.canvasExtraPanel?.box).map((row) => `${row.width}x${row.height}-${row.mode}:${row.canvasExtraPanel?.box?.h.toFixed(0)}px`).join(', ') || 'none'}`);
  console.log(`  Focus mode: canvas ${focusRow?.canvasBox ? `${focusRow.canvasBox.w.toFixed(0)}px wide` : '?'} of a ${focusRow?.studioBox?.w ?? '?'}px window, ${focusRow?.unusedWidthPx ?? '?'}px unused on the right`);
  console.log(`  Status bar occluded by floating panels: ${rows.filter((row) => row.status.occludedFraction > 0.01).map((row) => `${row.width}x${row.height}-${row.mode}:${(row.status.occludedFraction * 100).toFixed(0)}%`).join(', ') || 'none'}`);
  console.log(`  Paper occluded by floating panels: ${rows.flatMap((row) => row.panes.map((pane) => ({ row, pane }))).filter(({ pane }) => (pane.occludedByRailFraction ?? 0) + (pane.occludedByInspectorFraction ?? 0) > 0.01).map(({ row, pane }) => `${row.width}x${row.height}-${row.mode}/${pane.pane}: ${(((pane.occludedByRailFraction ?? 0) + (pane.occludedByInspectorFraction ?? 0)) * 100).toFixed(0)}%`).join(', ') || 'none'}`);
  console.log(`  Status zoom cluster (.pp-studio__zoom) present and matching data-canvas-zoom in every state: ${rows.every((row) => row.statusZoom.matches)} (read-out/canvas: ${rows.map((row) => `${row.width}x${row.height}-${row.mode}${row.focus ? '-focus' : ''}:${row.statusZoom.readout}/${row.statusZoom.canvasPercent}`).join(', ')})`);
  console.log(`  Inspector overflow (scrollWidth > clientWidth) entries at 1440 Design: ${(design1440?.inspectorOverflows ?? []).map((item) => `${item.tag}.${item.cls} "${item.text.slice(0, 28)}" ${item.scrollWidth}>${item.clientWidth}`).join('; ') || 'none'}`);
  console.log(`  Rail closed at 1440: canvas ${railClosed?.canvasBox ? `${railClosed.canvasBox.w.toFixed(0)}x${railClosed.canvasBox.h.toFixed(0)}` : '?'}, unused width ${railClosed?.unusedWidthPx ?? '?'}px`);
  console.log(`  Split extreme drag distorts/clips a paper = ${splitExtremeClipped}; split panes after moderate drag = ${afterSummary}`);
  console.log(`Observations: split extreme drag distorts/clips a paper = ${splitExtremeClipped}; ` +
    `status bar occluded at narrow widths = ${rows.filter((row) => row.status.occludedFraction > 0.01).map((row) => `${row.width}x${row.height}-${row.mode}:${(row.status.occludedFraction * 100).toFixed(0)}%`).join(',') || 'none'}`);
  console.log(`In-canvas duplicate properties panel heights: ${rows.filter((row) => row.canvasExtraPanel?.box).map((row) => `${row.width}x${row.height}-${row.mode}:${row.canvasExtraPanel?.box?.h.toFixed(0)}px`).join(', ') || 'none'}`);
  console.log('');

  const acceptancePayload = {
    checks,
    paperInsideEveryPane,
    singleToolbar,
    noPageScroll,
    shellVisibleAndEmbedded,
    statusComplete,
    selectionPersisted: selection?.persisted === true,
    splitBothPapersVisible,
    splitExtremeClipped,
    paperUnoccluded: rows.every((row) => row.panes.every((pane) => (pane.occludedByRailFraction ?? 0) + (pane.occludedByInspectorFraction ?? 0) < 0.01)),
    statusUnoccluded: rows.every((row) => row.status.occludedFraction < 0.01),
    inspectorNamesField: selection && (selection as unknown as { inspectorName?: unknown }).inspectorName,
    thaiRowCaptured: thai !== null,
  };
  STATE.acceptance = acceptancePayload;
  STATE.rows = rows;
  STATE.interactions = interactions;
  STATE.thai = thai;
  persist();

  for (const check of checks) {
    expect.soft(check.pass, `${check.id} ${check.label} — ${check.detail}`).toBe(true);
  }
});
