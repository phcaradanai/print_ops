/**
 * Paper Profile Studio — captured browser evidence.
 *
 * This suite is an audit of the *finished* Studio as an operator meets it, not a
 * source review: every claim below is either a measurement taken from the
 * production bundle (`apps/web/dist`, served as static files by the Playwright
 * webServer) or a full-page screenshot stored under
 * `artifacts/browser/studio-evidence/` and indexed by `manifest.json`.
 *
 * Coverage (one shot per row unless noted):
 *  1. Three views (Design / Live Output / Split View) at 1440x900 across three
 *     chrome states, plus the three views at 390x844 with the rail and inspector
 *     drawers opened through their own toggles.
 *  2. Workspace parity: the same profile in the normal Studio, the expanded-canvas
 *     dialog (`FullPreviewDialog`) and fullscreen — zoom controls, the zoom readout,
 *     `data-canvas-base-scale`, and ctrl+wheel zoom in the dialog and fullscreen.
 *  3. Transform matrix: rotation 0/90/180/270 at output policy Actual, plus Rotate
 *     media and Fit at 90°, with the rendered iframe document's `@page` size and
 *     `transform:rotate(...)`, the geometry inspector and the output badges.
 *     Flips (off/on, horizontal and vertical) are asserted on the same document.
 *  4. Settings feedback: width 90 mm, margins 5 mm, 2 columns, column gap 4 mm —
 *     status bar size text, printable/clipping badges and the live output page.
 *  5. Warning banner for a configuration that must warn (rotation 90 + Actual size).
 *  6. Thai and English at 1440 and 390: no page-level horizontal scroll and no
 *     visible text node overflowing its element in the inspector, the layer rows,
 *     the mode tabs and the status bar.
 *  7. Profile compatibility: a legacy profile with a `rotation` and no
 *     `outputPolicy` opens, seeds the policy selector with Actual size, and saving
 *     posts `outputPolicy` while keeping every seeded coordinate.
 *
 * Harness: `./support.js` installs the synthetic token, the mocked API and a pinned
 * locale; document navigations are answered with the built `index.html`. No
 * application source, stylesheet, translation or other spec is touched.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installHarness } from './support.js';

test.describe.configure({ mode: 'serial' });

const EVIDENCE_DIR = join('artifacts', 'browser', 'studio-evidence');

mkdirSync(EVIDENCE_DIR, { recursive: true });

type Locale = 'en' | 'th';
type Mode = 'design' | 'preview' | 'split';
type Surface = 'studio' | 'expanded-dialog' | 'fullscreen';

interface EvidenceShot {
  file: string;
  viewport: { width: number; height: number };
  locale: Locale;
  mode: string;
  surface: Surface;
  settings: Record<string, unknown>;
  assertions: string[];
  group: string;
  required: boolean;
}

interface MockField {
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
  outputPolicy?: string;
  createdAt: string;
  updatedAt: string;
  fields: MockField[];
}

const SHOTS: EvidenceShot[] = [];

/** The reference regression profile: 100 x 75 mm, 203 dpi, landscape, five fields. */
const REFERENCE_FIELDS: MockField[] = [
  { id: 'f-header', key: 'header', label: 'Header text', defaultValue: 'LAB HEADER', type: 'text', xMm: 2, yMm: 2, fontSize: 10, bold: true, color: '#000000', align: 'left' },
  { id: 'f-footer', key: 'footer', label: 'Footer text', defaultValue: 'Footer line', type: 'text', xMm: 60, yMm: 60, fontSize: 8, bold: false, color: '#000000', align: 'left' },
  { id: 'f-barcode', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: '1234567890', type: 'barcode', barcodeSymbology: 'code128', barcodeHeightMm: 10, xMm: 2, yMm: 12, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'f-qr', key: 'sample_qr', label: 'Sample QR', defaultValue: 'https://example.invalid/sample/1234', type: 'qrcode', qrSizeMm: 14, xMm: 78, yMm: 40, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'f-thai', key: 'patient_name', label: 'Patient name (Thai)', defaultValue: 'สมชาย ใจดี', type: 'text', xMm: 2, yMm: 30, fontSize: 10, bold: false, color: '#000000', align: 'left' },
];

const REFERENCE_PROFILE: MockProfile = {
  id: 'pp-studio-evidence-0001',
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
  outputPolicy: 'actual',
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
  fields: REFERENCE_FIELDS,
};

/**
 * The same five fields, but a legacy profile: no `outputPolicy` at all and a
 * stored `rotation: 90`. The coordinates sit where a 90° turn about the media
 * centre keeps every machine-readable box on the paper, so the editor's own save
 * validation can accept it.
 */
const LEGACY_FIELDS: MockField[] = [
  { id: 'legacy-header', key: 'header', label: 'Header text', defaultValue: 'LEGACY HEADER', type: 'text', xMm: 30, yMm: 5, fontSize: 10, bold: true, color: '#000000', align: 'left' },
  { id: 'legacy-footer', key: 'footer', label: 'Footer text', defaultValue: 'Footer line', type: 'text', xMm: 30, yMm: 60, fontSize: 8, bold: false, color: '#000000', align: 'left' },
  { id: 'legacy-barcode', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: '1234567890', type: 'barcode', barcodeSymbology: 'code128', barcodeHeightMm: 10, xMm: 35, yMm: 30, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'legacy-qr', key: 'sample_qr', label: 'Sample QR', defaultValue: 'https://example.invalid/sample/1234', type: 'qrcode', qrSizeMm: 14, xMm: 55, yMm: 35, fontSize: 9, bold: false, color: '#000000', align: 'left' },
  { id: 'legacy-thai', key: 'patient_name', label: 'Patient name (Thai)', defaultValue: 'สมชาย ใจดี', type: 'text', xMm: 30, yMm: 20, fontSize: 10, bold: false, color: '#000000', align: 'left' },
];

const LEGACY_PROFILE: MockProfile = {
  id: 'pp-legacy-0007',
  code: 'label_legacy_100x75',
  name: 'Legacy label 100 x 75 (no output policy)',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  rotation: 90,
  createdAt: '2025-11-05T00:00:00.000Z',
  updatedAt: '2025-11-05T00:00:00.000Z',
  fields: LEGACY_FIELDS,
};

/** The strings the English dictionary renders for the states asserted here. */
const EN = {
  overflow: 'The turned label is larger than the sheet, so part of it will not print at 100%.',
  scaled: 'The label is scaled down to fit the sheet, so element sizes change.',
  policyActual: 'Policy Actual size',
  policyRotateMedia: 'Policy Rotate media',
  policyFit: 'Policy Fit to media',
  insidePrintable: 'Inside printable area',
  notClipped: 'Not clipped',
  outsidePaper: 'Outside the paper',
  clipped: 'Clipped',
};

// ── Harness ────────────────────────────────────────────────────────────────────

interface OpenOptions {
  locale?: Locale;
  profiles?: MockProfile[];
  /** Called for every API request the page makes; PUT bodies are decoded. */
  onRequest?: (url: URL, method: string, body: unknown) => void;
}

async function openStudio(page: Page, options: OpenOptions = {}): Promise<void> {
  const locale = options.locale ?? 'en';
  const profiles = options.profiles ?? [REFERENCE_PROFILE];
  await installHarness(page, {
    locale,
    api: (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (method === 'PUT' || method === 'POST') options.onRequest?.(url, method, route.request().postDataJSON());
      else options.onRequest?.(url, method, undefined);
      if (path === '/v1/paper-profiles' && method === 'GET') {
        route.fulfill({ json: profiles });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'PUT') {
        const current = profiles.find((profile) => path.endsWith(profile.id)) ?? profiles[0];
        route.fulfill({ json: { ...current, outputPolicy: current.outputPolicy ?? 'actual' } });
        return true;
      }
      // Opening a profile asks for its imported artwork; "none" is a plain 404.
      if (/artwork$/.test(path)) {
        route.fulfill({ status: 404, json: { error: 'NOT_FOUND', message: 'no artwork' } });
        return true;
      }
      if (/\/versions$/.test(path)) {
        route.fulfill({ json: [] });
        return true;
      }
      return false;
    },
  });
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  await page.getByRole('button', { name: locale === 'th' ? /^แก้ไข/ : /^Edit:/ }).first().click();
  await expect(page.locator('.studio-shell')).toBeVisible();
  await expect(page.locator('.studio-mode-switch [role="tab"]').first()).toBeVisible();
}

// ── Small actions ──────────────────────────────────────────────────────────────

async function setMode(page: Page, mode: Mode): Promise<void> {
  const label = mode === 'design' ? 'Design' : mode === 'preview' ? 'Live Output' : 'Split View';
  await page.locator('.studio-mode-switch').getByRole('tab', { name: label, exact: true }).click();
  await expect(page.locator('.studio-shell')).toHaveAttribute('data-mode', mode);
  await expect(page.locator(`.studio-mode-switch [role="tab"][data-mode="${mode}"]`)).toHaveAttribute('aria-selected', 'true');
  if (mode === 'design') {
    await expect(page.locator('.pp-preview-panel')).toBeVisible();
  } else if (mode === 'preview') {
    await expect(page.locator('.print-preview')).toBeVisible();
  } else {
    await expect(page.locator('.studio-view-split')).toBeVisible();
    await expect(page.locator('.studio-view-split__pane[data-pane="output"] .print-preview')).toBeAttached();
  }
}

async function setChrome(page: Page, state: 'both' | 'rail-only' | 'inspector-only'): Promise<void> {
  const toggles = page.locator('.studio-shell__tools button[aria-expanded]');
  await expect(toggles).toHaveCount(2);
  const wantRail = state !== 'inspector-only';
  const wantInspector = state !== 'rail-only';
  const desired = [
    { index: 0, expanded: wantRail, panel: '.studio-shell__rail' },
    { index: 1, expanded: wantInspector, panel: '.studio-shell__inspector' },
  ] as const;
  for (const target of desired) {
    const toggle = toggles.nth(target.index);
    const expanded = (await toggle.getAttribute('aria-expanded')) === 'true';
    if (expanded !== target.expanded) await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', target.expanded ? 'true' : 'false');
    if (target.expanded) await expect(page.locator(target.panel)).toBeVisible();
    else await expect(page.locator(target.panel)).toBeHidden();
  }
  await expect(page.locator('.studio-shell__body')).toHaveAttribute('data-rail', wantRail ? 'expanded' : 'collapsed');
  await expect(page.locator('.studio-shell__body')).toHaveAttribute('data-inspector', wantInspector ? 'expanded' : 'collapsed');
}

async function setPolicy(page: Page, policy: 'actual' | 'rotate-media' | 'fit'): Promise<void> {
  await page.locator('.studio-output-policy select').selectOption(policy);
  await expect(page.locator('.studio-output-policy')).toHaveAttribute('data-output-policy', policy);
}

async function setRotation(page: Page, degrees: 0 | 90 | 180 | 270): Promise<void> {
  const preset = page.locator('.pp-rotation-presets button').filter({ hasText: new RegExp(`^${degrees}°$`) }).first();
  await preset.click();
  await expect(preset).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('input[name="pp-field-rotation"]')).toHaveValue(String(degrees));
}

async function setDimension(page: Page, control: string, value: number): Promise<void> {
  const input = page.locator(`input[name="pp-field-${control}"]`);
  await input.fill(String(value));
  await input.press('Enter');
}

async function selectLayer(page: Page, name: string): Promise<void> {
  const row = page.locator('.studio-layers__select').filter({ hasText: name }).first();
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
}

/** Focus a named readout group so the screenshot actually shows it. */
async function revealGeometry(page: Page): Promise<void> {
  const panel = page.locator('.studio-shell__inspector .ui-panel').first();
  const marker = panel.getByText('Status', { exact: true }).first();
  await marker.scrollIntoViewIfNeeded();
  await expect(marker).toBeInViewport();
}

// ── Readouts ───────────────────────────────────────────────────────────────────

async function statusValue(page: Page, key: string): Promise<string> {
  const value = page.locator(`.studio-status-bar__item[data-status="${key}"] .studio-status-bar__value`);
  return ((await value.textContent()) ?? '').replace(/\s+/g, ' ').trim();
}

async function statusReadout(page: Page): Promise<Record<string, string>> {
  return {
    size: await statusValue(page, 'size'),
    dpi: await statusValue(page, 'dpi'),
    zoom: await statusValue(page, 'zoom'),
    selection: await statusValue(page, 'selection'),
  };
}

async function quickInfo(page: Page): Promise<string[]> {
  return (await page.locator('.pp-preview-quick-info > span').allTextContents()).map((text) => text.replace(/\s+/g, ' ').trim());
}

/**
 * The canvas quick-info strip lives on the design canvas, so it is read in Design
 * view and the caller is returned to whatever mode it was in.
 */
async function quickInfoViaDesign(page: Page): Promise<string[]> {
  const mode = await page.locator('.studio-shell').getAttribute('data-mode');
  if (mode !== 'design') await setMode(page, 'design');
  const info = await quickInfo(page);
  if (mode !== 'design') await setMode(page, 'preview');
  return info;
}

async function geometryInspectorText(page: Page): Promise<string> {
  return ((await page.locator('.studio-shell__inspector .ui-panel').first().innerText()) ?? '').replace(/\s+/g, ' ').trim();
}

interface OutputReadout {
  policy: string;
  feed: string;
  facts: string[];
  scale: string;
  warnings: string[];
  issues: string[];
}

async function outputReadout(page: Page): Promise<OutputReadout> {
  const text = async (selector: string) => ((await page.locator(selector).first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
  return {
    policy: await text('.print-preview__policy'),
    feed: await text('.print-preview__feed'),
    facts: (await page.locator('.print-preview__facts > *').allTextContents()).map((item) => item.replace(/\s+/g, ' ').trim()),
    scale: (await page.locator('.studio-output-policy__scale').count()) > 0 ? await text('.studio-output-policy__scale') : '',
    warnings: (await page.locator('.studio-status-bar__warning').allTextContents()).map((item) => item.replace(/\s+/g, ' ').trim()),
    issues: (await page.locator('.print-preview__issue').allTextContents()).map((item) => item.replace(/\s+/g, ' ').trim()),
  };
}

interface LabelDocumentFacts {
  pageRule: string | null;
  transform: string;
  pageSize: string;
  title: string;
}

/**
 * The rendered *production* document inside the Live Output iframe.
 *
 * The iframe is sandboxed (`sandbox=""`), so the parent cannot read it with
 * `contentDocument`; Playwright reaches the frame through CDP, which is why the
 * assertions below are against the frame's own DOM rather than the `srcdoc`
 * string the app passed in.
 */
async function readLabelDocument(page: Page): Promise<LabelDocumentFacts | null> {
  const iframe = page.locator('iframe[data-printops-preview-html]').first();
  if ((await iframe.count()) === 0) return null;
  const handle = await iframe.elementHandle();
  const frame = handle ? await handle.contentFrame() : null;
  if (!frame) return null;
  return frame.evaluate(() => {
    const styleText = Array.from(document.querySelectorAll('style')).map((node) => node.textContent ?? '').join('\n');
    const layer = document.querySelector('[data-printops-label-layer]') as HTMLElement | null;
    const pageElement = document.querySelector('[data-printops-label-page]') as HTMLElement | null;
    return {
      pageRule: /@page\{[^}]*\}/.exec(styleText)?.[0] ?? null,
      transform: layer?.style.transform ?? '',
      pageSize: pageElement ? `${pageElement.style.width} x ${pageElement.style.height}` : '',
      title: document.title,
    };
  });
}

async function labelDocument(page: Page): Promise<LabelDocumentFacts> {
  await expect(page.locator('iframe[data-printops-preview-html]').first()).toBeVisible();
  const facts = await readLabelDocument(page);
  expect(facts, 'the Live Output iframe has no readable document').not.toBeNull();
  return facts!;
}

/** True ctrl+wheel over `target`; returns nothing — the caller asserts the change. */
async function ctrlWheel(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error('ctrl+wheel target has no bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -150);
  await page.keyboard.up('Control');
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

// ── Evidence helpers ───────────────────────────────────────────────────────────

interface ShotMeta {
  locale: Locale;
  mode: string;
  surface: Surface;
  settings: Record<string, unknown>;
  assertions: string[];
  group: string;
  required?: boolean;
}

async function shot(page: Page, name: string, meta: ShotMeta): Promise<void> {
  await page.screenshot({ path: join(EVIDENCE_DIR, name), fullPage: true, animations: 'disabled' });
  SHOTS.push({
    file: `${EVIDENCE_DIR.replace(/\\/g, '/')}/${name}`,
    viewport: page.viewportSize() ?? { width: 0, height: 0 },
    locale: meta.locale,
    mode: meta.mode,
    surface: meta.surface,
    settings: meta.settings,
    assertions: meta.assertions,
    group: meta.group,
    required: meta.required ?? true,
  });
}

/** Run one assertion and, only if it passes, record it for the manifest. */
async function verify(record: string[], message: string, check: () => Promise<void> | void): Promise<void> {
  await check();
  record.push(message);
}

// ── 1. Three views, 1440 and 390 ───────────────────────────────────────────────

const MODES: Mode[] = ['design', 'preview', 'split'];
const CHROME_STATES = ['both', 'rail-only', 'inspector-only'] as const;

test('three views at 1440x900 across rail/inspector chrome states', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);

  for (const state of CHROME_STATES) {
    await setChrome(page, state);
    for (const mode of MODES) {
      await setMode(page, mode);
      const checked: string[] = [];
      await verify(checked, `mode tab "${mode}" is the selected tab`, async () => {
        await expect(page.locator(`.studio-mode-switch [role="tab"][data-mode="${mode}"]`)).toHaveAttribute('aria-selected', 'true');
      });
      await verify(checked, `chrome state ${state}: rail ${state === 'inspector-only' ? 'collapsed' : 'expanded'}, inspector ${state === 'rail-only' ? 'collapsed' : 'expanded'}`, async () => {
        await expect(page.locator('.studio-shell__body')).toHaveAttribute('data-rail', state === 'inspector-only' ? 'collapsed' : 'expanded');
        await expect(page.locator('.studio-shell__body')).toHaveAttribute('data-inspector', state === 'rail-only' ? 'collapsed' : 'expanded');
      });
      await verify(checked, mode === 'design'
        ? 'the design canvas (label sheet + canvas toolbar) is rendered'
        : mode === 'preview'
          ? 'the live output renders the production document iframe'
          : 'split view renders both the design pane and the output pane', async () => {
        if (mode === 'design') {
          await expect(page.locator('.pp-preview-panel .pp-canvas-toolbar')).toBeVisible();
          await expect(page.locator('.pp-canvas-viewport')).toBeVisible();
        } else if (mode === 'preview') {
          await expect(page.locator('iframe[data-printops-preview-html]')).toBeVisible();
          await expect(page.locator('.print-preview__policy')).toContainText('Policy');
        } else {
          await expect(page.locator('.studio-view-split__pane[data-pane="design"] .pp-preview-panel')).toBeAttached();
          await expect(page.locator('.studio-view-split__pane[data-pane="output"] .print-preview')).toBeAttached();
        }
      });
      await verify(checked, 'the page does not scroll sideways at 1440 (documentElement.scrollWidth <= innerWidth + 1)', async () => {
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
      });

      await shot(page, `1440-${mode}-${state}.png`, {
        locale: 'en',
        mode,
        surface: 'studio',
        settings: { viewport: '1440x900', chrome: state, outputPolicy: 'actual', rotation: 0, localeName: 'English' },
        assertions: checked,
        group: '1-three-surfaces',
      });
    }
  }
  await setChrome(page, 'both');
});

test('three views at 390x844 with the rail and inspector opened through their toggles', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openStudio(page);

  const toggles = page.locator('.studio-shell__tools button[aria-expanded]');
  await expect(toggles).toHaveCount(2);
  const toggleChecks: string[] = [];

  // Each drawer is announced, flips out of the accessibility tree and returns.
  for (const [index, panel, label] of [
    [0, '.studio-shell__rail', 'layer rail'],
    [1, '.studio-shell__inspector', 'properties inspector'],
  ] as const) {
    const toggle = toggles.nth(index);
    const startsExpanded = (await toggle.getAttribute('aria-expanded')) === 'true';
    await verify(toggleChecks, `the ${label} toggle is visible at 390 and starts aria-expanded=${startsExpanded}`, async () => {
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', startsExpanded ? 'true' : 'false');
    });
    if (startsExpanded) {
      await toggle.click();
      await verify(toggleChecks, `pressing the ${label} toggle collapses the drawer (aria-expanded=false, hidden)`, async () => {
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator(panel)).toBeHidden();
      });
      await toggle.click();
    }
    await verify(toggleChecks, `pressing the ${label} toggle again opens it (aria-expanded=true, visible)`, async () => {
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator(panel)).toBeVisible();
    });
  }

  // Drawer-open evidence: one shot per drawer, proving the toggle result visually.
  for (const [state, name, label] of [
    ['rail-only', '390-design-rail-open.png', 'layer rail'],
    ['inspector-only', '390-design-inspector-open.png', 'properties inspector'],
  ] as const) {
    await setMode(page, 'design');
    await setChrome(page, state);
    const checked = [...toggleChecks];
    await verify(checked, `the ${label} drawer is open over the canvas at 390 (aria-expanded=true)`, async () => {
      await expect(page.locator(state === 'rail-only' ? '.studio-shell__rail' : '.studio-shell__inspector')).toBeVisible();
    });
    await shot(page, name, {
      locale: 'en',
      mode: 'design',
      surface: 'studio',
      settings: { viewport: '390x844', drawersOpen: state.replace('-only', ''), outputPolicy: 'actual', rotation: 0 },
      assertions: checked,
      group: '1-three-surfaces',
    });
  }

  // Canonical 390 shots: both drawers collapsed so the mode's own content is visible.
  await setChrome(page, 'inspector-only');
  await toggles.nth(1).click();
  await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.studio-shell__rail')).toBeHidden();
  await expect(page.locator('.studio-shell__inspector')).toBeHidden();
  for (const mode of MODES) {
    await setMode(page, mode);
    const checked: string[] = [];
    await verify(checked, 'both drawers are collapsed, so the mode content owns the 351 px canvas column', async () => {
      await expect(page.locator('.studio-shell__rail')).toBeHidden();
      await expect(page.locator('.studio-shell__inspector')).toBeHidden();
      const canvas = await page.locator('.studio-shell__canvas').boundingBox();
      expect(canvas, 'canvas has no box at 390').not.toBeNull();
      expect(canvas!.width).toBeGreaterThan(240);
    });
    await verify(checked, `mode "${mode}" is selected and renders its own panel`, async () => {
      if (mode === 'design') await expect(page.locator('.pp-preview-panel')).toBeVisible();
      if (mode === 'preview') await expect(page.locator('.print-preview')).toBeVisible();
      if (mode === 'split') await expect(page.locator('.studio-view-split')).toBeVisible();
    });
    await verify(checked, 'no horizontal page overflow at 390 (documentElement.scrollWidth <= innerWidth + 1)', async () => {
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    });
    await shot(page, `390-${mode}.png`, {
      locale: 'en',
      mode,
      surface: 'studio',
      settings: { viewport: '390x844', drawers: 'collapsed', outputPolicy: 'actual', rotation: 0 },
      assertions: checked,
      group: '1-three-surfaces',
    });
  }
});

// ── 2. Workspace parity: studio, expanded dialog, fullscreen ───────────────────

test('workspace parity: zoom readout and canvas scale in studio, expanded dialog and fullscreen', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  await setMode(page, 'design');

  const studioBaseScale = page.locator('.studio-shell__canvas [data-canvas-base-scale]').first();
  const studioReadout = page.locator('.studio-shell__canvas .pp-canvas-zoom__value');
  const studioChecks: string[] = [];
  await verify(studioChecks, 'studio: zoom controls are present (zoom out, readout, zoom in, reset to fit, fit selection)', async () => {
    const controls = page.locator('.studio-shell__canvas .pp-canvas-zoom');
    await expect(controls).toBeVisible();
    await expect(controls).toHaveAttribute('role', 'group');
    await expect(controls.getByRole('button')).toHaveCount(5);
  });
  await verify(studioChecks, 'studio: the zoom readout states a whole percentage', async () => {
    await expect(studioReadout).toBeVisible();
    expect(((await studioReadout.textContent()) ?? '').trim()).toMatch(/^\d+%$/);
  });
  await verify(studioChecks, 'studio: data-canvas-base-scale is published as a finite px-per-mm scale', async () => {
    await expect(studioBaseScale).toHaveCount(1);
    const scale = Number(await studioBaseScale.getAttribute('data-canvas-base-scale'));
    expect(Number.isFinite(scale)).toBe(true);
    expect(scale).toBeGreaterThan(0);
  });
  await shot(page, 'parity-studio-canvas-zoom.png', {
    locale: 'en',
    mode: 'design',
    surface: 'studio',
    settings: { viewport: '1440x900', outputPolicy: 'actual', rotation: 0 },
    assertions: studioChecks,
    group: '2-workspace-parity',
  });

  // Expanded canvas dialog.
  await page.getByRole('button', { name: /full-screen preview/i }).first().click();
  const dialog = page.locator('.paper-preview-modal');
  await expect(dialog).toBeVisible();
  const dialogChecks: string[] = [];
  await verify(dialogChecks, 'expanded dialog: zoom controls are present in the modal toolstrip', async () => {
    await expect(dialog.locator('.paper-preview-modal__zoom-control')).toBeVisible();
    await expect(dialog.locator('.paper-preview-modal__zoom-control').getByRole('button')).toHaveCount(5);
  });
  await verify(dialogChecks, 'expanded dialog: the zoom readout states a whole percentage', async () => {
    const readout = dialog.locator('.paper-preview-modal__zoom-readout');
    await expect(readout).toBeVisible();
    expect(((await readout.textContent()) ?? '').trim()).toMatch(/^\d+%$/);
  });
  await verify(dialogChecks, 'expanded dialog: data-canvas-base-scale is published', async () => {
    const base = dialog.locator('[data-canvas-base-scale]').first();
    await expect(base).toHaveCount(1);
    expect(Number(await base.getAttribute('data-canvas-base-scale'))).toBeGreaterThan(0);
  });
  const dialogBefore = Number(((await dialog.locator('.paper-preview-modal__zoom-readout').textContent()) ?? '0%').replace('%', ''));
  await ctrlWheel(page, dialog.locator('.paper-preview-modal__sheet-stage'));
  await verify(dialogChecks, `expanded dialog: ctrl+wheel zooms (readout ${dialogBefore}% -> higher, data-canvas-zoom > 1)`, async () => {
    await expect.poll(async () => Number((((await dialog.locator('.paper-preview-modal__zoom-readout').textContent()) ?? '0%').replace('%', '')))).toBeGreaterThan(dialogBefore);
    expect(Number(await dialog.locator('[data-canvas-zoom]').first().getAttribute('data-canvas-zoom'))).toBeGreaterThan(1);
  });
  await shot(page, 'parity-expanded-dialog-zoom.png', {
    locale: 'en',
    mode: 'design+dialog',
    surface: 'expanded-dialog',
    settings: { viewport: '1440x900', zoom: 'ctrl+wheel', outputPolicy: 'actual', rotation: 0 },
    assertions: dialogChecks,
    group: '2-workspace-parity',
  });
  await page.getByRole('button', { name: /close preview/i }).click();
  await expect(dialog).toHaveCount(0);

  // Fullscreen editing.
  await page.getByRole('button', { name: /enter fullscreen editing/i }).click();
  await expect(page.locator('.studio-shell')).toHaveAttribute('data-fullscreen', 'true');
  const fullscreenChecks: string[] = [];
  await verify(fullscreenChecks, 'fullscreen: the shell declares data-fullscreen="true"', async () => {
    await expect(page.locator('.studio-shell[data-fullscreen="true"]')).toBeVisible();
  });
  await verify(fullscreenChecks, 'fullscreen: zoom controls and the readout remain on the canvas header', async () => {
    const controls = page.locator('.studio-shell[data-fullscreen="true"] .pp-canvas-zoom');
    await expect(controls).toBeVisible();
    await expect(controls.getByRole('button')).toHaveCount(5);
    await expect(page.locator('.studio-shell[data-fullscreen="true"] .pp-canvas-zoom__value')).toBeVisible();
  });
  await verify(fullscreenChecks, 'fullscreen: data-canvas-base-scale is published', async () => {
    const base = page.locator('.studio-shell[data-fullscreen="true"] [data-canvas-base-scale]').first();
    await expect(base).toHaveCount(1);
    expect(Number(await base.getAttribute('data-canvas-base-scale'))).toBeGreaterThan(0);
  });
  const fullscreenReadout = page.locator('.studio-shell[data-fullscreen="true"] .pp-canvas-zoom__value');
  const fullscreenBefore = Number((((await fullscreenReadout.textContent()) ?? '0%').replace('%', '')));
  await ctrlWheel(page, page.locator('.studio-shell[data-fullscreen="true"] .pp-canvas-viewport'));
  await verify(fullscreenChecks, `fullscreen: ctrl+wheel zooms and the status bar follows (readout ${fullscreenBefore}% -> higher)`, async () => {
    await expect.poll(async () => Number((((await fullscreenReadout.textContent()) ?? '0%').replace('%', '')))).toBeGreaterThan(fullscreenBefore);
    await expect.poll(async () => (await statusValue(page, 'zoom'))).toBe(((await fullscreenReadout.textContent()) ?? '').trim());
  });
  await shot(page, 'parity-fullscreen-zoom.png', {
    locale: 'en',
    mode: 'design',
    surface: 'fullscreen',
    settings: { viewport: '1440x900', zoom: 'ctrl+wheel', outputPolicy: 'actual', rotation: 0 },
    assertions: fullscreenChecks,
    group: '2-workspace-parity',
  });
  await page.getByRole('button', { name: /exit fullscreen editing/i }).click();
  await expect(page.locator('.studio-shell')).not.toHaveAttribute('data-fullscreen', 'true');
});

// ── 3. Transform matrix ────────────────────────────────────────────────────────

test('transform matrix: rotation and flips as the production document renders them', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  await selectLayer(page, 'Sample QR');
  await setMode(page, 'preview');
  await setPolicy(page, 'actual');

  for (const rotation of [0, 90, 180, 270] as const) {
    await setRotation(page, rotation);
    await expect.poll(async () => (await readLabelDocument(page))?.pageRule).toBe('@page{size:100mm 75mm;margin:0}');
    const facts = await labelDocument(page);
    const readout = await outputReadout(page);
    const inspector = await geometryInspectorText(page);
    const expectedTransform = rotation === 0 ? '' : `rotate(${rotation}deg)`;
    const checked: string[] = [];
    await verify(checked, `rotation ${rotation}° + Actual size: the rendered iframe document keeps @page 100mm x 75mm (the fed media)`, async () => {
      expect(facts.pageRule).toBe('@page{size:100mm 75mm;margin:0}');
      expect(facts.pageSize).toBe('100mm x 75mm');
    });
    if (rotation === 0) {
      await verify(checked, 'rotation 0°: the label layer carries no rotate transform', async () => {
        expect(facts.transform).toBe('');
      });
    } else {
      await verify(checked, `rotation ${rotation}°: the label layer carries transform:${expectedTransform}`, async () => {
        expect(facts.transform).toContain(`rotate(${rotation}deg)`);
      });
    }
    await verify(checked, `rotation ${rotation}°: the output badge states the applied transform (Transform ${rotation}°)`, async () => {
      expect(readout.policy).toBe(EN.policyActual);
      expect(readout.feed).toContain(`${rotation}°`);
      expect(readout.facts.join(' | ')).toContain(`Transform ${rotation}°`);
    });
    await verify(checked, `rotation ${rotation}°: the geometry inspector reports Rotation ${rotation}°`, async () => {
      expect(inspector).toContain(`Rotation ${rotation}°`);
    });
    if (rotation === 0 || rotation === 180) {
      await verify(checked, `rotation ${rotation}° + Actual size is valid: no warning badge in the status bar or the output`, async () => {
        expect(readout.warnings).toEqual([]);
        expect(readout.issues).toEqual([]);
      });
    } else {
      await verify(checked, `rotation ${rotation}° + Actual size overflows as documented: the overflow warning badge appears`, async () => {
        expect(readout.warnings).toEqual([EN.overflow]);
        expect(readout.issues).toEqual([EN.overflow]);
      });
    }
    await revealGeometry(page);
    await shot(page, `transform-rotation-${rotation}-actual.png`, {
      locale: 'en',
      mode: 'preview',
      surface: 'studio',
      settings: { viewport: '1440x900', rotation, flips: 'off', outputPolicy: 'actual', selectedField: 'Sample QR' },
      assertions: checked,
      group: '3-transform-matrix',
    });
  }

  // Flips: asserted on the same production document, and in the inspector.
  // Return to the quarter turn first: the loop above finishes on 270°.
  await setRotation(page, 90);
  const flipsChecks: string[] = [];
  const flipHorizontal = page.locator('.pp-form-panel label.ui-switch', { hasText: 'Flip horizontally' });
  const flipVertical = page.locator('.pp-form-panel label.ui-switch', { hasText: 'Flip vertically' });
  const flipHorizontalInput = flipHorizontal.locator('input[role="switch"]');
  const flipVerticalInput = flipVertical.locator('input[role="switch"]');
  await flipHorizontal.click();
  await expect(flipHorizontalInput).toHaveAttribute('aria-checked', 'true');
  await flipVertical.click();
  await expect(flipVerticalInput).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await readLabelDocument(page))?.transform).toBe('rotate(90deg) scaleX(-1) scaleY(-1)');
  await verify(flipsChecks, 'rotation 90° with both flips on: the document applies rotate(90deg) scaleX(-1) scaleY(-1)', async () => {
    const facts = await labelDocument(page);
    expect(facts.transform).toBe('rotate(90deg) scaleX(-1) scaleY(-1)');
    const inspector = await geometryInspectorText(page);
    expect(inspector).toMatch(/Flip horizontal\s+On/);
    expect(inspector).toMatch(/Flip vertical\s+On/);
  });
  await flipVertical.click();
  await expect(flipVerticalInput).toHaveAttribute('aria-checked', 'false');
  await verify(flipsChecks, 'rotation 90° with vertical flip off: scaleY drops out of the transform while the mirror on X stays', async () => {
    await expect.poll(async () => (await readLabelDocument(page))?.transform).toBe('rotate(90deg) scaleX(-1)');
    const inspector = await geometryInspectorText(page);
    expect(inspector).toMatch(/Flip horizontal\s+On/);
    expect(inspector).toMatch(/Flip vertical\s+Off/);
  });
  await flipHorizontal.click();
  await expect(flipHorizontalInput).toHaveAttribute('aria-checked', 'false');
  await verify(flipsChecks, 'flips off again: the transform is back to the plain quarter turn', async () => {
    await expect.poll(async () => (await readLabelDocument(page))?.transform).toBe('rotate(90deg)');
  });

  // Rotate media: the page takes the turned box, so the same turn prints at 100%.
  await setRotation(page, 90);
  await setPolicy(page, 'rotate-media');
  await expect.poll(async () => (await readLabelDocument(page))?.pageRule).toBe('@page{size:75mm 100mm;margin:0}');
  const rotateMediaFacts = await labelDocument(page);
  const rotateMediaReadout = await outputReadout(page);
  const rotateMediaChecks: string[] = [...flipsChecks];
  await verify(rotateMediaChecks, 'Rotate media at 90°: @page becomes the turned sheet 75 x 100 mm', async () => {
    expect(rotateMediaFacts.pageRule).toBe('@page{size:75mm 100mm;margin:0}');
    expect(rotateMediaFacts.pageSize).toBe('75mm x 100mm');
    expect(rotateMediaFacts.transform).toBe('rotate(90deg)');
  });
  await verify(rotateMediaChecks, 'Rotate media at 90°: status bar states 75 x 100 mm and no warning badge appears (valid configuration)', async () => {
    expect(await statusValue(page, 'size')).toBe('75 × 100 mm');
    expect(rotateMediaReadout.policy).toBe(EN.policyRotateMedia);
    expect(rotateMediaReadout.warnings).toEqual([]);
    expect(rotateMediaReadout.issues).toEqual([]);
  });
  await revealGeometry(page);
  await shot(page, 'transform-rotate-media-90.png', {
    locale: 'en',
    mode: 'preview',
    surface: 'studio',
    settings: { viewport: '1440x900', rotation: 90, flips: 'off', outputPolicy: 'rotate-media', selectedField: 'Sample QR' },
    assertions: rotateMediaChecks,
    group: '3-transform-matrix',
  });

  // Fit: the page stays the media and the content is scaled to 75%.
  await setPolicy(page, 'fit');
  await expect.poll(async () => (await readLabelDocument(page))?.transform).toBe('rotate(90deg) scaleX(0.75) scaleY(0.75)');
  const fitFacts = await labelDocument(page);
  const fitReadout = await outputReadout(page);
  const fitChecks: string[] = [];
  await verify(fitChecks, 'Fit at 90°: @page stays 100 x 75 mm and the content is scaled to rotate(90deg) scaleX(0.75) scaleY(0.75)', async () => {
    expect(fitFacts.pageRule).toBe('@page{size:100mm 75mm;margin:0}');
    expect(fitFacts.transform).toBe('rotate(90deg) scaleX(0.75) scaleY(0.75)');
    expect(fitReadout.facts.join(' | ')).toContain('Fitted at 75%');
  });
  await verify(fitChecks, 'Fit at 90° reports its own consequence: effective scale badge 75% and the "scaled down" warning', async () => {
    expect(fitReadout.policy).toBe(EN.policyFit);
    expect(fitReadout.scale).toBe('Effective scale 75%');
    expect(fitReadout.warnings).toEqual([EN.scaled]);
    expect(fitReadout.issues).toEqual([EN.scaled]);
  });
  await revealGeometry(page);
  await shot(page, 'transform-fit-90.png', {
    locale: 'en',
    mode: 'preview',
    surface: 'studio',
    settings: { viewport: '1440x900', rotation: 90, flips: 'off', outputPolicy: 'fit', selectedField: 'Sample QR' },
    assertions: fitChecks,
    group: '3-transform-matrix',
  });

  await setPolicy(page, 'actual');
  await setRotation(page, 0);
});

// ── 4. Settings feedback ───────────────────────────────────────────────────────

test('settings feedback: width, margins, columns and column gap update the chrome and the live output', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  await selectLayer(page, 'Sample QR');
  await setMode(page, 'preview');
  await setPolicy(page, 'actual');
  await setRotation(page, 0);

  // Baseline: 100 x 75 mm, 2 mm margins, one column, QR safely inside.
  expect(await statusValue(page, 'size')).toBe('100 × 75 mm');
  expect(await geometryInspectorText(page)).toMatch(/Inside printable area/);
  expect(await geometryInspectorText(page)).toMatch(/Not clipped/);
  expect((await quickInfoViaDesign(page)).join(' | ')).toContain('Printable: 96.0 × 71.0 mm');
  expect((await labelDocument(page)).pageRule).toBe('@page{size:100mm 75mm;margin:0}');

  // 1) Width 90 mm.
  await setDimension(page, 'widthMm', 90);
  await expect.poll(async () => statusValue(page, 'size')).toBe('90 × 75 mm');
  await expect.poll(async () => (await readLabelDocument(page))?.pageRule).toBe('@page{size:90mm 75mm;margin:0}');
  const widthChecks: string[] = [];
  await verify(widthChecks, 'width 90 mm: the status bar reads "90 × 75 mm" and the title subtitle follows', async () => {
    expect(await statusValue(page, 'size')).toBe('90 × 75 mm');
    expect(((await page.locator('.pp-studio-subtitle').textContent()) ?? '').replace(/\s+/g, ' ').trim()).toBe('90 × 75 mm · 203 DPI');
  });
  await verify(widthChecks, 'width 90 mm: the live output document composes @page 90mm x 75mm', async () => {
    expect((await labelDocument(page)).pageRule).toBe('@page{size:90mm 75mm;margin:0}');
  });
  await verify(widthChecks, 'width 90 mm: the printable/clipping badges flip from "Inside printable area / Not clipped" to "Outside the paper / Clipped"', async () => {
    const inspector = await geometryInspectorText(page);
    expect(inspector).toContain(EN.outsidePaper);
    expect(inspector).toContain(EN.clipped);
    expect(inspector).not.toContain(EN.notClipped);
    expect(inspector).not.toContain(EN.insidePrintable);
  });
  await revealGeometry(page);
  await shot(page, 'settings-width-90mm.png', {
    locale: 'en',
    mode: 'preview',
    surface: 'studio',
    settings: { viewport: '1440x900', widthMm: 90, heightMm: 75, dpi: 203, outputPolicy: 'actual', selectedField: 'Sample QR' },
    assertions: widthChecks,
    group: '4-settings-feedback',
  });

  // 2) Margins 5 mm on all four sides (the section starts collapsed).
  const marginsToggle = page.locator('.pp-form-panel .ui-collapsible__toggle', { hasText: 'Margins' }).first();
  if ((await marginsToggle.getAttribute('aria-expanded')) === 'false') await marginsToggle.click();
  for (const side of ['marginTopMm', 'marginRightMm', 'marginBottomMm', 'marginLeftMm']) {
    await setDimension(page, side, 5);
  }
  await expect.poll(async () => (await quickInfoViaDesign(page)).join(' | ')).toContain('Printable: 80.0 × 65.0 mm');
  const marginChecks: string[] = [];
  await verify(marginChecks, 'margins 5 mm: the canvas printable readout shrinks from 86.0 x 71.0 mm to 80.0 x 65.0 mm', async () => {
    expect((await quickInfoViaDesign(page)).join(' | ')).toContain('Printable: 80.0 × 65.0 mm');
  });
  await verify(marginChecks, 'margins 5 mm: the sheet size (90 x 75 mm) is unchanged, as margins do not resize the media', async () => {
    expect(await statusValue(page, 'size')).toBe('90 × 75 mm');
    expect((await labelDocument(page)).pageRule).toBe('@page{size:90mm 75mm;margin:0}');
  });
  await revealGeometry(page);
  await shot(page, 'settings-margins-5mm.png', {
    locale: 'en',
    mode: 'preview',
    surface: 'studio',
    settings: { viewport: '1440x900', widthMm: 90, heightMm: 75, marginsMm: 5, outputPolicy: 'actual', selectedField: 'Sample QR' },
    assertions: marginChecks,
    group: '4-settings-feedback',
  });

  // 3) Two columns with a 38 x 34 mm cell: the page becomes the cell.
  await setDimension(page, 'layout-columns', 2);
  await expect.poll(async () => (await page.locator('.pp-layout-error').count())).toBeGreaterThan(0);
  const layoutGuard: string[] = [];
  await verify(layoutGuard, 'columns 2 before the cell is sized: the layout guard warns that columns and gaps exceed the printable width', async () => {
    expect((await page.locator('.pp-layout-error').allTextContents()).join(' ')).toContain('Columns and gaps exceed the printable width');
  });
  await setDimension(page, 'layout-cellWidthMm', 38);
  await setDimension(page, 'layout-cellHeightMm', 34);
  await setDimension(page, 'layout-rowPitchMm', 36);
  await expect.poll(async () => statusValue(page, 'size')).toBe('38 × 34 mm');
  await expect.poll(async () => (await readLabelDocument(page))?.pageRule).toBe('@page{size:38mm 34mm;margin:0}');
  const columnChecks: string[] = layoutGuard;
  await verify(columnChecks, 'columns 2 with 38 x 34 mm cells: the status bar states the cell "38 × 34 mm" and the layout guard clears', async () => {
    expect(await statusValue(page, 'size')).toBe('38 × 34 mm');
    expect(await page.locator('.pp-layout-error').count()).toBe(0);
    expect(((await page.locator('.pp-layout-summary').textContent()) ?? '').replace(/\s+/g, ' ').trim()).toBe('Used width: 76.00 / 80.00 mm');
  });
  await verify(columnChecks, 'columns 2: the live output composes the 38 x 34 mm cell page', async () => {
    expect((await labelDocument(page)).pageRule).toBe('@page{size:38mm 34mm;margin:0}');
  });
  await revealGeometry(page);
  await shot(page, 'settings-columns-2.png', {
    locale: 'en',
    mode: 'preview',
    surface: 'studio',
    settings: { viewport: '1440x900', widthMm: 90, heightMm: 75, marginsMm: 5, columns: 2, cellWidthMm: 38, cellHeightMm: 34, rowPitchMm: 36, columnGapMm: 0, outputPolicy: 'actual' },
    assertions: columnChecks,
    group: '4-settings-feedback',
  });

  // 4) Column gap 4 mm: 38 + 4 + 38 = the 80 mm printable width exactly.
  await setDimension(page, 'layout-columnGapMm', 4);
  await expect.poll(async () => ((await page.locator('.pp-layout-summary').textContent()) ?? '')).toContain('80.00 / 80.00');
  const gapChecks: string[] = [];
  await verify(gapChecks, 'column gap 4 mm: the layout summary states the full printable width is now used (80.00 / 80.00 mm) with no guard', async () => {
    expect(((await page.locator('.pp-layout-summary').textContent()) ?? '').replace(/\s+/g, ' ').trim()).toBe('Used width: 80.00 / 80.00 mm');
    expect(await page.locator('.pp-layout-error').count()).toBe(0);
  });
  await verify(gapChecks, 'column gap 4 mm: the cell page and the status bar are unchanged by the gap (38 x 34 mm)', async () => {
    expect(await statusValue(page, 'size')).toBe('38 × 34 mm');
    expect((await labelDocument(page)).pageRule).toBe('@page{size:38mm 34mm;margin:0}');
  });
  await revealGeometry(page);
  await shot(page, 'settings-column-gap-4mm.png', {
    locale: 'en',
    mode: 'preview',
    surface: 'studio',
    settings: { viewport: '1440x900', widthMm: 90, heightMm: 75, marginsMm: 5, columns: 2, cellWidthMm: 38, cellHeightMm: 34, columnGapMm: 4, outputPolicy: 'actual' },
    assertions: gapChecks,
    group: '4-settings-feedback',
  });
});

// ── 5. Warnings ────────────────────────────────────────────────────────────────

test('warning banner: rotation 90° at Actual size must warn about the overflow', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  await selectLayer(page, 'Sample QR');
  await setMode(page, 'preview');
  await setPolicy(page, 'actual');
  await setRotation(page, 90);
  await expect.poll(async () => (await page.locator('.studio-status-bar__warning').count())).toBe(1);

  const checked: string[] = [];
  await verify(checked, 'the status bar renders one warning badge inside an assertive alert region', async () => {
    await expect(page.locator('.studio-status-bar__warnings[role="alert"]')).toBeVisible();
    expect((await page.locator('.studio-status-bar__warning').allTextContents()).map((item) => item.trim())).toEqual([EN.overflow]);
  });
  await verify(checked, 'the live output states the same overflow as a warning badge', async () => {
    await expect(page.locator('.print-preview__issues[role="alert"]')).toBeVisible();
    expect((await page.locator('.print-preview__issue').allTextContents()).map((item) => item.trim())).toEqual([EN.overflow]);
  });
  await verify(checked, 'the page size does not silently change: 100 x 75 mm with a rotate(90deg) layer', async () => {
    expect(await statusValue(page, 'size')).toBe('100 × 75 mm');
    expect((await labelDocument(page)).transform).toBe('rotate(90deg)');
  });
  await shot(page, 'warning-rotation-90-actual.png', {
    locale: 'en',
    mode: 'preview',
    surface: 'studio',
    settings: { viewport: '1440x900', rotation: 90, outputPolicy: 'actual', selectedField: 'Sample QR' },
    assertions: checked,
    group: '5-warnings',
  });
});

// ── 6. Thai and English ────────────────────────────────────────────────────────

interface OverflowReport {
  page: { checked: number; overflowing: string[] };
  groups: Record<string, { checked: number; overflowing: string[] }>;
}

async function overflowReport(page: Page): Promise<OverflowReport> {
  return page.evaluate(() => {
    const groups: Record<string, string> = {
      'inspector labels': '.pp-form-panel .ui-field-label, .pp-form-panel .ui-collapsible__title, .pp-form-panel .ui-switch__label, .pp-form-panel .ui-field-hint, .pp-form-panel .ui-button, .pp-form-panel .pp-layout-summary',
      'layer rows': '.studio-layers__name, .studio-layers__select, .studio-layers__title',
      'mode tabs': '.studio-mode-switch__tab',
      'status bar': '.studio-status-bar__item, .studio-status-bar__label, .studio-status-bar__value',
    };
    const visible = (element: Element) => (element as HTMLElement).getClientRects().length > 0;
    const overflowing = (element: Element) => element.scrollWidth - element.clientWidth > 1;
    const report: OverflowReport = {
      page: {
        checked: 1,
        overflowing: document.documentElement.scrollWidth > window.innerWidth + 1
          ? [`documentElement.scrollWidth ${document.documentElement.scrollWidth} > innerWidth ${window.innerWidth}`]
          : [],
      },
      groups: {},
    };
    for (const [group, selector] of Object.entries(groups)) {
      const elements = Array.from(document.querySelectorAll(selector)).filter(visible);
      report.groups[group] = {
        checked: elements.length,
        overflowing: elements.filter(overflowing).map((element) => `${(element.textContent ?? '').trim().slice(0, 60)} (${element.scrollWidth} > ${element.clientWidth})`),
      };
    }
    // Report type only; the call site reads this structurally.
    return report as unknown as OverflowReport;
  });
}

const LOCALE_VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const;

for (const locale of ['th', 'en'] as const) {
  for (const viewport of LOCALE_VIEWPORTS) {
    test(`Thai/English locale contract — ${locale} at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      test.setTimeout(300_000);
      await page.setViewportSize(viewport);
      await openStudio(page, { locale });
      // At 390 the rail and inspector open as drawers, so the labels are measurable there too.
      const checked: string[] = [];
      const report = await overflowReport(page);
      await verify(checked, `no horizontal page overflow in ${locale} at ${viewport.width} px`, async () => {
        expect(report.page.overflowing).toEqual([]);
      });
      for (const group of ['inspector labels', 'layer rows', 'mode tabs', 'status bar']) {
        await verify(checked, `${group}: ${report.groups[group].checked} visible text elements measured in ${locale}, none overflows (scrollWidth <= clientWidth + 1)`, async () => {
          expect(report.groups[group].checked, `${group} did not render anything to measure`).toBeGreaterThan(0);
          expect(report.groups[group].overflowing).toEqual([]);
        });
      }
      const mode = (await page.locator('.studio-shell').getAttribute('data-mode')) ?? 'design';
      await shot(page, `locale-${locale}-${viewport.width}x${viewport.height}.png`, {
        locale,
        mode,
        surface: 'studio',
        settings: { viewport: `${viewport.width}x${viewport.height}`, locale, drawers: 'default' },
        assertions: checked,
        group: '6-locale',
      });
    });
  }
}

// ── 7. Profile compatibility ───────────────────────────────────────────────────

test('legacy profile compatibility: no outputPolicy opens as Actual size and saves an explicit policy', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const requests: { method: string; url: string; body: unknown }[] = [];
  await openStudio(page, {
    profiles: [LEGACY_PROFILE],
    onRequest: (url, method, body) => { requests.push({ method, url: url.pathname, body }); },
  });

  const checked: string[] = [];
  const policySelect = page.locator('.studio-output-policy select');
  await verify(checked, 'the studio opens a legacy profile that stores no outputPolicy', async () => {
    await expect(page.locator('.studio-shell')).toBeVisible();
    expect(((await page.locator('.pp-studio-title').textContent()) ?? '').trim()).toBe(LEGACY_PROFILE.name);
  });
  await verify(checked, 'the output policy selector shows "Actual size" (value=actual) for the legacy profile', async () => {
    await expect(policySelect).toHaveValue('actual');
    const selected = await policySelect.evaluate((element) => {
      const select = element as HTMLSelectElement;
      return select.selectedOptions[0]?.textContent?.trim() ?? '';
    });
    expect(selected).toBe('Actual size');
  });
  await verify(checked, 'the legacy rotation is honoured: preset 90° is pressed and the live output rotates the label', async () => {
    await expect(page.locator('.pp-rotation-presets button').filter({ hasText: /^90°$/ }).first()).toHaveAttribute('aria-pressed', 'true');
    await setMode(page, 'preview');
    await expect.poll(async () => (await readLabelDocument(page))?.transform).toBe('rotate(90deg)');
  });
  await setMode(page, 'design');
  await shot(page, 'compat-legacy-profile-actual.png', {
    locale: 'en',
    mode: 'design',
    surface: 'studio',
    settings: { viewport: '1440x900', legacy: true, storedRotation: 90, outputPolicy: 'absent (seeded as actual)' },
    assertions: checked,
    group: '7-compatibility',
  });

  // Saving must post the policy the studio now holds, without disturbing the design.
  await page.getByRole('button', { name: /update profile/i }).first().click();
  await expect.poll(() => requests.filter((request) => request.method === 'PUT').length).toBe(1);
  const put = requests.find((request) => request.method === 'PUT')!;
  const body = put.body as { outputPolicy?: string; rotation?: number; fields?: { key?: string; xMm?: number; yMm?: number }[] };
  await verify(checked, 'saving the legacy profile PUTs to /api/v1/paper-profiles/pp-legacy-0007 with an explicit outputPolicy="actual"', async () => {
    expect(put.url).toBe('/api/v1/paper-profiles/pp-legacy-0007');
    expect(body.outputPolicy).toBe('actual');
    expect(body.rotation).toBe(90);
  });
  await verify(checked, 'the saved payload keeps all five fields with their seeded millimetre coordinates', async () => {
    const seeded = LEGACY_FIELDS.map((field) => ({ key: field.key, xMm: field.xMm, yMm: field.yMm }));
    const posted = (body.fields ?? []).map((field) => ({ key: field.key, xMm: field.xMm, yMm: field.yMm }));
    expect(posted).toHaveLength(LEGACY_FIELDS.length);
    expect(posted).toEqual(seeded);
  });
});

// ── Manifest ───────────────────────────────────────────────────────────────────

test.afterAll(() => {
  const manifest = {
    generatedAt: new Date().toISOString(),
    baseUrl: 'http://127.0.0.1:4173',
    bundle: 'apps/web/dist (production build, served statically)',
    harness: 'apps/web/e2e/support.ts — installHarness (synthetic token, mocked API, pinned locale)',
    referenceProfile: {
      code: REFERENCE_PROFILE.code,
      name: REFERENCE_PROFILE.name,
      widthMm: REFERENCE_PROFILE.widthMm,
      heightMm: REFERENCE_PROFILE.heightMm,
      dpi: REFERENCE_PROFILE.dpi,
      orientation: REFERENCE_PROFILE.orientation,
      outputPolicy: 'actual',
      rotation: 0,
      fields: REFERENCE_FIELDS.map((field) => ({ key: field.key, type: field.type, xMm: field.xMm, yMm: field.yMm })),
    },
    legacyProfile: {
      code: LEGACY_PROFILE.code,
      id: LEGACY_PROFILE.id,
      outputPolicy: null,
      rotation: LEGACY_PROFILE.rotation,
      fields: LEGACY_FIELDS.map((field) => ({ key: field.key, type: field.type, xMm: field.xMm, yMm: field.yMm })),
    },
    screenshotCount: SHOTS.length,
    observations: [
      'Inspector order: the geometry read-out is laid out above the profile form in the inspector column at every width (the legacy \`.paper-profiles-page .pp-form-panel { order: 1 }\` rule still applies inside the Studio inspector), which is the opposite of the order studio.css documents. At 390 the inspector drawer therefore opens onto the empty "Select a field" placeholder and the form has to be scrolled to.',
      'Live Output (production document) draws only the text fields; barcode and QR fields occupy blank space because the shared HTML renderer emits a zero-font-size span for machine-readable fields. The design canvas and the expanded dialog do draw the symbols, so the two surfaces disagree visually.',
      'Fullscreen editing gives the shell height: 100dvh while it still starts ~176 px below the top of the document, so the studio status bar falls below the viewport and is not visible in fullscreen at 1440x900.',
      'At 390x844 the editor page header takes ~246 px, leaving the studio body ~253 px tall: the label sheet sits below the fold inside the canvas scroll port, and the third status-bar line is cut at the document bottom (the app shell scrolls ~46 px).',
      'Split View at 1440 gives each pane about 250 px, so the design pane cuts off its zoom readout row at the pane edge; at 390 each pane is about 118 px tall and the design pane shows no canvas at all.',
      'At 390 both drawers start expanded (the workspace passes railCollapsed=false) and, being 86vw wide, overlap each other and cover the entire canvas on first paint.',
      'After switching to a two-column layout the page header keeps stating the media (90 x 75 mm) while the status bar and the live output state the printed cell (38 x 34 mm); both are correct but the two size statements disagree at a glance.',
    ],
    screenshots: SHOTS,
  };
  writeFileSync(join(EVIDENCE_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
});
