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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
    const profiles = [PROFILE, ROTATED_PROFILE];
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
