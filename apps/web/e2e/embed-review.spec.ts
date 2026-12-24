/**
 * Embedded Paper Studio — evidence and measurement matrix for the shell build.
 *
 * The Studio used to be a fullscreen overlay that hid the application chrome.
 * It is now a normal workspace inside the PrintOps shell: the navigation rail
 * and the global top bar stay on screen and the editor fills the shell's content
 * region (`.app-main`) edge to edge. This suite captures that arrangement from
 * the production bundle (`apps/web/dist`) and measures it:
 *
 *  - screenshots (`fullPage`, animations disabled) at 1024, 1280, 1440 and 1920
 *    in Design (nothing selected), Design (one field selected), Live Output and
 *    Split View, in English and Thai, with a realistic populated profile
 *    (Thai patient name, Code128 barcode, QR, logo, collection date, a number
 *    and a cut-marker box) — `artifacts/browser/embed-review/{vp}-{state}-{locale}.png`;
 *  - `measurements.json` next to them: the shell content box, the editor box and
 *    whether it *is* the content box, the canvas, every pane's paper (fully
 *    framed? does its stage scroll?), the page scroll vs the viewport, the
 *    editor toolbar count/height against the shell's own bar, the status bar's
 *    height and clipping, the rail and inspector widths, and any element inside
 *    the inspector or the status bar whose scrollWidth exceeds its clientWidth.
 *
 * The assertions are the layout contract the embed is supposed to keep; the
 * measurements file is the evidence an operator can re-read. The suite changes
 * no application source, stylesheet, translation or other spec.
 *
 * Harness: `./support.js` installs the synthetic token, a pinned locale, the
 * static `index.html` for navigations and the mocked paper-profile API.
 */
import { expect, test, type Page, type Route } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { installHarness } from './support.js';

const OUT_DIR = join('artifacts', 'browser', 'embed-review');
mkdirSync(OUT_DIR, { recursive: true });

const DIST = join('apps', 'web', 'dist');
const BUNDLE_ENTRY = /<script[^>]+src="\/assets\/(index-[^"]+\.js)"/.exec(
  readFileSync(join(DIST, 'index.html'), 'utf8'),
)?.[1] ?? 'unknown';

type Locale = 'en' | 'th';
type StateName = 'design-empty' | 'design-selected' | 'output' | 'split';

const VIEWPORTS = [
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
] as const;

const STATES: StateName[] = ['design-empty', 'design-selected', 'output', 'split'];

// ── A realistic populated label ──────────────────────────────────────────────

/** CRC32 and PNG chunk helpers so the logo is a real PNG data URI, not a stub. */
function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A 96 px lab mark: dark teal disc with a white cross, transparent outside. */
function logoDataUri(size = 96): string {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; header[9] = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const center = size / 2;
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    for (let x = 0; x < size; x += 1) {
      const dx = x - center;
      const dy = y - center;
      const radius = Math.hypot(dx, dy);
      const inside = radius <= center - 3;
      const cross = inside && (Math.abs(dx) < size * 0.08 || Math.abs(dy) < size * 0.08);
      const offset = rowStart + 1 + x * 4;
      const [r, g, b] = cross ? [255, 255, 255] : [12, 90, 120];
      raw[offset] = inside ? r : 0;
      raw[offset + 1] = inside ? g : 0;
      raw[offset + 2] = inside ? b : 0;
      raw[offset + 3] = inside ? 255 : 0;
    }
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

const PROFILE_FIELDS = [
  // The trim/cut guide around the printable area. First in the list (and so the
  // bottom layer): the guide frames the sheet, the printed fields sit on top of it.
  { id: 'f-cut', key: 'cut_marker', label: 'Cut marker', type: 'shape', boxWidthMm: 96, boxHeightMm: 71, borderMm: 0.2, xMm: 2, yMm: 2, fontSize: 8, bold: false, color: '#9a9a9a', bgColor: 'transparent', align: 'left' },
  // Thai patient name, as the label is printed in a Thai hospital.
  { id: 'f-thai', key: 'patient_name', label: 'ชื่อผู้ป่วย', defaultValue: 'สมชาย ใจดี', type: 'text', xMm: 4, yMm: 3, fontSize: 11, bold: true, color: '#111111', align: 'left' },
  { id: 'f-hn', key: 'hn', label: 'HN', defaultValue: 'HN 68-004213', type: 'text', xMm: 4, yMm: 12, fontSize: 8, bold: false, color: '#111111', align: 'left' },
  // Code128 specimen barcode.
  { id: 'f-barcode', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: '68004213', type: 'barcode', barcodeSymbology: 'code128', barcodeHeightMm: 10, xMm: 4, yMm: 19, fontSize: 8, bold: false, color: '#111111', align: 'left' },
  // QR with the specimen deep link.
  { id: 'f-qr', key: 'specimen_qr', label: 'Specimen QR', defaultValue: 'https://lab.invalid/s/68004213', type: 'qrcode', qrSizeMm: 14, xMm: 80, yMm: 12, fontSize: 8, bold: false, color: '#111111', align: 'left' },
  // Lab logo as an embedded PNG.
  { id: 'f-logo', key: 'lab_logo', label: 'Lab logo', type: 'image', defaultValue: '', imageDataUri: logoDataUri(), boxWidthMm: 14, boxHeightMm: 14, xMm: 62, yMm: 3, fontSize: 8, bold: false, color: '#111111', align: 'left' },
  // Collection date, Buddhist year.
  { id: 'f-date', key: 'collected_at', label: 'Collected', type: 'date', defaultValue: '2026-12-24', dateFormat: 'DD/MM/BBBB', xMm: 4, yMm: 32, fontSize: 8, bold: false, color: '#111111', align: 'left' },
  // A grouped count, e.g. a specimen count.
  { id: 'f-number', key: 'specimen_count', label: 'Specimens', type: 'number', defaultValue: '1250.5', decimals: 1, thousands: true, xMm: 40, yMm: 32, fontSize: 8, bold: false, color: '#111111', align: 'left' },
];

const PROFILE = {
  id: 'pp-embed-review-0001',
  code: 'label_patient_100x75',
  name: 'ป้ายผู้ป่วย 100 × 75',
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
  fields: PROFILE_FIELDS,
};

// ── Harness ─────────────────────────────────────────────────────────────────

async function mountHarness(page: Page, locale: Locale): Promise<void> {
  await installHarness(page, {
    locale,
    api: async (url: URL, route: Route, method: string) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/paper-profiles' && method === 'GET') {
        await route.fulfill({ json: [PROFILE] });
        return true;
      }
      if (/artwork$/.test(path)) {
        await route.fulfill({ status: 404, json: { error: 'NOT_FOUND', message: 'no imported artwork' } });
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

async function openEditor(page: Page, locale: Locale): Promise<void> {
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  await page.getByRole('button', { name: locale === 'th' ? /^แก้ไข/ : /^Edit:/ }).first().click();
  await expect(page.locator('.pp-studio')).toBeVisible();
  await expect(page.locator('.pp-studio__bar')).toHaveCount(1);
  await page.waitForTimeout(700);
}

/** Switch mode by the tab's own `data-mode` (the label is localised). */
async function setMode(page: Page, mode: 'design' | 'output' | 'split'): Promise<void> {
  await page.locator(`.pp-studio__modes [role="tab"][data-mode="${mode}"]`).click();
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', mode);
  await page.waitForTimeout(500);
}

// ── Measurement ─────────────────────────────────────────────────────────────

interface Box { x: number; y: number; w: number; h: number }

interface PaneEvidence {
  pane: 'design' | 'output';
  paperSelector: string;
  paneBox: Box | null;
  stageBox: Box | null;
  paperBox: Box | null;
  paperAspectRatio: number | null;
  paperInsidePane: boolean;
  paperInsideStage: boolean;
  /** The stage owns no scrollbar: the paper is framed, not scrolled to. */
  framedNoInternalScrollbar: boolean;
  stageScroll: { x: boolean; y: boolean };
  paperFracPaneArea: number | null;
}

interface OverflowEntry { tag: string; cls: string; text: string; scrollWidth: number; clientWidth: number }

interface StateEvidence {
  viewport: { width: number; height: number };
  locale: Locale;
  state: StateName;
  screenshot: string;
  shellContentBox: Box | null;
  editorBox: Box | null;
  editorOffset: { dx: number; dy: number; dw: number; dh: number } | null;
  editorEqualsContent: boolean;
  nav: { visible: boolean; box: Box | null };
  topbar: { visible: boolean; box: Box | null };
  canvas: Box | null;
  canvasAreaFracContent: number | null;
  panes: PaneEvidence[];
  page: {
    scrollWidth: number; scrollHeight: number; clientWidth: number; clientHeight: number;
    innerWidth: number; innerHeight: number; scrolls: boolean;
  };
  editorToolbar: {
    barCount: number; visibleToolbarCount: number; height: number | null; box: Box | null;
    labels: string[];
  };
  shellTopbarHeight: number | null;
  status: {
    visible: boolean; box: Box | null; height: number | null; clipped: boolean;
    scrollWidth: number; clientWidth: number; items: { key: string; text: string }[];
  };
  rail: Box | null;
  inspector: Box | null;
  railWidth: number | null;
  inspectorWidth: number | null;
  overflow: { inspector: OverflowEntry[]; status: OverflowEntry[] };
}

const EVIDENCE: StateEvidence[] = [];

async function measure(page: Page, meta: { viewport: { width: number; height: number }; locale: Locale; state: StateName; screenshot: string }): Promise<StateEvidence> {
  const raw = await page.evaluate(() => {
    const boxOf = (element: Element | null): { x: number; y: number; w: number; h: number } | null => {
      if (!element) return null;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return null;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: Number(rect.x.toFixed(2)), y: Number(rect.y.toFixed(2)),
        w: Number(rect.width.toFixed(2)), h: Number(rect.height.toFixed(2)),
      };
    };
    const q = (selector: string): Element | null => document.querySelector(selector);
    const inside = (inner: { x: number; y: number; w: number; h: number } | null, outer: { x: number; y: number; w: number; h: number } | null, tolerance = 2): boolean => {
      if (!inner || !outer) return false;
      return inner.x >= outer.x - tolerance && inner.y >= outer.y - tolerance
        && inner.x + inner.w <= outer.x + outer.w + tolerance
        && inner.y + inner.h <= outer.y + outer.h + tolerance;
    };
    const area = (box: { w: number; h: number } | null): number => (box ? box.w * box.h : 0);

    const shellContentBox = boxOf(q('.app-main'));
    const editorBox = boxOf(q('.pp-studio'));
    const canvasBox = boxOf(q('.pp-studio__canvas'));
    const navBox = boxOf(q('.app-nav'));
    const topbarBox = boxOf(q('.app-topbar'));
    const railBox = boxOf(q('.pp-studio__rail'));
    const inspectorBox = boxOf(q('.pp-studio__inspector'));

    const paneDefs = [
      {
        pane: 'design' as const,
        paperSelector: '.pp-studio__pane--design .pp-canvas-viewport__content',
        paneSelector: '.pp-studio__pane--design',
        stageSelector: '.pp-studio__pane--design .pp-preview-stage',
      },
      {
        pane: 'output' as const,
        paperSelector: '.pp-studio__pane--output .print-preview__paper',
        paneSelector: '.pp-studio__pane--output',
        stageSelector: '.pp-studio__pane--output .print-preview__stage',
      },
    ];
    const panes = paneDefs.flatMap((def) => {
      const paneElement = q(def.paneSelector);
      const paneBox = boxOf(paneElement);
      if (!paneElement || !paneBox) return [];
      const stageElement = q(def.stageSelector) as HTMLElement | null;
      const stageBox = boxOf(stageElement);
      const paperBox = boxOf(q(def.paperSelector));
      const scrollX = stageElement ? stageElement.scrollWidth - stageElement.clientWidth > 1 : false;
      const scrollY = stageElement ? stageElement.scrollHeight - stageElement.clientHeight > 1 : false;
      return [{
        pane: def.pane,
        paperSelector: def.paperSelector,
        paneBox,
        stageBox,
        paperBox,
        paperAspectRatio: paperBox ? Number((paperBox.w / paperBox.h).toFixed(3)) : null,
        paperInsidePane: inside(paperBox, paneBox),
        paperInsideStage: inside(paperBox, stageBox),
        framedNoInternalScrollbar: !scrollX && !scrollY && inside(paperBox, stageBox),
        stageScroll: { x: scrollX, y: scrollY },
        paperFracPaneArea: area(paperBox) > 0 ? Number((area(paperBox) / area(paneBox)).toFixed(4)) : null,
      }];
    });

    // Editor-scoped toolbars: `.pp-studio__bar` ∪ `[role="toolbar"]` inside the
    // editor, visible ones only. The shell's own top bar is not one of these.
    const editor = q('.pp-studio');
    const editorBars = new Set<Element>();
    if (editor) {
      for (const element of Array.from(editor.querySelectorAll('.pp-studio__bar, [role="toolbar"]'))) editorBars.add(element);
    }
    const visibleEditorBars = Array.from(editorBars).filter((element) => boxOf(element) !== null);
    const barElement = q('.pp-studio__bar');

    // Any element inside the inspector or the status bar that has content wider
    // than its own box (a clipped control or read-out).
    const overflowScan = (rootSelector: string) => {
      const root = q(rootSelector);
      if (!root) return [];
      const found: { tag: string; cls: string; text: string; scrollWidth: number; clientWidth: number }[] = [];
      for (const element of Array.from(root.querySelectorAll('*'))) {
        if (boxOf(element) === null) continue;
        const delta = element.scrollWidth - element.clientWidth;
        if (delta <= 1) continue;
        found.push({
          tag: element.tagName.toLowerCase(),
          cls: (element.getAttribute('class') ?? '').split(' ')[0],
          text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50),
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        });
        if (found.length >= 12) break;
      }
      return found;
    };

    const statusElement = q('.pp-studio__status') as HTMLElement | null;
    const statusBox = boxOf(statusElement);
    const doc = document.documentElement;

    return {
      shellContentBox,
      editorBox,
      nav: { visible: navBox !== null, box: navBox },
      topbar: { visible: topbarBox !== null, box: topbarBox },
      canvasBox,
      panes,
      page: {
        scrollWidth: doc.scrollWidth, scrollHeight: doc.scrollHeight,
        clientWidth: doc.clientWidth, clientHeight: doc.clientHeight,
        innerWidth: window.innerWidth, innerHeight: window.innerHeight,
        scrolls: doc.scrollWidth - doc.clientWidth > 1 || doc.scrollHeight - doc.clientHeight > 1,
      },
      editorToolbar: {
        barCount: Array.from(document.querySelectorAll('.pp-studio__bar')).filter((element) => boxOf(element) !== null).length,
        visibleToolbarCount: visibleEditorBars.length,
        height: boxOf(barElement)?.h ?? null,
        box: boxOf(barElement),
        labels: visibleEditorBars.map((element) => element.getAttribute('aria-label') ?? element.className),
      },
      shellTopbarHeight: topbarBox?.h ?? null,
      status: {
        visible: statusBox !== null,
        box: statusBox,
        height: statusBox?.h ?? null,
        clipped: Boolean(statusElement && statusElement.scrollWidth - statusElement.clientWidth > 1),
        scrollWidth: statusElement?.scrollWidth ?? 0,
        clientWidth: statusElement?.clientWidth ?? 0,
        items: Array.from(document.querySelectorAll('.pp-studio__status [data-status]')).map((element) => ({
          key: element.getAttribute('data-status') ?? '',
          text: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        })),
      },
      rail: railBox,
      inspector: inspectorBox,
      overflow: { inspector: overflowScan('.pp-studio__inspector'), status: overflowScan('.pp-studio__status') },
    };
  });

  const content = raw.shellContentBox;
  const editor = raw.editorBox;
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const editorOffset = content && editor
    ? {
      dx: Number((editor.x - content.x).toFixed(2)),
      dy: Number((editor.y - content.y).toFixed(2)),
      dw: Number((editor.w - content.w).toFixed(2)),
      dh: Number((editor.h - content.h).toFixed(2)),
    }
    : null;
  const editorEqualsContent = Boolean(content && editor && editorOffset)
    && near(editor!.x, content!.x) && near(editor!.y, content!.y)
    && near(editor!.w, content!.w) && near(editor!.h, content!.h);

  const evidence: StateEvidence = {
    ...meta,
    shellContentBox: content,
    editorBox: editor,
    editorOffset,
    editorEqualsContent,
    nav: raw.nav,
    topbar: raw.topbar,
    canvas: raw.canvasBox,
    canvasAreaFracContent: content && raw.canvasBox
      ? Number(((raw.canvasBox.w * raw.canvasBox.h) / (content.w * content.h)).toFixed(4))
      : null,
    panes: raw.panes as PaneEvidence[],
    page: raw.page,
    editorToolbar: raw.editorToolbar,
    shellTopbarHeight: raw.shellTopbarHeight,
    status: raw.status,
    rail: raw.rail,
    inspector: raw.inspector,
    railWidth: raw.rail?.w ?? null,
    inspectorWidth: raw.inspector?.w ?? null,
    overflow: raw.overflow,
  };
  EVIDENCE.push(evidence);
  return evidence;
}

// ── Capture ────────────────────────────────────────────────────────────────

async function capture(page: Page, viewport: { width: number; height: number }, locale: Locale, state: StateName): Promise<StateEvidence> {
  const name = `${viewport.width}-${state}-${locale}`;
  await page.screenshot({ path: join(OUT_DIR, `${name}.png`), fullPage: true, animations: 'disabled' });
  const evidence = await measure(page, { viewport, locale, state, screenshot: `${name}.png` });

  // The layout contract the embed has to keep, asserted on every captured state.
  expect(evidence.editorEqualsContent, `${name}: editor box equals the shell content box`).toBe(true);
  expect(evidence.nav.visible, `${name}: the navigation rail stays visible`).toBe(true);
  expect(evidence.topbar.visible, `${name}: the shell top bar stays visible`).toBe(true);
  expect(evidence.page.scrolls, `${name}: the page does not scroll`).toBe(false);
  expect(evidence.editorToolbar.visibleToolbarCount, `${name}: exactly one toolbar inside the editor`).toBe(1);
  // 44 px on one row; on narrow viewports the bar wraps rather than clipping its
  // actions (UI audit fix), so assert the contract: at least one 44 px row, never
  // more than two rows, and never clipped.
  expect(evidence.editorToolbar.height, `${name}: the editor toolbar is at least one 44 px row`).toBeGreaterThanOrEqual(44);
  expect(evidence.editorToolbar.height, `${name}: the editor toolbar never exceeds two rows`).toBeLessThanOrEqual(88);
  expect(evidence.editorToolbar.box, `${name}: the editor toolbar has a box`).not.toBeNull();
  expect(evidence.editorToolbar.box!.x, `${name}: the editor toolbar starts inside the viewport`).toBeGreaterThanOrEqual(0);
  expect(
    evidence.editorToolbar.box!.x + evidence.editorToolbar.box!.w,
    `${name}: the editor toolbar ends inside the viewport (wrapped, not clipped)`
  ).toBeLessThanOrEqual(viewport.width + 1);
  expect(evidence.status.visible, `${name}: the status bar is present`).toBe(true);
  expect(evidence.status.height, `${name}: the status bar keeps its 26 px height`).toBe(26);
  for (const pane of evidence.panes) {
    expect(pane.paperBox, `${name}/${pane.pane}: paper box`).not.toBeNull();
    expect(pane.paperInsidePane, `${name}/${pane.pane}: the whole paper is inside its pane`).toBe(true);
    expect(pane.stageScroll.x || pane.stageScroll.y, `${name}/${pane.pane}: the paper is framed, its stage does not scroll`).toBe(false);
    expect(
      Math.abs((pane.paperAspectRatio ?? 0) - (100 / 75)),
      `${name}/${pane.pane}: the paper keeps its 100x75 aspect (${pane.paperAspectRatio})`,
    ).toBeLessThan(0.02);
  }
  return evidence;
}

/** Open the studio fresh, then capture the four states for one viewport+locale. */
async function captureViewportLocales(page: Page, viewport: { width: number; height: number }, locale: Locale): Promise<void> {
  await page.setViewportSize(viewport);

  // Design with nothing selected.
  await openEditor(page, locale);
  await setMode(page, 'design');
  const selectionStatus = page.locator('.pp-studio__status [data-status="selection"]');
  await expect(selectionStatus).not.toHaveText('');
  if (locale === 'en') await expect(selectionStatus).toHaveText('Nothing selected');
  await capture(page, viewport, locale, 'design-empty');

  // Design with one field selected (the Thai patient name).
  await page.locator('.pp-studio__pane--design [data-field-id="f-thai"]').click();
  if (locale === 'en') await expect(selectionStatus).toHaveText('1 selected');
  await page.waitForTimeout(300);
  await capture(page, viewport, locale, 'design-selected');

  // Live Output from a clean editor: re-open so no selection leaks into the state.
  await openEditor(page, locale);
  await setMode(page, 'output');
  await capture(page, viewport, locale, 'output');

  // Split View, from the same clean editor.
  await setMode(page, 'split');
  await capture(page, viewport, locale, 'split');
}

// ── Tests ──────────────────────────────────────────────────────────────────

for (const viewport of VIEWPORTS) {
  for (const locale of ['en', 'th'] as const) {
    test(`embedded studio evidence — ${viewport.width}x${viewport.height} ${locale.toUpperCase()}`, async ({ page }) => {
      test.setTimeout(240_000);
      await mountHarness(page, locale);
      await captureViewportLocales(page, viewport, locale);
    });
  }
}

test('write embed-review measurements.json and verdict table', async () => {
  test.setTimeout(60_000);
  const states = EVIDENCE.length > 0
    ? EVIDENCE
    : (JSON.parse(readFileSync(join(OUT_DIR, 'measurements.json'), 'utf8')) as { states: StateEvidence[] }).states;

  expect(states.length, 'every viewport x state x locale combination captured').toBe(VIEWPORTS.length * STATES.length * 2);

  const summary = VIEWPORTS.map((viewport) => {
    const atWidth = states.filter((state) => state.viewport.width === viewport.width && state.locale === 'en');
    const design = atWidth.find((state) => state.state === 'design-empty');
    return {
      viewport: `${viewport.width}x${viewport.height}`,
      shellContentBox: design?.shellContentBox ?? null,
      editorBox: design?.editorBox ?? null,
      editorEqualsContent: atWidth.every((state) => state.editorEqualsContent),
      navVisible: atWidth.every((state) => state.nav.visible),
      topbarVisible: atWidth.every((state) => state.topbar.visible),
      topbarHeight: design?.shellTopbarHeight ?? null,
      canvas: design?.canvas ?? null,
      canvasAreaFracContent: design?.canvasAreaFracContent ?? null,
      pageScrolls: atWidth.some((state) => state.page.scrolls),
      editorToolbarCount: design?.editorToolbar.visibleToolbarCount ?? null,
      editorToolbarHeight: design?.editorToolbar.height ?? null,
      statusHeight: design?.status.height ?? null,
      statusClipped: atWidth.some((state) => state.status.clipped),
      railWidth: design?.railWidth ?? null,
      inspectorWidth: design?.inspectorWidth ?? null,
      paperFramed: atWidth.every((state) => state.panes.every((pane) => pane.framedNoInternalScrollbar)),
      overflow: atWidth.flatMap((state) => [
        ...state.overflow.inspector.map((entry) => ({ state: state.state, where: 'inspector', ...entry })),
        ...state.overflow.status.map((entry) => ({ state: state.state, where: 'status', ...entry })),
      ]),
    };
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    bundle: { entry: BUNDLE_ENTRY, dist: DIST },
    profile: {
      id: PROFILE.id, code: PROFILE.code, name: PROFILE.name,
      sizeMm: { width: PROFILE.widthMm, height: PROFILE.heightMm }, dpi: PROFILE.dpi,
      fields: PROFILE.fields.map((field) => `${field.key}:${field.type}`),
    },
    states,
    summary,
  };
  writeFileSync(join(OUT_DIR, 'measurements.json'), JSON.stringify(payload, null, 2));

  // Printed table: one row per viewport, English states (the Thai states are in
  // the JSON; their geometry is identical, the difference is text length).
  const pad = (value: string | number, width: number) => String(value).padEnd(width);
  console.log('');
  console.log(`EMBEDDED STUDIO MEASUREMENTS (bundle ${BUNDLE_ENTRY})`);
  console.log(pad('viewport', 10) + pad('content box', 14) + pad('editor box', 14) + pad('=content', 9)
    + pad('canvas', 13) + pad('canvas%', 9) + pad('bar h/c', 9) + pad('status', 10) + pad('rail', 6)
    + pad('insp', 6) + pad('paper framed', 14) + pad('page scroll', 12));
  console.log('-'.repeat(140));
  for (const row of summary) {
    const box = (value: Box | null) => (value ? `${value.w.toFixed(0)}x${value.h.toFixed(0)}@${value.x.toFixed(0)},${value.y.toFixed(0)}` : '-');
    console.log([
      pad(row.viewport, 10), pad(box(row.shellContentBox), 14), pad(box(row.editorBox), 14),
      pad(row.editorEqualsContent ? 'yes' : 'NO', 9), pad(box(row.canvas), 13),
      pad(row.canvasAreaFracContent === null ? '-' : `${(row.canvasAreaFracContent * 100).toFixed(1)}%`, 9),
      pad(`${row.editorToolbarHeight}px/${row.editorToolbarCount}`, 9),
      pad(`${row.statusHeight}px${row.statusClipped ? '/CLIPPED' : ''}`, 10),
      pad(row.railWidth === null ? '-' : row.railWidth.toFixed(0), 6),
      pad(row.inspectorWidth === null ? '-' : row.inspectorWidth.toFixed(0), 6),
      pad(row.paperFramed ? 'yes' : 'NO', 14), pad(row.pageScrolls ? 'YES' : 'no', 12),
    ].join(''));
  }
  console.log('');
  console.log('CLIPPING INSIDE INSPECTOR / STATUS BAR');
  console.log(summary.flatMap((row) => row.overflow.map((entry) => `  ${row.viewport} ${entry.state} ${entry.where}: ${entry.tag}.${entry.cls} "${entry.text}" ${entry.scrollWidth}>${entry.clientWidth}`)).join('\n') || '  none');
  console.log('');
  console.log('THAI STATE GEOMETRY');
  for (const state of states.filter((entry) => entry.locale === 'th')) {
    console.log(`  ${state.viewport.width}-${state.state}-th: content ${state.shellContentBox?.w.toFixed(0)}x${state.shellContentBox?.h.toFixed(0)}, canvas ${state.canvas?.w.toFixed(0)}x${state.canvas?.h.toFixed(0)} (${((state.canvasAreaFracContent ?? 0) * 100).toFixed(1)}%), status ${state.status.height}px${state.status.clipped ? ' CLIPPED' : ''}, bar ${state.editorToolbar.height}px/${state.editorToolbar.visibleToolbarCount}`);
  }
  console.log('');

  for (const row of summary) {
    expect.soft(row.editorEqualsContent, `${row.viewport}: editor box equals the content box`).toBe(true);
    expect.soft(row.navVisible, `${row.viewport}: navigation rail visible`).toBe(true);
    expect.soft(row.topbarVisible, `${row.viewport}: shell top bar visible`).toBe(true);
    expect.soft(row.pageScrolls, `${row.viewport}: page does not scroll`).toBe(false);
    expect.soft(row.paperFramed, `${row.viewport}: every paper framed, no internal scrollbar`).toBe(true);
  }
});
