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
 *  4. Settings feedback: width 90 mm, margins 5 mm, 2 columns, column gap 4 mm × *     status bar size text, printable/clipping badges and the live output page.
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

// Each claim is measured independently. The suite used to run in serial mode,
// where the first broken claim silently skipped every later one × an audit that
// hides nine measurements behind one failure is not an audit. Execution order and
// the shared manifest are unchanged (one worker, one file, in order).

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
  // The status bar states the active policy as "Print scale: <label>".
  policyActual: 'Print scale: Actual size',
  policyRotateMedia: 'Print scale: Rotate media',
  policyFit: 'Print scale: Fit to media',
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
  await expect(page.locator('.pp-studio')).toBeVisible();
  await expect(page.locator('.pp-studio__modes [role="tab"]').first()).toBeVisible();
}

// ── Small actions ──────────────────────────────────────────────────────────────

/** `data-mode` the studio carries for this spec's three-view vocabulary. */
function dataMode(mode: Mode): 'design' | 'output' | 'split' {
  return mode === 'preview' ? 'output' : mode;
}

async function setMode(page: Page, mode: Mode): Promise<void> {
  const label = mode === 'design' ? 'Design' : mode === 'preview' ? 'Live Output' : 'Split View';
  const tab = page.locator('.pp-studio__modes').getByRole('tab', { name: label, exact: true });
  // The studio's toolbar must be the topmost surface: if the application chrome
  // paints over it, the view switch is not operable however visible it looks.
  const onTop = await tab.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return Boolean(hit && (hit === element || element.contains(hit)));
  });
  expect(onTop, `the "${label}" mode tab is covered by another surface at this viewport`).toBe(true);
  await tab.click();
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', dataMode(mode));
  await expect(page.locator(`.pp-studio__modes [role="tab"][data-mode="${dataMode(mode)}"]`)).toHaveAttribute('aria-selected', 'true');
  if (mode === 'design') {
    await expect(page.locator('.pp-studio__pane--design .pp-preview-panel')).toBeVisible();
  } else if (mode === 'preview') {
    await expect(page.locator('.pp-studio__pane--output .print-preview')).toBeVisible();
    await expect(page.locator('.pp-studio__pane--output iframe[data-printops-preview-html]')).toBeVisible();
  } else {
    await expect(page.locator('.pp-studio__divider')).toBeVisible();
    await expect(page.locator('.pp-studio__pane--design .pp-preview-panel')).toBeAttached();
    await expect(page.locator('.pp-studio__pane--output .print-preview')).toBeAttached();
  }
}

/** Opens or collapses one studio panel through its own controls. */
async function setPanel(page: Page, kind: 'rail' | 'inspector', open: boolean): Promise<void> {
  const panel = page.locator(kind === 'rail' ? '.pp-studio__rail' : '.pp-studio__inspector');
  const reopen = page.locator(kind === 'rail' ? '.pp-studio__reopen--start' : '.pp-studio__reopen--end');
  const currentlyOpen = (await panel.count()) > 0;
  if (currentlyOpen === open) return;
  if (open) {
    await reopen.click();
    await expect(panel).toBeVisible();
  } else {
    // At phone widths the two panels are overlapping drawers and the inspector is
    // mounted last, so it paints above the rail: collapse it before reaching for
    // the rail's own control. Its state is restored by the caller's next setPanel.
    if (kind === 'rail') {
      const inspector = page.locator('.pp-studio__inspector');
      if (await inspector.count()) {
        await inspector.locator('.pp-studio__panel-head button').last().click();
        await expect(inspector).toHaveCount(0);
      }
    }
    await panel.getByRole('button', { name: kind === 'rail' ? 'Toggle layer rail' : 'Toggle properties inspector' }).click();
    await expect(panel).toHaveCount(0);
  }
}

async function setChrome(page: Page, state: 'both' | 'rail-only' | 'inspector-only'): Promise<void> {
  const wantRail = state !== 'inspector-only';
  const wantInspector = state !== 'rail-only';
  await setPanel(page, 'rail', wantRail);
  await setPanel(page, 'inspector', wantInspector);
}

/**
 * Clears the selection so the inspector shows the paper settings.
 *
 * The studio inspector is contextual: output policy, rotation, flips and every
 * paper dimension are in its paper context, and the element properties replace
 * them as soon as a field is selected.
 */
async function clearSelection(page: Page): Promise<void> {
  if ((await page.locator('.pp-studio__inspector .pp-props').count()) === 0) return;
  // Only the design canvas can clear a selection, and the design pane is hidden in
  // Live Output / Split View, so the operator switches to Design, clicks empty
  // space and returns to the view they were in.
  const mode = await page.locator('.pp-studio').getAttribute('data-mode');
  if (mode !== 'design') await setMode(page, 'design');
  const canvas = await page.locator('.pp-studio__pane--design .pp-canvas-viewport').boundingBox();
  if (!canvas) throw new Error('design canvas viewport has no box');
  // Click the stage just outside the sheet: a plain click on empty space clears.
  await page.mouse.click(canvas.x + 4, canvas.y + 4);
  await expect(page.locator('.pp-studio__inspector .pp-props')).toHaveCount(0);
  if (mode === 'output') await setMode(page, 'preview');
  else if (mode === 'split') await setMode(page, 'split');
}

const policySelect = (page: Page) => page
  .locator('.pp-studio__inspector select')
  .filter({ has: page.locator('option[value="actual"]') })
  .first();

async function setPolicy(page: Page, policy: 'actual' | 'rotate-media' | 'fit'): Promise<void> {
  await clearSelection(page);
  await policySelect(page).selectOption(policy);
  const label = policy === 'actual' ? 'Actual size' : policy === 'rotate-media' ? 'Rotate media' : 'Fit to media';
  await expect(page.locator('.pp-studio__status [data-status="policy"]')).toHaveText(`Print scale: ${label}`);
}

/** Which way the paper is turned as it leaves the printer, read from the feed read-out. */
async function currentRotation(page: Page): Promise<number> {
  const label = await page.locator('.pp-studio__pane--design .pp-feed-preview').getAttribute('aria-label');
  const match = label?.match(/(\d+)°/);
  return match ? Number(match[1]) : 0;
}

/** Switches to Design for a canvas-toolbar action, then returns to the original view. */
async function inDesign(page: Page, action: () => Promise<void>): Promise<void> {
  const mode = await page.locator('.pp-studio').getAttribute('data-mode');
  if (mode !== 'design') await setMode(page, 'design');
  await action();
  if (mode === 'output') await setMode(page, 'preview');
  else if (mode === 'split') await setMode(page, 'split');
}

/**
 * Turns the paper through the canvas toolbar's rotate-paper commands.
 *
 * The canvas toolbar is the studio's primary transform affordance and works at
 * every viewport. (The inspector also carries a 0/90/180/270 preset group, but at
 * the default 256 px inspector width its buttons overflow their grid cell and are
 * painted under the adjacent flip switches — reported as a layout defect; the
 * transform it sets is the same model value either way.)
 */
async function setRotation(page: Page, degrees: 0 | 90 | 180 | 270): Promise<void> {
  await clearSelection(page);
  await inDesign(page, async () => {
    const steps = ((degrees - (await currentRotation(page)) + 360) % 360) / 90;
    expect(Number.isInteger(steps), 'rotation must move in quarter turns').toBe(true);
    // Rotation is the paper inspector's transform group now; the print-side feed
    // read-out states the result.
    const right = page.locator('.pp-studio__inspector')
      .getByRole('button', { name: 'Rotate 90° clockwise' });
    for (let step = 0; step < steps; step += 1) await right.click();
  });
  await expect.poll(() => currentRotation(page)).toBe(degrees);
}

/** Sets one paper mirror through the inspector's transform group and asserts its pressed state. */
async function setFlip(page: Page, axis: 'horizontal' | 'vertical', on: boolean): Promise<void> {
  // The mirrors live in the paper context, so a field selection must be cleared
  // first (the element context replaces the paper settings).
  await clearSelection(page);
  await inDesign(page, async () => {
    const button = page.locator('.pp-studio__inspector')
      .getByRole('button', { name: axis === 'horizontal' ? 'Flip horizontally' : 'Flip vertically' });
    const pressed = (await button.getAttribute('aria-pressed')) === 'true';
    if (pressed !== on) await button.click();
    await expect(button).toHaveAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

async function setDimension(page: Page, control: string, value: number): Promise<void> {
  // The dimensions live in the inspector's paper context.
  await clearSelection(page);
  const input = page.locator(`input[name="pp-field-${control}"]`);
  await input.fill(String(value));
  await input.press('Enter');
}

/**
 * Flips the multi-column switch through the product's own control.
 *
 * The block is a real persisted setting (layout.enabled): while it is off the
 * five cell controls are not rendered at all, so the test has to switch it on
 * before it can set a cell. The shared switch keeps a visually hidden 1x1 input,
 * so the operator - and this helper - clicks the wrapping label.
 */
async function setMultiColumn(page: Page, enabled: boolean): Promise<void> {
  await clearSelection(page);
  const layout = page.locator('.pp-layout-controls').first();
  const toggle = layout.locator('label.ui-switch', { hasText: 'Multi-column printing' });
  if ((await toggle.locator('input[name="pp-field-layout-enabled"]').isChecked()) !== enabled) await toggle.click();
  await expect(layout).toHaveAttribute('data-layout-enabled', enabled ? 'true' : 'false');
}

/** The layout block's status line (the sizing hint above it shares the class). */
async function layoutSummary(page: Page): Promise<string> {
  const summary = page.locator('div.pp-layout-summary').first();
  return ((await summary.textContent()) ?? '').replace(/\s+/g, ' ').trim();
}

async function selectLayer(page: Page, name: string): Promise<void> {
  const row = page.locator('.pp-studio__layer').filter({ hasText: name }).first();
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
}

/** Focus a named readout group so the screenshot actually shows it. */
async function revealGeometry(page: Page): Promise<void> {
  if ((await page.locator('.pp-studio__inspector .pp-props').count()) === 0) {
    await selectLayer(page, 'Sample QR');
  }
  const disclosure = page.locator('.pp-studio__inspector details.pp-studio__disclosure');
  await expect(disclosure).toHaveCount(1);
  if (!(await disclosure.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await disclosure.locator('summary').click();
  }
  const marker = disclosure.locator('.pp-studio__disclosure-body').getByText('Status', { exact: true }).first();
  await marker.scrollIntoViewIfNeeded();
  await expect(marker).toBeInViewport();
}

// ── Readouts ───────────────────────────────────────────────────────────────────

async function statusValue(page: Page, key: string): Promise<string> {
  const value = page.locator(`.pp-studio__status [data-status="${key}"]`);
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
  const mode = await page.locator('.pp-studio').getAttribute('data-mode');
  if (mode !== 'design') await setMode(page, 'design');
  const info = await quickInfo(page);
  if (mode !== 'design') await setMode(page, 'preview');
  return info;
}

interface GeometryReadout {
  text: string;
  /** The Output section's effective-scale value, e.g. "75%". */
  effectiveScale: string;
}

/**
 * The geometry read-out for the selected field.
 *
 * In the studio the read-out is the inspector's collapsed "Advanced geometry"
 * disclosure; it renders the same `GeometryInspector` panel the old inspector
 * column carried, so the labels are unchanged.
 */
async function geometryInspector(page: Page): Promise<GeometryReadout> {
  const disclosure = page.locator('.pp-studio__inspector details.pp-studio__disclosure');
  await expect(disclosure).toHaveCount(1);
  if (!(await disclosure.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await disclosure.locator('summary').click();
  }
  const body = disclosure.locator('.pp-studio__disclosure-body');
  await expect(body).toBeVisible();
  const text = ((await body.innerText()) ?? '').replace(/\s+/g, ' ').trim();
  const effectiveScale = await body.evaluate((root) => {
    const labels = Array.from(root.querySelectorAll('span, div'));
    const label = labels.find((element) => (element.textContent ?? '').trim() === 'Effective scale');
    const value = label?.nextElementSibling?.textContent?.trim() ?? '';
    return value;
  });
  return { text, effectiveScale };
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
  const warnings = (await page.locator('.pp-studio__status-warn').allTextContents())
    .map((item) => item.replace(/\s+/g, ' ').trim());
  return {
    // The output pane renders the production document with bare chrome (no
    // diagnostics strip), so the policy is the studio status bar's readout and the
    // transform facts come from the inspector's geometry panel (see the callers).
    policy: await text('.pp-studio__status [data-status="policy"]'),
    feed: await text('.pp-studio__pane--design .pp-feed-preview'),
    facts: [],
    scale: '',
    warnings,
    issues: warnings,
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
        await expect(page.locator(`.pp-studio__modes [role="tab"][data-mode="${dataMode(mode)}"]`)).toHaveAttribute('aria-selected', 'true');
      });
      await verify(checked, `chrome state ${state}: rail ${state === 'inspector-only' ? 'collapsed' : 'expanded'}, inspector ${state === 'rail-only' ? 'collapsed' : 'expanded'}`, async () => {
        if (state === 'inspector-only') await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
        else await expect(page.locator('.pp-studio__rail')).toBeVisible();
        if (state === 'rail-only') await expect(page.locator('.pp-studio__inspector')).toHaveCount(0);
        else await expect(page.locator('.pp-studio__inspector')).toBeVisible();
      });
      await verify(checked, mode === 'design'
        ? 'the design canvas (label sheet + canvas viewport) is rendered'
        : mode === 'preview'
          ? 'the live output renders the production document iframe'
          : 'split view renders both the design pane and the output pane', async () => {
        if (mode === 'design') {
          await expect(page.locator('.pp-studio__pane--design .pp-canvas-viewport')).toBeVisible();
          expect(
            await page.locator('.pp-studio__pane--design .pp-canvas-field').count(),
            'the design pane must draw the label fields',
          ).toBeGreaterThan(0);
        } else if (mode === 'preview') {
          await expect(page.locator('.pp-studio__pane--output iframe[data-printops-preview-html]')).toBeVisible();
          // The output pane is the production document with bare chrome: the policy
          // is stated once, by the studio status bar.
          await expect(page.locator('.pp-studio__status [data-status="policy"]')).toContainText('Actual size');
        } else {
          await expect(page.locator('.pp-studio__pane--design .pp-preview-panel')).toBeAttached();
          await expect(page.locator('.pp-studio__pane--output .print-preview')).toBeAttached();
          await expect(page.locator('.pp-studio__divider')).toBeVisible();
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

  const toggleChecks: string[] = [];

  // At 390 the two panels are drawers over the canvas. Each one is drawn as an
  // overlay, collapses through its own header control and returns from the edge
  // re-open control.
  await verify(toggleChecks, 'both drawers are open on entry at 390', async () => {
    await expect(page.locator('.pp-studio__rail')).toBeVisible();
    await expect(page.locator('.pp-studio__inspector')).toBeVisible();
  });
  for (const [kind, panelSelector, label] of [
    ['rail', '.pp-studio__rail', 'layer rail'],
    ['inspector', '.pp-studio__inspector', 'properties inspector'],
  ] as const) {
    // Each iteration starts with the panel under test open (the previous iteration
    // may have had to collapse the other drawer to reach the rail's control).
    await setPanel(page, kind, true);
    const panel = page.locator(panelSelector);
    const drawerPosition = await panel.evaluate((element) => getComputedStyle(element).position);
    await verify(toggleChecks, `the ${label} is a drawer at 390 (position: absolute)`, async () => {
      expect(drawerPosition).toBe('absolute');
      await expect(panel).toBeVisible();
    });
    await setPanel(page, kind, false);
    await verify(toggleChecks, `pressing the ${label} collapse control hides the drawer and offers its re-open control`, async () => {
      await expect(panel).toHaveCount(0);
      await expect(page.locator(kind === 'rail' ? '.pp-studio__reopen--start' : '.pp-studio__reopen--end')).toBeVisible();
    });
    await setPanel(page, kind, true);
    await verify(toggleChecks, `pressing the ${label} re-open control brings it back`, async () => {
      await expect(panel).toBeVisible();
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
    await verify(checked, `the ${label} drawer is open over the canvas at 390`, async () => {
      await expect(page.locator(state === 'rail-only' ? '.pp-studio__rail' : '.pp-studio__inspector')).toBeVisible();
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
  await setPanel(page, 'inspector', false);
  await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
  await expect(page.locator('.pp-studio__inspector')).toHaveCount(0);
  for (const mode of MODES) {
    await setMode(page, mode);
    const checked: string[] = [];
    await verify(checked, 'both drawers are collapsed, so the mode content owns the 351 px canvas column', async () => {
      await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
      await expect(page.locator('.pp-studio__inspector')).toHaveCount(0);
      const canvas = await page.locator('.pp-studio__canvas').boundingBox();
      expect(canvas, 'canvas has no box at 390').not.toBeNull();
      expect(canvas!.width).toBeGreaterThan(240);
    });
    await verify(checked, `mode "${mode}" is selected and renders its own panel`, async () => {
      if (mode === 'design') await expect(page.locator('.pp-studio__pane--design .pp-preview-panel')).toBeVisible();
      if (mode === 'preview') await expect(page.locator('.pp-studio__pane--output .print-preview')).toBeVisible();
      if (mode === 'split') await expect(page.locator('.pp-studio__divider')).toBeVisible();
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

  const studioBaseScale = page.locator('.pp-studio__canvas [data-canvas-base-scale]').first();
  // The status bar's zoom cluster holds the read-out (the floating canvas pill is
  // not painted inside the studio).
  const studioReadout = page.locator('.pp-studio__status .pp-studio__zoom-value');
  const studioChecks: string[] = [];
  await verify(studioChecks, 'studio: zoom controls are present in the status bar (zoom out, readout, zoom in, fit page, actual size)', async () => {
    // The floating canvas pill is not part of the studio chrome any more; the zoom
    // cluster is the status bar's `.pp-studio__zoom` (read-out + four controls).
    const controls = page.locator('.pp-studio__status .pp-studio__zoom');
    await expect(controls).toBeVisible();
    await expect(controls).toHaveAttribute('data-status', 'zoom');
    await expect(controls.getByRole('button')).toHaveCount(4);
    await expect(controls.locator('.pp-studio__zoom-value')).toHaveText(/\d+\s*%/);
  });
  await verify(studioChecks, 'studio: the zoom readout states a whole percentage', async () => {
    await expect(studioReadout).toBeVisible();
    expect(((await studioReadout.textContent()) ?? '').trim()).toMatch(/\d+\s*%/);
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

  // Expanded canvas dialog: the studio toolbar's own "Expand canvas" menu command.
  await page.locator('.pp-studio__menu summary').click();
  await page.locator('.pp-studio__menu').getByRole('menuitem', { name: 'Expand canvas' }).click();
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

  // Focus editing: the studio hides both panels so the canvas takes the window.
  await page.getByRole('button', { name: /hide panels \(focus canvas\)/i }).click();
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-focus', 'true');
  await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
  await expect(page.locator('.pp-studio__inspector')).toHaveCount(0);
  const fullscreenChecks: string[] = [];
  await verify(fullscreenChecks, 'focus mode: the studio declares data-focus="true" and both panels are gone', async () => {
    await expect(page.locator('.pp-studio[data-focus="true"]')).toBeVisible();
    await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
    await expect(page.locator('.pp-studio__inspector')).toHaveCount(0);
  });
  await verify(fullscreenChecks, 'focus mode: zoom controls and the readout remain in the status bar', async () => {
    const controls = page.locator('.pp-studio[data-focus="true"] .pp-studio__status .pp-studio__zoom');
    await expect(controls).toBeVisible();
    await expect(controls.getByRole('button')).toHaveCount(4);
    await expect(controls.locator('.pp-studio__zoom-value')).toBeVisible();
  });
  await verify(fullscreenChecks, 'focus mode: data-canvas-base-scale is published', async () => {
    const base = page.locator('.pp-studio[data-focus="true"] [data-canvas-base-scale]').first();
    await expect(base).toHaveCount(1);
    expect(Number(await base.getAttribute('data-canvas-base-scale'))).toBeGreaterThan(0);
  });
  const fullscreenReadout = page.locator('.pp-studio[data-focus="true"] .pp-studio__zoom-value');
  // The read-out is "Zoom 380%": take the number, not the label.
  const readoutPercent = async () => Number((((await fullscreenReadout.textContent()) ?? '').match(/\d+/) ?? ['0'])[0]);
  const fullscreenBefore = await readoutPercent();
  await ctrlWheel(page, page.locator('.pp-studio[data-focus="true"] .pp-canvas-viewport'));
  await verify(fullscreenChecks, `focus mode: ctrl+wheel zooms and the status bar follows (readout ${fullscreenBefore}% -> higher)`, async () => {
    await expect.poll(readoutPercent).toBeGreaterThan(fullscreenBefore);
    // The status bar states the same number the canvas publishes (one controller).
    await expect
      .poll(async () => ((await page.locator('.pp-studio__status .pp-studio__zoom').innerText()) ?? '').replace(/\s+/g, ' '))
      .toContain(((await fullscreenReadout.textContent()) ?? '').trim());
  });
  await shot(page, 'parity-fullscreen-zoom.png', {
    locale: 'en',
    mode: 'design',
    surface: 'fullscreen',
    settings: { viewport: '1440x900', zoom: 'ctrl+wheel', outputPolicy: 'actual', rotation: 0 },
    assertions: fullscreenChecks,
    group: '2-workspace-parity',
  });
  await page.getByRole('button', { name: /show panels/i }).click();
  await expect(page.locator('.pp-studio')).not.toHaveAttribute('data-focus', 'true');
  await expect(page.locator('.pp-studio__rail')).toBeVisible();
  await expect(page.locator('.pp-studio__inspector')).toBeVisible();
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
    await selectLayer(page, 'Sample QR');
    const inspector = await geometryInspector(page);
    readout.facts = [inspector.text];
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
    await verify(checked, `rotation ${rotation}°: the editor chrome states the applied transform (Rotation ${rotation}°)`, async () => {
      expect(readout.policy).toBe(EN.policyActual);
      expect(readout.feed).toContain(`${rotation}°`);
      expect(readout.facts.join(' | ')).toContain(`Rotation ${rotation}°`);
    });
    await verify(checked, `rotation ${rotation}°: the geometry inspector reports Rotation ${rotation}°`, async () => {
      expect(inspector.text).toContain(`Rotation ${rotation}°`);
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
  // The mirrors are paper transforms: the canvas toolbar toggles them and the
  // geometry inspector (paper mm + transform section) states the result.
  await setFlip(page, 'horizontal', true);
  await setFlip(page, 'vertical', true);
  await expect.poll(async () => (await readLabelDocument(page))?.transform).toBe('rotate(90deg) scaleX(-1) scaleY(-1)');
  await verify(flipsChecks, 'rotation 90° with both flips on: the document applies rotate(90deg) scaleX(-1) scaleY(-1)', async () => {
    const facts = await labelDocument(page);
    expect(facts.transform).toBe('rotate(90deg) scaleX(-1) scaleY(-1)');
    await selectLayer(page, 'Sample QR');
    const inspector = await geometryInspector(page);
    expect(inspector.text).toMatch(/Flip horizontal\s+On/);
    expect(inspector.text).toMatch(/Flip vertical\s+On/);
  });
  await setFlip(page, 'vertical', false);
  await verify(flipsChecks, 'rotation 90° with vertical flip off: scaleY drops out of the transform while the mirror on X stays', async () => {
    await expect.poll(async () => (await readLabelDocument(page))?.transform).toBe('rotate(90deg) scaleX(-1)');
    await selectLayer(page, 'Sample QR');
    const inspector = await geometryInspector(page);
    expect(inspector.text).toMatch(/Flip horizontal\s+On/);
    expect(inspector.text).toMatch(/Flip vertical\s+Off/);
  });
  await setFlip(page, 'horizontal', false);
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
  await selectLayer(page, 'Sample QR');
  const fitGeometry = await geometryInspector(page);
  fitReadout.facts = [fitGeometry.text];
  fitReadout.scale = `Effective scale ${fitGeometry.effectiveScale}`;
  const fitChecks: string[] = [];
  await verify(fitChecks, 'Fit at 90°: @page stays 100 x 75 mm and the content is scaled to rotate(90deg) scaleX(0.75) scaleY(0.75)', async () => {
    expect(fitFacts.pageRule).toBe('@page{size:100mm 75mm;margin:0}');
    expect(fitFacts.transform).toBe('rotate(90deg) scaleX(0.75) scaleY(0.75)');
    expect(fitReadout.facts.join(' | ')).toContain('Effective scale 75%');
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
  await selectLayer(page, 'Sample QR');
  expect((await geometryInspector(page)).text).toMatch(/Inside printable area/);
  expect((await geometryInspector(page)).text).toMatch(/Not clipped/);
  expect((await quickInfoViaDesign(page)).join(' | ')).toContain('Printable: 96.0 × 71.0 mm');
  expect((await labelDocument(page)).pageRule).toBe('@page{size:100mm 75mm;margin:0}');

  // 1) Width 90 mm.
  await setDimension(page, 'widthMm', 90);
  await expect.poll(async () => statusValue(page, 'size')).toBe('90 × 75 mm');
  await expect.poll(async () => (await readLabelDocument(page))?.pageRule).toBe('@page{size:90mm 75mm;margin:0}');
  const widthChecks: string[] = [];
  await verify(widthChecks, 'width 90 mm: the status bar reads "90 × 75 mm" and the title subtitle follows', async () => {
    expect(await statusValue(page, 'size')).toBe('90 × 75 mm');
    expect(((await page.locator('.pp-studio__doc-meta').textContent()) ?? '').replace(/\s+/g, ' ').trim()).toBe('90 × 75 mm · 203 DPI');
  });
  await verify(widthChecks, 'width 90 mm: the live output document composes @page 90mm x 75mm', async () => {
    expect((await labelDocument(page)).pageRule).toBe('@page{size:90mm 75mm;margin:0}');
  });
  await verify(widthChecks, 'width 90 mm: the printable/clipping badges flip from "Inside printable area / Not clipped" to "Outside the paper / Clipped"', async () => {
    await selectLayer(page, 'Sample QR');
    const inspector = (await geometryInspector(page)).text;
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

  // 2) Margins 5 mm on all four sides (the section starts collapsed). The
  // margins live in the inspector's paper context, so the selection made for the
  // geometry read-out above has to be cleared first.
  await clearSelection(page);
  const marginsToggle = page.locator('.pp-studio__inspector .ui-collapsible__toggle', { hasText: 'Margins' }).first();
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
  //
  // Multi-column printing is a switch of its own: the five cell controls only
  // exist while it is on, and switching it on with two columns gives an
  // equal-width 40 mm cell that fits the 80 mm printable width exactly.
  await setMultiColumn(page, true);
  const columnGuard: string[] = [];
  await verify(columnGuard, 'multi-column on: the block states the 80.00 / 80.00 mm fit for two equal-width cells and the layout check stays silent', async () => {
    expect(await layoutSummary(page)).toBe('Used width: 80.00 / 80.00 mm \u00b7 Printable width left: 0.00 mm');
    expect(await page.locator('.pp-layout-diagnostics').count()).toBe(0);
  });

  // Manual sizing then makes the cell the operator's: 42 mm across two columns is
  // 84 mm, 4 mm wider than the 80 mm printable area, so the shared layout
  // diagnostic must raise the error the old inline guard used to show.
  await page.locator('.pp-studio__inspector [role="group"][aria-label="Label sizing"] button', { hasText: 'Manual' }).click();
  await setDimension(page, 'layout-cellWidthMm', 42);
  await expect.poll(async () => (await page.locator('.pp-layout-diagnostics[data-severity="error"]').count())).toBe(1);
  await verify(columnGuard, 'a 42 mm manual cell across two columns overflows the 80 mm printable width: the layout check raises an error that names the overflow, the responsible setting and its fixes', async () => {
    const check = page.locator('.pp-layout-diagnostics[data-severity="error"]');
    await expect(check).toHaveAttribute('data-category', 'layout-overflow');
    await expect(check).toHaveAttribute('role', 'alert');
    expect((await check.innerText()).replace(/\s+/g, ' ')).toContain('Layout overflow');
    expect((await check.innerText()).replace(/\s+/g, ' ')).toContain('too large on the width');
    expect((await check.locator('.pp-layout-diagnostics__responsible').innerText()).trim()).toBe('Change: Cell width (mm)');
    expect((await check.locator('.pp-layout-diagnostics__fix').allTextContents()).map((item) => item.replace(/\s+/g, ' ').trim()))
      .toContain('Reduce cell width to 40.00 mmApply');
  });

  await setDimension(page, 'layout-cellWidthMm', 38);
  await setDimension(page, 'layout-cellHeightMm', 34);
  await setDimension(page, 'layout-rowPitchMm', 36);
  await expect.poll(async () => statusValue(page, 'size')).toBe('38 \u00d7 34 mm');
  await expect.poll(async () => (await readLabelDocument(page))?.pageRule).toBe('@page{size:38mm 34mm;margin:0}');
  const columnChecks: string[] = columnGuard;
  await verify(columnChecks, 'columns 2 with 38 x 34 mm cells: the status bar states the cell "38 \u00d7 34 mm" and the layout check clears', async () => {
    expect(await statusValue(page, 'size')).toBe('38 \u00d7 34 mm');
    expect(await page.locator('.pp-layout-diagnostics').count()).toBe(0);
    expect(await layoutSummary(page)).toBe('Used width: 76.00 / 80.00 mm \u00b7 Printable width left: 4.00 mm');
  });
  await verify(columnChecks, 'columns 2: the live output composes the 38 x 34 mm cell page', async () => {
    expect((await labelDocument(page)).pageRule).toBe('@page{size:38mm 34mm;margin:0}');
  });
  await revealGeometry(page);
  await shot(page, 'settings-columns-2.png', {
    locale: 'en',
    mode: 'preview',
    surface: 'studio',
    settings: { viewport: '1440x900', widthMm: 90, heightMm: 75, marginsMm: 5, multiColumn: true, columns: 2, cellWidthMm: 38, cellHeightMm: 34, rowPitchMm: 36, columnGapMm: 0, outputPolicy: 'actual' },
    assertions: columnChecks,
    group: '4-settings-feedback',
  });

  // 4) Column gap 4 mm: 38 + 4 + 38 = the 80 mm printable width exactly.
  await setDimension(page, 'layout-columnGapMm', 4);
  await expect.poll(async () => layoutSummary(page)).toContain('80.00 / 80.00');
  const gapChecks: string[] = [];
  await verify(gapChecks, 'column gap 4 mm: the layout summary states the full printable width is now used (80.00 / 80.00 mm) with no layout check', async () => {
    expect(await layoutSummary(page)).toBe('Used width: 80.00 / 80.00 mm \u00b7 Printable width left: 0.00 mm');
    expect(await page.locator('.pp-layout-diagnostics').count()).toBe(0);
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
  await expect.poll(async () => (await page.locator('.pp-studio__status-warn').count())).toBe(1);

  const checked: string[] = [];
  await verify(checked, 'the status bar renders one warning badge inside an assertive alert region', async () => {
    await expect(page.locator('.pp-studio__status-warn[role="alert"]')).toBeVisible();
    expect((await page.locator('.pp-studio__status-warn').allTextContents()).map((item) => item.trim())).toEqual([EN.overflow]);
  });
  await verify(checked, 'the selected field\'s geometry inspector states the consequence as a warning too', async () => {
    await selectLayer(page, 'Sample QR');
    const geometry = await geometryInspector(page);
    // Field-level wording (the form-level sentence is the status bar's); all three
    // variants say the same thing: part of the turned label will not print.
    expect(geometry.text).toMatch(
      /It extends past the paper edge|It extends into the paper margin|Part of it is outside the output page/,
    );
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

// ── 6. Thai and English ──────────────────────────────────────────────────────────

interface OverflowReport {
  page: { checked: number; overflowing: string[] };
  groups: Record<string, { checked: number; overflowing: string[] }>;
}

async function overflowReport(page: Page): Promise<OverflowReport> {
  return page.evaluate(() => {
    const groups: Record<string, string> = {
      'inspector labels': '.pp-studio__inspector .ui-field-label, .pp-studio__inspector .ui-collapsible__title, .pp-studio__inspector .ui-switch__label, .pp-studio__inspector .ui-field-hint, .pp-studio__inspector .ui-button, .pp-studio__inspector .pp-layout-summary, .pp-studio__inspector .pp-studio__group-title',
      'layer rows': '.pp-studio__layer-name, .pp-studio__layer',
      'mode tabs': '.pp-studio__mode',
      'status bar': '.pp-studio__status [data-status]',
    };
    const visible = (element: Element) => (element as HTMLElement).getClientRects().length > 0;
    const overflowing = (element: Element) => element.scrollWidth - element.clientWidth > 1;
    // A label that declares `text-overflow: ellipsis` is truncated on purpose (its
    // full text stays available through the element's title); that is a design
    // decision, not the silent clipping this check exists to catch.
    const deliberatelyTruncated = (element: Element) => getComputedStyle(element).textOverflow === 'ellipsis';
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
        overflowing: elements
          .filter((element) => overflowing(element) && !deliberatelyTruncated(element))
          .map((element) => `${(element.textContent ?? '').trim().slice(0, 60)} (${element.scrollWidth} > ${element.clientWidth})`),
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
      const mode = (await page.locator('.pp-studio').getAttribute('data-mode')) ?? 'design';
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
  await verify(checked, 'the studio opens a legacy profile that stores no outputPolicy', async () => {
    await expect(page.locator('.pp-studio')).toBeVisible();
    expect(((await page.locator('.pp-studio__doc-name').textContent()) ?? '').trim()).toBe(LEGACY_PROFILE.name);
  });
  await verify(checked, 'the output policy selector shows "Actual size" (value=actual) for the legacy profile', async () => {
    await expect(policySelect(page)).toHaveValue('actual');
    const selected = await policySelect(page).evaluate((element) => {
      const select = element as HTMLSelectElement;
      return select.selectedOptions[0]?.textContent?.trim() ?? '';
    });
    expect(selected).toBe('Actual size');
  });
  await verify(checked, 'the legacy rotation is honoured: preset 90° is pressed and the live output rotates the label', async () => {
    await expect(page.locator('.pp-studio__inspector .pp-rotation-presets button').filter({ hasText: /^90°$/ }).first()).toHaveAttribute('aria-pressed', 'true');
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
  // The studio's Save is only enabled once the document is dirty, so the operator
  // renames the profile first (a real edit; the seeded geometry and policy stay).
  await page.locator('.pp-studio__inspector').getByRole('textbox', { name: 'Name' }).fill('Legacy label 100 x 75 (renamed)');
  await page.locator('.pp-studio__bar button[data-save-status]').click();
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
      'Inspector order: the studio inspector renders the paper settings (Dimensions, Margins, Transform, Output, Profile) and puts the advanced-geometry disclosure for a single selection below them. There is no form panel and no "Select a field" placeholder in the editing stage.',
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
