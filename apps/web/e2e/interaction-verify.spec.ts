/**
 * Paper Profile Studio — direct-manipulation verification matrix.
 *
 * Target: the CURRENT production bundle in `apps/web/dist`, served statically and
 * driven with mocked API responses from `e2e/support.ts`. Every gesture in this
 * file is real browser input: `page.mouse`, `page.keyboard` or a CDP touch
 * pointer. `page.evaluate` is used for reading only — never to write app state —
 * so nothing here can pass by poking the React reducer.
 *
 * What is measured, and how it stays independent of the app's own formatter:
 *
 *  - millimetres come from rendered geometry: the field button's
 *    `getBoundingClientRect()` minus its printable-area parent's rect, divided by
 *    the canvas' own `data-canvas-scale` (px/mm). For a turned field the same
 *    anchor is read from the inline `left`/`top` (CSS px at the unzoomed base
 *    scale), because a rotation changes the bounding box but not the anchor.
 *  - printer dots are computed here, from `mm * dpi / 25.4`, not read from the UI.
 *  - the stored numbers are the ones the app PUT to the API, captured from the
 *    request body, and compared against the measured ones.
 *
 * Every resize gesture is verified against the grip inventory the canvas renders
 * (`[data-grip]` = `nw n ne e se s sw w`, plus `rotate`) and is measured on the four
 * box edges, so "the dragged edge follows the pointer and the opposite edge stays
 * fixed" is a number in `results.jsonl`, not an opinion in a comment.
 *
 * Evidence lands in `artifacts/browser/interaction-verify/`:
 *   results.jsonl  — one row per gesture/state, appended as it is measured
 *   video/         — one recording per workflow
 * and `matrix.json` / `report.md` are compiled from results.jsonl afterwards.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { installHarness } from './support.js';

const OUT = join(process.cwd(), 'artifacts', 'browser', 'interaction-verify');
const VIDEO_DIR = join(OUT, 'video');
const RESULTS_JSONL = join(OUT, 'results.jsonl');
mkdirSync(VIDEO_DIR, { recursive: true });

const DPI = 203;
const MM_PER_INCH = 25.4;
const PROFILE_ID = 'pp-verify-100x75';
const PROFILE_NAME = 'Verify 100x75 landscape';

// ---------------------------------------------------------------------------
// Fixture: the print-fidelity reference label (100 x 75 mm, 203 dpi, zero
// margins, so design-canvas and stored millimetres are the same number).
// ---------------------------------------------------------------------------

const BASE_FIELDS = [
  {
    id: 'f-header', key: 'header', label: 'Header', defaultValue: 'HEADER', type: 'text',
    xMm: 4, yMm: 4, fontSize: 10, bold: false, color: '#000000', align: 'left',
  },
  {
    id: 'f-footer', key: 'footer', label: 'Footer', defaultValue: 'FOOTER', type: 'text',
    xMm: 60, yMm: 60, fontSize: 10, bold: false, color: '#000000', align: 'left',
  },
  {
    id: 'f-barcode', key: 'barcode', label: 'Barcode', defaultValue: '1234567890', type: 'barcode',
    barcodeSymbology: 'code128', barcodeWidthMm: 28, barcodeHeightMm: 12,
    xMm: 4, yMm: 20, fontSize: 10, bold: false, color: '#000000', align: 'left',
  },
  {
    id: 'f-qr', key: 'qr', label: 'QR', defaultValue: 'VERIFY-QR-1234', type: 'qrcode',
    qrSizeMm: 20, xMm: 64, yMm: 20, fontSize: 10, bold: false, color: '#000000', align: 'left',
  },
];

const BASE_PROFILE = {
  id: PROFILE_ID,
  code: 'VERIFY_100X75',
  name: PROFILE_NAME,
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  dpi: DPI,
  orientation: 'landscape',
  unit: 'mm',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  outputPolicy: 'actual',
  fields: BASE_FIELDS,
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
};

/** The mutable API store: GET serves it, PUT replaces it (that is the persistence proof). */
const store: { profile: any; saves: any[]; gets: number } = {
  profile: JSON.parse(JSON.stringify(BASE_PROFILE)),
  saves: [],
  gets: 0,
};

function resetStore(): void {
  store.profile = JSON.parse(JSON.stringify(BASE_PROFILE));
  store.saves = [];
  store.gets = 0;
}

// ---------------------------------------------------------------------------
// Evidence log
// ---------------------------------------------------------------------------

type Row = Record<string, any>;
let FAILURES: string[] = [];

/** Snap radius (2 mm) plus harness rounding, for drags measured while smart guides are on. */
const SNAP_TOL_MM = 2.1;

function record(row: Row): Row {
  appendFileSync(RESULTS_JSONL, `${JSON.stringify(row)}\n`, 'utf8');
  const head = `[${row.pass === false ? 'FAIL' : 'OK'}] ${row.workflow} :: ${row.step}`;
  if (row.pass === false) {
    FAILURES.push(`${row.workflow} :: ${row.step} — ${row.note ?? ''}`);
    console.log(`${head} — FAIL ${row.note ?? ''}`);
  } else {
    console.log(`${head}${row.note ? ` — ${row.note}` : ''}`);
  }
  return row;
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

async function openStudio(page: Page): Promise<void> {
  await installHarness(page, {
    locale: 'en',
    api: (url, route, method) => {
      // The production build maps `/v1/...` onto `/api/v1/...`.
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/paper-profiles' && method === 'GET') {
        store.gets += 1;
        route.fulfill({ json: [store.profile] });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && (method === 'PUT' || method === 'POST')) {
        const body = JSON.parse(route.request().postData() || '{}');
        store.saves.push(body);
        store.profile = {
          ...store.profile,
          ...body,
          id: store.profile.id,
          fields: body.fields ?? store.profile.fields,
          updatedAt: new Date().toISOString(),
        };
        route.fulfill({ status: method === 'POST' ? 201 : 200, json: store.profile });
        return true;
      }
      if (/\/versions$/.test(path)) {
        route.fulfill({ json: [] });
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
  await page.getByRole('button', { name: `Edit: ${PROFILE_NAME}` }).first().click();
  await page.locator('.pp-studio').waitFor();
  await page.locator('.pp-canvas-field').first().waitFor();
  await page.waitForTimeout(450);
}

const round = (value: number, digits = 3): number => {
  if (!Number.isFinite(value)) return NaN;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};
const clamp = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, value));

// ---------------------------------------------------------------------------
// Read-only measurement
// ---------------------------------------------------------------------------

interface CanvasRead {
  zoom: number;
  baseScale: number;
  effectiveScale: number;
  canvasTransform: string | null;
  mode: string | null;
  focus: boolean;
  dialog: boolean;
  anchorState: string | null;
  undoDisabled: boolean | null;
  redoDisabled: boolean | null;
  saveStatus: string | null;
  zoomPill: string | null;
  statusZoom: string | null;
  dialogZoom: string | null;
  snapStates: Record<string, boolean>;
  fields: any[];
  grips: any[];
  gripNames: string[];
  viewport: any;
}

async function readCanvas(page: Page, root = ''): Promise<CanvasRead> {
  return page.evaluate((rootSel) => {
    const scope: ParentNode = rootSel ? (document.querySelector(rootSel) as HTMLElement) : document;
    const content = scope?.querySelector('.pp-canvas-viewport__content') as HTMLElement | null;
    const num = (el: Element | null, name: string): number => {
      const raw = el?.getAttribute(name);
      const value = raw === null || raw === undefined ? Number.NaN : Number(raw);
      return Number.isFinite(value) ? value : Number.NaN;
    };
    const label = (el: Element | null): string | null => (el?.textContent ?? '').trim() || null;
    const fields = Array.from(scope?.querySelectorAll('.pp-canvas-field[data-field-id]') ?? []).map((node) => {
      const el = node as HTMLElement;
      const r = el.getBoundingClientRect();
      const parent = el.parentElement as HTMLElement | null;
      const pr = parent?.getBoundingClientRect() ?? null;
      const layer = el.querySelector('.pp-canvas-field__content') as HTMLElement | null;
      return {
        id: el.getAttribute('data-field-id'),
        label: el.getAttribute('aria-label'),
        locked: el.getAttribute('data-locked') === 'true',
        lockBadge: Boolean(el.querySelector('[data-field-lock-badge]')),
        ariaDisabled: el.getAttribute('aria-disabled'),
        pressed: el.getAttribute('aria-pressed'),
        disabled: (el as HTMLButtonElement).disabled,
        cursor: getComputedStyle(el).cursor,
        transform: layer ? getComputedStyle(layer).transform : 'none',
        cssLeftPx: el.style.left ? Number.parseFloat(el.style.left) : null,
        cssTopPx: el.style.top ? Number.parseFloat(el.style.top) : null,
        rect: { left: r.left, top: r.top, width: r.width, height: r.height },
        printableOrigin: pr ? { left: pr.left, top: pr.top, width: pr.width, height: pr.height } : null,
        visible: r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight,
        // Counted by name: the eight resize grips are `nw n ne e se s sw w`. A grip
        // that is renamed or missing has to show up as a count, not hide behind a class.
        resizeGrips: Array.from(el.querySelectorAll('[data-grip]'))
          .filter((node) => ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].includes(node.getAttribute('data-grip') ?? '')).length,
        rotateGrips: el.querySelectorAll('[data-grip="rotate"]').length,
        gripNames: Array.from(el.querySelectorAll('[data-grip]')).map((node) => node.getAttribute('data-grip')),
        legacyResizeHandles: el.querySelectorAll('.pp-resize-handle').length,
      };
    });
    const grips = Array.from(scope?.querySelectorAll('[data-grip]') ?? []).map((node) => {
      const el = node as HTMLElement;
      const r = el.getBoundingClientRect();
      return {
        kind: el.getAttribute('data-grip'),
        className: el.className,
        left: r.left, top: r.top, width: r.width, height: r.height,
        underFieldId: el.closest('.pp-canvas-field')?.getAttribute('data-field-id') ?? null,
      };
    });
    const activeTab = document.querySelector('.pp-studio__bar [role="tab"][aria-selected="true"]');
    const findButton = (name: string): HTMLButtonElement | null =>
      (Array.from(document.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') || '') === name) as HTMLButtonElement) ?? null;
    const undo = findButton('Undo (Ctrl/Cmd+Z)');
    const redo = findButton('Redo (Ctrl/Cmd+Shift+Z)');
    const save = document.querySelector('[data-save-status]') as HTMLElement | null;
    const snapStates: Record<string, boolean> = {};
    for (const b of Array.from(document.querySelectorAll('.pp-studio__inspector button[aria-pressed]'))) {
      const name = b.getAttribute('aria-label');
      if (name) snapStates[name] = b.getAttribute('aria-pressed') === 'true';
    }
    const viewportEl = document.querySelector('.pp-canvas-viewport') as HTMLElement | null;
    const vr = viewportEl?.getBoundingClientRect() ?? null;
    const anchorEl = document.querySelector('[data-field-anchor]');
    return {
      zoom: num(content, 'data-canvas-zoom'),
      baseScale: num(content, 'data-canvas-base-scale'),
      effectiveScale: num(content, 'data-canvas-scale'),
      canvasTransform: content ? content.style.transform : null,
      mode: activeTab?.getAttribute('data-mode') ?? null,
      focus: document.querySelector('.pp-studio')?.getAttribute('data-focus') === 'true',
      dialog: Boolean(document.querySelector('.paper-preview-modal')),
      anchorState: anchorEl?.getAttribute('data-field-anchor') ?? null,
      undoDisabled: undo ? undo.disabled : null,
      redoDisabled: redo ? redo.disabled : null,
      saveStatus: save?.getAttribute('data-save-status') ?? null,
      zoomPill: label(document.querySelector('.pp-studio__zoom-value')),
      statusZoom: label(document.querySelector('[data-status="zoom"] .studio-status-bar__value')),
      dialogZoom: label(document.querySelector('.paper-preview-modal__zoom-readout')),
      snapStates,
      fields,
      grips,
      gripNames: Array.from(scope?.querySelectorAll('[data-grip]') ?? []).map((node) => node.getAttribute('data-grip')),
      viewport: vr ? { left: vr.left, top: vr.top, width: vr.width, height: vr.height } : null,
      // The viewport paints a pan cursor while the Space latch is held.
      panReady: Boolean(document.querySelector('.pp-canvas-viewport.is-pan-ready')),
    } as CanvasRead;
  }, root);
}

function fieldOf(canvas: CanvasRead, id: string): any | null {
  return canvas.fields.find((f) => f.id === id) ?? null;
}

/** The field's anchor in millimetres, measured from rendered geometry. */
function metrics(field: any, canvas: CanvasRead): any | null {
  if (!field) return null;
  const transform = field.transform ?? 'none';
  const turned = transform !== 'none' && transform !== '';
  const printable = field.printableOrigin;
  const fromRect = printable
    ? {
      x: (field.rect.left - printable.left) / canvas.effectiveScale,
      y: (field.rect.top - printable.top) / canvas.effectiveScale,
    }
    : { x: Number.NaN, y: Number.NaN };
  const fromCss = field.cssLeftPx !== null && field.cssTopPx !== null && canvas.baseScale > 0
    ? { x: field.cssLeftPx / canvas.baseScale, y: field.cssTopPx / canvas.baseScale }
    : { x: Number.NaN, y: Number.NaN };
  const x = Number.isFinite(fromCss.x) && turned ? fromCss.x : fromRect.x;
  const y = Number.isFinite(fromCss.y) && turned ? fromCss.y : fromRect.y;
  return {
    xMm: round(x),
    yMm: round(y),
    xDots: round((x * DPI) / MM_PER_INCH),
    yDots: round((y * DPI) / MM_PER_INCH),
    widthMm: round(field.rect.width / canvas.effectiveScale),
    heightMm: round(field.rect.height / canvas.effectiveScale),
    widthDots: round((field.rect.width / canvas.effectiveScale * DPI) / MM_PER_INCH),
    heightDots: round((field.rect.height / canvas.effectiveScale * DPI) / MM_PER_INCH),
    rectPx: {
      x: round(field.rect.left, 2), y: round(field.rect.top, 2),
      w: round(field.rect.width, 2), h: round(field.rect.height, 2),
    },
    anchorSource: turned ? 'css-left/top (turned)' : 'rect',
    transform,
    label: field.label,
    locked: field.locked,
    lockBadge: field.lockBadge,
    cursor: field.cursor,
    pressed: field.pressed,
    disabled: field.disabled,
  };
}

function zoomInfo(canvas: CanvasRead): any {
  return {
    percent: round(canvas.zoom * 100, 1),
    multiplier: round(canvas.zoom, 4),
    baseScalePxPerMm: round(canvas.baseScale, 4),
    effectiveScalePxPerMm: round(canvas.effectiveScale, 4),
    pill: canvas.zoomPill,
    status: canvas.statusZoom,
    dialog: canvas.dialogZoom,
  };
}

async function elementAt(page: Page, x: number, y: number): Promise<any> {
  return page.evaluate(({ x, y }) => {
    const describe = (el: Element | null): any => {
      if (!el) return null;
      return {
        tag: el.tagName,
        className: String((el as HTMLElement).className || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.'),
        fieldId: el.getAttribute('data-field-id'),
        grip: el.getAttribute('data-grip'),
        role: el.getAttribute('role'),
        ariaLabel: (el.getAttribute('aria-label') || '').slice(0, 48),
        pointerEvents: getComputedStyle(el).pointerEvents,
        text: (el.textContent || '').trim().slice(0, 24),
      };
    };
    return { x: Math.round(x), y: Math.round(y), top: describe(document.elementFromPoint(x, y)) };
  }, { x, y });
}

interface StartPoint { ok: boolean; x: number; y: number; reason?: string; hit?: any; rect?: any; candidates?: any[] }

/**
 * A press point that is really on the field interior.
 *
 * Uses the centre of the field's visible intersection first, then the visible
 * corners, and refuses any point that lands on a grip: the whole point of the
 * exercise is the field's own move surface.
 */
async function pointerStart(page: Page, id: string, root = ''): Promise<StartPoint> {
  return page.evaluate(({ id, rootSel }) => {
    const scope: ParentNode = rootSel ? (document.querySelector(rootSel) as HTMLElement) : document;
    const el = scope?.querySelector(`.pp-canvas-field[data-field-id="${id}"]`) as HTMLElement | null;
    const describe = (node: Element | null): string => {
      if (!node) return 'none';
      const cls = String((node as HTMLElement).className || '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
      const fid = node.getAttribute('data-field-id');
      const grip = node.getAttribute('data-grip');
      return `${node.tagName}${cls ? `.${cls}` : ''}${fid ? `[data-field-id=${fid}]` : ''}${grip ? `[data-grip=${grip}]` : ''}`;
    };
    if (!el) return { ok: false, x: 0, y: 0, reason: 'field-not-found' };
    const r = el.getBoundingClientRect();
    // Clip to the canvas viewport the field lives in: the viewport owns the
    // overflow, so a sheet panned under the rail/inspector is not reachable there
    // and sampling it would hit the panel instead.
    const viewportEl = el.closest('.pp-canvas-viewport') as HTMLElement | null;
    const vr = viewportEl?.getBoundingClientRect() ?? null;
    const left = Math.max(r.left, vr ? vr.left : 0, 4);
    const top = Math.max(r.top, vr ? vr.top : 0, 4);
    const right = Math.min(r.right, vr ? vr.right : innerWidth, innerWidth - 4);
    const bottom = Math.min(r.bottom, vr ? vr.bottom : innerHeight, innerHeight - 4);
    const rect = { left: r.left, top: r.top, width: r.width, height: r.height };
    if (right - left < 2 || bottom - top < 2) {
      return { ok: false, x: r.left + r.width / 2, y: r.top + r.height / 2, reason: 'field-outside-viewport', rect };
    }
    const candidates: Array<[number, number]> = [
      [(left + right) / 2, (top + bottom) / 2],
      [left + 2, top + 2], [right - 2, top + 2], [left + 2, bottom - 2], [right - 2, bottom - 2],
      [(left + right) / 2, top + 2], [(left + right) / 2, bottom - 2],
    ];
    const seen: any[] = [];
    for (const [x, y] of candidates) {
      const hit = document.elementFromPoint(x, y);
      seen.push({ x: Math.round(x), y: Math.round(y), hit: describe(hit) });
      if (hit && (hit === el || el.contains(hit))) {
        if (hit.closest('[data-grip]')) continue;
        return { ok: true, x, y, rect, hit: describe(hit), candidates: seen };
      }
    }
    return { ok: false, x: candidates[0]![0], y: candidates[0]![1], reason: 'field-interior-not-under-pointer', rect, candidates: seen };
  }, { id, rootSel: root });
}

// ---------------------------------------------------------------------------
// Pointer gestures
// ---------------------------------------------------------------------------

async function mouseDrag(page: Page, x: number, y: number, dx: number, dy: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.waitForTimeout(35);
  await page.mouse.down();
  await page.waitForTimeout(35);
  // A real hand does not teleport: intermediate samples exercise the threshold.
  await page.mouse.move(x + dx * 0.4, y + dy * 0.4, { steps: 5 });
  await page.waitForTimeout(40);
  await page.mouse.move(x + dx, y + dy, { steps: 14 });
  await page.waitForTimeout(90);
  await page.mouse.up();
  await page.waitForTimeout(150);
}

interface DragCfg {
  workflow: string;
  step: string;
  id: string;
  root?: string;
  dxPx: number;
  dyPx: number;
  expect: 'move' | 'no-move';
  tolMm?: number;
  point?: { x: number; y: number };
  selectFirst?: boolean;
  note?: string;
  extra?: Record<string, any>;
}

async function selectField(page: Page, id: string, root = ''): Promise<void> {
  const start = await pointerStart(page, id, root);
  if (!start.ok) return;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(220);
}

async function drag(page: Page, cfg: DragCfg): Promise<Row | null> {
  const root = cfg.root ?? '';
  if (cfg.selectFirst) await selectField(page, cfg.id, root);
  if (!cfg.point) await ensureFieldVisible(page, cfg.id, root);
  const before = await readCanvas(page, root);
  const f0 = fieldOf(before, cfg.id);
  if (!f0) {
    return record({
      workflow: cfg.workflow, step: cfg.step, pass: false, note: `no ${cfg.id} inside "${root || 'body'}"`,
      mode: before.mode, zoom: zoomInfo(before),
    });
  }
  const start = cfg.point ?? await pointerStart(page, cfg.id, root);
  const pointer = await elementAt(page, start.x, start.y);
  if (!cfg.point && !start.ok) {
    return record({
      workflow: cfg.workflow, step: cfg.step, pass: false,
      note: `could not place a press on the field interior (${start.reason})`,
      mode: before.mode, zoom: zoomInfo(before), pointer, startPoint: start,
    });
  }
  await mouseDrag(page, start.x, start.y, cfg.dxPx, cfg.dyPx);
  const after = await readCanvas(page, root);
  const f1 = fieldOf(after, cfg.id);
  const m0 = metrics(f0, before);
  const m1 = metrics(f1, after);

  const expected = {
    dxMm: round(cfg.dxPx / before.effectiveScale),
    dyMm: round(cfg.dyPx / before.effectiveScale),
  };
  const actual = { dxMm: round(m1.xMm - m0.xMm), dyMm: round(m1.yMm - m0.yMm) };
  const moved = Math.hypot(actual.dxMm, actual.dyMm) > 0.05;
  const tolerance = cfg.tolMm ?? 0.15;
  const error = Math.hypot(actual.dxMm - expected.dxMm, actual.dyMm - expected.dyMm);
  let pass: boolean;
  let rule: string;
  if (cfg.expect === 'no-move') {
    pass = !moved;
    rule = 'field must not move at all';
  } else {
    // Direction is checked separately: a snap may pull the field up to the 2 mm
    // threshold, but nothing may move it backwards along the drag.
    const dot = actual.dxMm * expected.dxMm + actual.dyMm * expected.dyMm;
    pass = moved && error <= tolerance && dot > 0;
    rule = `field must move (${expected.dxMm}, ${expected.dyMm}) mm ± ${tolerance} mm in the drag direction`;
  }
  const row: Row = {
    workflow: cfg.workflow,
    step: cfg.step,
    kind: cfg.expect,
    mode: before.mode,
    dialog: before.dialog,
    focus: before.focus,
    zoom: zoomInfo(before),
    anchorState: before.anchorState,
    pointer: { x: round(start.x, 1), y: round(start.y, 1), element: pointer.top, startPoint: start.ok ? 'field interior' : 'forced point' },
    field: cfg.id,
    before: m0,
    after: m1,
    expectedMm: expected,
    actualMm: actual,
    errorMm: round(error),
    toleranceMm: tolerance,
    moved,
    pass,
    rule,
    note: cfg.note ?? `${cfg.dxPx},${cfg.dyPx} px`,
    extra: cfg.extra ?? {},
  };
  return record(row);
}

// ---------------------------------------------------------------------------
// Controls (all pressed with the mouse)
// ---------------------------------------------------------------------------

async function clickLocator(page: Page, locator: ReturnType<Page['locator']>): Promise<boolean> {
  if ((await locator.count()) === 0) return false;
  const target = locator.first();
  await target.scrollIntoViewIfNeeded().catch(() => undefined);
  const box = await target.boundingBox().catch(() => null);
  if (!box) return false;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(25);
  await page.mouse.down();
  await page.waitForTimeout(25);
  await page.mouse.up();
  await page.waitForTimeout(180);
  return true;
}

const buttonByLabel = (page: Page, label: string) => page.locator(`button[aria-label="${label}"]:visible`);

async function setToggle(page: Page, workflow: string, label: string, on: boolean): Promise<Row> {
  // The field context wraps the six switches in a disclosure; the paper context
  // renders them open. Open it first, the way an operator would.
  const disclosure = page.locator('.pp-studio__inspector details.pp-props__details');
  if ((await disclosure.count()) > 0) {
    const open = await disclosure.first().evaluate((element) => (element as HTMLDetailsElement).open).catch(() => true);
    if (!open) {
      await clickLocator(page, disclosure.first().locator('summary'));
      await page.waitForTimeout(160);
    }
  }
  const button = buttonByLabel(page, label);
  if ((await button.count()) === 0) {
    return record({ workflow, step: `switch "${label}" ${on ? 'on' : 'off'}`, pass: false, note: 'control not found', mode: null });
  }
  const before = await button.first().getAttribute('aria-pressed');
  if (before !== (on ? 'true' : 'false')) await clickLocator(page, button);
  const after = await button.first().getAttribute('aria-pressed');
  return record({
    workflow,
    step: `switch "${label}" ${on ? 'on' : 'off'}`,
    pass: after === (on ? 'true' : 'false'),
    note: `aria-pressed ${before} -> ${after}`,
    extra: { label, wanted: on ? 'true' : 'false', before, after },
  });
}

async function pressZoom(page: Page, label: 'Zoom in' | 'Zoom out' | 'Fit page' | 'Actual size'): Promise<boolean> {
  const button = page.locator(`.pp-studio__zoom button[aria-label="${label}"]:visible`).first();
  if ((await button.count()) === 0) return false;
  if (await button.isDisabled().catch(() => true)) return false;
  return clickLocator(page, button);
}

async function readZoomPercent(page: Page): Promise<number> {
  const text = await page.locator('.pp-studio__zoom-value').first().textContent().catch(() => null);
  const match = /(\d+(?:\.\d+)?)\s*%/.exec(text ?? '');
  return match ? Number(match[1]) : Number.NaN;
}

/**
 * Walks the real zoom ladder (status-bar buttons, then ctrl+wheel for the last
 * few percent) to the stop nearest a requested percentage.
 */
async function setZoomNearest(page: Page, target: number): Promise<{ reached: number; stops: number[]; via: string }> {
  const stops: number[] = [await readZoomPercent(page)];
  let via = 'status-bar zoom in/out';
  const close = (value: number): boolean => Math.abs(value - target) <= Math.max(1.5, target * 0.03);
  for (let i = 0; i < 40; i += 1) {
    const current = await readZoomPercent(page);
    if (close(current)) return { reached: current, stops, via };
    const direction: 'in' | 'out' = target > current ? 'in' : 'out';
    if (!(await pressZoom(page, direction === 'in' ? 'Zoom in' : 'Zoom out'))) break;
    const next = await readZoomPercent(page);
    stops.push(next);
    if (next === current) break;
    if (Math.abs(next - target) > Math.abs(current - target)) {
      // Stepped past: go back one stop, then refine with the wheel.
      await pressZoom(page, direction === 'in' ? 'Zoom out' : 'Zoom in');
      break;
    }
  }
  if (!close(await readZoomPercent(page))) {
    via = 'status-bar ladder + ctrl+wheel';
    for (let i = 0; i < 12; i += 1) {
      const current = await readZoomPercent(page);
      if (Math.abs(current - target) <= 0.6) break;
      const box = await page.locator('.pp-canvas-viewport').first().boundingBox();
      if (!box) break;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, target > current ? -100 : 100);
      await page.keyboard.up('Control');
      await page.waitForTimeout(70);
    }
  }
  return { reached: await readZoomPercent(page), stops, via };
}

/** Space + drag: the pan modifier, delivered as real key and pointer input. */
async function panBySpace(page: Page, dx: number, dy: number): Promise<any> {
  const canvas = await readCanvas(page);
  const vp = canvas.viewport;
  const sx = vp.left + vp.width / 2;
  const sy = vp.top + vp.height / 2;
  await page.mouse.move(sx, sy);
  await page.keyboard.down('Space');
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.waitForTimeout(40);
  await page.mouse.move(sx + dx, sy + dy, { steps: 10 });
  await page.waitForTimeout(60);
  await page.mouse.up();
  await page.waitForTimeout(60);
  await page.keyboard.up('Space');
  await page.waitForTimeout(120);
  return readCanvas(page);
}

/**
 * Pans with Space by the *minimum* needed to bring the field fully inside.
 *
 * Centring looks tidier but oscillates: a field at a corner is only reachable by a
 * pan larger than the gesture clamp, so centring overshoots and the next call pans
 * back. The minimal correction converges in one or two gestures.
 */
async function ensureFieldVisible(page: Page, id: string, root = ''): Promise<boolean> {
  const margin = 28;
  for (let i = 0; i < 6; i += 1) {
    const canvas = await readCanvas(page, root);
    const field = fieldOf(canvas, id);
    const vp = canvas.viewport;
    if (!field || !vp) return false;
    const r = field.rect;
    let dx = 0;
    let dy = 0;
    if (r.left < vp.left + margin) dx = vp.left + margin - r.left;
    else if (r.right > vp.left + vp.width - margin) dx = vp.left + vp.width - margin - r.right;
    if (r.top < vp.top + margin) dy = vp.top + margin - r.top;
    else if (r.bottom > vp.top + vp.height - margin) dy = vp.top + vp.height - margin - r.bottom;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return true;
    await panBySpace(page, clamp(dx, -320, 320), clamp(dy, -260, 260));
  }
  return false;
}

async function recordState(page: Page, workflow: string, step: string, root = ''): Promise<Row> {
  const canvas = await readCanvas(page, root);
  const fields: any = {};
  for (const f of canvas.fields) fields[f.id] = metrics(f, canvas);
  return record({
    workflow,
    step,
    type: 'state',
    mode: canvas.mode,
    dialog: canvas.dialog,
    focus: canvas.focus,
    zoom: zoomInfo(canvas),
    anchorState: canvas.anchorState,
    undoDisabled: canvas.undoDisabled,
    redoDisabled: canvas.redoDisabled,
    saveStatus: canvas.saveStatus,
    snapStates: canvas.snapStates,
    grips: canvas.grips,
    fields,
    pass: true,
  });
}

/** Closes the page and saves the workflow recording under a readable name. */
async function finishVideo(page: Page, video: any, slug: string): Promise<void> {
  await page.close().catch(() => undefined);
  if (!video) return;
  await video.saveAs(join(VIDEO_DIR, `${slug}.webm`)).catch(() => undefined);
}

const slugify = (text: string): string => text
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 80);

test.beforeEach(() => {
  resetStore();
  FAILURES = [];
});

// ===========================================================================
// W1 — select and drag the header from the paper centre to each corner and
// back; drag the footer, a barcode and a QR independently.
// ===========================================================================

test('W1 header to centre, four corners and back, then footer barcode QR', async ({ page }) => {
  test.setTimeout(300_000);
  const video = page.video();
  const workflow = 'W1 direct manipulation';
  try {
    await openStudio(page);
    await recordState(page, workflow, 'state on open (Design)');
    await selectField(page, 'f-header');
    await recordState(page, workflow, 'state after selecting the header');

    const centre = { x: 48, y: 35.5 };
    const corners = [
      ['top-left', { x: 0, y: 0 }],
      ['top-right', { x: 96, y: 0 }],
      ['bottom-right', { x: 96, y: 71 }],
      ['bottom-left', { x: 0, y: 71 }],
    ] as const;

    let current = fieldOf(await readCanvas(page), 'f-header');
    let canvas = await readCanvas(page);
    await drag(page, {
      workflow,
      step: 'drag the header from 4,4 mm to the paper centre (48, 35.5 mm)',
      id: 'f-header',
      dxPx: (centre.x - (current.rect.left - current.printableOrigin.left) / canvas.effectiveScale) * canvas.effectiveScale,
      dyPx: (centre.y - (current.rect.top - current.printableOrigin.top) / canvas.effectiveScale) * canvas.effectiveScale,
      expect: 'move',
      tolMm: 2.5,
      note: 'snapping is at its default (on): the moving field edges may be captured by a sheet edge, another field edge or the sheet centre line, up to the 2 mm threshold',
    });

    for (const [name, corner] of corners) {
      canvas = await readCanvas(page);
      current = fieldOf(canvas, 'f-header');
      if (!current) break;
      const dx = (corner.x - (current.rect.left - current.printableOrigin.left) / canvas.effectiveScale) * canvas.effectiveScale;
      const dy = (corner.y - (current.rect.top - current.printableOrigin.top) / canvas.effectiveScale) * canvas.effectiveScale;
      await ensureFieldVisible(page, 'f-header');
      await drag(page, {
        workflow,
        step: `drag the header to the ${name} corner of the printable area (${corner.x}, ${corner.y} mm)`,
        id: 'f-header',
        dxPx: dx,
        dyPx: dy,
        expect: 'move',
        tolMm: 2.2,
        note: 'the corner is a sheet/printable edge, so a snap may pull it up to 2 mm',
        extra: { targetMm: corner },
      });
      // and back
      canvas = await readCanvas(page);
      current = fieldOf(canvas, 'f-header');
      const bx = (centre.x - (current.rect.left - current.printableOrigin.left) / canvas.effectiveScale) * canvas.effectiveScale;
      const by = (centre.y - (current.rect.top - current.printableOrigin.top) / canvas.effectiveScale) * canvas.effectiveScale;
      await ensureFieldVisible(page, 'f-header');
      await drag(page, {
        workflow,
        step: `drag the header back to the centre from the ${name} corner`,
        id: 'f-header',
        dxPx: bx,
        dyPx: by,
        expect: 'move',
        tolMm: 2.5,
        note: 'back at the centre; snapping (on by default) may still pull the field\'s edges onto another field or the sheet centre',
        extra: { targetMm: centre },
      });
    }

    for (const [id, dx, dy, label] of [
      ['f-footer', 60, 40, 'footer'],
      ['f-barcode', 40, 30, 'barcode'],
      ['f-qr', -40, -30, 'QR'],
    ] as const) {
      await selectField(page, id);
      await drag(page, {
        workflow,
        step: `drag the ${label} independently by ${dx},${dy} px`,
        id,
        dxPx: dx,
        dyPx: dy,
        expect: 'move',
        tolMm: 2.2,
        note: `${label} only; the other three fields must keep their own coordinates`,
      });
    }
    await recordState(page, workflow, 'state after every W1 drag');
    await page.screenshot({ path: join(OUT, 'w1-after-drags.png') }).catch(() => undefined);
  } finally {
    await finishVideo(page, video, slugify('W1 header corners footer barcode qr'));
  }
  expect(FAILURES, `W1 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});

// ===========================================================================
// W2 — a press on the field interior within 1 px of each grip edge must MOVE
// the field, never resize or rotate it.
// ===========================================================================

test('W2 field interior next to every grip edge moves, never resizes', async ({ page }) => {
  test.setTimeout(240_000);
  const video = page.video();
  const workflow = 'W2 grip-edge press';
  try {
    await openStudio(page);
    await selectField(page, 'f-header');
    const canvas = await readCanvas(page);
    const field = fieldOf(canvas, 'f-header');

    const inventory = record({
      workflow,
      step: 'inventory the pointer grips on a single selected field',
      type: 'inventory',
      mode: canvas.mode,
      zoom: zoomInfo(canvas),
      grips: canvas.grips,
      resizeHandleCount: resizeGripCount(canvas),
      rotateHandleCount: canvas.grips.filter((g) => g.kind === 'rotate').length,
      gripKinds: canvas.gripNames,
      legacyResizeHandleCount: canvas.fields.find((f) => f.id === 'f-header')?.legacyResizeHandles ?? null,
      pass: resizeGripCount(canvas) === 8 && canvas.grips.filter((g) => g.kind === 'rotate').length === 1,
      note: `${canvas.grips.length} grip(s): ${canvas.grips.map((g) => `${g.kind} ${round(g.width, 1)}x${round(g.height, 1)} screen px`).join(', ')} — 12 CSS px handles with a 6 px air gap, magnified by the ${round(canvas.zoom * 100, 0)}% zoom`,
    });
    expect(inventory.pass).toBe(true);

    const r = field.rect;

    /** Points inside the field, 1 px from the field edge that faces a grip. */
    const pointsFor = (grip: any): Array<{ x: number; y: number; label: string }> => {
      const list: Array<{ x: number; y: number; label: string }> = [];
      const gripOnRight = grip.left >= r.left + r.width / 2;
      const gripOnLeft = grip.left + grip.width <= r.left + r.width / 2;
      const centreY = clamp(grip.top + grip.height / 2, r.top + 1, r.top + r.height - 1);
      const centreX = clamp(grip.left + grip.width / 2, r.left + 1, r.left + r.width - 1);
      if (gripOnRight) {
        list.push({ x: r.left + r.width - 1, y: centreY, label: `${grip.kind} grip, 1 px inside the field's right edge at the grip's centre` });
        list.push({ x: r.left + r.width - 1, y: clamp(grip.top + 1, r.top + 1, r.top + r.height - 1), label: `${grip.kind} grip, 1 px inside the field's right edge at the grip's top` });
        list.push({ x: r.left + r.width - 1, y: clamp(grip.top + grip.height - 1, r.top + 1, r.top + r.height - 1), label: `${grip.kind} grip, 1 px inside the field's right edge at the grip's bottom` });
        list.push({ x: r.left + r.width - 1, y: r.top + r.height - 1, label: `${grip.kind} grip, the field corner nearest the grip, 1 px inset` });
        list.push({ x: r.left + r.width - 1, y: r.top + 1, label: `${grip.kind} grip, the field corner diagonally nearest, 1 px inset` });
      } else if (gripOnLeft) {
        list.push({ x: r.left + 1, y: centreY, label: `${grip.kind} grip, 1 px inside the field's left edge at the grip's centre` });
        list.push({ x: r.left + 1, y: clamp(grip.top + 1, r.top + 1, r.top + r.height - 1), label: `${grip.kind} grip, 1 px inside the field's left edge at the grip's top` });
        list.push({ x: r.left + 1, y: r.top + r.height - 1, label: `${grip.kind} grip, the field corner nearest the grip, 1 px inset` });
      } else {
        list.push({ x: centreX, y: grip.top < r.top ? r.top + 1 : r.top + r.height - 1, label: `${grip.kind} grip, 1 px inside the facing horizontal edge` });
      }
      return list;
    };

    for (const grip of canvas.grips) {
      const gripDistance = (p: { x: number; y: number }): number => Math.hypot(
        Math.max(grip.left - p.x, 0, p.x - (grip.left + grip.width)),
        Math.max(grip.top - p.y, 0, p.y - (grip.top + grip.height)),
      );
      for (const point of pointsFor(grip)) {
        const sizeBefore = field.rect;
        const transformBefore = field.transform;
        const row = await drag(page, {
          workflow,
          step: point.label,
          id: 'f-header',
          point,
          dxPx: 34,
          dyPx: 22,
          expect: 'move',
          tolMm: SNAP_TOL_MM,
          note: `press is ${round(gripDistance(point), 1)} px from the ${grip.kind} grip's box; the field interior must win`,
          extra: { grip: { kind: grip.kind, left: round(grip.left, 1), top: round(grip.top, 1), width: round(grip.width, 1), height: round(grip.height, 1) }, gripDistancePx: round(gripDistance(point), 2) },
        });
        const after = await readCanvas(page);
        const f = fieldOf(after, 'f-header');
        const geometryChanged = Math.abs(f.rect.width - sizeBefore.width) > 1
          || Math.abs(f.rect.height - sizeBefore.height) > 1
          || f.transform !== transformBefore;
        if (geometryChanged && row) {
          row.pass = false;
          row.note = `${row.note} | the grip acted instead of the field: size ${round(sizeBefore.width, 1)}x${round(sizeBefore.height, 1)} -> ${round(f.rect.width, 1)}x${round(f.rect.height, 1)} px, transform ${transformBefore} -> ${f.transform}`;
          FAILURES.push(`${workflow} :: ${point.label}`);
          appendFileSync(RESULTS_JSONL, `${JSON.stringify({ ...row, correction: 'geometry changed' })}\n`, 'utf8');
        } else if (!row) {
          FAILURES.push(`${workflow} :: ${point.label}`);
        }
        // Put the field back so every press starts from the same box.
        await page.getByRole('button', { name: 'Undo (Ctrl/Cmd+Z)' }).first().click().catch(() => undefined);
        await page.waitForTimeout(160);
      }
    }
    await recordState(page, workflow, 'state after the grip-edge presses');
  } finally {
    await finishVideo(page, video, slugify('W2 grip edge press moves field'));
  }
  expect(FAILURES, `W2 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});

// ===========================================================================
// W3 — resize with the handles (inventory first: the brief expects eight),
// rotate with the rotation handle, then drag the rotated field.
// ===========================================================================

/** The eight resize grips, clockwise from the top-left corner, as `data-grip`. */
const RESIZE_GRIP_NAMES: string[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Which edges of the field's own box each grip drags (-1 leading, 0 none, +1 trailing). */
const RESIZE_GRIP_AXES: Record<string, { xMm: -1 | 0 | 1; yMm: -1 | 0 | 1 }> = {
  nw: { xMm: -1, yMm: -1 },
  n: { xMm: 0, yMm: -1 },
  ne: { xMm: 1, yMm: -1 },
  e: { xMm: 1, yMm: 0 },
  se: { xMm: 1, yMm: 1 },
  s: { xMm: 0, yMm: 1 },
  sw: { xMm: -1, yMm: 1 },
  w: { xMm: -1, yMm: 0 },
};

/** How many of the eight named resize grips a canvas reading found. */
function resizeGripCount(canvas: CanvasRead): number {
  return canvas.grips.filter((grip) => RESIZE_GRIP_NAMES.includes(grip.kind)).length;
}

/** The four edges of a measured field box, in millimetres. */
function edgesOf(measured: any): any {
  return {
    leftMm: measured.xMm,
    rightMm: round(measured.xMm + measured.widthMm),
    topMm: measured.yMm,
    bottomMm: round(measured.yMm + measured.heightMm),
    widthMm: measured.widthMm,
    heightMm: measured.heightMm,
  };
}

/** Printer dots for a millimetre distance, computed here from dpi / 25.4. */
const toDots = (mm: number): number => round((mm * DPI) / MM_PER_INCH, 1);

function rotationDegrees(transform: string | null | undefined): number | null {
  if (!transform || transform === 'none') return 0;
  const m = /matrix\(([^)]+)\)/.exec(transform);
  if (!m) return null;
  const parts = m[1]!.split(',').map((value) => Number(value.trim()));
  if (parts.length < 2) return null;
  return Math.round((Math.atan2(parts[1]!, parts[0]!) * 180) / Math.PI);
}

test('W3 resize grips, rotation grip, then drag the turned field', async ({ page }) => {
  test.setTimeout(600_000);
  const video = page.video();
  const workflow = 'W3 resize and rotate';
  try {
    await openStudio(page);
    await selectField(page, 'f-barcode');
    const canvas = await readCanvas(page);
    const field = fieldOf(canvas, 'f-barcode');

    // --- the eight resize grips on the symbol field -----------------------
    //
    // A barcode stores an independent width and height, so every one of the eight
    // grips has two real axes it can edit. Each gesture has to write exactly one
    // patch: the edge the grip drags follows the pointer, the edge opposite it does
    // not move at all, and ONE undo puts every field back exactly where it was (a
    // gesture that wrote two history entries could only half-revert). Snapping is
    // switched off first, so the assertion is pointer arithmetic and not a snap
    // threshold.
    for (const label of ['Smart guides', 'Sheet edges', 'Printable edges', 'Other fields', 'Grid', 'Quarter turns']) {
      await setToggle(page, workflow, label, false);
    }

    /** Every field's anchor and size in millimetres, keyed by field id. */
    const fieldStateKey = (canvas: CanvasRead): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const f of canvas.fields) {
        const m = metrics(f, canvas);
        out[f.id] = `${m.xMm}/${m.yMm}/${m.widthMm}/${m.heightMm}`;
      }
      return out;
    };

    interface GripRun {
      id: string;
      name: string;
      fieldType: 'barcode' | 'text';
      dxPx: number;
      dyPx: number;
      expect: 'resize' | 'move';
      toleranceMm?: number;
    }

    /**
     * One real pointer drag on one named grip, measured and then undone.
     *
     * `data-grip` is read from the element under the pointer before the press, the
     * four box edges are measured before and after, and the canvas is re-read after
     * a single Undo press — that is where "one gesture = one patch" is proven.
     */
    const runGrip = async (run: GripRun): Promise<void> => {
      // The pane's pan range cannot always put a corner field at its centre, so the
      // minimal correction is used: bring the field wholly inside the pane, select it,
      // and insist the selection really landed before a grip is looked for.
      await ensureFieldVisible(page, run.id);
      await selectField(page, run.id);
      let before = await readCanvas(page);
      if (fieldOf(before, run.id)?.pressed !== 'true') {
        await ensureFieldVisible(page, run.id);
        await selectField(page, run.id);
        before = await readCanvas(page);
      }
      const grip = before.grips.find((g) => g.kind === run.name) ?? null;
      const m0 = metrics(fieldOf(before, run.id), before);
      if (!grip || !m0) {
        record({
          workflow,
          step: `${run.name} grip on the ${run.fieldType} field`,
          pass: false,
          mode: before.mode,
          zoom: zoomInfo(before),
          note: `no [data-grip="${run.name}"] inside the field: aria-pressed=${fieldOf(before, run.id)?.pressed ?? 'missing'}, rect ${JSON.stringify(fieldOf(before, run.id)?.rect ?? null)}, canvas grips ${JSON.stringify(before.gripNames)}`,
        });
        return;
      }
      const point = { x: grip.left + grip.width / 2, y: grip.top + grip.height / 2 };
      const pointer = await elementAt(page, point.x, point.y);
      const onGrip = pointer.top?.grip === run.name;
      // What this grip can actually edit. Text without a stored box width has no
      // horizontal dimension, so its x axis is inert: the model hands `e`/`w` and the
      // horizontal half of a corner to the move surface instead of doing nothing.
      const declared = RESIZE_GRIP_AXES[run.name] ?? { xMm: 0 as -1 | 0 | 1, yMm: 0 as -1 | 0 | 1 };
      const axes: { xMm: -1 | 0 | 1; yMm: -1 | 0 | 1 } = run.expect === 'move'
        ? { xMm: 0, yMm: 0 }
        : run.fieldType === 'text' ? { xMm: 0, yMm: declared.yMm } : declared;
      const expected = {
        dxMm: round(run.dxPx / before.effectiveScale),
        dyMm: round(run.dyPx / before.effectiveScale),
      };
      await mouseDrag(page, point.x, point.y, run.dxPx, run.dyPx);
      const after = await readCanvas(page);
      const m1 = metrics(fieldOf(after, run.id), after);
      if (!m1) {
        record({
          workflow,
          step: `${run.name} grip on the ${run.fieldType} field`,
          pass: false,
          mode: after.mode,
          zoom: zoomInfo(after),
          note: 'the field disappeared from the canvas after the grip drag',
        });
        return;
      }
      const e0 = edgesOf(m0);
      const e1 = edgesOf(m1);
      const dragged: string[] = [];
      const fixed: string[] = [];
      if (axes.xMm === -1) { dragged.push('left'); fixed.push('right'); }
      if (axes.xMm === 1) { dragged.push('right'); fixed.push('left'); }
      if (axes.yMm === -1) { dragged.push('top'); fixed.push('bottom'); }
      if (axes.yMm === 1) { dragged.push('bottom'); fixed.push('top'); }
      // A left-aligned text field keeps its left edge: its width is the ink's own.
      if (run.fieldType === 'text') fixed.push('left');
      const draggedDelta = {
        dxMm: axes.xMm === 0 ? 0 : round(axes.xMm === -1 ? e1.leftMm - e0.leftMm : e1.rightMm - e0.rightMm),
        dyMm: axes.yMm === 0 ? 0 : round(axes.yMm === -1 ? e1.topMm - e0.topMm : e1.bottomMm - e0.bottomMm),
      };
      const moveDelta = { dxMm: round(m1.xMm - m0.xMm), dyMm: round(m1.yMm - m0.yMm) };
      const dragError = Math.max(
        axes.xMm === 0 ? 0 : Math.abs(draggedDelta.dxMm - expected.dxMm),
        axes.yMm === 0 ? 0 : Math.abs(draggedDelta.dyMm - expected.dyMm),
      );
      const fixedDelta = fixed.reduce(
        (worst, edge) => Math.max(worst, Math.abs(round(e1[`${edge}Mm`] - e0[`${edge}Mm`]))),
        0,
      );
      const moveError = Math.max(Math.abs(moveDelta.dxMm - expected.dxMm), Math.abs(moveDelta.dyMm - expected.dyMm));
      const sizeDelta = Math.max(Math.abs(e1.widthMm - e0.widthMm), Math.abs(e1.heightMm - e0.heightMm));
      const tolerance = run.toleranceMm ?? 0.15;
      const undoDisabledAfter = after.undoDisabled;
      await page.getByRole('button', { name: 'Undo (Ctrl/Cmd+Z)' }).first().click().catch(() => undefined);
      await page.waitForTimeout(240);
      const undone = await readCanvas(page);
      const mU = metrics(fieldOf(undone, run.id), undone);
      const restored = Boolean(mU)
        && Math.abs(mU.xMm - m0.xMm) <= 0.02 && Math.abs(mU.yMm - m0.yMm) <= 0.02
        && Math.abs(mU.widthMm - m0.widthMm) <= 0.02 && Math.abs(mU.heightMm - m0.heightMm) <= 0.02;
      const beforeKey = fieldStateKey(before);
      const undoneKey = fieldStateKey(undone);
      const othersUnchanged = Object.keys(undoneKey).every((id) => undoneKey[id] === beforeKey[id]);
      // A resize may not touch the axis its grip does not drag; text is exempt on the
      // width axis, because the ink widens when the font grows, and is checked on its
      // anchor instead.
      const untouchedDelta = run.expect === 'resize' && run.fieldType === 'text'
        ? Math.abs(m1.xMm - m0.xMm)
        : run.expect === 'resize'
          ? Math.max(axes.xMm === 0 ? Math.abs(e1.widthMm - e0.widthMm) : 0, axes.yMm === 0 ? Math.abs(e1.heightMm - e0.heightMm) : 0)
          : 0;
      const pass = onGrip
        && undoDisabledAfter === false
        && restored
        && othersUnchanged
        && (run.expect === 'resize'
          ? dragError <= tolerance && fixedDelta <= 0.08 && untouchedDelta <= 0.08
          : moveError <= tolerance && sizeDelta <= 0.08);
      record({
        workflow,
        step: `${run.name} grip on the ${run.fieldType} field: drag ${run.dxPx},${run.dyPx} px`,
        kind: run.expect === 'resize' ? 'resize-grip' : 'grip-promotes-to-move',
        mode: before.mode,
        zoom: zoomInfo(before),
        field: run.id,
        fieldType: run.fieldType,
        grip: {
          name: run.name,
          declaredAxes: declared,
          effectiveAxes: axes,
          draggedEdges: dragged,
          oppositeEdgesFixed: fixed,
          box: {
            left: round(grip.left, 1), top: round(grip.top, 1),
            width: round(grip.width, 1), height: round(grip.height, 1),
          },
          fieldGrips: before.gripNames,
        },
        pointer: { x: round(point.x, 1), y: round(point.y, 1), element: pointer.top, onGrip },
        before: m0,
        after: m1,
        edges: { before: e0, after: e1 },
        draggedDeltaMm: draggedDelta,
        draggedDeltaDots: { dx: toDots(draggedDelta.dxMm), dy: toDots(draggedDelta.dyMm) },
        moveDeltaMm: moveDelta,
        expectedMm: expected,
        dragErrorMm: round(dragError),
        oppositeEdgeDeltaMm: round(fixedDelta),
        untouchedAxisDeltaMm: round(untouchedDelta),
        sizeDeltaMm: round(sizeDelta),
        toleranceMm: tolerance,
        history: { undoDisabledAfter, restoredToBefore: restored, otherFieldsUnchanged: othersUnchanged },
        pass,
        rule: run.expect === 'resize'
          ? 'the dragged edge moves by the pointer delta, the opposite edge stays fixed, and the whole gesture is one patch'
          : 'a grip whose axis the field cannot resize moves the field, it never does nothing',
        note: run.expect === 'resize'
          ? `${run.name}: ${dragged.join('+') || 'no'} edge moved ${draggedDelta.dxMm},${draggedDelta.dyMm} mm (${toDots(draggedDelta.dxMm)},${toDots(draggedDelta.dyMm)} dots) against a ${expected.dxMm},${expected.dyMm} mm pointer delta; ${fixed.join('+')} stayed put (${round(fixedDelta, 3)} mm); box ${round(m1.widthMm, 2)} x ${round(m1.heightMm, 2)} mm; one undo restored every field (${restored})`
          : `${run.name}: the field moved ${moveDelta.dxMm},${moveDelta.dyMm} mm (pointer ${expected.dxMm},${expected.dyMm} mm) and its box stayed ${round(m1.widthMm, 2)} x ${round(m1.heightMm, 2)} mm; one undo restored it (${restored})`,
      });
    };

    // The eight-name inventory, asserted before a grip is touched.
    await selectField(page, 'f-barcode');
    const gripCanvas = await readCanvas(page);
    const gripDom = await page.evaluate(() => {
      const field = document.querySelector('.pp-canvas-field[aria-pressed="true"]');
      const grips = Array.from(field?.querySelectorAll('[data-grip]') ?? []).map((node) => ({
        grip: node.getAttribute('data-grip'),
        className: String((node as HTMLElement).className ?? ''),
        widthPx: Math.round((node as HTMLElement).getBoundingClientRect().width * 10) / 10,
        heightPx: Math.round((node as HTMLElement).getBoundingClientRect().height * 10) / 10,
      }));
      return {
        names: grips.map((grip) => grip.grip),
        classes: grips.map((grip) => grip.className),
        sizesPx: grips.map((grip) => `${grip.widthPx}x${grip.heightPx}`),
        resizeGripElements: field?.querySelectorAll('.pp-resize-grip').length ?? 0,
        legacyResizeHandleElements: field?.querySelectorAll('.pp-resize-handle').length ?? 0,
        rotateHandleElements: field?.querySelectorAll('.pp-rotate-handle').length ?? 0,
      };
    });
    const expectedGripNames = [...RESIZE_GRIP_NAMES, 'rotate'];
    record({
      workflow,
      step: 'inventory the pointer grips on one selected field: eight resize names plus rotate',
      type: 'inventory',
      mode: gripCanvas.mode,
      zoom: zoomInfo(gripCanvas),
      grips: gripCanvas.grips,
      gripNames: gripDom.names,
      resizeHandleCount: gripDom.resizeGripElements,
      legacyResizeHandleCount: gripDom.legacyResizeHandleElements,
      rotateHandleCount: gripDom.rotateHandleElements,
      handleClasses: gripDom.classes,
      gripSizesPx: gripDom.sizesPx,
      pass: JSON.stringify(gripDom.names) === JSON.stringify(expectedGripNames)
        && gripDom.resizeGripElements === 8
        && gripDom.legacyResizeHandleElements === 1
        && gripDom.rotateHandleElements === 1,
      note: `${gripDom.names.length} grips in DOM order ${JSON.stringify(gripDom.names)}: ${gripDom.resizeGripElements} .pp-resize-grip${gripDom.resizeGripElements === 1 ? '' : 's'} plus ${gripDom.rotateHandleElements} .pp-rotate-handle; the legacy .pp-resize-handle corner still matches exactly ${gripDom.legacyResizeHandleElements} element (${gripDom.classes.find((text) => text.includes('pp-resize-handle')) ?? 'none'}), each ${gripDom.sizesPx[0] ?? 'n/a'} screen px at ${round(gripCanvas.zoom * 100, 0)}% zoom`,
      rule: 'one selected field carries the eight named resize grips and the rotate grip; the legacy corner class stays unique',
    });

    // --- all eight grips, on the barcode -----------------------------------
    const barcodeRuns: GripRun[] = [
      { id: 'f-barcode', name: 'nw', fieldType: 'barcode', dxPx: -20, dyPx: -16, expect: 'resize' },
      { id: 'f-barcode', name: 'n', fieldType: 'barcode', dxPx: 12, dyPx: -16, expect: 'resize' },
      { id: 'f-barcode', name: 'ne', fieldType: 'barcode', dxPx: 20, dyPx: -16, expect: 'resize' },
      { id: 'f-barcode', name: 'e', fieldType: 'barcode', dxPx: 20, dyPx: 12, expect: 'resize' },
      { id: 'f-barcode', name: 'se', fieldType: 'barcode', dxPx: 20, dyPx: 16, expect: 'resize' },
      { id: 'f-barcode', name: 's', fieldType: 'barcode', dxPx: -12, dyPx: 16, expect: 'resize' },
      { id: 'f-barcode', name: 'sw', fieldType: 'barcode', dxPx: -20, dyPx: 16, expect: 'resize' },
      { id: 'f-barcode', name: 'w', fieldType: 'barcode', dxPx: -20, dyPx: -12, expect: 'resize' },
    ];
    for (const run of barcodeRuns) await runGrip(run);

    // --- the eight grips, on the text field --------------------------------
    //
    // Text stores no box width: `n`/`s` and the vertical half of a corner resize the
    // font, while `e`/`w` and horizontal-first corners hand the gesture to the move
    // surface. Every grip is exercised so none can silently do nothing.
    const textRuns: GripRun[] = [
      { id: 'f-header', name: 'n', fieldType: 'text', dxPx: 10, dyPx: -30, expect: 'resize', toleranceMm: 0.35 },
      { id: 'f-header', name: 's', fieldType: 'text', dxPx: -10, dyPx: 30, expect: 'resize', toleranceMm: 0.35 },
      { id: 'f-header', name: 'nw', fieldType: 'text', dxPx: -6, dyPx: -30, expect: 'resize', toleranceMm: 0.35 },
      { id: 'f-header', name: 'ne', fieldType: 'text', dxPx: 6, dyPx: -30, expect: 'resize', toleranceMm: 0.35 },
      { id: 'f-header', name: 'sw', fieldType: 'text', dxPx: -6, dyPx: 30, expect: 'resize', toleranceMm: 0.35 },
      { id: 'f-header', name: 'se', fieldType: 'text', dxPx: 6, dyPx: 30, expect: 'resize', toleranceMm: 0.35 },
      { id: 'f-header', name: 'e', fieldType: 'text', dxPx: 40, dyPx: 8, expect: 'move' },
      { id: 'f-header', name: 'w', fieldType: 'text', dxPx: -40, dyPx: -8, expect: 'move' },
    ];
    // The header starts at 4,4 mm, where a 40 px move to the left is clamped at the
    // printable edge — correct app behaviour, but it would hide the gesture. Put it
    // in the middle of the paper with the real preset first, then exercise the grips.
    await selectField(page, 'f-header');
    const centrePreset = buttonByLabel(page, 'Center');
    if ((await centrePreset.count()) === 0) {
      record({ workflow, step: 'place the header at the paper centre', pass: false, note: 'position preset "Center" not found' });
    } else {
      await clickLocator(page, centrePreset);
      await page.waitForTimeout(220);
      const centred = await readCanvas(page);
      const centredField = metrics(fieldOf(centred, 'f-header'), centred);
      record({
        workflow,
        step: 'place the header at the paper centre with the "Center" preset so a 40 px grip move has room',
        type: 'preset',
        mode: centred.mode,
        zoom: zoomInfo(centred),
        after: centredField,
        pass: Boolean(centredField),
        note: `the header now sits at ${centredField?.xMm},${centredField?.yMm} mm; every text grip drag below starts from here`,
      });
    }
    await ensureFieldVisible(page, 'f-header');
    await recordState(page, workflow, 'state before the eight text-field grip runs');
    for (const run of textRuns) await runGrip(run);
    // --- rotation ---
    await selectField(page, 'f-header');
    const rotCanvas = await readCanvas(page);
    const rotateGrip = rotCanvas.grips.find((g) => g.kind === 'rotate');
    if (!rotateGrip) {
      FAILURES.push(`${workflow} :: no rotation grip at all`);
    } else {
      const header = fieldOf(rotCanvas, 'f-header');
      const pivotX = header.rect.left;
      const pivotY = header.rect.top;
      const gx = rotateGrip.left + rotateGrip.width / 2;
      const gy = rotateGrip.top + rotateGrip.height / 2;
      const radius = Math.hypot(gx - pivotX, gy - pivotY);
      const angle = Math.atan2(gy - pivotY, gx - pivotX);
      const target = angle + Math.PI / 2;
      const targetX = pivotX + radius * Math.cos(target);
      const targetY = pivotY + radius * Math.sin(target);
      const pointer = await elementAt(page, gx, gy);
      await mouseDrag(page, gx, gy, targetX - gx, targetY - gy);
      const rotated = fieldOf(await readCanvas(page), 'f-header');
      const degrees = rotationDegrees(rotated.transform);
      record({
        workflow,
        step: 'drag the rotation grip a quarter turn around the field anchor',
        kind: 'rotate',
        mode: rotCanvas.mode,
        zoom: zoomInfo(rotCanvas),
        field: 'f-header',
        pointer: { x: round(gx, 1), y: round(gy, 1), element: pointer.top },
        before: { transform: header.transform, degrees: rotationDegrees(header.transform) },
        after: { transform: rotated.transform, degrees },
        pass: degrees === 90,
        note: `computed rotation ${rotationDegrees(header.transform)}deg -> ${degrees}deg (transform ${rotated.transform})`,
        rule: 'a quarter-turn drag must store exactly 90 degrees',
      });
      await recordState(page, workflow, 'state with the field turned 90 degrees');

      // Drag the turned field: the shared helper measures a turned box through its
      // inline left/top anchor, because a 90 degree turn changes the bounding box.
      await drag(page, {
        workflow,
        step: 'drag the 90 degree field by 45,30 px',
        id: 'f-header',
        dxPx: 45,
        dyPx: 30,
        expect: 'move',
        tolMm: 0.15,
        note: 'snapping is off for this workflow, so the turned box must follow the pointer exactly: the anchor moves by pointer delta / effective scale even though the bounding box is turned',
      });
    }

    // --- one kept resize at the persistence boundary ----------------------
    //
    // The eight gestures above were undone one by one; this one is kept and saved,
    // so the PUT body proves the patch that lands in the document carries the
    // millimetres and printer dots the canvas measured.
    await ensureFieldVisible(page, 'f-barcode');
    await selectField(page, 'f-barcode');
    const keptBefore = await readCanvas(page);
    const keptGrip = keptBefore.grips.find((g) => g.kind === 'se') ?? null;
    const keptM0 = metrics(fieldOf(keptBefore, 'f-barcode'), keptBefore);
    if (!keptGrip || !keptM0) {
      record({ workflow, step: 'keep one se resize, save it, and compare the PUT body', pass: false, note: 'no se grip on the barcode' });
    } else {
      await mouseDrag(page, keptGrip.left + keptGrip.width / 2, keptGrip.top + keptGrip.height / 2, 20, 16);
      const keptAfter = await readCanvas(page);
      const keptM1 = metrics(fieldOf(keptAfter, 'f-barcode'), keptAfter);
      const savesBefore = store.saves.length;
      const putPromise = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && /\/api\/v1\/paper-profiles\/[^/]+$/.test(new URL(response.url()).pathname),
      { timeout: 20_000 }).catch(() => null);
      const saveChip = page.locator('[data-save-status]').first();
      if ((await saveChip.count()) > 0) await clickLocator(page, saveChip);
      else await page.getByRole('button', { name: 'Save', exact: true }).first().click().catch(() => undefined);
      const put = await putPromise;
      await page.waitForTimeout(600);
      const savedRequests = store.saves.length - savesBefore;
      const storedBody = savedRequests === 1 ? store.saves.at(-1) : null;
      const storedField = storedBody?.fields?.find((f: any) => f.id === 'f-barcode') ?? null;
      const storedSizes = storedField ? {
        widthMm: round(storedField.barcodeWidthMm),
        heightMm: round(storedField.barcodeHeightMm),
        xMm: round(storedField.xMm),
        yMm: round(storedField.yMm),
      } : null;
      const sizeDelta = storedSizes
        ? Math.max(Math.abs(storedSizes.widthMm - keptM1.widthMm), Math.abs(storedSizes.heightMm - keptM1.heightMm))
        : Infinity;
      const anchorDelta = storedSizes
        ? Math.hypot(storedSizes.xMm - keptM1.xMm, storedSizes.yMm - keptM1.yMm)
        : Infinity;
      const e0 = edgesOf(keptM0);
      const e1 = edgesOf(keptM1);
      record({
        workflow,
        step: 'keep one se resize, save it, and compare the PUT body with the measured box',
        kind: 'resize-persistence',
        mode: keptAfter.mode,
        zoom: zoomInfo(keptAfter),
        field: 'f-barcode',
        fieldType: 'barcode',
        grip: { name: 'se', axes: RESIZE_GRIP_AXES.se, draggedEdges: ['right', 'bottom'], oppositeEdgesFixed: ['left', 'top'] },
        before: keptM0,
        after: keptM1,
        measuredDeltaMm: { widthMm: round(e1.widthMm - e0.widthMm), heightMm: round(e1.heightMm - e0.heightMm) },
        measuredDeltaDots: { width: toDots(e1.widthMm - e0.widthMm), height: toDots(e1.heightMm - e0.heightMm) },
        fixedEdgesMm: { leftMm: round(e1.leftMm - e0.leftMm), topMm: round(e1.topMm - e0.topMm) },
        stored: storedSizes,
        savedRequests,
        pass: Boolean(put) && savedRequests === 1 && sizeDelta <= 0.12 && anchorDelta <= 0.05
          && Math.abs(e1.leftMm - e0.leftMm) <= 0.08 && Math.abs(e1.topMm - e0.topMm) <= 0.08,
        note: `se drag 20,16 px made the box ${round(e1.widthMm, 2)} x ${round(e1.heightMm, 2)} mm (${round(e1.widthMm - e0.widthMm, 2)} x ${round(e1.heightMm - e0.heightMm, 2)} mm = ${toDots(e1.widthMm - e0.widthMm)} x ${toDots(e1.heightMm - e0.heightMm)} dots); left/top edges moved ${round(e1.leftMm - e0.leftMm, 3)} / ${round(e1.topMm - e0.topMm, 3)} mm; ${savedRequests} PUT(s), HTTP ${put?.status() ?? 'none'}; stored ${storedSizes?.widthMm ?? 'n/a'} x ${storedSizes?.heightMm ?? 'n/a'} mm at ${storedSizes?.xMm ?? 'n/a'},${storedSizes?.yMm ?? 'n/a'} mm (size delta ${round(sizeDelta, 3)} mm)`,
        rule: 'a kept resize gesture is one patch, and the persisted patch equals the millimetres and dots the canvas measured',
      });
    }
  } finally {
    await finishVideo(page, video, slugify('W3 resize rotation turned drag'));
  }
  expect(FAILURES, `W3 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});

// ===========================================================================
// W4 — the nine alignment presets (anchoring off by default), anchoring on/off
// and snapping all on / all off.
// ===========================================================================

test('W4 nine presets, anchoring off and on, snapping all on and off', async ({ page }) => {
  test.setTimeout(420_000);
  const video = page.video();
  const workflow = 'W4 presets anchoring snapping';
  try {
    await openStudio(page);
    await selectField(page, 'f-header');
    const canvas0 = await readCanvas(page);
    record({
      workflow,
      step: 'persistent anchoring state for a freshly opened profile',
      type: 'default-state',
      mode: canvas0.mode,
      zoom: zoomInfo(canvas0),
      anchorState: canvas0.anchorState,
      pass: canvas0.anchorState === 'off',
      note: `data-field-anchor="${canvas0.anchorState}" (the default must be "off": a preset moves once and does not stay attached)`,
      rule: 'persistent anchoring is off by default',
    });

    const presets: Array<[string, 'left' | 'right' | 'centre', 'top' | 'bottom' | 'middle']> = [
      ['Top left', 'left', 'top'],
      ['Top', 'centre', 'top'],
      ['Top right', 'right', 'top'],
      ['Left', 'left', 'middle'],
      ['Center', 'centre', 'middle'],
      ['Right', 'right', 'middle'],
      ['Bottom left', 'left', 'bottom'],
      ['Bottom', 'centre', 'bottom'],
      ['Bottom right', 'right', 'bottom'],
    ];
    for (const [label, horizontal, vertical] of presets) {
      const button = buttonByLabel(page, label);
      if ((await button.count()) === 0) {
        record({ workflow, step: `apply preset "${label}"`, pass: false, note: 'preset button not found' });
        continue;
      }
      await clickLocator(page, button);
      await page.waitForTimeout(180);
      const placedCanvas = await readCanvas(page);
      const placed = fieldOf(placedCanvas, 'f-header');
      record({
        workflow,
        step: `apply position preset "${label}"`,
        type: 'preset',
        mode: placedCanvas.mode,
        zoom: zoomInfo(placedCanvas),
        anchorState: placedCanvas.anchorState,
        after: metrics(placed, placedCanvas),
        pass: true,
        note: `placed the header at ${round(placed.rect.left - placed.printableOrigin.left, 1)} px, ${round(placed.rect.top - placed.printableOrigin.top, 1)} px from the printable origin (${metrics(placed, placedCanvas).xMm}, ${metrics(placed, placedCanvas).yMm} mm)`,
      });
      // Anchoring OFF: the field is free, so it must move by the pointer delta.
      const dxPx = horizontal === 'right' ? -55 : horizontal === 'left' ? 55 : 28;
      const dyPx = vertical === 'bottom' ? -40 : vertical === 'top' ? 40 : 20;
      await drag(page, {
        workflow,
        step: `drag immediately after preset "${label}" (anchoring off)`,
        id: 'f-header',
        dxPx,
        dyPx,
        expect: 'move',
        tolMm: 2.9,
        note: 'snapping is at its default: each axis may be captured by up to the 2 mm threshold (hypot(2,2) = 2.83 mm)',
        extra: { preset: label, anchorState: placedCanvas.anchorState },
      });
    }

    // --- persistent anchoring ON, then OFF ---
    const anchorLabel = 'Keep position when the size changes';
    const anchorButton = buttonByLabel(page, anchorLabel);
    if ((await anchorButton.count()) === 0) {
      record({ workflow, step: 'turn persistent anchoring on', pass: false, note: 'anchor control not found' });
    } else {
      if ((await anchorButton.first().getAttribute('aria-pressed')) !== 'true') await clickLocator(page, anchorButton);
      const onCanvas = await readCanvas(page);
      record({
        workflow,
        step: 'turn persistent anchoring ON',
        type: 'toggle',
        mode: onCanvas.mode,
        anchorState: onCanvas.anchorState,
        pass: onCanvas.anchorState === 'on',
        note: `data-field-anchor="${onCanvas.anchorState}"`,
      });
      await drag(page, {
        workflow,
        step: 'drag with persistent anchoring ON',
        id: 'f-header',
        dxPx: 45,
        dyPx: 30,
        expect: 'move',
        tolMm: 2.2,
        note: 'a drag re-captures the anchor in the same patch, so the move still lands on the pointer delta',
      });
      const offButton = buttonByLabel(page, anchorLabel);
      if ((await offButton.first().getAttribute('aria-pressed')) === 'true') await clickLocator(page, offButton);
      const offCanvas = await readCanvas(page);
      record({
        workflow,
        step: 'turn persistent anchoring back OFF',
        type: 'toggle',
        mode: offCanvas.mode,
        anchorState: offCanvas.anchorState,
        pass: offCanvas.anchorState === 'off',
        note: `data-field-anchor="${offCanvas.anchorState}"`,
      });
      await drag(page, {
        workflow,
        step: 'drag with persistent anchoring OFF',
        id: 'f-header',
        dxPx: 45,
        dyPx: 30,
        expect: 'move',
        tolMm: 2.2,
      });
    }

    // --- snapping: every switch off, drag, then every switch on, drag ---
    const switches = ['Smart guides', 'Sheet edges', 'Printable edges', 'Other fields', 'Grid', 'Quarter turns'];
    for (const label of switches) await setToggle(page, workflow, label, false);
    const offState = await readCanvas(page);
    record({
      workflow,
      step: 'every snapping switch is OFF',
      type: 'state',
      mode: offState.mode,
      zoom: zoomInfo(offState),
      snapStates: offState.snapStates,
      pass: switches.every((label) => offState.snapStates[label] === false),
      note: JSON.stringify(offState.snapStates),
    });
    await drag(page, {
      workflow,
      step: 'drag with every snapping switch OFF',
      id: 'f-header',
      dxPx: 37,
      dyPx: 23,
      expect: 'move',
      tolMm: 0.15,
      note: 'with snapping off the committed delta is exactly the pointer delta',
    });
    for (const label of switches) await setToggle(page, workflow, label, true);
    const onState = await readCanvas(page);
    record({
      workflow,
      step: 'every snapping switch is ON',
      type: 'state',
      mode: onState.mode,
      zoom: zoomInfo(onState),
      snapStates: onState.snapStates,
      pass: switches.every((label) => onState.snapStates[label] === true),
      note: JSON.stringify(onState.snapStates),
    });
    await drag(page, {
      workflow,
      step: 'drag with every snapping switch ON',
      id: 'f-header',
      dxPx: 37,
      dyPx: 23,
      expect: 'move',
      tolMm: 2.2,
      note: 'a snap may pull the field up to the 2 mm threshold',
    });
    await recordState(page, workflow, 'state after the preset/anchoring/snapping matrix');
  } finally {
    await finishVideo(page, video, slugify('W4 presets anchoring snapping'));
  }
  expect(FAILURES, `W4 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});

// ===========================================================================
// W5 — zoom 25 / 100 / 164 / 250 / 400 % with the real controls, and the
// mm = px / (base x zoom) contract at each stop.
// ===========================================================================

test('W5 zoom ladder and the mm = px / (base x zoom) contract', async ({ page }) => {
  test.setTimeout(420_000);
  const video = page.video();
  const workflow = 'W5 zoom contract';
  try {
    await openStudio(page);
    // Snapping off: the calibration drag must be pure pointer arithmetic.
    for (const label of ['Smart guides', 'Sheet edges', 'Printable edges', 'Other fields', 'Grid']) {
      await setToggle(page, workflow, label, false);
    }
    await selectField(page, 'f-barcode');

    const initial = await readCanvas(page);
    record({
      workflow,
      step: 'initial zoom on opening the studio',
      type: 'zoom-state',
      mode: initial.mode,
      zoom: zoomInfo(initial),
      pass: Number(/(\d+)\s*%/.exec(initial.zoomPill ?? '')?.[1]) === Math.round(initial.zoom * 100),
      note: `status-bar pill "${initial.zoomPill}", data-canvas-zoom ${initial.zoom}, base ${round(initial.baseScale, 4)} px/mm, effective ${round(initial.effectiveScale, 4)} px/mm`,
    });

    const targets = [25, 100, 164, 250, 400];
    for (const target of targets) {
      if (target === 25) {
        // Walk down to the clamp, one real press at a time.
        for (let i = 0; i < 30; i += 1) {
          if (!(await pressZoom(page, 'Zoom out'))) break;
        }
      } else if (target === 100) {
        await pressZoom(page, 'Actual size');
      }
      const result = await setZoomNearest(page, target);
      const canvas = await readCanvas(page);
      record({
        workflow,
        step: `zoom to ${target}% (reached ${result.reached}%)`,
        type: 'zoom-state',
        mode: canvas.mode,
        zoom: zoomInfo(canvas),
        reached: result.reached,
        ladder: result.stops,
        via: result.via,
        pass: Math.abs(result.reached - target) <= Math.max(3, target * 0.05),
        note: `pill "${canvas.zoomPill}"; ladder ${result.stops.join(' -> ')}%; controls: ${result.via}`,
        rule: 'the zoom controls reach the requested stop (the ladder is multiplicative, so the nearest stop is reported)',
      });
      const visible = await ensureFieldVisible(page, 'f-barcode');
      if (!visible) {
        record({ workflow, step: `pan the barcode into view at ${result.reached}%`, pass: false, note: 'Space-drag could not bring the field into view' });
        continue;
      }
      const beforeCanvas = await readCanvas(page);
      const dxPx = 40;
      const dyPx = 24;
      const row = await drag(page, {
        workflow,
        step: `drag the barcode by 40,24 px at ${round(beforeCanvas.zoom * 100, 1)}% zoom`,
        id: 'f-barcode',
        dxPx,
        dyPx,
        expect: 'move',
        tolMm: 0.05,
        note: `expected ${round(dxPx / beforeCanvas.effectiveScale)} mm / ${round(dyPx / beforeCanvas.effectiveScale)} mm from ${round(beforeCanvas.baseScale, 4)} px/mm base x ${round(beforeCanvas.zoom, 4)} zoom`,
        extra: {
          contract: `mm = px / (base x zoom) = ${dxPx} / (${round(beforeCanvas.baseScale, 4)} x ${round(beforeCanvas.zoom, 4)})`,
          contractToleranceMm: 0.05,
        },
      });
      if (row) {
        row.expectedMm = { dxMm: round(dxPx / beforeCanvas.effectiveScale), dyMm: round(dyPx / beforeCanvas.effectiveScale) };
        row.contractMmPerPx = round(1 / beforeCanvas.effectiveScale, 6);
      }
      await recordState(page, workflow, `state at ${round(beforeCanvas.zoom * 100, 1)}% zoom after the drag`);
    }

    // --- keyboard zoom: + / - / 0 must each be exactly one step ---
    const keyboardSteps: Array<[string, number]> = [
      ['press "+" once', 1.25],
      ['press "+" again', 1.25],
      ['press "-" once', 1 / 1.25],
      ['press "0" (actual size)', 1],
    ];
    for (const [label, factor] of keyboardSteps) {
      const before = await readCanvas(page);
      if (label.includes('"0"')) {
        await page.keyboard.press('0');
      } else {
        await page.keyboard.press(label.includes('"-"') ? '-' : '=');
      }
      await page.waitForTimeout(160);
      const after = await readCanvas(page);
      const expectedZoom = label.includes('"0"') ? 1 : before.zoom * factor;
      const pass = Math.abs(after.zoom - expectedZoom) <= 0.02 * Math.max(1, expectedZoom);
      record({
        workflow,
        step: `keyboard: ${label}`,
        type: 'zoom-keyboard',
        mode: after.mode,
        zoom: zoomInfo(after),
        before: zoomInfo(before),
        pass,
        note: `multiplier ${round(before.zoom, 4)} -> ${round(after.zoom, 4)} (expected ${round(expectedZoom, 4)})`,
        rule: 'keyboard + / - / 0 are one zoom step / actual size',
      });
    }

    // --- clamps: the control is disabled at 25% and at 800% ---
    for (let i = 0; i < 30; i += 1) if (!(await pressZoom(page, 'Zoom out'))) break;
    const atMin = await readCanvas(page);
    const minDisabled = await page.locator('.pp-studio__zoom button[aria-label="Zoom out"]').first().isDisabled();
    record({
      workflow,
      step: 'zoom out to the 25% clamp',
      type: 'zoom-clamp',
      mode: atMin.mode,
      zoom: zoomInfo(atMin),
      pass: Math.abs(atMin.zoom - 0.25) < 0.001 && minDisabled,
      note: `multiplier ${round(atMin.zoom, 4)} (${atMin.zoomPill}); the Zoom out control reports disabled=${minDisabled}`,
      rule: '25% is the floor and Zoom out is disabled there',
    });
    for (let i = 0; i < 30; i += 1) if (!(await pressZoom(page, 'Zoom in'))) break;
    const atMax = await readCanvas(page);
    const maxDisabled = await page.locator('.pp-studio__zoom button[aria-label="Zoom in"]').first().isDisabled();
    record({
      workflow,
      step: 'zoom in to the 800% clamp',
      type: 'zoom-clamp',
      mode: atMax.mode,
      zoom: zoomInfo(atMax),
      pass: Math.abs(atMax.zoom - 8) < 0.001 && maxDisabled,
      note: `multiplier ${round(atMax.zoom, 4)} (${atMax.zoomPill}); the Zoom in control reports disabled=${maxDisabled}`,
      rule: '800% is the ceiling and Zoom in is disabled there',
    });
    await page.screenshot({ path: join(OUT, 'w5-zoom-800.png') }).catch(() => undefined);

    // --- Fit page: the fourth status-bar control, from the 800% clamp back to a
    // page that is wholly inside the canvas pane ---
    const beforeFit = await readCanvas(page);
    await pressZoom(page, 'Fit page');
    await page.waitForTimeout(300);
    const fitted = await readCanvas(page);
    const printable = fitted.fields[0]?.printableOrigin ?? null;
    const vp = fitted.viewport;
    const inside = Boolean(printable && vp
      && printable.left >= vp.left - 1 && printable.left + printable.width <= vp.left + vp.width + 1
      && printable.top >= vp.top - 1 && printable.top + printable.height <= vp.top + vp.height + 1);
    const fillsPane = Boolean(printable && vp
      && (Math.abs(printable.width - (vp.width - 32)) <= 24 || Math.abs(printable.height - (vp.height - 32)) <= 24));
    record({
      workflow,
      step: 'press Fit page from the 800% clamp',
      type: 'zoom-state',
      mode: fitted.mode,
      zoom: zoomInfo(fitted),
      before: zoomInfo(beforeFit),
      after: zoomInfo(fitted),
      printableBox: printable,
      viewportBox: vp,
      pass: inside && fillsPane,
      note: `${beforeFit.zoomPill} -> ${fitted.zoomPill}; the whole sheet is inside the pane (${inside}) and fills it to within 24 px of the 16 px padding (${fillsPane})`,
      rule: 'Fit page frames the entire sheet in the canvas pane at the current pane size',
    });

    // --- Actual size is exactly 100% ---
    await pressZoom(page, 'Actual size');
    await page.waitForTimeout(220);
    const actual = await readCanvas(page);
    record({
      workflow,
      step: 'press Actual size from the status bar',
      type: 'zoom-state',
      mode: actual.mode,
      zoom: zoomInfo(actual),
      pass: Math.abs(actual.zoom - 1) < 0.001,
      note: `multiplier ${round(actual.zoom, 4)} (${actual.zoomPill}), base scale ${round(actual.baseScale, 4)} px/mm`,
      rule: 'Actual size is exactly 100% of the editor fit scale',
    });
  } finally {
    await finishVideo(page, video, slugify('W5 zoom 25-100-164-250-400'));
  }
  expect(FAILURES, `W5 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});

// ===========================================================================
// W6 — Design, focus mode, Split View, the expanded canvas dialog; Live Output
// must not be editable.
// ===========================================================================

test('W6 Design, focus, Split View and expanded dialog; Live Output read-only', async ({ page }) => {
  test.setTimeout(300_000);
  const video = page.video();
  const workflow = 'W6 view modes';
  try {
    await openStudio(page);
    await selectField(page, 'f-header');
    await recordState(page, workflow, 'state in Design');
    await drag(page, { workflow, step: 'drag the header in Design', id: 'f-header', dxPx: 40, dyPx: 26, expect: 'move', tolMm: 2.2 });

    // focus mode
    const focusButton = page.locator('button[aria-label="Hide panels (focus canvas)"]:visible');
    if ((await focusButton.count()) > 0) {
      await clickLocator(page, focusButton);
      await page.waitForTimeout(260);
    }
    const focusCanvas = await readCanvas(page);
    record({
      workflow,
      step: 'enter focus mode (Hide panels)',
      type: 'mode-state',
      mode: focusCanvas.mode,
      focus: focusCanvas.focus,
      zoom: zoomInfo(focusCanvas),
      pass: Boolean(focusCanvas.focus),
      note: `focus=${focusCanvas.focus}, mode=${focusCanvas.mode}`,
    });
    await drag(page, { workflow, step: 'drag the header in focus mode', id: 'f-header', dxPx: 40, dyPx: 26, expect: 'move', tolMm: 2.2 });
    await page.getByRole('button', { name: 'Show panels' }).first().click().catch(() => undefined);
    await page.waitForTimeout(220);

    // split view
    await page.getByRole('tab', { name: 'Split View' }).first().click();
    await page.waitForTimeout(700);
    const split = await readCanvas(page, '.pp-studio__pane--design');
    record({
      workflow,
      step: 'switch to Split View',
      type: 'mode-state',
      mode: split.mode,
      zoom: zoomInfo(split),
      pass: split.mode === 'split',
      note: `mode=${split.mode}; design pane fields: ${split.fields.length}; output pane is an iframe`,
    });
    await drag(page, {
      workflow,
      step: 'drag the header in the Split View design pane',
      id: 'f-header',
      root: '.pp-studio__pane--design',
      dxPx: 40,
      dyPx: 26,
      expect: 'move',
      tolMm: 2.2,
    });
    await recordState(page, workflow, 'state in Split View', '.pp-studio__pane--design');

    // expanded canvas dialog
    await page.locator('.pp-studio__menu > summary').first().click();
    await page.waitForTimeout(120);
    await page.getByRole('menuitem', { name: 'Expand canvas' }).first().click();
    await page.waitForTimeout(900);
    const dialog = await readCanvas(page, '.paper-preview-modal');
    record({
      workflow,
      step: 'open the expanded canvas dialog (studio menu -> Expand canvas)',
      type: 'mode-state',
      mode: dialog.mode,
      dialog: dialog.dialog,
      zoom: zoomInfo(dialog),
      pass: dialog.dialog && dialog.fields.length === 4,
      note: `dialog=${dialog.dialog}; fields in the dialog: ${dialog.fields.length}; dialog zoom readout ${dialog.dialogZoom}`,
    });
    await drag(page, {
      workflow,
      step: 'drag the header inside the expanded canvas dialog',
      id: 'f-header',
      root: '.paper-preview-modal',
      dxPx: 40,
      dyPx: 26,
      expect: 'move',
      tolMm: 2.2,
    });
    await recordState(page, workflow, 'state with the expanded dialog open', '.paper-preview-modal');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const closed = await page.locator('.paper-preview-modal').count();
    record({
      workflow,
      step: 'close the expanded dialog with Escape',
      type: 'mode-state',
      pass: closed === 0,
      note: `dialog elements after Escape: ${closed}`,
    });

    // Live Output
    await page.getByRole('tab', { name: 'Live Output' }).first().click();
    await page.waitForTimeout(900);
    const live = await page.evaluate(() => {
      const pane = document.querySelector('.pp-studio__pane--output');
      const fields = pane ? pane.querySelectorAll('.pp-canvas-field').length : -1;
      const iframes = pane ? pane.querySelectorAll('iframe').length : -1;
      const sandbox = pane?.querySelector('iframe')?.getAttribute('sandbox') ?? null;
      const editables = pane ? Array.from(pane.querySelectorAll('input, textarea, [contenteditable="true"], [data-field-id]')).length : -1;
      return { pane: Boolean(pane), fields, iframes, sandbox, editables };
    });
    record({
      workflow,
      step: 'switch to Live Output and inventory its surface',
      type: 'mode-state',
      mode: (await readCanvas(page)).mode,
      live,
      pass: live.pane && live.fields === 0 && live.editables === 0 && live.iframes === 1,
      note: `output pane fields=${live.fields}, editables=${live.editables}, iframes=${live.iframes} (sandbox="${live.sandbox}")`,
      rule: 'Live Output renders a sandboxed preview iframe; it exposes no editable field',
    });
    const before = await readCanvas(page);
    const headerBefore = fieldOf(before, 'f-header');
    // Press and drag on the Live Output pane's own chrome, not across the sandboxed
    // preview iframe: Chromium stops acknowledging input once a drag enters the
    // sandboxed document (already recorded by paper-studio-visual.spec.ts), which
    // would hang the gesture instead of measuring the app. Nothing may change.
    const outputPane = await page.locator('.pp-studio__pane--output').first().boundingBox().catch(() => null);
    if (outputPane) {
      const dx = Math.min(60, outputPane.width * 0.6);
      const dy = 8;
      const x = outputPane.x + Math.min(40, outputPane.width / 2);
      const y = outputPane.y + Math.min(18, outputPane.height / 2);
      const pointer = await elementAt(page, x, y);
      const historyBefore = before.undoDisabled;
      const saveBefore = before.saveStatus;
      await mouseDrag(page, x, y, dx, dy);
      const after = await readCanvas(page);
      const headerAfter = fieldOf(after, 'f-header');
      const unchanged = headerBefore && headerAfter
        && Math.abs(headerAfter.cssLeftPx - headerBefore.cssLeftPx) < 0.01
        && Math.abs(headerAfter.cssTopPx - headerBefore.cssTopPx) < 0.01;
      record({
        workflow,
        step: 'drag on the Live Output preview surface',
        kind: 'no-move',
        mode: after.mode,
        zoom: zoomInfo(after),
        pointer: { x: round(x, 1), y: round(y, 1), element: pointer.top },
        before: metrics(headerBefore, before),
        after: metrics(headerAfter, after),
        pass: Boolean(unchanged) && after.undoDisabled === historyBefore && after.saveStatus === saveBefore,
        note: `the pointer landed on ${pointer.top?.tag}.${pointer.top?.className}; the header did not move and history did not change (undo disabled ${historyBefore} -> ${after.undoDisabled})`,
        rule: 'Live Output is not an editing surface',
      });
    } else {
      record({ workflow, step: 'drag on the Live Output preview surface', pass: false, note: 'the Live Output pane has no box' });
    }
  } finally {
    await finishVideo(page, video, slugify('W6 design focus split expanded live-output'));
  }
  expect(FAILURES, `W6 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});

// ===========================================================================
// W7 — undo/redo every gesture kind, then save, reload and compare stored mm
// and printer dots.
// ===========================================================================

test('W7 undo redo every gesture, save reload and compare stored mm and dots', async ({ page }) => {
  test.setTimeout(360_000);
  const video = page.video();
  const workflow = 'W7 undo redo persistence';
  try {
    await openStudio(page);
    for (const label of ['Smart guides', 'Sheet edges', 'Printable edges', 'Other fields', 'Grid']) {
      await setToggle(page, workflow, label, false);
    }

    const undo = async (): Promise<void> => {
      await page.getByRole('button', { name: 'Undo (Ctrl/Cmd+Z)' }).first().click().catch(() => undefined);
      await page.waitForTimeout(220);
    };
    const redo = async (): Promise<void> => {
      await page.getByRole('button', { name: 'Redo (Ctrl/Cmd+Shift+Z)' }).first().click().catch(() => undefined);
      await page.waitForTimeout(220);
    };
    const measureHeader = async (): Promise<any> => {
      const canvas = await readCanvas(page);
      return { canvas, field: fieldOf(canvas, 'f-header'), mm: metrics(fieldOf(canvas, 'f-header'), canvas) };
    };

    // --- a move ---
    await selectField(page, 'f-header');
    const moveBefore = await measureHeader();
    await drag(page, { workflow, step: 'gesture 1: drag the header (the step that will be undone)', id: 'f-header', dxPx: 42, dyPx: 27, expect: 'move', tolMm: 0.15 });
    const moveAfter = await measureHeader();
    await undo();
    const moveUndone = await measureHeader();
    record({
      workflow,
      step: 'undo the move',
      type: 'undo',
      mode: moveUndone.canvas.mode,
      zoom: zoomInfo(moveUndone.canvas),
      before: moveAfter.mm,
      after: moveUndone.mm,
      pass: Math.abs(moveUndone.mm.xMm - moveBefore.mm.xMm) < 0.02 && Math.abs(moveUndone.mm.yMm - moveBefore.mm.yMm) < 0.02,
      note: `${moveAfter.mm.xMm},${moveAfter.mm.yMm} mm -> ${moveUndone.mm.xMm},${moveUndone.mm.yMm} mm (start ${moveBefore.mm.xMm},${moveBefore.mm.yMm})`,
    });
    await redo();
    const moveRedone = await measureHeader();
    record({
      workflow,
      step: 'redo the move',
      type: 'redo',
      mode: moveRedone.canvas.mode,
      zoom: zoomInfo(moveRedone.canvas),
      before: moveUndone.mm,
      after: moveRedone.mm,
      pass: Math.abs(moveRedone.mm.xMm - moveAfter.mm.xMm) < 0.02 && Math.abs(moveRedone.mm.yMm - moveAfter.mm.yMm) < 0.02,
      note: `back to ${moveRedone.mm.xMm},${moveRedone.mm.yMm} mm`,
    });

    // --- a resize ---
    await selectField(page, 'f-barcode');
    const sizeBefore = (await readCanvas(page)).fields.find((f) => f.id === 'f-barcode');
    const resizeGrip = (await readCanvas(page)).grips.find((g) => g.kind === 's');
    if (resizeGrip) {
      await mouseDrag(page, resizeGrip.left + resizeGrip.width / 2, resizeGrip.top + resizeGrip.height / 2, 0, 30);
      const sizeAfter = (await readCanvas(page)).fields.find((f) => f.id === 'f-barcode');
      await undo();
      const sizeUndone = (await readCanvas(page)).fields.find((f) => f.id === 'f-barcode');
      record({
        workflow,
        step: 'undo the resize',
        type: 'undo',
        pass: Math.abs(sizeUndone.rect.height - sizeBefore.rect.height) < 1 && Math.abs(sizeAfter.rect.height - sizeBefore.rect.height) > 1,
        note: `height ${round(sizeBefore.rect.height, 1)} -> ${round(sizeAfter.rect.height, 1)} -> ${round(sizeUndone.rect.height, 1)} px`,
      });
      await redo();
      const sizeRedone = (await readCanvas(page)).fields.find((f) => f.id === 'f-barcode');
      record({
        workflow,
        step: 'redo the resize',
        type: 'redo',
        pass: Math.abs(sizeRedone.rect.height - sizeAfter.rect.height) < 1,
        note: `height back to ${round(sizeRedone.rect.height, 1)} px`,
      });
    } else {
      record({ workflow, step: 'undo the resize', pass: false, note: 'no resize grip to exercise' });
    }

    // --- a rotation ---
    await selectField(page, 'f-header');
    const rotCanvas = await readCanvas(page);
    const rotateGrip = rotCanvas.grips.find((g) => g.kind === 'rotate');
    const headerForRot = fieldOf(rotCanvas, 'f-header');
    if (rotateGrip) {
      const gx = rotateGrip.left + rotateGrip.width / 2;
      const gy = rotateGrip.top + rotateGrip.height / 2;
      const pivotX = headerForRot.rect.left;
      const pivotY = headerForRot.rect.top;
      const radius = Math.hypot(gx - pivotX, gy - pivotY);
      const angle = Math.atan2(gy - pivotY, gx - pivotX);
      await mouseDrag(page, gx, gy, pivotX + radius * Math.cos(angle + Math.PI / 2) - gx, pivotY + radius * Math.sin(angle + Math.PI / 2) - gy);
      const turned = fieldOf(await readCanvas(page), 'f-header');
      await undo();
      const unturned = fieldOf(await readCanvas(page), 'f-header');
      record({
        workflow,
        step: 'undo the rotation',
        type: 'undo',
        pass: rotationDegrees(unturned.transform) === 0,
        note: `rotation ${rotationDegrees(turned.transform)}deg -> ${rotationDegrees(unturned.transform)}deg`,
      });
      await redo();
      const retried = fieldOf(await readCanvas(page), 'f-header');
      record({
        workflow,
        step: 'redo the rotation',
        type: 'redo',
        pass: rotationDegrees(retried.transform) === 90,
        note: `rotation ${rotationDegrees(retried.transform)}deg`,
      });
    } else {
      record({ workflow, step: 'undo the rotation', pass: false, note: 'no rotation grip to exercise' });
    }

    // --- a preset ---
    const presetButton = buttonByLabel(page, 'Bottom right');
    if ((await presetButton.count()) > 0) {
      const beforePreset = metrics(fieldOf(await readCanvas(page), 'f-header'), await readCanvas(page));
      await clickLocator(page, presetButton);
      await page.waitForTimeout(200);
      const afterPreset = metrics(fieldOf(await readCanvas(page), 'f-header'), await readCanvas(page));
      await undo();
      const undonePreset = metrics(fieldOf(await readCanvas(page), 'f-header'), await readCanvas(page));
      record({
        workflow,
        step: 'undo the "Bottom right" preset',
        type: 'undo',
        pass: Math.abs(undonePreset.xMm - beforePreset.xMm) < 0.02 && Math.abs(undonePreset.yMm - beforePreset.yMm) < 0.02,
        note: `preset moved the header to ${afterPreset.xMm},${afterPreset.yMm} mm; undo restored ${undonePreset.xMm},${undonePreset.yMm} mm`,
      });
      await redo();
      const redonePreset = metrics(fieldOf(await readCanvas(page), 'f-header'), await readCanvas(page));
      record({
        workflow,
        step: 'redo the "Bottom right" preset',
        type: 'redo',
        pass: Math.abs(redonePreset.xMm - afterPreset.xMm) < 0.02 && Math.abs(redonePreset.yMm - afterPreset.yMm) < 0.02,
        note: `back to ${redonePreset.xMm},${redonePreset.yMm} mm`,
      });
    } else {
      record({ workflow, step: 'undo the preset', pass: false, note: 'preset button not found' });
    }

    // --- an anchor toggle ---
    const anchorButton = buttonByLabel(page, 'Keep position when the size changes');
    if ((await anchorButton.count()) > 0) {
      const anchorBefore = (await readCanvas(page)).anchorState;
      await clickLocator(page, anchorButton);
      const anchorAfter = (await readCanvas(page)).anchorState;
      await undo();
      const anchorUndone = (await readCanvas(page)).anchorState;
      record({
        workflow,
        step: 'undo the persistent-anchor toggle',
        type: 'undo',
        pass: anchorUndone === anchorBefore,
        note: `anchor ${anchorBefore} -> ${anchorAfter} -> ${anchorUndone}`,
      });
      await redo();
      const anchorRedone = (await readCanvas(page)).anchorState;
      record({
        workflow,
        step: 'redo the persistent-anchor toggle',
        type: 'redo',
        pass: anchorRedone === anchorAfter,
        note: `anchor back to ${anchorRedone}`,
      });
      if (anchorRedone === 'on') {
        await clickLocator(page, buttonByLabel(page, 'Keep position when the size changes'));
        await page.waitForTimeout(150);
      }
    } else {
      record({ workflow, step: 'undo the anchor toggle', pass: false, note: 'anchor control not found' });
    }

    // --- persistence: drag to a known spot, save, reload, compare ---
    await selectField(page, 'f-header');
    await drag(page, { workflow, step: 'final drag: put the header at a known position', id: 'f-header', dxPx: 51, dyPx: 33, expect: 'move', tolMm: 0.15 });
    const measured = await measureHeader();
    await page.screenshot({ path: join(OUT, 'w7-before-save.png') }).catch(() => undefined);

    const putPromise = page.waitForResponse((response) =>
      response.request().method() === 'PUT' && /\/api\/v1\/paper-profiles\/[^/]+$/.test(new URL(response.url()).pathname),
    { timeout: 20_000 }).catch(() => null);
    const saveButton = page.locator('[data-save-status]').first();
    if ((await saveButton.count()) > 0) {
      await clickLocator(page, saveButton);
    } else {
      await page.getByRole('button', { name: 'Save', exact: true }).first().click().catch(() => undefined);
    }
    const put = await putPromise;
    await page.waitForTimeout(700);
    const stored = store.saves.at(-1) ?? null;
    const storedHeader = stored?.fields?.find((f: any) => f.id === 'f-header') ?? null;
    const storedMm = storedHeader ? { xMm: round(storedHeader.xMm), yMm: round(storedHeader.yMm) } : null;
    const storedDots = storedHeader
      ? {
        xDots: round((storedHeader.xMm * DPI) / MM_PER_INCH),
        yDots: round((storedHeader.yMm * DPI) / MM_PER_INCH),
      }
      : null;
    const mmDelta = storedMm ? Math.hypot(storedMm.xMm - measured.mm.xMm, storedMm.yMm - measured.mm.yMm) : Infinity;
    record({
      workflow,
      step: 'save and compare the PUT body with the measured millimetres and dots',
      type: 'persistence',
      mode: measured.canvas.mode,
      zoom: zoomInfo(measured.canvas),
      measured: measured.mm,
      stored: { ...storedMm, ...storedDots, fields: stored?.fields?.length ?? null },
      pass: Boolean(put) && Boolean(storedMm) && mmDelta <= 0.05
        && Math.abs((storedDots?.xDots ?? 0) - measured.mm.xDots) <= 0.5
        && Math.abs((storedDots?.yDots ?? 0) - measured.mm.yDots) <= 0.5,
      note: `measured ${measured.mm.xMm},${measured.mm.yMm} mm = ${measured.mm.xDots},${measured.mm.yDots} dots; PUT stored ${storedMm?.xMm},${storedMm?.yMm} mm = ${storedDots?.xDots},${storedDots?.yDots} dots; delta ${round(mmDelta)} mm; HTTP ${put?.status() ?? 'no PUT'}`,
      rule: 'the persisted millimetres and printer dots equal what was measured on screen',
    });

    await page.reload();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: `Edit: ${PROFILE_NAME}` }).first().click();
    await page.locator('.pp-studio').waitFor();
    await page.locator('.pp-canvas-field').first().waitFor();
    await page.waitForTimeout(700);
    const reloaded = await measureHeader();
    const reloadDelta = Math.hypot(reloaded.mm.xMm - measured.mm.xMm, reloaded.mm.yMm - measured.mm.yMm);
    record({
      workflow,
      step: 'reload, reopen the profile and re-measure the header',
      type: 'persistence',
      mode: reloaded.canvas.mode,
      zoom: zoomInfo(reloaded.canvas),
      before: measured.mm,
      after: reloaded.mm,
      pass: reloadDelta <= 0.05
        && Math.abs(reloaded.mm.xDots - measured.mm.xDots) <= 0.5
        && Math.abs(reloaded.mm.yDots - measured.mm.yDots) <= 0.5,
      note: `after reload ${reloaded.mm.xMm},${reloaded.mm.yMm} mm = ${reloaded.mm.xDots},${reloaded.mm.yDots} dots; delta ${round(reloadDelta)} mm; API serves the PUT body (GETs ${store.gets})`,
      rule: 'the persisted position survives a reload at the same millimetres and dots',
    });
    await recordState(page, workflow, 'state after the reload');
  } finally {
    await finishVideo(page, video, slugify('W7 undo redo save reload'));
  }
  expect(FAILURES, `W7 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});

// ===========================================================================
// W8 — a click without a drag changes nothing and adds no history entry; a
// latched Space pans instead of moving; Escape aborts; a locked field never
// moves.
// ===========================================================================

test('W8 click vs drag, latched Space pans, Escape aborts, locked never moves', async ({ page }) => {
  test.setTimeout(300_000);
  const video = page.video();
  const workflow = 'W8 click space lock escape';
  try {
    await openStudio(page);
    for (const label of ['Smart guides', 'Sheet edges', 'Printable edges', 'Other fields', 'Grid']) {
      await setToggle(page, workflow, label, false);
    }

    // --- a click is not an edit ---
    const clean = await readCanvas(page);
    const headerClean = fieldOf(clean, 'f-header');
    const start = await pointerStart(page, 'f-header');
    const pointer = await elementAt(page, start.x, start.y);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.waitForTimeout(60);
    // 2 px of hand tremor: below the 3 px drag threshold.
    await page.mouse.move(start.x + 2, start.y + 1);
    await page.waitForTimeout(60);
    await page.mouse.up();
    await page.waitForTimeout(250);
    const afterClick = await readCanvas(page);
    const headerAfterClick = fieldOf(afterClick, 'f-header');
    record({
      workflow,
      step: 'click the header with 2 px of tremor (below the 3 px threshold)',
      kind: 'no-move',
      mode: afterClick.mode,
      zoom: zoomInfo(afterClick),
      pointer: { x: round(start.x, 1), y: round(start.y, 1), element: pointer.top },
      before: metrics(headerClean, clean),
      after: metrics(headerAfterClick, afterClick),
      undoDisabledBefore: clean.undoDisabled,
      undoDisabledAfter: afterClick.undoDisabled,
      saveStatusBefore: clean.saveStatus,
      saveStatusAfter: afterClick.saveStatus,
      pass: Math.abs(headerAfterClick.cssLeftPx - headerClean.cssLeftPx) < 0.01
        && Math.abs(headerAfterClick.cssTopPx - headerClean.cssTopPx) < 0.01
        && afterClick.undoDisabled === clean.undoDisabled
        && afterClick.saveStatus === clean.saveStatus,
      note: `position unchanged; Undo disabled ${clean.undoDisabled} -> ${afterClick.undoDisabled}; save status ${clean.saveStatus} -> ${afterClick.saveStatus}; the click only selected (aria-pressed ${headerAfterClick.pressed})`,
      rule: 'a click never edits the document and never creates a history entry',
    });

    // --- latched Space pans instead of moving ---
    await selectField(page, 'f-header');
    const panBefore = await readCanvas(page);
    const panStart = await pointerStart(page, 'f-header');
    const panPointer = await elementAt(page, panStart.x, panStart.y);
    await page.mouse.move(panStart.x, panStart.y);
    await page.keyboard.down('Space');
    await page.waitForTimeout(80);
    const spaceCanvas = await readCanvas(page);
    await page.mouse.down();
    await page.waitForTimeout(40);
    await page.mouse.move(panStart.x + 90, panStart.y + 55, { steps: 10 });
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(120);
    const panDuring = await readCanvas(page);
    await page.keyboard.up('Space');
    await page.waitForTimeout(200);
    const panAfter = await readCanvas(page);
    const parsePan = (transform: string | null): { x: number; y: number } => {
      const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(transform ?? '');
      return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: NaN, y: NaN };
    };
    const pan0 = parsePan(panBefore.canvasTransform);
    const pan1 = parsePan(panAfter.canvasTransform);
    const headerPan0 = fieldOf(panBefore, 'f-header');
    const headerPan1 = fieldOf(panAfter, 'f-header');
    const panDx = pan1.x - pan0.x;
    const panDy = pan1.y - pan0.y;
    record({
      workflow,
      step: 'hold Space (latched) and drag the header 90,55 px',
      kind: 'pan',
      mode: panAfter.mode,
      zoom: zoomInfo(panAfter),
      pointer: { x: round(panStart.x, 1), y: round(panStart.y, 1), element: panPointer.top },
      spaceDownWhilePressed: spaceCanvas.canvasTransform,
      canvasTransform: { before: panBefore.canvasTransform, during: panDuring.canvasTransform, after: panAfter.canvasTransform },
      panPx: { dx: round(panDx, 1), dy: round(panDy, 1) },
      before: metrics(headerPan0, panBefore),
      after: metrics(headerPan1, panAfter),
      pass: Math.abs(headerPan1.cssLeftPx - headerPan0.cssLeftPx) < 0.01
        && Math.abs(headerPan1.cssTopPx - headerPan0.cssTopPx) < 0.01
        && Math.abs(panDx - 90) <= 2 && Math.abs(panDy - 55) <= 2,
      note: `the field stayed at ${round(headerPan1.cssLeftPx, 1)},${round(headerPan1.cssTopPx, 1)} px while the canvas panned ${round(panDx, 1)},${round(panDy, 1)} px`,
      rule: 'Space is a pan modifier: it must pan the viewport and never move the field',
    });

    // --- a latched Space released by Escape must not swallow the next field press ---
    await page.keyboard.down('Space');
    await page.waitForTimeout(90);
    const latched = await readCanvas(page);
    // The OS keyup never arrives (window switch, lost focus): only Escape can drop it.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);
    const latchReleased = await readCanvas(page);
    record({
      workflow,
      step: 'latch Space, release it with Escape (no keyup), then press a field',
      type: 'pan-latch',
      mode: latchReleased.mode,
      zoom: zoomInfo(latchReleased),
      latched: latched.panReady,
      released: latchReleased.panReady,
      pass: latched.panReady === true && latchReleased.panReady === false,
      note: `viewport .is-pan-ready ${latched.panReady} -> ${latchReleased.panReady} after Escape, with no Space keyup delivered`,
      rule: 'Escape drops a latched pan modifier',
    });
    await drag(page, {
      workflow,
      step: 'drag the header after the latched Space was released (the press must move, not pan)',
      id: 'f-header',
      dxPx: 40,
      dyPx: 26,
      expect: 'move',
      tolMm: 0.15,
      note: 'the latch is gone, so the field press belongs to the field again',
    });
    await page.keyboard.up('Space');
    await page.waitForTimeout(120);

    // --- Escape aborts a drag in flight ---
    await selectField(page, 'f-header');
    const escStart = await pointerStart(page, 'f-header');
    await page.mouse.move(escStart.x, escStart.y);
    await page.mouse.down();
    await page.waitForTimeout(40);
    await page.mouse.move(escStart.x + 40, escStart.y + 24, { steps: 8 });
    await page.waitForTimeout(100);
    const atEscape = (await readCanvas(page)).fields.find((f) => f.id === 'f-header');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.mouse.move(escStart.x + 140, escStart.y + 100, { steps: 10 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForTimeout(200);
    const afterEscape = (await readCanvas(page)).fields.find((f) => f.id === 'f-header');
    record({
      workflow,
      step: 'press Escape mid-drag, then keep moving the pointer before releasing',
      kind: 'escape-abort',
      mode: panAfter.mode,
      zoom: zoomInfo(panAfter),
      pointer: { x: round(escStart.x, 1), y: round(escStart.y, 1), element: (await elementAt(page, escStart.x, escStart.y)).top },
      before: { xMm: round(atEscape.cssLeftPx / panAfter.baseScale), yMm: round(atEscape.cssTopPx / panAfter.baseScale), cssLeftPx: round(atEscape.cssLeftPx, 2), cssTopPx: round(atEscape.cssTopPx, 2) },
      after: { xMm: round(afterEscape.cssLeftPx / panAfter.baseScale), yMm: round(afterEscape.cssTopPx / panAfter.baseScale), cssLeftPx: round(afterEscape.cssLeftPx, 2), cssTopPx: round(afterEscape.cssTopPx, 2) },
      pass: Math.abs(afterEscape.cssLeftPx - atEscape.cssLeftPx) < 0.01 && Math.abs(afterEscape.cssTopPx - atEscape.cssTopPx) < 0.01,
      note: `at Escape ${round(atEscape.cssLeftPx, 1)},${round(atEscape.cssTopPx, 1)} px; after 100 more px of pointer travel and release ${round(afterEscape.cssLeftPx, 1)},${round(afterEscape.cssTopPx, 1)} px`,
      rule: 'Escape ends the gesture; the field must stop following the pointer',
    });

    // --- locked field: badge, not-allowed, never drags ---
    await selectField(page, 'f-header');
    const lock = buttonByLabel(page, 'Lock position (Ctrl/Cmd+Shift+L)');
    if ((await lock.count()) === 0) {
      record({ workflow, step: 'lock the field', pass: false, note: 'lock control not found' });
    } else {
      await clickLocator(page, lock);
      await page.waitForTimeout(220);
      const lockedCanvas = await readCanvas(page);
      const locked = fieldOf(lockedCanvas, 'f-header');
      record({
        workflow,
        step: 'lock the header from the inspector',
        type: 'lock-state',
        mode: lockedCanvas.mode,
        zoom: zoomInfo(lockedCanvas),
        pass: locked.locked && locked.lockBadge && locked.cursor === 'not-allowed' && locked.ariaDisabled === 'true',
        note: `data-locked=${locked.locked}, lock badge=${locked.lockBadge}, cursor=${locked.cursor}, aria-disabled=${locked.ariaDisabled}`,
        after: metrics(locked, lockedCanvas),
        rule: 'a locked field says so with a badge, a not-allowed cursor and aria-disabled',
      });
      await page.screenshot({ path: join(OUT, 'w8-locked-field.png') }).catch(() => undefined);
      const lockedDrag = await drag(page, {
        workflow,
        step: 'drag a locked field',
        id: 'f-header',
        dxPx: 60,
        dyPx: 40,
        expect: 'no-move',
        note: 'a locked field selects but never moves',
      });
      expect(lockedDrag).not.toBeNull();
      const unlock = buttonByLabel(page, 'Unlock position (Ctrl/Cmd+Shift+L)');
      if ((await unlock.count()) > 0) await clickLocator(page, unlock);
      await page.waitForTimeout(200);
      await drag(page, { workflow, step: 'drag the same field after unlocking', id: 'f-header', dxPx: 60, dyPx: 40, expect: 'move', tolMm: 0.15 });
    }
    await recordState(page, workflow, 'state after the click/pan/escape/lock matrix');
  } finally {
    await finishVideo(page, video, slugify('W8 click space pan escape locked'));
  }
  expect(FAILURES, `W8 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});

// ===========================================================================
// W9 — touch and mouse produce the same millimetre delta; two fingers pan.
// ===========================================================================

test('W9 touch parity and two-finger pan', async ({ page }) => {
  test.setTimeout(300_000);
  const video = page.video();
  const workflow = 'W9 touch parity';
  try {
    await openStudio(page);
    for (const label of ['Smart guides', 'Sheet edges', 'Printable edges', 'Other fields', 'Grid']) {
      await setToggle(page, workflow, label, false);
    }
    await selectField(page, 'f-barcode');
    const canvas = await readCanvas(page);
    const start = await pointerStart(page, 'f-barcode');
    const pointer = await elementAt(page, start.x, start.y);
    const dxPx = 60;
    const dyPx = 40;

    // mouse first
    const mouseBefore = fieldOf(await readCanvas(page), 'f-barcode');
    await mouseDrag(page, start.x, start.y, dxPx, dyPx);
    const mouseAfter = fieldOf(await readCanvas(page), 'f-barcode');
    const mouseCanvas = await readCanvas(page);
    const mouseDelta = {
      dxMm: round((mouseAfter.cssLeftPx - mouseBefore.cssLeftPx) / mouseCanvas.baseScale),
      dyMm: round((mouseAfter.cssTopPx - mouseBefore.cssTopPx) / mouseCanvas.baseScale),
    };
    record({
      workflow,
      step: `mouse drag of ${dxPx},${dyPx} px`,
      kind: 'move',
      mode: mouseCanvas.mode,
      zoom: zoomInfo(mouseCanvas),
      pointer: { x: round(start.x, 1), y: round(start.y, 1), element: pointer.top },
      before: metrics(mouseBefore, canvas),
      after: metrics(mouseAfter, mouseCanvas),
      actualMm: mouseDelta,
      expectedMm: { dxMm: round(dxPx / canvas.effectiveScale), dyMm: round(dyPx / canvas.effectiveScale) },
      pass: Math.abs(mouseDelta.dxMm - dxPx / canvas.effectiveScale) <= 0.05
        && Math.abs(mouseDelta.dyMm - dyPx / canvas.effectiveScale) <= 0.05,
      note: `mouse committed ${mouseDelta.dxMm}, ${mouseDelta.dyMm} mm`,
    });
    await page.getByRole('button', { name: 'Undo (Ctrl/Cmd+Z)' }).first().click().catch(() => undefined);
    await page.waitForTimeout(220);

    // then the same gesture from a real touch pointer
    const touchBefore = fieldOf(await readCanvas(page), 'f-barcode');
    const touchStart = await pointerStart(page, 'f-barcode');
    const touchCanvas = await readCanvas(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchStart.x, y: touchStart.y, id: 1 }] });
    await page.waitForTimeout(60);
    for (let step = 1; step <= 12; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: touchStart.x + (dxPx * step) / 12, y: touchStart.y + (dyPx * step) / 12, id: 1 }],
      });
      await page.waitForTimeout(25);
    }
    await page.waitForTimeout(80);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(280);
    const touchAfter = fieldOf(await readCanvas(page), 'f-barcode');
    const touchAfterCanvas = await readCanvas(page);
    const touchDelta = {
      dxMm: round((touchAfter.cssLeftPx - touchBefore.cssLeftPx) / touchAfterCanvas.baseScale),
      dyMm: round((touchAfter.cssTopPx - touchBefore.cssTopPx) / touchAfterCanvas.baseScale),
    };
    record({
      workflow,
      step: `touch drag of the same ${dxPx},${dyPx} px`,
      kind: 'move',
      mode: touchAfterCanvas.mode,
      zoom: zoomInfo(touchAfterCanvas),
      pointer: { x: round(touchStart.x, 1), y: round(touchStart.y, 1), element: (await elementAt(page, touchStart.x, touchStart.y)).top },
      before: metrics(touchBefore, touchCanvas),
      after: metrics(touchAfter, touchAfterCanvas),
      actualMm: touchDelta,
      expectedMm: { dxMm: round(dxPx / touchCanvas.effectiveScale), dyMm: round(dyPx / touchCanvas.effectiveScale) },
      mouseDeltaMm: mouseDelta,
      touchDeltaMm: touchDelta,
      pass: Math.abs(touchDelta.dxMm - mouseDelta.dxMm) <= 0.01 && Math.abs(touchDelta.dyMm - mouseDelta.dyMm) <= 0.01,
      note: `mouse ${mouseDelta.dxMm},${mouseDelta.dyMm} mm vs touch ${touchDelta.dxMm},${touchDelta.dyMm} mm (delta within 0.01 mm required)`,
      rule: 'a touch swipe and a mouse drag of the same pixels commit the same millimetres',
    });

    // two fingers pan; the field must not move
    await page.keyboard.press('Escape');
    const panBefore = await readCanvas(page);
    const fieldBefore = fieldOf(panBefore, 'f-barcode');
    const cx = panBefore.viewport.left + panBefore.viewport.width / 2;
    const cy = panBefore.viewport.top + panBefore.viewport.height / 2;
    const parsePan = (transform: string | null): { x: number; y: number } => {
      const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(transform ?? '');
      return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: NaN, y: NaN };
    };
    const pan0 = parsePan(panBefore.canvasTransform);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 60, y: cy, id: 1 }] });
    await page.waitForTimeout(50);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 60, y: cy, id: 1 }, { x: cx + 60, y: cy, id: 2 }] });
    await page.waitForTimeout(50);
    for (let step = 1; step <= 10; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: cx - 60 + step * 5, y: cy + step * 3, id: 1 },
          { x: cx + 60 + step * 5, y: cy + step * 3, id: 2 },
        ],
      });
      await page.waitForTimeout(25);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(280);
    const panAfter = await readCanvas(page);
    const fieldAfter = fieldOf(panAfter, 'f-barcode');
    const pan1 = parsePan(panAfter.canvasTransform);
    record({
      workflow,
      step: 'two-finger pan with a real touch pointer pair',
      kind: 'pan',
      mode: panAfter.mode,
      zoom: zoomInfo(panAfter),
      pointer: { x: round(cx, 1), y: round(cy, 1), element: (await elementAt(page, cx, cy)).top },
      canvasTransform: { before: panBefore.canvasTransform, after: panAfter.canvasTransform },
      panPx: { dx: round(pan1.x - pan0.x, 1), dy: round(pan1.y - pan0.y, 1) },
      before: metrics(fieldBefore, panBefore),
      after: metrics(fieldAfter, panAfter),
      pass: Math.abs(fieldAfter.cssLeftPx - fieldBefore.cssLeftPx) < 0.01
        && Math.abs(fieldAfter.cssTopPx - fieldBefore.cssTopPx) < 0.01
        && Math.hypot(pan1.x - pan0.x, pan1.y - pan0.y) > 10,
      note: `the field stayed at ${round(fieldAfter.cssLeftPx, 1)},${round(fieldAfter.cssTopPx, 1)} px while the sheet panned ${round(pan1.x - pan0.x, 1)},${round(pan1.y - pan0.y, 1)} px`,
      rule: 'two fingers pan the canvas and never drag a field',
    });
    await recordState(page, workflow, 'state after the touch parity checks');
  } finally {
    await finishVideo(page, video, slugify('W9 touch parity and two finger pan'));
  }
  expect(FAILURES, `W9 failures:\n${FAILURES.join('\n')}`).toEqual([]);
});
