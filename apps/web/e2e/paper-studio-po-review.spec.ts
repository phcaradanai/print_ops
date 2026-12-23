/**
 * Paper Studio redesign — Product-Owner screenshot set, "before" vs "after".
 *
 * Two builds, one harness, one profile set, two viewports:
 *
 *   after  — `apps/web/dist` (served on 4177): the full-bleed canvas-first studio
 *            with a single toolbar, contextual inspector, split view, focus mode
 *            and the printer-calibration modal.
 *   before — a git worktree of commit `3234ec0` built with `npm run build -w
 *            apps/web` (served on 4178): the pre-redesign editor — page header,
 *            studio toolbar, per-pane canvas rows, small canvas column.
 *
 * Every capture is a full-page screenshot with animations disabled, and every state
 * also records a measurement row (window, page box, canvas box and its share of the
 * window, paper box and its share of the canvas, whether the whole sheet is visible,
 * how many horizontal bars sit above the canvas, and the toolbar/status text) into
 * `artifacts/browser/po-review/measurements.json`.
 *
 * The suite is self-contained on purpose: `support.ts` reads
 * `apps/web/dist/index.html` from the process cwd, which is the wrong document for
 * the worktree build, so the harness below resolves the served bundle per build and
 * answers navigations with that bundle's own index.html.
 */
import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT_DIR = join('artifacts', 'browser', 'po-review');
mkdirSync(OUT_DIR, { recursive: true });

type Build = 'after' | 'before';
type Locale = 'en' | 'th';
type Mode = 'design' | 'output' | 'split';

/** The bundle each Playwright project serves (same env vars as the config). */
const BUNDLE_DIR: Record<Build, string> = {
  after: process.env.PO_AFTER_DIST ?? join('apps', 'web', 'dist'),
  before: process.env.PO_BEFORE_DIST ?? join('artifacts', 'browser', 'worktree-before', 'apps', 'web', 'dist'),
};

/** Root element, canvas column and page surface, per build. */
const STUDIO_SEL: Record<Build, string> = { after: '.pp-studio', before: '.studio-shell' };
const CANVAS_SEL: Record<Build, string> = { after: '.pp-studio__canvas', before: '.studio-shell__canvas' };
/** The box the Product Owner asked for: the studio after, the page before. */
const PAGE_SEL: Record<Build, string> = { after: '.pp-studio', before: '.paper-profiles-page' };
/** `data-mode` value the view tab carries, per build. */
const MODE_ATTR: Record<Build, Record<Mode, string>> = {
  after: { design: 'design', output: 'output', split: 'split' },
  before: { design: 'design', output: 'preview', split: 'split' },
};

const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1920', width: 1920, height: 1080 },
] as const;

// ── Profile fixtures ───────────────────────────────────────────────────────
// One realistic, populated clinical specimen label: 100 x 75 mm, 203 dpi,
// landscape, 2 mm margins, eight fields covering every field type the editor
// renders (header text, Code128 barcode, QR, Thai name, date, number, shape and
// an image logo), output policy Actual size and rotation 0. A second profile is
// byte-identical except for rotation 90, so the transform can be compared.

interface MockField {
  id: string;
  key: string;
  label: string;
  defaultValue: string;
  type: 'text' | 'barcode' | 'qrcode' | 'date' | 'number' | 'shape' | 'image';
  barcodeSymbology?: string;
  barcodeHeightMm?: number;
  barcodeWidthMm?: number;
  qrSizeMm?: number;
  boxWidthMm?: number;
  boxHeightMm?: number;
  borderMm?: number;
  bgColor?: string;
  imageDataUri?: string;
  decimals?: number;
  dateFormat?: string;
  xMm: number;
  yMm: number;
  fontSize: number;
  bold: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
}

interface MockProfile {
  id: string;
  code: string;
  name: string;
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  dpi: number;
  orientation: 'landscape' | 'portrait';
  unit: 'mm' | 'inch';
  rotation: number;
  outputPolicy: string;
  createdAt: string;
  updatedAt: string;
  fields: MockField[];
}

/** A 120 x 40 PNG: framed lab mark, green cross, three text bars. */
const LOGO_DATA_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAAoCAYAAAA16j4lAAAAk0lEQVR42u3cQQ2AMBBFwTpAARo4cEYCGhCAk5ouCoALJZvtvOQbYA5N04QyL2ezvCs+AmDLAqwcAQYswAIswIoEPNXjdgKs0YHXbbcPBhgwYMDOYGewAAuwugE/gb5NgDUasCvOz9ckwIABA5YzWO7BAizAgAED9h7sPRgwYMABgZX8DBZgARZg9QE2/+gwwBZpF/07UQJPM+OTAAAAAElFTkSuQmCC';

const FIELD_SET: MockField[] = [
  { id: 'f-header', key: 'header', label: 'Header text', defaultValue: 'LABORATORY / HAEMATOLOGY', type: 'text', xMm: 2, yMm: 2, fontSize: 11, bold: true, color: '#000000', align: 'left' },
  { id: 'f-barcode', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: 'SPEC-2026-004173', type: 'barcode', barcodeSymbology: 'code128', barcodeHeightMm: 11, barcodeWidthMm: 46, xMm: 2, yMm: 8, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'f-name', key: 'patient_name', label: 'Patient name (Thai)', defaultValue: '\u0e2a\u0e21\u0e0a\u0e32\u0e22 \u0e43\u0e08\u0e14\u0e35', type: 'text', xMm: 2, yMm: 23, fontSize: 11, bold: false, color: '#000000', align: 'left' },
  { id: 'f-date', key: 'collected_on', label: 'Collected date', defaultValue: '2026-12-23', type: 'date', dateFormat: 'DD/MM/BBBB', xMm: 2, yMm: 32, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'f-volume', key: 'sample_volume', label: 'Volume (mL)', defaultValue: '4.5', type: 'number', decimals: 1, xMm: 2, yMm: 40, fontSize: 10, bold: true, color: '#000000', align: 'left' },
  { id: 'f-marker', key: 'cut_marker', label: 'Cut marker', defaultValue: '', type: 'shape', boxWidthMm: 8, boxHeightMm: 8, borderMm: 0.4, bgColor: '#ffffff', xMm: 74, yMm: 60, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'f-qr', key: 'sample_qr', label: 'Sample QR', defaultValue: 'https://example.invalid/specimen/004173', type: 'qrcode', qrSizeMm: 16, xMm: 78, yMm: 32, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'f-logo', key: 'lab_logo', label: 'Lab logo', defaultValue: '', type: 'image', boxWidthMm: 24, boxHeightMm: 8, imageDataUri: LOGO_DATA_URI, xMm: 72, yMm: 2, fontSize: 9, bold: false, color: '#000000', align: 'left' },
];

const PROFILE: MockProfile = {
  id: 'pp-po-review-0001',
  code: 'label_100x75_po_review',
  name: 'Clinical specimen label 100 x 75',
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
  outputPolicy: 'actual',
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
  fields: FIELD_SET,
};

const ROTATED_PROFILE: MockProfile = {
  ...PROFILE,
  id: 'pp-po-review-0002',
  code: 'label_100x75_po_review_rotated',
  name: 'Clinical specimen label 100 x 75 (rotation 90)',
  rotation: 90,
  createdAt: '2026-07-02T00:00:00.000Z',
  updatedAt: '2026-07-02T00:00:00.000Z',
  // The same eight fields, moved to where a quarter turn about the media centre
  // keeps every box on the paper (the editor's own save validation checks this).
  fields: FIELD_SET.map((field, index) => ({ ...field, xMm: 32 + (index % 3) * 3, yMm: 12 + index * 7 })),
};

// ── Harness ────────────────────────────────────────────────────────────────
const indexHtmlCache = new Map<Build, string>();

function indexHtmlFor(build: Build): string {
  const cached = indexHtmlCache.get(build);
  if (cached !== undefined) return cached;
  const html = readFileSync(join(BUNDLE_DIR[build], 'index.html'), 'utf8');
  indexHtmlCache.set(build, html);
  return html;
}

/**
 * Installs the synthetic session, the pinned locale, document serving and the
 * mocked API. Document navigations are answered with the *served* build's
 * index.html before any API matching runs, so `/paper-profiles` renders the app
 * instead of a 404.
 */
async function installHarness(page: Page, build: Build, locale: Locale): Promise<void> {
  const html = indexHtmlFor(build);
  await page.addInitScript(
    ([token, chosen]) => {
      localStorage.setItem('token', token);
      localStorage.setItem('printops-locale', chosen);
    },
    ['synthetic-browser-token', locale] as const,
  );

  await page.route('**/*', async (route) => {
    const request = route.request();
    if (request.resourceType() === 'document') {
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    const url = new URL(request.url());
    if (url.pathname.startsWith('/assets/') || url.pathname === '/favicon.ico') return route.continue();
    const method = request.method();
    if (url.pathname === '/api/health') return route.fulfill({ json: { status: 'ok' } });
    if (url.pathname === '/api/auth/bootstrap') return route.fulfill({ json: { state: 'READY' } });
    if (url.pathname === '/api/me') {
      return route.fulfill({
        json: { id: 'synthetic-admin', email: 'test@example.invalid', name: 'Synthetic Admin', role: 'ADMIN' },
      });
    }
    const path = url.pathname.replace(/^\/api/, '');
    const profiles = [PROFILE, ROTATED_PROFILE, POPULATED_PROFILE, POPULATED_2COL_PROFILE];
    if (path === '/v1/paper-profiles' && method === 'GET') return route.fulfill({ json: profiles });
    if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'GET') {
      const id = path.split('/').pop();
      return route.fulfill({ json: profiles.find((profile) => profile.id === id) ?? PROFILE });
    }
    // Opening a profile asks for its imported artwork; "none" is a plain 404.
    if (/artwork$/.test(path)) return route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } });
    if (/\/versions$/.test(path)) return route.fulfill({ json: [] });
    // The calibration modal: printer list, stored offsets and the diagnostics of
    // the page those offsets produce.
    if (path === '/printers') {
      return route.fulfill({ json: [{ id: 'printer-1', code: 'LAB_LABEL_01', name: 'Zebra ZD421 (lab bench)' }] });
    }
    if (path === '/v1/printer-calibrations' && method === 'GET') {
      return route.fulfill({
        json: [{
          id: 'cal-1', printerId: 'printer-1', paperProfileId: PROFILE.id, dpi: 203,
          xOffsetDots: 12, yOffsetDots: -4,
          createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
        }],
      });
    }
    if (path === '/v1/printer-calibrations/diagnostics') {
      return route.fulfill({
        json: {
          printerId: 'printer-1', printerCode: 'LAB_LABEL_01',
          paperProfileId: PROFILE.id, paperProfileCode: PROFILE.code, dpi: 203,
          media: { widthMm: 100, heightMm: 75, widthDots: 799, heightDots: 599 },
          effectiveDpi: { x: 203, y: 203 }, rotation: 0,
          flipHorizontal: false, flipVertical: false, fitScale: 1,
          calibration: { xOffsetDots: 12, yOffsetDots: -4 },
          matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], issues: [],
        },
      });
    }
    // Physical acceptance has no session yet; an empty list is its empty state.
    if (/acceptance/.test(path) && method === 'GET') return route.fulfill({ json: [] });
    return route.fulfill({ status: 501, json: { error: 'unmocked ' + method + ' ' + url.pathname } });
  });
}

/** Opens the paper-profile library and enters the studio on one profile. */
async function openStudio(
  page: Page,
  build: Build,
  options: { locale?: Locale; profileIndex?: number; width: number; height: number },
): Promise<void> {
  const locale = options.locale ?? 'en';
  await page.setViewportSize({ width: options.width, height: options.height });
  await installHarness(page, build, locale);
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  const editLabel = locale === 'th' ? /^\u0e41\u0e01\u0e49\u0e44\u0e02/ : /^Edit:/;
  await page.getByRole('button', { name: editLabel }).nth(options.profileIndex ?? 0).click();
  await expect(page.locator(STUDIO_SEL[build])).toBeVisible();
  await expect(page.locator('[role="tab"][data-mode="' + MODE_ATTR[build].design + '"]')).toBeVisible();
}

async function setMode(page: Page, build: Build, mode: Mode): Promise<void> {
  const tab = page.locator('[role="tab"][data-mode="' + MODE_ATTR[build][mode] + '"]');
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator(STUDIO_SEL[build])).toHaveAttribute('data-mode', MODE_ATTR[build][mode]);
}

/** Selects one field through the layer rail, so the inspector switches context. */
async function selectLayer(page: Page, build: Build, label: string): Promise<void> {
  const row = build === 'after'
    ? page.locator('.pp-studio__layer').filter({ hasText: label }).first()
    : page.locator('.studio-layers__select').filter({ hasText: label }).first();
  await row.click();
  if (build === 'after') {
    await expect(page.locator('.pp-studio__inspector .pp-props')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.pp-studio__status')).toContainText('1 selected');
  } else {
    // The old inspector swaps its placeholder for the resolved geometry read-out.
    await expect(page.locator('.studio-shell__inspector')).toContainText('Effective scale');
  }
}

/** Focus mode (after only): both side panels leave the screen. */
async function enterFocus(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Hide panels \(focus canvas\)/ }).click();
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-focus', 'true');
  await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
  await expect(page.locator('.pp-studio__inspector')).toHaveCount(0);
}

/** Opens the printer-calibration modal from the toolbar menu. */
async function openCalibration(page: Page): Promise<void> {
  const sheet = page.locator('.pp-studio__menu-sheet[role="menu"]');
  if (!(await sheet.isVisible())) {
    await page.locator('.pp-studio__menu summary').click();
    await expect(sheet).toBeVisible();
  }
  await page.getByRole('menuitem', { name: 'Printer calibration' }).click();
  const dialog = page.locator('.pp-studio-dialog[role="dialog"]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Output size (dots)')).toBeVisible();
  await expect(dialog.getByText('799 \u00d7 599 dots')).toBeVisible();
}

/** Opens the toolbar's overflow menu ("More actions"). */
async function openMoreActions(page: Page): Promise<void> {
  await page.locator('.pp-studio__menu summary').click();
  await expect(page.locator('.pp-studio__menu-sheet[role="menu"]')).toBeVisible();
}

/** Clears the canvas selection by clicking the stage outside the sheet. */
async function clearSelection(page: Page): Promise<void> {
  const stage = await page.locator('.pp-studio__pane--design .pp-canvas-viewport').boundingBox();
  if (!stage) throw new Error('the design canvas has no box');
  await page.mouse.click(stage.x + 4, stage.y + 4);
  await expect(page.locator('.pp-studio__status')).toContainText('Nothing selected');
}

// ── Measurement ─────────────────────────────────────────────────────────────
interface Box { x: number; y: number; width: number; height: number; top: number; bottom: number }

interface MeasurementRow {
  build: Build;
  viewport: string;
  state: string;
  comparable: string;
  locale: Locale;
  at: string;
  window: { width: number; height: number; dpr: number };
  document: { width: number; height: number; horizontalOverflow: number };
  pageSurfaceBox: Box | null;
  studioBox: Box | null;
  canvasBox: Box | null;
  canvasShareOfWindow: { widthPct: number; heightPct: number; areaPct: number } | null;
  canvasShareOfPageSurface: { widthPct: number; heightPct: number; areaPct: number } | null;
  paper: {
    kind: 'design' | 'output';
    box: Box;
    shareOfCanvas: { widthPct: number; heightPct: number; areaPct: number };
    wholePaperVisible: boolean;
    clippedBy: string[];
  } | null;
  designPaper: { box: Box; shareOfCanvas: { widthPct: number; heightPct: number; areaPct: number }; wholePaperVisible: boolean } | null;
  outputPaper: { box: Box; shareOfCanvas: { widthPct: number; heightPct: number; areaPct: number }; wholePaperVisible: boolean } | null;
  horizontalBarsAboveCanvas: { count: number; bands: { top: number; height: number; width: number; label: string }[]; audit: string[] };
  canvasRowsAbovePaper: number;
  texts: { toolbar: string; statusBar: string; pageHeader: string; appBar: string; tabs: string[] };
}

async function measure(
  page: Page,
  build: Build,
  meta: { viewport: string; state: string; comparable: string; locale: Locale },
): Promise<MeasurementRow> {
  const raw = await page.evaluate(
    (selectors) => {
      const round = (value) => Math.round(value * 10) / 10;
      const box = (element) => {
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return {
          x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height),
          top: round(rect.top), bottom: round(rect.bottom),
        };
      };
      const area = (rect) => Math.max(0, rect.width) * Math.max(0, rect.height);
      const share = (inner, outer) => ({
        widthPct: outer && outer.width > 0 ? round((inner.width / outer.width) * 100) : 0,
        heightPct: outer && outer.height > 0 ? round((inner.height / outer.height) * 100) : 0,
        areaPct: outer && area(outer) > 0 ? round((area(inner) / area(outer)) * 100) : 0,
      });
      const text = (selector) => {
        const element = document.querySelector(selector);
        return element ? (element.innerText || '').replace(/\s+/g, ' ').trim() : '';
      };
      const visible = (element) => {
        if (!element) return false;
        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const studioEl = document.querySelector(selectors.studio);
      const canvasEl = document.querySelector(selectors.canvas);
      const pageEl = document.querySelector(selectors.page);
      const canvasBox = box(canvasEl);
      const pageSurfaceBox = box(pageEl);
      const studioBox = box(studioEl);

      // The paper sheet carries no class (it is styled inline by PaperCanvas), so it
      // is found through the printable-area overlay, which is the only element with a
      // dashed outline: the sheet is that overlay's parent. Falls back to the closest
      // common ancestor of the rendered fields.
      const findDesignPaper = () => {
        if (!canvasEl) return null;
        const contents = Array.from(canvasEl.querySelectorAll('.pp-canvas-viewport__content'))
          .filter((element) => element.getBoundingClientRect().width > 0);
        const content = contents[0];
        if (!content) return null;
        const dashed = Array.from(content.querySelectorAll('*'))
          .find((element) => getComputedStyle(element).outlineStyle === 'dashed');
        if (dashed && dashed.parentElement) return dashed.parentElement;
        const fields = Array.from(content.querySelectorAll('[data-field-id]'));
        if (fields.length === 0) return null;
        let common = fields[0];
        while (common && !fields.every((field) => common.contains(field))) common = common.parentElement;
        return common && common.parentElement ? common.parentElement : null;
      };

      const inside = (inner, outer) => inner && outer
        && inner.x >= outer.x - 1 && inner.y >= outer.y - 1
        && inner.x + inner.width <= outer.x + outer.width + 1
        && inner.y + inner.height <= outer.y + outer.height + 1;

      const describePaper = (element, kind) => {
        const rect = box(element);
        if (!rect) return null;
        const clippedBy = [];
        if (canvasBox && !inside(rect, canvasBox)) clippedBy.push('canvas');
        if (rect.x < -1 || rect.y < -1 || rect.x + rect.width > window.innerWidth + 1 || rect.y + rect.height > window.innerHeight + 1) {
          clippedBy.push('viewport');
        }
        return { kind, box: rect, shareOfCanvas: share(rect, canvasBox), wholePaperVisible: clippedBy.length === 0, clippedBy };
      };

      const designPaperEl = findDesignPaper();
      const designPaper = visible(designPaperEl) ? describePaper(designPaperEl, 'design') : null;
      const outputPaperEl = canvasEl ? canvasEl.querySelector('.print-preview__paper') : null;
      const outputPaper = visible(outputPaperEl) ? describePaper(outputPaperEl, 'output') : null;

      // Horizontal chrome bands above the canvas: outer block-level elements that
      // are fully above the canvas top, span more than half the window and have a
      // bar-like height. Overlapping candidates are one band (a bar and its inner
      // wrapper are the same visual row).
      const bands = [];
      const candidates = [];
      if (canvasBox) {
        for (const element of document.querySelectorAll('header, nav, aside, div, section, article, footer')) {
          if (!visible(element)) continue;
          const rect = element.getBoundingClientRect();
          if (rect.bottom > canvasBox.top + 1) continue;
          if (rect.width < window.innerWidth * 0.5) continue;
          if (rect.height < 12 || rect.height > 240) continue;
          const label = element.tagName.toLowerCase()
            + (typeof element.className === 'string' && element.className.trim()
              ? '.' + element.className.trim().split(/\s+/).join('.')
              : '')
            + (element.getAttribute('role') ? '[role="' + element.getAttribute('role') + '"]' : '');
          candidates.push({ top: round(rect.top), bottom: round(rect.bottom), height: round(rect.height), width: round(rect.width), area: rect.width * rect.height, label });
        }
        const groups = [];
        for (const candidate of candidates.slice().sort((a, b) => a.top - b.top)) {
          const group = groups.find((entry) => candidate.top < entry.bottom - 1 && candidate.bottom > entry.top + 1);
          if (group) {
            group.top = Math.min(group.top, candidate.top);
            group.bottom = Math.max(group.bottom, candidate.bottom);
            if (candidate.area > group.area) Object.assign(group, { area: candidate.area, width: candidate.width, label: candidate.label });
          } else {
            groups.push({ ...candidate, members: [] });
          }
        }
        for (const group of groups) {
          bands.push({ top: group.top, height: Math.round(group.bottom - group.top), width: group.width, label: group.label });
        }
        bands.sort((a, b) => a.top - b.top);
      }

      // Rows that sit between the canvas top and the paper inside the canvas itself.
      let canvasRowsAbovePaper = 0;
      const paperForRows = designPaper || outputPaper;
      if (canvasEl && paperForRows) {
        for (const element of canvasEl.querySelectorAll('.pp-preview-header, .pp-canvas-toolbar, .print-preview__diagnostics')) {
          if (!visible(element)) continue;
          const rect = element.getBoundingClientRect();
          if (rect.bottom <= paperForRows.box.top + 1) canvasRowsAbovePaper += 1;
        }
      }

      const primaryPaper = designPaper || outputPaper;
      return {
        window: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
        document: {
          width: document.documentElement.scrollWidth,
          height: document.documentElement.scrollHeight,
          horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
        },
        pageSurfaceBox,
        studioBox,
        canvasBox,
        canvasShareOfWindow: share(canvasBox, {
          width: window.innerWidth, height: window.innerHeight,
        }),
        canvasShareOfPageSurface: share(canvasBox, pageSurfaceBox),
        paper: primaryPaper,
        designPaper,
        outputPaper,
        horizontalBarsAboveCanvas: {
          count: bands.length,
          bands,
          audit: candidates.map((candidate) => candidate.top + '..' + candidate.bottom + ' h=' + candidate.height + ' w=' + candidate.width + ' ' + candidate.label),
        },
        canvasRowsAbovePaper,
        texts: {
          toolbar: text(selectors.toolbar),
          statusBar: text(selectors.status),
          pageHeader: text('.ui-page-scaffold__header'),
          appBar: text('.app-topbar'),
          tabs: Array.from(document.querySelectorAll('[role="tab"]')).map((element) => (element.textContent || '').trim()),
        },
      };
    },
    {
      studio: STUDIO_SEL[build],
      canvas: CANVAS_SEL[build],
      page: PAGE_SEL[build],
      toolbar: build === 'after' ? '.pp-studio__bar' : '.studio-shell__bar',
      status: build === 'after' ? '.pp-studio__status' : '.studio-status-bar',
    },
  );
  return {
    build,
    viewport: meta.viewport,
    state: meta.state,
    comparable: meta.comparable,
    locale: meta.locale,
    at: new Date().toISOString(),
    ...raw,
  } as MeasurementRow;
}

function writeMeasurement(row: MeasurementRow): void {
  const file = join(OUT_DIR, 'measurements.' + row.build + '.json');
  const book = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8')) as { build: Build; states: MeasurementRow[] }
    : { build: row.build, states: [] as MeasurementRow[] };
  book.states = book.states.filter((entry) => !(entry.viewport === row.viewport && entry.state === row.state));
  book.states.push(row);
  book.states.sort((a, b) => (a.viewport + a.state).localeCompare(b.viewport + b.state));
  writeFileSync(file, JSON.stringify(book, null, 2) + '\n', 'utf8');
}

/** Full-page screenshot with animations disabled, plus its measurement row. */
async function capture(page: Page, build: Build, name: string, meta: {
  viewport: string; state: string; comparable: string; locale: Locale;
}): Promise<MeasurementRow> {
  const row = await measure(page, build, meta);
  await page.screenshot({ path: join(OUT_DIR, name), fullPage: true, animations: 'disabled' });
  writeMeasurement({ ...row, state: name.replace(/\.png$/, '') } as MeasurementRow);
  return row;
}

/** File name convention: <build>-<viewport>-<state>.png. */
function shotName(build: Build, viewport: string, state: string): string {
  return build + '-' + viewport + '-' + state + '.png';
}

const digest = (build: Build): string => {
  const file = join(BUNDLE_DIR[build], 'index.html');
  return existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing';
};

// ── 1. After — Design, selection states and focus mode ──────────────────────
for (const viewport of VIEWPORTS) {
  test('after ' + viewport.name + ': design with nothing, text and barcode selected, then focus mode', async ({ page }) => {
    test.setTimeout(240_000);
    test.skip(test.info().project.name !== 'after', 'captured from the redesigned build');
    await openStudio(page, 'after', viewport);
    await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', 'design');
    await expect(page.locator('.pp-studio__status')).toContainText('Nothing selected');
    await capture(page, 'after', shotName('after', viewport.name, 'design-none'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'design-none', comparable: 'design-none', locale: 'en',
    });

    await selectLayer(page, 'after', 'Header text');
    await expect(page.locator('.pp-studio__status')).toContainText('1 selected');
    await expect(page.locator('.pp-studio__inspector')).toContainText('Element');
    await capture(page, 'after', shotName('after', viewport.name, 'design-text'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'design-text', comparable: 'design-selected', locale: 'en',
    });

    await selectLayer(page, 'after', 'Specimen barcode');
    await expect(page.locator('.pp-studio__status')).toContainText('1 selected');
    await capture(page, 'after', shotName('after', viewport.name, 'design-barcode'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'design-barcode', comparable: 'design-barcode', locale: 'en',
    });

    // Focus mode is captured with an empty selection: the point of the mode is the
    // canvas, not the context.
    await clearSelection(page);
    await enterFocus(page);
    await capture(page, 'after', shotName('after', viewport.name, 'focus'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'focus', comparable: 'focus', locale: 'en',
    });
  });

  // ── 2. After — Live Output and Split View ─────────────────────────────────
  test('after ' + viewport.name + ': live output and split view', async ({ page }) => {
    test.setTimeout(240_000);
    test.skip(test.info().project.name !== 'after', 'captured from the redesigned build');
    await openStudio(page, 'after', viewport);
    await setMode(page, 'after', 'output');
    await expect(page.locator('.pp-studio__pane--output iframe[data-printops-preview-html]')).toBeVisible();
    await capture(page, 'after', shotName('after', viewport.name, 'output'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'output', comparable: 'output', locale: 'en',
    });

    await setMode(page, 'after', 'split');
    await expect(page.locator('.pp-studio__divider')).toBeVisible();
    await expect(page.locator('.pp-studio__pane--design .pp-preview-panel')).toBeAttached();
    await expect(page.locator('.pp-studio__pane--output .print-preview')).toBeAttached();
    await capture(page, 'after', shotName('after', viewport.name, 'split'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'split', comparable: 'split', locale: 'en',
    });
  });

  // ── 3. After — printer calibration modal ──────────────────────────────────
  test('after ' + viewport.name + ': printer calibration modal', async ({ page }) => {
    test.setTimeout(240_000);
    test.skip(test.info().project.name !== 'after', 'captured from the redesigned build');
    await openStudio(page, 'after', viewport);
    // The overflow menu is documented evidence too: it is the only place the profile
    // JSON export lives, and its last item renders as a raw dictionary key.
    await openMoreActions(page);
    await capture(page, 'after', shotName('after', viewport.name, 'menu'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'menu', comparable: 'menu', locale: 'en',
    });
    await openCalibration(page);
    await capture(page, 'after', shotName('after', viewport.name, 'calibration'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'calibration', comparable: 'calibration', locale: 'en',
    });
  });

  // ── 4. After — Thai locale, Design and Split View ─────────────────────────
  test('after ' + viewport.name + ': Thai locale design and split view', async ({ page }) => {
    test.setTimeout(240_000);
    test.skip(test.info().project.name !== 'after', 'captured from the redesigned build');
    await openStudio(page, 'after', { ...viewport, locale: 'th' });
    await expect(page.locator('.pp-studio__status')).toContainText('\u0e22\u0e31\u0e07\u0e44\u0e21\u0e48\u0e44\u0e14\u0e49\u0e40\u0e25\u0e37\u0e2d\u0e01');
    await capture(page, 'after', shotName('after', viewport.name, 'th-design'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'th-design', comparable: 'th-design', locale: 'th',
    });
    await setMode(page, 'after', 'split');
    await expect(page.locator('.pp-studio__divider')).toBeVisible();
    await capture(page, 'after', shotName('after', viewport.name, 'th-split'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'th-split', comparable: 'th-split', locale: 'th',
    });
  });

  // ── 5. After — the rotation-90 profile, split so the transform is visible ─
  test('after ' + viewport.name + ': rotation 90 profile in split view', async ({ page }) => {
    test.setTimeout(240_000);
    test.skip(test.info().project.name !== 'after', 'captured from the redesigned build');
    await openStudio(page, 'after', { ...viewport, profileIndex: 1 });
    await expect(page.locator('.pp-studio__doc-name')).toContainText('rotation 90');
    await setMode(page, 'after', 'split');
    await expect(page.locator('.pp-studio__pane--output iframe[data-printops-preview-html]')).toBeAttached();
    await capture(page, 'after', shotName('after', viewport.name, 'rotation90-split'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'rotation90-split', comparable: 'rotation90-split', locale: 'en',
    });
  });
}

// ── 6. Before — the same screens on the pre-redesign editor ────────────────
for (const viewport of VIEWPORTS) {
  test('before ' + viewport.name + ': design with nothing, a field and the barcode selected', async ({ page }) => {
    test.setTimeout(240_000);
    test.skip(test.info().project.name !== 'before', 'captured from the pre-redesign build');
    await openStudio(page, 'before', viewport);
    await expect(page.locator('.studio-shell')).toHaveAttribute('data-mode', 'design');
    await expect(page.locator('.studio-status-bar')).toContainText('Nothing selected');
    await capture(page, 'before', shotName('before', viewport.name, 'design-none'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'design-none', comparable: 'design-none', locale: 'en',
    });

    await selectLayer(page, 'before', 'Header text');
    await expect(page.locator('.studio-status-bar')).toContainText('1 selected');
    await capture(page, 'before', shotName('before', viewport.name, 'design-selected'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'design-selected', comparable: 'design-selected', locale: 'en',
    });

    await selectLayer(page, 'before', 'Specimen barcode');
    await capture(page, 'before', shotName('before', viewport.name, 'design-barcode'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'design-barcode', comparable: 'design-barcode', locale: 'en',
    });
  });

  test('before ' + viewport.name + ': live output, nothing and a field selected, then split view', async ({ page }) => {
    test.setTimeout(240_000);
    test.skip(test.info().project.name !== 'before', 'captured from the pre-redesign build');
    await openStudio(page, 'before', viewport);
    await setMode(page, 'before', 'output');
    await expect(page.locator('.print-preview')).toBeVisible();
    await capture(page, 'before', shotName('before', viewport.name, 'output'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'output', comparable: 'output', locale: 'en',
    });
    await setMode(page, 'before', 'design');
    await selectLayer(page, 'before', 'Header text');
    await setMode(page, 'before', 'output');
    await capture(page, 'before', shotName('before', viewport.name, 'output-selected'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'output-selected', comparable: 'output-selected', locale: 'en',
    });

    await setMode(page, 'before', 'split');
    await expect(page.locator('.studio-view-split')).toBeVisible();
    await capture(page, 'before', shotName('before', viewport.name, 'split'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'split', comparable: 'split', locale: 'en',
    });
  });

  test('before ' + viewport.name + ': rotation 90 profile in split view', async ({ page }) => {
    test.setTimeout(240_000);
    test.skip(test.info().project.name !== 'before', 'captured from the pre-redesign build');
    await openStudio(page, 'before', { ...viewport, profileIndex: 1 });
    await expect(page.locator('.pp-studio-title')).toContainText('rotation 90');
    await setMode(page, 'before', 'split');
    await expect(page.locator('.studio-view-split')).toBeVisible();
    await capture(page, 'before', shotName('before', viewport.name, 'rotation90-split'), {
      viewport: viewport.name + 'x' + viewport.height, state: 'rotation90-split', comparable: 'rotation90-split', locale: 'en',
    });
  });
}

// ── Merge: measurements.json ────────────────────────────────────────────────
test.afterAll(() => {
  const partials = (['after', 'before'] as const)
    .map((build) => join(OUT_DIR, 'measurements.' + build + '.json'))
    .filter((file) => existsSync(file));
  if (partials.length === 0) return;
  const states = partials.flatMap((file) => {
    const book = JSON.parse(readFileSync(file, 'utf8')) as { build: Build; states: MeasurementRow[] };
    return book.states;
  });
  const comparableKeys = Array.from(new Set(states.filter((row) => row.comparable).map((row) => row.comparable)));
  const comparison = [];
  for (const viewport of VIEWPORTS.map((entry) => entry.name + 'x' + entry.height)) {
    for (const key of comparableKeys) {
      const after = states.find((row) => row.build === 'after' && row.viewport === viewport && row.comparable === key);
      const before = states.find((row) => row.build === 'before' && row.viewport === viewport && row.comparable === key);
      if (!after && !before) continue;
      comparison.push({
        viewport,
        state: key,
        after: after ? {
          shot: after.state + '.png',
          canvasShareOfWindowAreaPct: after.canvasShareOfWindow?.areaPct ?? null,
          paperShareOfCanvasAreaPct: after.paper?.shareOfCanvas.areaPct ?? null,
          wholePaperVisible: after.paper?.wholePaperVisible ?? null,
          horizontalBarsAboveCanvas: after.horizontalBarsAboveCanvas.count,
        } : null,
        before: before ? {
          shot: before.state + '.png',
          canvasShareOfWindowAreaPct: before.canvasShareOfWindow?.areaPct ?? null,
          paperShareOfCanvasAreaPct: before.paper?.shareOfCanvas.areaPct ?? null,
          wholePaperVisible: before.paper?.wholePaperVisible ?? null,
          horizontalBarsAboveCanvas: before.horizontalBarsAboveCanvas.count,
        } : null,
      });
    }
  }
  const manifest = {
    generatedAt: new Date().toISOString(),
    harness: 'apps/web/e2e/paper-studio-po-review.spec.ts (self-contained: synthetic token, mocked API, pinned locale)',
    bundles: {
      after: { dir: BUNDLE_DIR.after, indexHtmlSha256: digest('after'), servedOn: 'http://127.0.0.1:4177' },
      before: { dir: BUNDLE_DIR.before, indexHtmlSha256: digest('before'), servedOn: 'http://127.0.0.1:4178' },
    },
    profile: {
      code: PROFILE.code, name: PROFILE.name, widthMm: PROFILE.widthMm, heightMm: PROFILE.heightMm,
      dpi: PROFILE.dpi, orientation: PROFILE.orientation, marginsMm: 2, rotation: 0, outputPolicy: 'actual',
      fields: FIELD_SET.map((field) => ({ key: field.key, type: field.type, xMm: field.xMm, yMm: field.yMm })),
    },
    rotatedProfile: { code: ROTATED_PROFILE.code, rotation: ROTATED_PROFILE.rotation },
    viewports: VIEWPORTS.map((entry) => entry.name + 'x' + entry.height),
    comparison,
    states,
  };
  writeFileSync(join(OUT_DIR, 'measurements.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
});
 
// ════════════════════════════════════════════════════════════════════════════
// Product-Owner review — Paper Studio feature set (extended capture)
//
// Nine states per viewport and locale, captured from the production build:
//
//   design-default          nothing selected, multi-column OFF (single label)
//   design-multicolumn      multi-column ON: label cells, die-cut gaps, used/remaining
//   design-overflow         Manual cell width too wide: error card + canvas boundary
//   design-rotation         barcode selected and turned 90°: rotate grip + inspector
//   design-alignment        text selected: 3x3 pad, target selector, vertical alignment
//   design-snapping         the snapping disclosure open
//   split-rotation          Split View with the turned field + Live Output of it
//   design-populated        a populated clinical specimen label (nine fields)
//   design-populated-2col   the same label as a 2-column tiling
//
// Every state is a full-page screenshot with animations disabled into
// artifacts/browser/po-review-features/{vp}-{state}.png, and every state also
// records one measurement row (canvas box, paper box, whether the whole sheet is
// framed, the inspector's scroll height against its visible height, every
// inspector control whose scrollWidth exceeds its clientWidth, and the exact
// status-bar text) into artifacts/browser/po-review-features/measurements.json.
//
// Nothing here edits the application: the spec only drives, measures and captures.
// ════════════════════════════════════════════════════════════════════════════

const FEATURE_DIR = join('artifacts', 'browser', 'po-review-features');
mkdirSync(FEATURE_DIR, { recursive: true });
const FEATURE_PARTIAL = join(FEATURE_DIR, 'measurements.partial.json');

/** The locale-specific labels the feature states assert on. */
const FEATURE_TEXT: Record<Locale, { alignTo: string; verticalAlign: string }> = {
  en: { alignTo: 'Align to', verticalAlign: 'Vertical alignment inside the text box' },
  th: { alignTo: 'จัดวางเทียบกับ', verticalAlign: 'จัดแนวตั้งในกล่องข้อความ' },
};

const THAI_PATIENT_NAME = '\u0e19\u0e32\u0e22\u0e2a\u0e21\u0e0a\u0e32\u0e22 \u0e43\u0e08\u0e14\u0e35';
const THAI_SPECIMEN = '\u0e40\u0e25\u0e37\u0e2d\u0e14 EDTA';

/**
 * A populated clinical specimen label: Thai patient name, Code128 with a value, a
 * QR, a logo data URI, a collected date, a volume number, a shape/cut marker and
 * three texts. Deliberately not a header/footer-only fixture, so the states below
 * show a label an operator would recognise.
 */
const POPULATED_FIELDS: MockField[] = [
  { id: 'p-header', key: 'lab_header', label: 'Laboratory header', defaultValue: 'LABORATORY / HAEMATOLOGY', type: 'text', xMm: 2, yMm: 2, fontSize: 10, bold: true, color: '#000000', align: 'left' },
  { id: 'p-logo', key: 'lab_logo', label: 'Lab logo', defaultValue: '', type: 'image', boxWidthMm: 22, boxHeightMm: 7, imageDataUri: LOGO_DATA_URI, xMm: 74, yMm: 2, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'p-barcode', key: 'specimen_barcode', label: 'Specimen barcode (Code128)', defaultValue: 'SPEC-2026-004173', type: 'barcode', barcodeSymbology: 'code128', barcodeWidthMm: 44, barcodeHeightMm: 10, xMm: 2, yMm: 8, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'p-name', key: 'patient_name', label: 'Patient name (Thai)', defaultValue: THAI_PATIENT_NAME, type: 'text', xMm: 2, yMm: 21, fontSize: 11, bold: false, color: '#000000', align: 'left' },
  { id: 'p-specimen', key: 'specimen_type', label: 'Specimen type (Thai)', defaultValue: THAI_SPECIMEN, type: 'text', xMm: 2, yMm: 28, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'p-date', key: 'collected_on', label: 'Collected date', defaultValue: '2026-12-23', type: 'date', dateFormat: 'DD/MM/BBBB', xMm: 2, yMm: 35, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'p-volume', key: 'sample_volume', label: 'Volume (mL)', defaultValue: '4.5', type: 'number', decimals: 1, xMm: 2, yMm: 42, fontSize: 10, bold: true, color: '#000000', align: 'left' },
  { id: 'p-qr', key: 'sample_qr', label: 'Sample QR', defaultValue: 'https://example.invalid/specimen/004173', type: 'qrcode', qrSizeMm: 16, xMm: 78, yMm: 34, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'p-marker', key: 'cut_marker', label: 'Cut marker', defaultValue: '', type: 'shape', boxWidthMm: 8, boxHeightMm: 8, borderMm: 0.4, bgColor: '#ffffff', xMm: 74, yMm: 60, fontSize: 9, bold: false, color: '#000000', align: 'left' },
];

/** The same nine fields, laid out inside one 47 x 71 mm label cell. */
const POPULATED_2COL_FIELDS: MockField[] = [
  // One 47 x 71 mm cell, nine fields, no overlaps: the header is 42.9 mm wide at
  // 8 pt, so the logo takes its own row instead of sharing the top edge.
  { id: 'p-header', key: 'lab_header', label: 'Laboratory header', defaultValue: 'LABORATORY / HAEMATOLOGY', type: 'text', xMm: 1, yMm: 1, fontSize: 8, bold: true, color: '#000000', align: 'left' },
  { id: 'p-barcode', key: 'specimen_barcode', label: 'Specimen barcode (Code128)', defaultValue: 'SPEC-2026-004173', type: 'barcode', barcodeSymbology: 'code128', barcodeWidthMm: 40, barcodeHeightMm: 9, xMm: 1, yMm: 6, fontSize: 8, bold: false, color: '#000000', align: 'left' },
  { id: 'p-logo', key: 'lab_logo', label: 'Lab logo', defaultValue: '', type: 'image', boxWidthMm: 14, boxHeightMm: 5, imageDataUri: LOGO_DATA_URI, xMm: 1, yMm: 17, fontSize: 8, bold: false, color: '#000000', align: 'left' },
  { id: 'p-name', key: 'patient_name', label: 'Patient name (Thai)', defaultValue: THAI_PATIENT_NAME, type: 'text', xMm: 1, yMm: 24, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'p-specimen', key: 'specimen_type', label: 'Specimen type (Thai)', defaultValue: THAI_SPECIMEN, type: 'text', xMm: 1, yMm: 30, fontSize: 7, bold: false, color: '#000000', align: 'left' },
  { id: 'p-date', key: 'collected_on', label: 'Collected date', defaultValue: '2026-12-23', type: 'date', dateFormat: 'DD/MM/BBBB', xMm: 1, yMm: 35, fontSize: 7, bold: false, color: '#000000', align: 'left' },
  { id: 'p-volume', key: 'sample_volume', label: 'Volume (mL)', defaultValue: '4.5', type: 'number', decimals: 1, xMm: 1, yMm: 40, fontSize: 8, bold: true, color: '#000000', align: 'left' },
  { id: 'p-qr', key: 'sample_qr', label: 'Sample QR', defaultValue: 'https://example.invalid/specimen/004173', type: 'qrcode', qrSizeMm: 12, xMm: 1, yMm: 47, fontSize: 8, bold: false, color: '#000000', align: 'left' },
  { id: 'p-marker', key: 'cut_marker', label: 'Cut marker', defaultValue: '', type: 'shape', boxWidthMm: 6, boxHeightMm: 6, borderMm: 0.4, bgColor: '#ffffff', xMm: 39, yMm: 63, fontSize: 8, bold: false, color: '#000000', align: 'left' },
];

const POPULATED_PROFILE: MockProfile = {
  id: 'pp-po-review-0003',
  code: 'label_100x75_medical',
  name: 'Clinical specimen label (medical)',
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
  outputPolicy: 'actual',
  createdAt: '2026-07-03T00:00:00.000Z',
  updatedAt: '2026-07-03T00:00:00.000Z',
  fields: POPULATED_FIELDS,
};

const POPULATED_2COL_PROFILE: MockProfile = {
  ...POPULATED_PROFILE,
  id: 'pp-po-review-0004',
  code: 'label_100x75_medical_2col',
  name: 'Clinical specimen label (medical, 2 columns)',
  createdAt: '2026-07-04T00:00:00.000Z',
  updatedAt: '2026-07-04T00:00:00.000Z',
  // 2 x 47 mm cells + a 2 mm die-cut gap = the 96 mm printable width exactly, so
  // the used/remaining line reads 96.00 / 96.00 mm with nothing left over.
  layout: { columns: 2, cellWidthMm: 47, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true, sizing: 'auto' },
  fields: POPULATED_2COL_FIELDS,
} as MockProfile;

// ── Measurement shape ──────────────────────────────────────────────────────
interface FeatureBox {
  x: number; y: number; width: number; height: number; right: number; bottom: number;
}

interface FeatureMeasurement {
  file: string;
  viewport: string;
  state: string;
  locale: Locale;
  at: string;
  window: { width: number; height: number; dpr: number };
  canvasBox: FeatureBox | null;
  canvasViewportBox: FeatureBox | null;
  paperBox: FeatureBox | null;
  paperKind: 'design' | 'output' | null;
  printableBox: FeatureBox | null;
  paperShareOfCanvas: { widthPct: number; heightPct: number; areaPct: number } | null;
  wholeSheetFramed: { inCanvasViewport: boolean; inWindow: boolean; framed: boolean; clippedBy: string[] } | null;
  inspector: {
    bodyVisibleHeight: number; bodyScrollHeight: number; bodyOverflowPx: number; bodyScrollTop: number;
    panelVisibleHeight: number | null; panelScrollHeight: number | null;
  } | null;
  inspectorClipping: {
    anyControlClipped: boolean;
    entryCount: number;
    entries: {
      element: string; label: string; interactive: boolean; ellipsis: boolean;
      clientWidth: number; scrollWidth: number; overflowPx: number; box: FeatureBox | null;
    }[];
  };
  statusBar: { text: string; raw: string; parts: Record<string, string>; warning: string | null };
  diagnostic: {
    severity: string | null; category: string | null; axis: string | null; role: string | null;
    box: FeatureBox | null; visible: boolean; badge: string; categoryLabel: string; message: string;
    rows: { label: string; value: string; axis: string | null }[];
    calculation: string | null; responsible: string; fixes: string[]; actions: string[];
  } | null;
  layout: {
    switchOn: boolean | null; enabledAttr: string | null;
    usedRemaining: string; remainingMm: string | null;
    cells: { column: string | null; design: string | null; box: FeatureBox | null; visible: boolean }[];
    gaps: { column: string | null; box: FeatureBox | null; visible: boolean }[];
    canvasWarning: { axis: string; overflowMm: string | null; box: FeatureBox | null } | null;
    sizingPressed: string[];
  } | null;
  selectionState: {
    count: number;
    selectedFieldId: string | null;
    selectedFieldLabel: string | null;
    fieldBox: FeatureBox | null;
    layerTransform: string | null;
    layerTransformOrigin: string | null;
    layerBox: FeatureBox | null;
    rotateGrip: FeatureBox | null;
    rotationSectionVisible: boolean;
    rotationPresetPressed: string[];
    angleInputValue: string | null;
  };
  alignment: {
    padBox: FeatureBox | null; padVisible: boolean; padButtons: FeatureBox[];
    targetGroup: { visible: boolean; box: FeatureBox | null; buttons: { label: string | null; pressed: string | null; box: FeatureBox | null }[] } | null;
    verticalGroup: { visible: boolean; box: FeatureBox | null; buttons: { label: string | null; pressed: string | null; box: FeatureBox | null }[] } | null;
    anchorText: string | null; anchorState: string | null;
  } | null;
  snapping: {
    open: boolean; visible: boolean; box: FeatureBox | null; summary: string;
    switches: { label: string | null; pressed: string | null; box: FeatureBox | null }[];
  } | null;
  output: {
    mode: string; iframeBox: FeatureBox | null; paperBox: FeatureBox | null;
    documentChars: number; paperSize: string; rotatedFieldKeys: string[]; rotatedFieldStyles: Record<string, string>;
  } | null;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

async function measureFeature(
  page: Page,
  meta: { file: string; viewport: string; state: string; locale: Locale },
): Promise<FeatureMeasurement> {
  const labels = FEATURE_TEXT[meta.locale];
  const raw = await page.evaluate((featureLabels) => {
    const round = (value: number): number => Math.round(value * 10) / 10;
    const boxOf = (element: Element | null) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height),
        right: round(rect.right), bottom: round(rect.bottom),
      };
    };
    const textOf = (element: Element | null): string => (
      element ? (((element as HTMLElement).innerText || element.textContent || '') as string).replace(/\s+/g, ' ').trim() : ''
    );
    const visible = (element: Element | null): boolean => {
      if (!element) return false;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const inWindow = (box: { x: number; y: number; right: number; bottom: number } | null): boolean => (
      !!box && box.x >= -1 && box.y >= -1 && box.right <= window.innerWidth + 1 && box.bottom <= window.innerHeight + 1
    );
    const area = (box: { width: number; height: number } | null): number => (box ? Math.max(0, box.width) * Math.max(0, box.height) : 0);
    const share = (inner: { width: number; height: number } | null, outer: { width: number; height: number } | null) => {
      if (!inner || !outer) return null;
      return {
        widthPct: outer.width > 0 ? round((inner.width / outer.width) * 100) : 0,
        heightPct: outer.height > 0 ? round((inner.height / outer.height) * 100) : 0,
        areaPct: area(outer) > 0 ? round((area(inner) / area(outer)) * 100) : 0,
      };
    };
    const inside = (inner: any, outer: any): boolean => (
      !!inner && !!outer && inner.x >= outer.x - 1 && inner.y >= outer.y - 1
      && inner.right <= outer.right + 1 && inner.bottom <= outer.bottom + 1
    );

    // The design pane, its pan/scroller and the sheet. The sheet itself carries no
    // class (PaperCanvas styles it inline), so it is found through the printable
    // overlay: the first label cell's parent, else the dashed outline's parent.
    const designPane = document.querySelector('.pp-studio__pane--design');
    const content = designPane ? designPane.querySelector('.pp-canvas-viewport__content') : null;
    let printable: Element | null = null;
    if (content) {
      const designCell = content.querySelector('.pp-canvas-layout-cell[data-design-cell="true"]');
      if (designCell && designCell.parentElement) printable = designCell.parentElement;
      if (!printable) {
        const candidates = Array.from(content.querySelectorAll('*'));
        for (const candidate of candidates) {
          if (getComputedStyle(candidate).outlineStyle === 'dashed') { printable = candidate; break; }
        }
      }
    }
    const designSheet = printable ? printable.parentElement : null;
    // Live Output has no design sheet: the paper is the printed page in the output
    // pane, and that is what "is the whole sheet framed" has to be asked of.
    const outputPane = document.querySelector('.pp-studio__pane--output');
    const outputPaper = outputPane ? outputPane.querySelector('.print-preview__paper') : null;
    const paperKind = designSheet && designSheet.getBoundingClientRect().width > 0
      ? 'design'
      : (outputPaper && outputPaper.getBoundingClientRect().width > 0 ? 'output' : null);
    const sheet = paperKind === 'design' ? designSheet : (paperKind === 'output' ? outputPaper : null);
    const canvasBox = boxOf(document.querySelector('.pp-studio__canvas'));
    const canvasViewportBox = boxOf(designPane ? designPane.querySelector('.pp-canvas-viewport') : null);
    const paperBox = boxOf(sheet);
    const printableBox = boxOf(printable);
    let wholeSheetFramed = null;
    if (paperBox && paperBox.width > 0 && paperBox.height > 0) {
      const clippedBy: string[] = [];
      // The frame that holds the paper: the design canvas viewport, or the output
      // pane in Live Output mode, where no design viewport is mounted.
      const frameBox = canvasViewportBox && canvasViewportBox.width > 0
        ? canvasViewportBox
        : (outputPane && (outputPane as HTMLElement).getBoundingClientRect().width > 0
          ? boxOf(outputPane)
          : null);
      if (!inside(paperBox, frameBox)) clippedBy.push('pane viewport');
      if (!inWindow(paperBox)) clippedBy.push('window');
      wholeSheetFramed = {
        inCanvasViewport: clippedBy.indexOf('pane viewport') === -1,
        inWindow: clippedBy.indexOf('window') === -1,
        framed: clippedBy.length === 0,
        clippedBy,
      };
    }

    // Inspector: the scrolling body is the whole inspector content.
    const body = document.querySelector('.pp-studio__inspector-body') as HTMLElement | null;
    const panel = document.querySelector('.pp-studio__inspector') as HTMLElement | null;
    const inspector = body ? {
      bodyVisibleHeight: body.clientHeight,
      bodyScrollHeight: body.scrollHeight,
      bodyOverflowPx: body.scrollHeight - body.clientHeight,
      bodyScrollTop: Math.round(body.scrollTop),
      panelVisibleHeight: panel ? panel.clientHeight : null,
      panelScrollHeight: panel ? panel.scrollHeight : null,
    } : null;

    // Horizontal clipping: any inspector element whose content is wider than its
    // own box. Scroll containers and decorative SVGs are skipped; controls
    // (input/select/button/label) and ellipsised text are the real finding.
    const clipped: any[] = [];
    if (body) {
      for (const element of Array.from(body.querySelectorAll('*'))) {
        const tag = element.tagName.toLowerCase();
        if (tag === 'svg' || tag === 'path' || tag === 'rect' || tag === 'line' || tag === 'g') continue;
        const scrollWidth = element.scrollWidth;
        const clientWidth = element.clientWidth;
        if (clientWidth <= 0 || scrollWidth - clientWidth <= 1) continue;
        const style = getComputedStyle(element);
        const interactive = ['input', 'select', 'textarea', 'button', 'label', 'a'].indexOf(tag) >= 0;
        const ellipsis = style.textOverflow === 'ellipsis';
        if (!interactive && !ellipsis) continue;
        const classes = typeof element.className === 'string' ? element.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
        clipped.push({
          element: tag + (classes ? '.' + classes : ''),
          label: element.getAttribute('aria-label')
            || (element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
          interactive,
          ellipsis,
          clientWidth,
          scrollWidth,
          overflowPx: scrollWidth - clientWidth,
          box: boxOf(element),
        });
      }
    }

    // Status bar, exactly as rendered.
    const statusEl = document.querySelector('.pp-studio__status');
    const statusText = statusEl ? (statusEl as HTMLElement).innerText : '';
    const parts: Record<string, string> = {};
    if (statusEl) {
      for (const item of Array.from(statusEl.querySelectorAll('[data-status]'))) {
        const key = item.getAttribute('data-status');
        if (key) parts[key] = textOf(item);
      }
    }
    const statusBar = {
      text: statusText.replace(/\s+/g, ' ').trim(),
      raw: statusText,
      parts,
      warning: textOf(statusEl ? statusEl.querySelector('.pp-studio__status-warn') : null) || null,
    };

    // Layout diagnostics card.
    const card = document.querySelector('.pp-layout-diagnostics');
    let diagnostic = null;
    if (card) {
      const rows = Array.from(card.querySelectorAll('.pp-layout-diagnostics__row')).map((row: Element) => ({
        label: textOf(row.querySelector('dt')),
        value: textOf(row.querySelector('dd')),
        axis: row.getAttribute('data-axis'),
      }));
      const cardBox = boxOf(card);
      diagnostic = {
        severity: card.getAttribute('data-severity'),
        category: card.getAttribute('data-category'),
        axis: card.getAttribute('data-axis'),
        role: card.getAttribute('role'),
        box: cardBox,
        visible: visible(card) && inWindow(cardBox as any),
        badge: textOf(card.querySelector('.pp-layout-diagnostics__badge')),
        categoryLabel: textOf(card.querySelector('.pp-layout-diagnostics__category')),
        message: textOf(card.querySelector('.pp-layout-diagnostics__message')),
        rows,
        calculation: card.querySelector('.pp-layout-diagnostics__calculation')
          ? (card.querySelector('.pp-layout-diagnostics__calculation') as HTMLElement).textContent
          : null,
        responsible: textOf(card.querySelector('.pp-layout-diagnostics__responsible')),
        fixes: Array.from(card.querySelectorAll('.pp-layout-diagnostics__fix')).map((button: Element) => textOf(button)),
        actions: Array.from(card.querySelectorAll('.pp-layout-diagnostics__actions button')).map((button: Element) => textOf(button)),
      };
    }

    // Multi-column state on the sheet.
    const layoutRoot = document.querySelector('.pp-layout-controls');
    const layoutSwitch = document.querySelector('input[name="pp-field-layout-enabled"]') as HTMLInputElement | null;
    const cells = Array.from(document.querySelectorAll('.pp-canvas-layout-cell')).map((cell: Element) => ({
      column: cell.getAttribute('data-layout-cell'),
      design: cell.getAttribute('data-design-cell'),
      box: boxOf(cell),
      visible: visible(cell),
    }));
    const gaps = Array.from(document.querySelectorAll('.pp-canvas-layout-gap')).map((gap: Element) => ({
      column: gap.getAttribute('data-layout-gap'),
      box: boxOf(gap),
      visible: visible(gap),
    }));
    const warningEl = document.querySelector('.pp-canvas-layout-warning');
    const summaryEl = document.querySelector('.pp-layout-summary[role="status"]');
    const remainingEl = document.querySelector('[data-layout-remaining-mm]');
    const sizingPressed = layoutRoot
      ? Array.from(layoutRoot.querySelectorAll('.pp-rotation-presets button'))
        .filter((button: Element) => button.getAttribute('aria-pressed') === 'true')
        .map((button: Element) => textOf(button))
      : [];
    const layout = layoutRoot ? {
      switchOn: layoutSwitch ? layoutSwitch.checked : null,
      enabledAttr: layoutRoot.getAttribute('data-layout-enabled'),
      usedRemaining: textOf(summaryEl),
      remainingMm: remainingEl ? remainingEl.getAttribute('data-layout-remaining-mm') : null,
      cells,
      gaps,
      canvasWarning: warningEl ? {
        axis: (warningEl.className || '').indexOf('--height') >= 0 ? 'height' : 'width',
        overflowMm: warningEl.getAttribute('data-overflow-mm'),
        box: boxOf(warningEl),
      } : null,
      sizingPressed,
    } : null;

    // The one selected field, its rotation, and the inspector's Rotation section.
    const selectedField = document.querySelector('.pp-studio__pane--design .pp-canvas-field[aria-pressed="true"]');
    const layer = selectedField ? (selectedField.firstElementChild as HTMLElement | null) : null;
    const rotationSection = Array.from(document.querySelectorAll('.pp-studio__inspector .pp-props__section')).find(
      (section: Element) => (textOf(section.querySelector('.pp-props__section-title')).length > 0)
        && !!section.querySelector('[aria-label="90\u00b0"]'),
    );
    const angleInput = (rotationSection ? rotationSection.querySelector('input') : null) as HTMLInputElement | null;
    const selectionState = {
      count: parts['selection'] ? parts['selection'] : '',
      selectedFieldId: selectedField ? selectedField.getAttribute('data-field-id') : null,
      selectedFieldLabel: selectedField ? selectedField.getAttribute('aria-label') : null,
      fieldBox: boxOf(selectedField),
      layerTransform: layer ? layer.style.transform || null : null,
      layerTransformOrigin: layer ? layer.style.transformOrigin || null : null,
      layerBox: boxOf(layer),
      rotateGrip: selectedField ? boxOf(selectedField.querySelector('.pp-rotate-handle')) : null,
      rotationSectionVisible: rotationSection ? visible(rotationSection) : false,
      rotationPresetPressed: Array.from(document.querySelectorAll('.pp-studio__inspector .pp-props button[aria-label$="\u00b0"]'))
        .filter((button: Element) => button.getAttribute('aria-pressed') === 'true')
        .map((button: Element) => button.getAttribute('aria-label') || ''),
      angleInputValue: angleInput ? angleInput.value : null,
    };

    // Alignment: the 3 x 3 pad, the target selector and the vertical-alignment row.
    const pad = document.querySelector('.pp-studio__inspector .pp-props__preset-grid');
    const targetGroup = document.querySelector('.pp-studio__inspector .pp-props [role="group"][aria-label="' + featureLabels.alignTo + '"]');
    const verticalGroup = document.querySelector('.pp-studio__inspector .pp-props [role="group"][aria-label="' + featureLabels.verticalAlign + '"]');
    const describeGroup = (group: Element | null) => (group ? {
      visible: visible(group) && inWindow(boxOf(group) as any),
      box: boxOf(group),
      buttons: Array.from(group.querySelectorAll('button')).map((button: Element) => ({
        label: button.getAttribute('aria-label'),
        pressed: button.getAttribute('aria-pressed'),
        box: boxOf(button),
      })),
    } : null);
    const anchorEl = document.querySelector('.pp-studio__inspector .pp-props [data-field-anchor]');
    const alignment = pad ? {
      padBox: boxOf(pad),
      padVisible: visible(pad) && inWindow(boxOf(pad) as any),
      padButtons: Array.from(pad.querySelectorAll('button')).map((button: Element) => boxOf(button)),
      targetGroup: describeGroup(targetGroup),
      verticalGroup: describeGroup(verticalGroup),
      anchorText: textOf(anchorEl),
      anchorState: anchorEl ? anchorEl.getAttribute('data-field-anchor') : null,
    } : null;

    // Snapping disclosure.
    const details = document.querySelector('.pp-studio__inspector .pp-props__details');
    const snapping = details ? {
      open: details.hasAttribute('open'),
      visible: visible(details) && inWindow(boxOf(details) as any),
      box: boxOf(details),
      summary: textOf(details.querySelector('summary')),
      switches: Array.from(details.querySelectorAll('.pp-props__toggle-grid button')).map((button: Element) => ({
        label: button.getAttribute('aria-label'),
        pressed: button.getAttribute('aria-pressed'),
        box: boxOf(button),
      })),
    } : null;

    // Live Output document: the field-box styles prove what the production
    // document carries (the iframe is sandboxed, so the srcdoc is read instead).
    const iframe = document.querySelector('.pp-studio__pane--output iframe[data-printops-preview-html]');
    const studio = document.querySelector('.pp-studio');
    let output = null;
    if (iframe) {
      const srcdoc = iframe.getAttribute('srcdoc') || '';
      const styles: Record<string, string> = {};
      const pattern = /data-printops-field="([^"]+)"[^>]*style="([^"]*)"/g;
      let match = pattern.exec(srcdoc);
      while (match) {
        styles[match[1]] = match[2];
        match = pattern.exec(srcdoc);
      }
      const rotated = Object.keys(styles).filter((key) => /rotate\((90|180|270)deg\)/.test(styles[key]));
      const rotatedStyles: Record<string, string> = {};
      for (const key of rotated) rotatedStyles[key] = styles[key];
      output = {
        mode: studio ? studio.getAttribute('data-mode') : '',
        iframeBox: boxOf(iframe),
        paperBox: boxOf(iframe.parentElement),
        paperSize: (iframe.parentElement as HTMLElement).style.width + ' x ' + (iframe.parentElement as HTMLElement).style.height,
        documentChars: srcdoc.length,
        rotatedFieldKeys: rotated,
        rotatedFieldStyles: rotatedStyles,
      };
    }

    return {
      window: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      canvasBox,
      canvasViewportBox,
      paperBox,
      paperKind,
      printableBox,
      paperShareOfCanvas: share(paperBox, canvasBox),
      wholeSheetFramed,
      inspector,
      inspectorClipping: {
        anyControlClipped: clipped.some((entry) => entry.interactive || entry.ellipsis),
        entryCount: clipped.length,
        entries: clipped,
      },
      statusBar,
      diagnostic,
      layout,
      selectionState,
      alignment,
      snapping,
      output,
    };
  }, labels);
  return {
    ...meta,
    at: new Date().toISOString(),
    window: raw.window,
    canvasBox: raw.canvasBox,
    canvasViewportBox: raw.canvasViewportBox,
    paperBox: raw.paperBox,
    paperKind: raw.paperKind,
    printableBox: raw.printableBox,
    paperShareOfCanvas: raw.paperShareOfCanvas,
    wholeSheetFramed: raw.wholeSheetFramed,
    inspector: raw.inspector,
    inspectorClipping: raw.inspectorClipping,
    statusBar: raw.statusBar,
    diagnostic: raw.diagnostic,
    layout: raw.layout,
    selectionState: raw.selectionState,
    alignment: raw.alignment,
    snapping: raw.snapping,
    output: raw.output,
  } as FeatureMeasurement;
}

/** Upsert one state's row into the partial book (one writer: --workers=1). */
function writeFeatureMeasurement(row: FeatureMeasurement): void {
  const book = existsSync(FEATURE_PARTIAL)
    ? JSON.parse(readFileSync(FEATURE_PARTIAL, 'utf8')) as { states: FeatureMeasurement[] }
    : { states: [] as FeatureMeasurement[] };
  book.states = book.states.filter((entry) => entry.file !== row.file);
  book.states.push(row);
  book.states.sort((a, b) => a.file.localeCompare(b.file));
  writeFileSync(FEATURE_PARTIAL, JSON.stringify(book, null, 2) + '\n', 'utf8');
}

async function captureFeature(
  page: Page,
  meta: { file: string; viewport: string; state: string; locale: Locale },
): Promise<FeatureMeasurement> {
  const row = await measureFeature(page, meta);
  await page.screenshot({ path: join(FEATURE_DIR, meta.file), fullPage: true, animations: 'disabled' });
  writeFeatureMeasurement(row);
  return row;
}

const escapeForRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Opens one saved profile by name, in the requested locale and viewport. */
async function openFeatureProfile(
  page: Page,
  options: { viewport: { width: number; height: number }; locale: Locale; profileName: string },
): Promise<void> {
  await page.setViewportSize({ width: options.viewport.width, height: options.viewport.height });
  await installHarness(page, 'after', options.locale);
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  // The row's Edit control is named "<edit>: <profile name>" in both locales, so
  // the profile is chosen by name instead of by list position.
  await page.getByRole('button', { name: new RegExp(':\\s*' + escapeForRegExp(options.profileName) + '$') })
    .first().click();
  await expect(page.locator('.pp-studio')).toBeVisible();
  await expect(page.locator('.pp-studio__doc-name')).toContainText(options.profileName);
  await expect(page.locator('.pp-studio__inspector')).toBeVisible();
  await expect(page.locator('[role="tab"][data-mode="design"]')).toHaveAttribute('aria-selected', 'true');
}

/** Switches multi-column printing ON through the Dimensions switch. */
async function enableMultiColumn(page: Page): Promise<void> {
  const toggle = page.locator('.pp-layout-controls .ui-switch');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('input[name="pp-field-layout-enabled"]')).toBeChecked();
  await expect(page.locator('.pp-canvas-layout-cell')).toHaveCount(2);
}

/** Brings one inspector element into the visible part of the scrolling body. */
async function revealInInspector(page: Page, selector: string): Promise<void> {
  const target = page.locator(selector).first();
  await expect(target).toBeAttached();
  await target.scrollIntoViewIfNeeded();
}

/** Selects a field through the layer rail. */
async function selectFeatureField(page: Page, label: string): Promise<void> {
  await page.locator('.pp-studio__layer').filter({ hasText: label }).first().click();
  await expect(page.locator('.pp-studio__inspector .pp-props')).toBeVisible({ timeout: 10_000 });
}

const FEATURE_VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
] as const;

const FEATURE_LOCALES: Locale[] = ['en', 'th'];

// ── The capture run ─────────────────────────────────────────────────────────
for (const viewport of FEATURE_VIEWPORTS) {
  for (const locale of FEATURE_LOCALES) {
    test('after ' + viewport.name + ' ' + locale + ': Paper Studio feature set', async ({ page }) => {
      test.setTimeout(600_000);
      test.skip(test.info().project.name !== 'after', 'captured from the production build');
      const viewportMeta = { width: viewport.width, height: viewport.height };
      const shot = (state: string): string => viewport.name + '-' + state + '-' + locale + '.png';

      // 1. Design, nothing selected, multi-column OFF (the default single label).
      await openFeatureProfile(page, { viewport: viewportMeta, locale, profileName: PROFILE.name });
      await expect(page.locator('.pp-studio__status [data-status="selection"]')).toContainText(
        locale === 'th' ? '\u0e22\u0e31\u0e07\u0e44\u0e21\u0e48\u0e44\u0e14\u0e49\u0e40\u0e25\u0e37\u0e2d\u0e01' : 'Nothing selected',
      );
      const defaultShot = await captureFeature(page, {
        file: shot('design-default'), viewport: viewport.name, state: 'design-default', locale,
      });

      // 2. Multi-column ON: the cells, the die-cut gap and the used/remaining line.
      await enableMultiColumn(page);
      const gapInput = page.locator('input[name="pp-field-layout-columnGapMm"]');
      await gapInput.fill('2');
      await gapInput.blur();
      await expect(page.locator('.pp-canvas-layout-gap')).toHaveCount(1);
      await expect(page.locator('[data-layout-remaining-mm]')).toHaveAttribute('data-layout-remaining-mm', '0.00');
      await revealInInspector(page, '.pp-layout-summary[role="status"]');
      await captureFeature(page, {
        file: shot('design-multicolumn'), viewport: viewport.name, state: 'design-multicolumn', locale,
      });

      // 3. Manual sizing with a cell width that cannot fit: the error card with the
      //    numbers, and the boundary mark on the canvas.
      const sizing = page.locator('.pp-layout-controls .pp-rotation-presets button');
      await expect(sizing).toHaveCount(2);
      await sizing.nth(1).click();
      await expect(sizing.nth(1)).toHaveAttribute('aria-pressed', 'true');
      const cellWidth = page.locator('input[name="pp-field-layout-cellWidthMm"]');
      await expect(cellWidth).toBeEnabled();
      await cellWidth.fill('60');
      await cellWidth.blur();
      const errorCard = page.locator('.pp-layout-diagnostics[data-severity="error"][role="alert"]');
      await expect(errorCard).toBeVisible();
      // The shared diagnostic calls an impossible cell a physical limit; what
      // matters here is that it is an error that names the overflowing axis.
      await expect(errorCard).toHaveAttribute('data-axis', 'width');
      await expect(page.locator('.pp-canvas-layout-warning--width')).toHaveCount(1);
      await revealInInspector(page, '.pp-layout-diagnostics');
      await captureFeature(page, {
        file: shot('design-overflow'), viewport: viewport.name, state: 'design-overflow', locale,
      });

      // 4. A barcode selected, turned 90° through the inspector: the canvas shows the
      //    turned field with its rotate grip, the inspector its Rotation section.
      await openFeatureProfile(page, { viewport: viewportMeta, locale, profileName: PROFILE.name });
      await selectFeatureField(page, 'Specimen barcode');
      const preset90 = page.locator('.pp-studio__inspector .pp-props button[aria-label="90\u00b0"]');
      await expect(preset90).toBeVisible();
      await preset90.click();
      await expect(preset90).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.pp-canvas-field[aria-pressed="true"] .pp-rotate-handle')).toHaveCount(1);
      await revealInInspector(page, '.pp-studio__inspector .pp-props button[aria-label="90\u00b0"]');
      await captureFeature(page, {
        file: shot('design-rotation'), viewport: viewport.name, state: 'design-rotation', locale,
      });

      // 5. A text field on the 2-column profile: the 3x3 pad, the target selector and
      //    the vertical-alignment control. The target selector only exists while the
      //    tiling does, so this state is captured with multi-column ON.
      await openFeatureProfile(page, { viewport: viewportMeta, locale, profileName: POPULATED_2COL_PROFILE.name });
      await selectFeatureField(page, 'Patient name (Thai)');
      await expect(page.locator('.pp-studio__inspector .pp-props__preset-grid')).toBeVisible();
      await expect(page.locator('.pp-studio__inspector .pp-props [role="group"][aria-label="' + FEATURE_TEXT[locale].alignTo + '"]')).toBeVisible();
      await expect(page.locator('.pp-studio__inspector .pp-props [role="group"][aria-label="' + FEATURE_TEXT[locale].verticalAlign + '"]')).toBeVisible();
      await revealInInspector(page, '.pp-studio__inspector .pp-props__preset-grid');
      await captureFeature(page, {
        file: shot('design-alignment'), viewport: viewport.name, state: 'design-alignment', locale,
      });

      // 6. The snapping disclosure open, with nothing selected: the canvas-wide
      //    switches live with the paper settings, not with a field.
      await openFeatureProfile(page, { viewport: viewportMeta, locale, profileName: PROFILE.name });
      const snappingDetails = page.locator('.pp-studio__inspector .pp-props__details');
      await expect(snappingDetails).toBeAttached();
      await snappingDetails.locator('summary').click();
      await expect(snappingDetails).toHaveAttribute('open', '');
      await expect(snappingDetails.locator('.pp-props__toggle-grid button')).toHaveCount(6);
      await revealInInspector(page, '.pp-studio__inspector .pp-props__toggle-grid');
      await captureFeature(page, {
        file: shot('design-snapping'), viewport: viewport.name, state: 'design-snapping', locale,
      });

      // 7. Split View with the same field turned, so the Live Output of the same
      //    profile proves the rotation composes into the production document.
      await openFeatureProfile(page, { viewport: viewportMeta, locale, profileName: PROFILE.name });
      await selectFeatureField(page, 'Specimen barcode');
      await page.locator('.pp-studio__inspector .pp-props button[aria-label="90\u00b0"]').click();
      await expect(page.locator('.pp-studio__inspector .pp-props button[aria-label="90\u00b0"]')).toHaveAttribute('aria-pressed', 'true');
      await setMode(page, 'after', 'split');
      await expect(page.locator('.pp-studio__pane--output iframe[data-printops-preview-html]')).toBeVisible();
      await expect(page.locator('.pp-studio__divider')).toBeVisible();
      const splitRow = await captureFeature(page, {
        file: shot('split-rotation'), viewport: viewport.name, state: 'split-rotation', locale,
      });
      expect(splitRow.output?.rotatedFieldKeys, 'the Live Output document carries the 90° turn')
        .toContain('specimen_barcode');

      // 8. A populated clinical specimen label, single label and 2-column.
      await openFeatureProfile(page, { viewport: viewportMeta, locale, profileName: POPULATED_PROFILE.name });
      await expect(page.locator('.pp-canvas-field')).toHaveCount(9);
      await captureFeature(page, {
        file: shot('design-populated'), viewport: viewport.name, state: 'design-populated', locale,
      });

      await openFeatureProfile(page, { viewport: viewportMeta, locale, profileName: POPULATED_2COL_PROFILE.name });
      await expect(page.locator('.pp-canvas-layout-cell')).toHaveCount(2);
      await expect(page.locator('.pp-canvas-layout-gap')).toHaveCount(1);
      await expect(page.locator('.pp-canvas-field')).toHaveCount(9);
      await revealInInspector(page, '.pp-layout-summary[role="status"]');
      await captureFeature(page, {
        file: shot('design-populated-2col'), viewport: viewport.name, state: 'design-populated-2col', locale,
      });

      // 9. What that two-column tiling actually prints: the Live Output document of
      //    the same profile, so the printed cell can be compared with the canvas.
      await setMode(page, 'after', 'output');
      await expect(page.locator('.pp-studio__pane--output iframe[data-printops-preview-html]')).toBeVisible();
      await captureFeature(page, {
        file: shot('populated-2col-output'), viewport: viewport.name, state: 'populated-2col-output', locale,
      });
    });
  }
}

// One clean partial per run of the "after" project; the "before" project reuses
// nothing and writes nothing.
test.beforeAll(({ }, testInfo) => {
  if (testInfo.project.name !== 'after') return;
  if (existsSync(FEATURE_PARTIAL)) unlinkSync(FEATURE_PARTIAL);
});

// ── measurements.json: rows plus the summary the report reads ───────────────
test.afterAll(() => {
  if (!existsSync(FEATURE_PARTIAL)) return;
  const book = JSON.parse(readFileSync(FEATURE_PARTIAL, 'utf8')) as { states: FeatureMeasurement[] };
  const states = book.states;
  const summary = states.map((row) => ({
    file: row.file,
    viewport: row.viewport,
    locale: row.locale,
    state: row.state,
    canvasBox: row.canvasBox,
    paperBox: row.paperBox,
    paperKind: row.paperKind,
    wholeSheetFramed: row.wholeSheetFramed,
    inspectorVisibleHeight: row.inspector?.bodyVisibleHeight ?? null,
    inspectorScrollHeight: row.inspector?.bodyScrollHeight ?? null,
    inspectorOverflowPx: row.inspector?.bodyOverflowPx ?? null,
    inspectorClippedControls: row.inspectorClipping.entryCount,
    inspectorAnyControlClipped: row.inspectorClipping.anyControlClipped,
    statusBarText: row.statusBar.text,
  }));
  const manifest = {
    generatedAt: new Date().toISOString(),
    harness: 'apps/web/e2e/paper-studio-po-review.spec.ts (production build, synthetic session, mocked API, pinned locale)',
    bundle: { dir: BUNDLE_DIR.after, indexHtmlSha256: digest('after'), servedOn: 'http://127.0.0.1:4177' },
    viewports: FEATURE_VIEWPORTS.map((entry) => entry.name),
    locales: FEATURE_LOCALES,
    naming: '{vp}-{state}.png with the locale as a suffix: {vp}-{state}-{locale}.png',
    states: summary,
    measurements: states,
  };
  writeFileSync(join(FEATURE_DIR, 'measurements.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
});
