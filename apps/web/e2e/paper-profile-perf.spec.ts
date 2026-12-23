/**
 * Paper Profile Studio — interaction performance acceptance matrix.
 *
 * This is a *measurement harness*, not a gate. It drives the real operator
 * interactions against the production bundle (`apps/web/dist`, served
 * statically) with profiles of 10 / 50 / 100 / 250 / 500 dynamic fields, samples
 * `requestAnimationFrame` frame intervals inside the page, and reports — for
 * every (element count x interaction) cell — p50 / p95 / p99 frame intervals,
 * FPS derived from the mean interval, dropped frames, long tasks, heap before /
 * after, and a render-count proxy.
 *
 * Why rAF and not the Performance timeline: the question is "does the canvas
 * keep up with a hand on the pointer", which is exactly the frame cadence the
 * compositor produces. The product budget for this surface is p95 <= 16.7 ms
 * (one 60 Hz frame) for drag / resize / zoom / pan / selection / edit up to 250
 * fields, and a live-output refresh (production preview) under 100 ms. A budget
 * miss is reported as a verdict, never thrown: on the pre-optimisation tree the
 * expected state *is* a miss, and a red test would hide the number.
 *
 * Cell anatomy:
 *   - `frame`            the frame cadence of the interaction window; p95 is the
 *                        graded number for drag/resize/zoom/pan/edit.
 *   - `droppedFrames`    intervals > 16.7 ms (one 60 Hz frame), `severeDropped`
 *                        > 33.4 ms (two).
 *   - `longTasks`        `PerformanceObserver('longtask')` entries (> 50 ms main
 *                        thread blocks) plus a frame-interval proxy (frames
 *                        > 50 ms) that is always computed, so the column means
 *                        something even where the entry type is unavailable.
 *   - `memory`           `performance.memory.usedJSHeapSize` before/after the
 *                        window and `performance.measureUserAgentSpecificMemory`
 *                        when the context allows it (it requires cross-origin
 *                        isolation; a browser context that is not COI reports
 *                        `uaSpecificError` and that is a fact, not a failure).
 *   - `renders`          component-render proxy. The app exposes **no** render
 *                        counter and no `[data-pp-field]` hook (see
 *                        `appRenderCounter` in the JSON: we enumerate `window`
 *                        for one), so this counts `MutationObserver` records on
 *                        the canvas / inspector / layer-rail / modal containers
 *                        and, inside them, on the actual field nodes — the canvas
 *                        fields carry `[data-field-id]` (class `.pp-canvas-field`)
 *                        and the inspector's selection panel is `.pp-studio__inspector`,
 *                        whose rows carry class `.pp-props__row`. A MutationObserver callback
 *                        batch is one React commit, so `commits` is a commit
 *                        count and `records` is a DOM-write count.
 *
 * Latency probes answer the two questions frame intervals cannot:
 *   - selection  pointerdown -> selection ring committed (MutationObserver on the
 *                field's `aria-pressed`/`style`); the editor commits the ring on
 *                pointerdown, before the click event, so that is the anchor. The
 *                paint latency is measured too, as "first frame in which the ring
 *                is observable", and is frame-quantised by construction (the ideal
 *                is 16.7 ms = the very next frame), so the commit number is the
 *                graded one and the paint number is reported beside it.
 *   - edit       keystroke -> inspector input value updated, and keystroke ->
 *                canvas value updated, measured separately per keystroke (the
 *                numeric input keeps a local draft, so one of the two can move
 *                while the other does not: typing "." changes the input and
 *                commits nothing).
 *   - preview    every keystroke -> live-output `srcdoc` repaint (the production
 *                document) and -> iframe load; each repaint is attributed to the
 *                keystroke that caused it, so the metric survives a final
 *                keystroke the 0.01 mm document rounding makes invisible.
 *
 * Document integrity (the 500-field stress case only): after every interaction
 * the design canvas must still hold 500 field nodes, and a save round-trip must
 * PUT a body whose `fields` array still has every field with its coordinates —
 * the PUT is intercepted and the posted JSON is compared against the seeded
 * document, not against the app's own idea of it.
 *
 * Seeding: `/api/v1/paper-profiles` is mocked through `page.route` exactly like
 * the other paper-profile suites (synthetic auth from `support.ts`). One profile
 * per element count, fields laid out on a fixed 120 x 120 mm sheet with the first
 * field a deliberately isolated barcode: it is the drag / resize / edit target,
 * and every other field starts 15 mm lower, so no sibling covers its pointer
 * targets while it moves. The 500-field case packs 20 columns x 25 rows inside
 * the printable area so the document is still *valid* (anchors on the paper) and
 * the save round-trip is a real save, not a validation rejection.
 *
 * Pacing is a fixed cadence, not cumulative sleeps: each step aims at
 * `start + n * stepMs`, so a step the app answers late does not push the whole
 * interaction further behind — when the app is slower than the cadence the
 * deadline resets and the interaction simply takes as long as the app needs. The
 * sampled window is the interaction itself, with no idle padding.
 *
 * Run it alone (serial, one page, no screenshots, ~12 min budget):
 *
 *   npm run build -w apps/web
 *   npx playwright test apps/web/e2e/paper-profile-perf.spec.ts --workers=1 --reporter=line
 *
 * Writes `artifacts/browser/perf-matrix.json` (stable, versioned schema) and
 * `artifacts/browser/perf-matrix.md` (environment block first, then the tables),
 * and prints the tables to stdout. Set `PERF_RUN_LABEL=before|after` to tag the
 * run; `PERF_BASELINE_JSON=<path>` (or an `after` run with
 * `perf-matrix.before.json` next to the output) adds the before/after delta
 * tables. `PERF_BUILD_MS` is recorded in the environment block when the caller
 * timed the bundle build.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { installHarness } from './support.js';

test.setTimeout(900_000);
// Benchmark, not a correctness gate: it needs an idle machine and a serial
// worker, so it is opt-in. Run it with PERF_MATRIX=1 (see docs/runbooks).
test.skip(!process.env.PERF_MATRIX, 'benchmark: set PERF_MATRIX=1 to run the performance matrix');

test.describe.configure({ mode: 'serial', timeout: 900_000 });

// ── the matrix ────────────────────────────────────────────────────────────────

const ELEMENT_COUNTS = [10, 50, 100, 250, 500] as const;
/** Counts the operator's budget applies to; 500 is the stress case (reported, not gated). */
const GATED_COUNTS = new Set<number>([10, 50, 100, 250]);
const VIEWPORT = { width: 1440, height: 900 };
const TARGET_FIELD_ID = 'f-perf-target';
const STRESS_COUNT = 500;

/** 56 pointer steps x 36 ms ~= 2.0 s of continuous dragging. */
const POINTER_STEPS = 56;
const POINTER_STEP_MS = 36;
/** 16 wheel events x 115 ms ~= 1.8 s. */
const WHEEL_EVENTS = 16;
const WHEEL_GAP_MS = 115;
/** 2 rounds x 10 keystrokes x 110 ms ~= 2.2 s (20 keystrokes -> a usable p99). */
const EDIT_ROUNDS = 2;
const KEYS_PER_ROUND = 10;
const KEY_GAP_MS = 110;
/** Round 2 ends inside the printable area so the 500-field save is valid. */
const TYPED_VALUES = ['12.3456789', '11.7654321'];
const BASELINE_MS = 1500;
const SELECTION_SAMPLES = 8;
const PREVIEW_SETTLE_MS = 1200;
const DRAG_DX_PX = 24;
const DRAG_DY_PX = 12;
const RESIZE_DX_PX = 18;
const RESIZE_DY_PX = 8;

const BUDGET = { interactionP95Ms: 16.7, previewMs: 100, selectionP95Ms: 50, selectionStressP95Ms: 100 };
/**
 * A selection change is not a frame: it is graded from pointerdown to the
 * committed ring. Target: <= 50 ms up to 250 fields, <= 100 ms at 500.
 */
function selectionBudgetMs(count: number): number {
  return count >= STRESS_COUNT ? BUDGET.selectionStressP95Ms : BUDGET.selectionP95Ms;
}
const DROPPED_FRAME_MS = 16.7;
const SEVERE_FRAME_MS = 33.4;
const LONG_FRAME_MS = 50;

const INTERACTION_ORDER = ['drag', 'resize', 'zoom', 'pan', 'edit', 'selection'] as const;
type InteractionKey = (typeof INTERACTION_ORDER)[number];
type WindowedKey = Exclude<InteractionKey, 'selection'>;

/**
 * The three surfaces that share one viewport model, each measured with the same
 * selection probe: the studio's design canvas, the expanded-canvas dialog, and
 * the studio's focus mode (`data-focus="true"`, both panels unmounted) — what
 * fullscreen editing became in the redesign. The modal and the focus state each
 * contain a canvas, so every probe is scoped to its own subtree.
 */
const SELECTION_SURFACES = ['canvas', 'expanded', 'fullscreen'] as const;
type SelectionSurface = (typeof SELECTION_SURFACES)[number];
const SURFACE_CONTAINERS: Record<SelectionSurface, string> = {
  canvas: '.pp-preview-panel',
  expanded: '.paper-preview-modal',
  fullscreen: '.pp-studio[data-focus="true"]',
};
const SURFACE_TITLES: Record<SelectionSurface, string> = {
  canvas: 'design canvas',
  expanded: 'expanded canvas (dialog)',
  fullscreen: 'focus mode (panels hidden)',
};

const SCHEMA_VERSION = 'perf-matrix/1';
const RESULT_DIR = join(process.cwd(), 'artifacts', 'browser');
const RESULT_NAME = (process.env.PERF_RESULT_NAME ?? 'perf-matrix').trim() || 'perf-matrix';
const RESULT_JSON = join(RESULT_DIR, `${RESULT_NAME}.json`);
const RESULT_MD = join(RESULT_DIR, `${RESULT_NAME}.md`);
const RUN_LABEL = (process.env.PERF_RUN_LABEL ?? 'current').trim() || 'current';
const UNSET_BASELINE = join(RESULT_DIR, 'perf-matrix.before.json');
const BASELINE_PATH = (process.env.PERF_BASELINE_JSON ?? (RUN_LABEL === 'after' && existsSync(UNSET_BASELINE) ? UNSET_BASELINE : '')).trim();

// ── seeding ───────────────────────────────────────────────────────────────────

const round2 = (value: number): number => Math.round(value * 100) / 100;

interface SeededField {
  id: string;
  key: string;
  label: string;
  defaultValue: string;
  type: 'text' | 'barcode' | 'qrcode' | 'date' | 'number';
  barcodeSymbology?: string;
  barcodeWidthMm?: number;
  barcodeHeightMm?: number;
  xMm: number;
  yMm: number;
  fontSize: number;
  bold: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
}

interface SeedLayout {
  columns: number;
  colStepMm: number;
  rowStepMm: number;
  firstRowMm: number;
  sheetWidthMm: number;
  sheetHeightMm: number;
}

/**
 * One constant sheet size for every element count, so the DOM/field count is
 * what changes between rows of the matrix, never the paper. Up to 250 fields the
 * layout is the one the earlier harness used (10 columns, 3.9 mm rows); the
 * 500-field stress case packs 20 columns x 25 rows, which still leaves every
 * anchor inside the printable area so the profile stays saveable.
 */
function seedLayout(count: number): SeedLayout {
  if (count > 250) {
    return { columns: 20, colStepMm: 5.7, rowStepMm: 3.8, firstRowMm: 18, sheetWidthMm: 120, sheetHeightMm: 120 };
  }
  return { columns: 10, colStepMm: 11.4, rowStepMm: 3.9, firstRowMm: 18, sheetWidthMm: 120, sheetHeightMm: 120 };
}

/**
 * The interaction target: one barcode near the middle of the sheet.
 *
 * A barcode (rather than text) is used because a corner-handle drag changes its
 * width AND height in millimetres, so the resize measurement has an unambiguous
 * visible effect; its canvas box is also the box that prints.
 *
 * It sits at the sheet's centre and the seed appends it LAST, so it is painted
 * above every other field (equal z-index, later DOM order wins hit-testing).
 * That is what keeps one target reachable in both canvas layouts: the
 * pre-optimisation canvas shows the whole 120 mm sheet, while the optimised one
 * opens at 1:1 inside a smaller scroll viewport that shows the middle band only —
 * a field in the top-left corner is clipped behind the canvas toolbar there.
 */
function targetField(): SeededField {
  return {
    id: TARGET_FIELD_ID,
    key: 'perf_target',
    label: 'Perf target',
    defaultValue: '1234567890',
    type: 'barcode',
    barcodeSymbology: 'code128',
    barcodeWidthMm: 25,
    barcodeHeightMm: 8,
    xMm: 55,
    yMm: 55,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
  };
}

function seedFields(count: number): SeededField[] {
  const layout = seedLayout(count);
  const fields: SeededField[] = [];
  for (let index = 0; index < count - 1; index += 1) {
    fields.push({
      id: `f-perf-${index}`,
      key: `perf_${index}`,
      label: `Perf field ${index}`,
      defaultValue: `Value ${index}`,
      type: 'text',
      xMm: round2(3 + (index % layout.columns) * layout.colStepMm),
      yMm: round2(layout.firstRowMm + Math.floor(index / layout.columns) * layout.rowStepMm),
      fontSize: 8,
      bold: false,
      color: '#000000',
      align: 'left',
    });
  }
  // Last in the array = last in the DOM = on top of the fields it overlaps.
  fields.push(targetField());
  return fields;
}

function profileFor(count: number): Record<string, unknown> {
  const layout = seedLayout(count);
  return {
    id: `pp-perf-${count}`,
    code: `perf_${count}_fields`,
    name: `Perf ${count} fields`,
    widthMm: layout.sheetWidthMm,
    heightMm: layout.sheetHeightMm,
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    dpi: 203,
    orientation: 'portrait',
    unit: 'mm',
    fields: seedFields(count),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

// ── API mock ──────────────────────────────────────────────────────────────────

interface CapturedRequest {
  method: string;
  path: string;
  body: unknown;
}

/**
 * The profile the mocked list endpoint currently serves (swapped per element
 * count) plus every captured write, so the save round-trip can be inspected.
 */
const harness: { profile: Record<string, unknown> | null; writes: CapturedRequest[] } = {
  profile: null,
  writes: [],
};

async function installEditorHarness(page: Page): Promise<void> {
  await installHarness(page, {
    locale: 'en',
    api: (url, route, method) => {
      // The production build maps `/v1/...` under the `/api` prefix.
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/printers' && method === 'GET') {
        route.fulfill({ json: [] });
        return true;
      }
      if (path === '/v1/paper-profiles' && method === 'GET') {
        route.fulfill({ json: harness.profile ? [harness.profile] : [] });
        return true;
      }
      if (path === '/v1/paper-profiles' && method === 'POST') {
        let body: unknown = null;
        try { body = route.request().postDataJSON(); } catch { body = null; }
        harness.writes.push({ method, path, body });
        route.fulfill({ status: 201, json: harness.profile ?? {} });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'PUT') {
        let body: unknown = null;
        try { body = route.request().postDataJSON(); } catch { body = null; }
        harness.writes.push({ method, path, body });
        route.fulfill({ status: 200, json: harness.profile ?? {} });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'DELETE') {
        route.fulfill({ status: 204, json: {} });
        return true;
      }
      if (/artwork$/.test(path)) {
        route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } });
        return true;
      }
      return false;
    },
  });
}

/**
 * Serves the bundle under test from a private snapshot directory
 * (`PERF_BUNDLE_DIR`).
 *
 * `apps/web/dist` is shared with every other suite and with anyone rebuilding the
 * app: a rebuild landing inside a four-minute matrix swaps the JavaScript under
 * the measurement, and because Vite empties the output directory the hashed file
 * the in-memory `index.html` points at disappears, so the next navigation loads a
 * blank page. With a private snapshot the documents and the assets this run
 * measures cannot be replaced while it runs. Registered *after* the shared
 * harness, so it takes precedence over that harness's document route; anything
 * that is not a document or an asset falls through to the API mocks.
 */
async function serveBundle(page: Page, directory: string): Promise<void> {
  const indexHtml = readFileSync(join(directory, 'index.html'), 'utf8');
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === 'document') {
      return route.fulfill({ contentType: 'text/html', body: indexHtml });
    }
    if (url.pathname.startsWith('/assets/') || url.pathname === '/favicon.ico') {
      const file = join(directory, url.pathname.replace(/^\//, ''));
      if (!existsSync(file)) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'missing ' + url.pathname });
      const contentType = file.endsWith('.js') ? 'text/javascript'
        : file.endsWith('.css') ? 'text/css'
          : file.endsWith('.woff2') ? 'font/woff2'
            : 'application/octet-stream';
      return route.fulfill({ contentType, body: readFileSync(file) });
    }
    return route.fallback();
  });
}

// ── page-side instrumentation ─────────────────────────────────────────────────

interface FrameStats {
  frames: number;
  intervals: number;
  windowMs: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  fps: number;
}

interface WindowResult {
  windowMs: number;
  interactionMs: number;
  frame: FrameStats;
  droppedFrames: number;
  droppedPct: number;
  severeDroppedFrames: number;
  longTasks: {
    source: string;
    count: number;
    totalMs: number;
    maxMs: number;
    frameProxyCount: number;
    frameProxyMaxMs: number;
  };
  memory: {
    heapBeforeBytes: number | null;
    heapAfterBytes: number | null;
    heapDeltaBytes: number | null;
    jsHeapLimitBytes: number | null;
    uaSpecificBytes: number | null;
    uaSpecificError: string | null;
  };
  renders: {
    commits: number;
    records: number;
    fieldRecords: number;
    cardRecords: number;
    containerRecords: number;
    fieldNodesTouched: number;
    framesWithFieldRenders: number;
    recordsPerCommit: { mean: number; max: number };
    byContainer: Record<string, { records: number; commits: number }>;
  };
}

interface HeapSample {
  used: number;
  total: number;
  limit: number;
}

interface UaMemoryProbe {
  bytes: number | null;
  error: string | null;
  available: boolean;
}

/**
 * Installs the always-on page instrumentation: a rAF frame timeline, a
 * long-task observer, and the containers' render-counter state. Run once per
 * page load (the editor mounts after a real navigation).
 */
async function installInstrumentation(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope = window as unknown as { __ppMatrix?: Record<string, unknown> };
    if (scope.__ppMatrix) return;
    const state: Record<string, any> = {
      installedAt: performance.now(),
      frames: [] as number[],
      longTasks: [] as Array<{ start: number; duration: number }>,
      longTaskSource: 'frame-interval-proxy',
      render: { timeline: [] as Array<[number, number, number, number, string]>, observers: {} as Record<string, MutationObserver>, commits: 0, records: 0 },
      fieldTouched: {} as Record<string, number>,
      observers: [] as Array<MutationObserver | PerformanceObserver>,
    };
    scope.__ppMatrix = state;
    const tick = (timestamp: number) => {
      state.frames.push(timestamp);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
      const supported = (PerformanceObserver as unknown as { supportedEntryTypes?: string[] }).supportedEntryTypes;
      if (!supported || supported.indexOf('longtask') >= 0) {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            state.longTasks.push({ start: entry.startTime, duration: entry.duration });
          }
        });
        observer.observe({ type: 'longtask', buffered: true } as PerformanceObserverInit);
        state.longTaskSource = 'performance-observer';
        state.observers.push(observer);
      }
    } catch {
      state.longTaskSource = 'frame-interval-proxy';
    }
    // Does the app expose a render counter anywhere on `window`? If it did, we
    // would read it instead of inferring renders from mutations.
    const keys: string[] = [];
    for (const key of Object.keys(window)) {
      if (/render|re-render|commit|profil|devtools/i.test(key)) keys.push(key);
    }
    (window as unknown as { __ppRenderCounterKeys?: string[] }).__ppRenderCounterKeys = keys;
  });
}

/**
 * Observes one canvas-ish container and appends `[t, records, fieldRecords,
 * cardRecords, container]` per MutationObserver callback (one React commit).
 *
 * `force` re-attaches: switching Design -> Split re-mounts the design pane, so
 * the previous node is detached and its observer would silently stop counting.
 */
async function observeCanvas(page: Page, selector: string, force = false): Promise<boolean> {
  return page.evaluate(([sel, shouldForce]) => {
    const state = (window as unknown as { __ppMatrix?: Record<string, any> }).__ppMatrix;
    if (!state) return false;
    const render = state.render;
    const existing = render.observers[sel] as MutationObserver | undefined;
    if (existing && !shouldForce) return true;
    if (existing) existing.disconnect();
    const container = document.querySelector(sel);
    if (!container) return false;
    const observer = new MutationObserver((records) => {
      const now = performance.now();
      let fieldRecords = 0;
      let cardRecords = 0;
      for (const record of records) {
        const target = record.target as Node;
        const element = target instanceof Element ? target : (target.parentElement as Element | null);
        if (!element || typeof element.closest !== 'function') continue;
        if (element.closest('[data-field-id]')) fieldRecords += 1;
        else if (element.closest('.pp-props__row, .pp-field-row')) cardRecords += 1;
      }
      render.timeline.push([now, records.length, fieldRecords, cardRecords, sel]);
      render.commits += 1;
      render.records += records.length;
    });
    observer.observe(container, { subtree: true, attributes: true, childList: true, characterData: true });
    render.observers[sel] = observer;
    state.observers.push(observer);
    return true;
  }, [selector, force] as const);
}

interface WindowHandle {
  t0: number;
  heap: HeapSample | null;
}

/** Opens a measurement window: resets the per-window render bookkeeping and samples the heap. */
async function beginWindow(page: Page): Promise<WindowHandle> {
  return page.evaluate(() => {
    const state = (window as unknown as { __ppMatrix?: Record<string, any> }).__ppMatrix;
    if (!state) throw new Error('instrumentation was not installed');
    state.fieldTouched = {};
    const memory = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    return {
      t0: performance.now(),
      heap: memory ? { used: memory.usedJSHeapSize, total: memory.totalJSHeapSize, limit: memory.jsHeapSizeLimit } : null,
    };
  });
}

interface RawWindow {
  t1: number;
  windowMs: number;
  frames: number[];
  longTasks: Array<{ start: number; duration: number }>;
  renders: Array<[number, number, number, number, string]>;
  fieldsTouched: string[];
  heap: HeapSample | null;
  longTaskSource: string;
}

async function endWindow(page: Page, handle: WindowHandle): Promise<RawWindow> {
  return page.evaluate((start) => {
    const state = (window as unknown as { __ppMatrix?: Record<string, any> }).__ppMatrix;
    if (!state) throw new Error('instrumentation was not installed');
    const t1 = performance.now();
    const frames = (state.frames as number[]).filter((timestamp) => timestamp >= start && timestamp <= t1);
    const longTasks = (state.longTasks as Array<{ start: number; duration: number }>)
      .filter((entry) => entry.start + entry.duration >= start && entry.start <= t1)
      .map((entry) => ({ start: entry.start, duration: entry.duration }));
    const renders = (state.render.timeline as Array<[number, number, number, number, string]>)
      .filter((entry) => entry[0] >= start && entry[0] <= t1);
    const memory = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    return {
      t1,
      windowMs: t1 - start,
      frames,
      longTasks,
      renders,
      fieldsTouched: Object.keys(state.fieldTouched as Record<string, number>),
      heap: memory ? { used: memory.usedJSHeapSize, total: memory.totalJSHeapSize, limit: memory.jsHeapSizeLimit } : null,
      longTaskSource: state.longTaskSource as string,
    };
  }, handle.t0);
}

async function probeUaSpecificMemory(page: Page): Promise<UaMemoryProbe> {
  return page.evaluate(async () => {
    const measure = (performance as unknown as { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }> }).measureUserAgentSpecificMemory;
    if (typeof measure !== 'function') {
      return { available: false, bytes: null, error: 'measureUserAgentSpecificMemory is not implemented in this browser' };
    }
    try {
      const result = await measure.call(performance);
      return { available: true, bytes: typeof result?.bytes === 'number' ? result.bytes : null, error: null };
    } catch (error) {
      return { available: false, bytes: null, error: String(error) };
    }
  });
}

// ── statistics ────────────────────────────────────────────────────────────────

function nearestRank(sorted: number[], percentile: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(percentile * sorted.length) - 1));
  return sorted[index];
}

function summarizeFrames(frames: number[], windowMs: number): FrameStats {
  const intervals: number[] = [];
  for (let index = 1; index < frames.length; index += 1) intervals.push(frames[index] - frames[index - 1]);
  const sorted = [...intervals].sort((a, b) => a - b);
  const total = intervals.reduce((sum, value) => sum + value, 0);
  const mean = intervals.length > 0 ? total / intervals.length : 0;
  return {
    frames: frames.length,
    intervals: intervals.length,
    windowMs: round2(windowMs),
    meanMs: round2(mean),
    p50Ms: round2(nearestRank(sorted, 0.5)),
    p95Ms: round2(nearestRank(sorted, 0.95)),
    p99Ms: round2(nearestRank(sorted, 0.99)),
    maxMs: round2(sorted.length > 0 ? sorted[sorted.length - 1] : 0),
    fps: mean > 0 ? Math.round((1000 / mean) * 10) / 10 : 0,
  };
}

/** Index of the last rAF frame at or before `time`. */
function frameIndexAt(frames: number[], time: number): number {
  let low = 0;
  let high = frames.length - 1;
  let index = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (frames[mid] <= time) {
      index = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return index;
}

function buildWindowResult(raw: RawWindow, handle: WindowHandle, interactionMs: number, uaMemory: UaMemoryProbe): WindowResult {
  const frame = summarizeFrames(raw.frames, raw.windowMs);
  const intervals: number[] = [];
  for (let index = 1; index < raw.frames.length; index += 1) intervals.push(raw.frames[index] - raw.frames[index - 1]);
  const dropped = intervals.filter((value) => value > DROPPED_FRAME_MS).length;
  const severe = intervals.filter((value) => value > SEVERE_FRAME_MS).length;
  const longFrameIntervals = intervals.filter((value) => value > LONG_FRAME_MS);
  const longTotal = raw.longTasks.reduce((sum, entry) => sum + entry.duration, 0);
  const longMax = raw.longTasks.reduce((max, entry) => Math.max(max, entry.duration), 0);

  let records = 0;
  let fieldRecords = 0;
  let cardRecords = 0;
  const byContainer: Record<string, { records: number; commits: number }> = {};
  const fieldFrames = new Set<number>();
  for (const [time, recordCount, fieldCount, cardCount, container] of raw.renders) {
    records += recordCount;
    fieldRecords += fieldCount;
    cardRecords += cardCount;
    byContainer[container] ??= { records: 0, commits: 0 };
    byContainer[container].records += recordCount;
    byContainer[container].commits += 1;
    if (fieldCount > 0) {
      const index = frameIndexAt(raw.frames, time);
      if (index >= 0) fieldFrames.add(index);
    }
  }
  const commits = raw.renders.length;
  const heapBefore = handle.heap?.used ?? null;
  const heapAfter = raw.heap?.used ?? null;
  return {
    windowMs: round2(raw.windowMs),
    interactionMs,
    frame,
    droppedFrames: dropped,
    droppedPct: intervals.length > 0 ? round2((dropped / intervals.length) * 100) : 0,
    severeDroppedFrames: severe,
    longTasks: {
      source: raw.longTaskSource,
      count: raw.longTasks.length,
      totalMs: round2(longTotal),
      maxMs: round2(longMax),
      frameProxyCount: longFrameIntervals.length,
      frameProxyMaxMs: round2(longFrameIntervals.length > 0 ? Math.max(...longFrameIntervals) : 0),
    },
    memory: {
      heapBeforeBytes: heapBefore,
      heapAfterBytes: heapAfter,
      heapDeltaBytes: heapBefore !== null && heapAfter !== null ? heapAfter - heapBefore : null,
      jsHeapLimitBytes: raw.heap?.limit ?? handle.heap?.limit ?? null,
      uaSpecificBytes: uaMemory.bytes,
      uaSpecificError: uaMemory.error,
    },
    renders: {
      commits,
      records,
      fieldRecords,
      cardRecords,
      containerRecords: records - fieldRecords - cardRecords,
      fieldNodesTouched: raw.fieldsTouched.length,
      framesWithFieldRenders: fieldFrames.size,
      recordsPerCommit: {
        mean: commits > 0 ? round2(records / commits) : 0,
        max: raw.renders.reduce((max, entry) => Math.max(max, entry[1]), 0),
      },
      byContainer,
    },
  };
}

interface LatencySummary {
  matched: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

/** p50/p95/max of `timestamp - anchor` pairs, using only non-negative deltas. */
function latencySummary(samples: number[]): LatencySummary {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    matched: samples.length,
    p50Ms: round2(nearestRank(sorted, 0.5)),
    p95Ms: round2(nearestRank(sorted, 0.95)),
    maxMs: round2(sorted.length > 0 ? sorted[sorted.length - 1] : 0),
  };
}

/**
 * Fixed cadence, not cumulative sleeps: each step aims at `start + n * stepMs`,
 * so a step the app answers late does not push the whole interaction further
 * behind. When the app is slower than the cadence the deadline resets to now and
 * the interaction simply takes as long as the app needs.
 */
function createPacer(stepMs: number): () => Promise<void> {
  let deadline = 0;
  return async () => {
    const now = Date.now();
    if (deadline === 0) deadline = now;
    deadline += stepMs;
    const wait = deadline - now;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    else deadline = Date.now();
  };
}

// ── interactions ───────────────────────────────────────────────────────────────

interface DragProbe {
  moves: number[];
  renders: number[];
  mutationRecords: number;
}

function pointerLatencyStats(probe: DragProbe): Record<string, number> {
  const gaps: number[] = [];
  for (const move of probe.moves) {
    const render = probe.renders.find((time) => time >= move);
    if (render !== undefined) gaps.push(render - move);
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  return {
    pointerMoves: probe.moves.length,
    fieldRenders: probe.renders.length,
    mutationRecords: probe.mutationRecords,
    matched: gaps.length,
    medianMs: round2(nearestRank(sorted, 0.5)),
    p95Ms: round2(nearestRank(sorted, 0.95)),
    maxMs: round2(sorted.length > 0 ? sorted[sorted.length - 1] : 0),
  };
}

async function dragField(page: Page): Promise<Record<string, unknown>> {
  const field = page.locator(`[data-field-id="${TARGET_FIELD_ID}"]`);
  const position = () => field.evaluate((element) => ({
    left: (element as HTMLElement).style.left,
    top: (element as HTMLElement).style.top,
  }));
  const before = await position();
  const box = await field.boundingBox();
  if (!box) throw new Error('drag target has no box');
  const originX = box.x + box.width / 2;
  const originY = box.y + box.height / 2;
  await page.mouse.move(originX, originY);
  // Per-event probe: when does the dragged field actually move?
  await page.evaluate((id) => {
    const target = document.querySelector(`[data-field-id="${id}"]`);
    const probe = { moves: [] as number[], renders: [] as number[], mutationRecords: 0 };
    (window as unknown as { __dragProbe?: typeof probe }).__dragProbe = probe;
    document.addEventListener('pointermove', () => { probe.moves.push(performance.now()); }, true);
    const observer = new MutationObserver((records) => {
      probe.mutationRecords += records.length;
      probe.renders.push(performance.now());
    });
    if (target) observer.observe(target, { attributes: true });
    (window as unknown as { __dragProbeStop?: () => void }).__dragProbeStop = () => observer.disconnect();
  }, TARGET_FIELD_ID);

  const pace = createPacer(POINTER_STEP_MS);
  await page.mouse.down();
  for (let step = 1; step <= POINTER_STEPS; step += 1) {
    await page.mouse.move(
      originX + (DRAG_DX_PX * step) / POINTER_STEPS,
      originY + (DRAG_DY_PX * step) / POINTER_STEPS,
    );
    await pace();
  }
  await page.mouse.up();
  const after = await position();
  const probe = await page.evaluate(() => {
    const store = (window as unknown as { __dragProbe?: DragProbe }).__dragProbe;
    if (!store) throw new Error('drag probe was not installed');
    (window as unknown as { __dragProbeStop?: () => void }).__dragProbeStop?.();
    return store;
  });
  return {
    leftBefore: before.left,
    leftAfter: after.left,
    topBefore: before.top,
    topAfter: after.top,
    pointerLatency: pointerLatencyStats(probe),
  };
}

async function resizeField(page: Page): Promise<Record<string, unknown>> {
  const field = page.locator(`[data-field-id="${TARGET_FIELD_ID}"]`);
  const handle = page.locator(`[data-field-id="${TARGET_FIELD_ID}"] .pp-resize-handle`).first();
  await expect(handle, 'the resize grip must exist for the selected target').toHaveCount(1);
  const size = () => field.evaluate((element) => {
    const box = element.getBoundingClientRect();
    // Rounding must happen in the page: Node helpers are not available there.
    const round = (value: number) => Math.round(value * 100) / 100;
    return { width: round(box.width), height: round(box.height) };
  });
  const before = await size();
  const grip = await handle.boundingBox();
  if (!grip) throw new Error('resize handle has no box');
  const originX = grip.x + grip.width / 2;
  const originY = grip.y + grip.height / 2;
  await page.mouse.move(originX, originY);
  const pace = createPacer(POINTER_STEP_MS);
  await page.mouse.down();
  for (let step = 1; step <= POINTER_STEPS; step += 1) {
    await page.mouse.move(
      originX + (RESIZE_DX_PX * step) / POINTER_STEPS,
      originY + (RESIZE_DY_PX * step) / POINTER_STEPS,
    );
    await pace();
  }
  await page.mouse.up();
  const after = await size();
  return {
    widthBefore: before.width,
    widthAfter: after.width,
    heightBefore: before.height,
    heightAfter: after.height,
  };
}

/** The published viewport state of a canvas: zoom, base scale and pan. */
async function canvasViewportState(
  page: Page,
  selector: string,
): Promise<{ zoom: number | null; scale: number | null; baseScale: number | null; panX: number; panY: number }> {
  return page.locator(selector).evaluate((element) => {
    const computed = getComputedStyle(element);
    const matrix = new DOMMatrix(computed.transform === 'none' ? '' : computed.transform);
    const read = (attribute: string) => {
      const value = element.getAttribute(attribute);
      return value === null ? null : Number(value);
    };
    return {
      zoom: read('data-canvas-zoom'),
      scale: read('data-canvas-scale'),
      baseScale: read('data-canvas-base-scale'),
      panX: matrix.m41,
      panY: matrix.m42,
    };
  });
}

/**
 * Ctrl+wheel zoom on the expanded canvas. Same gesture and same cursor-centred
 * maths as the studio's canvas (both mount useCanvasViewport); the published
 * data-canvas-zoom / data-canvas-scale attributes are read before and after.
 */
async function zoomWithCtrlWheel(page: Page): Promise<Record<string, unknown>> {
  const stage = page.locator('.paper-preview-modal__sheet-stage');
  const readout = page.locator('.paper-preview-modal__zoom-readout');
  const stageBox = await stage.boundingBox();
  if (!stageBox) throw new Error('preview sheet stage has no box');
  const centerX = stageBox.x + stageBox.width / 2;
  const centerY = stageBox.y + stageBox.height / 2;
  const readoutBefore = (await readout.innerText()).trim();
  const before = await canvasViewportState(page, '.paper-preview-modal .pp-canvas-viewport__content');
  await page.mouse.move(centerX, centerY);
  const pace = createPacer(WHEEL_GAP_MS);
  await page.keyboard.down('Control');
  for (let index = 0; index < WHEEL_EVENTS; index += 1) {
    await page.mouse.wheel(0, -120);
    await pace();
  }
  await page.keyboard.up('Control');
  let driver = 'ctrl+wheel';
  let readoutAfter = (await readout.innerText()).trim();
  if (readoutAfter === readoutBefore) {
    // The wheel path did not reach the stage handler in this browser build; zoom
    // through the toolbar control instead so the row still measures zoom cost.
    driver = 'zoom-in-buttons';
    const buttonPace = createPacer(WHEEL_GAP_MS);
    for (let index = 0; index < WHEEL_EVENTS; index += 1) {
      await page.getByRole('button', { name: 'Zoom in' }).click();
      await buttonPace();
    }
    readoutAfter = (await readout.innerText()).trim();
  }
  const after = await canvasViewportState(page, '.paper-preview-modal .pp-canvas-viewport__content');
  return {
    driver,
    readoutBefore,
    readoutAfter,
    zoomBefore: before.zoom,
    zoomAfter: after.zoom,
    scaleBefore: before.scale,
    scaleAfter: after.scale,
    baseScaleBefore: before.baseScale,
    baseScaleAfter: after.baseScale,
    stageScrollTop: await stage.evaluate((element) => element.scrollTop),
    stageScrollHeight: await stage.evaluate((element) => element.scrollHeight),
    stageClientHeight: await stage.evaluate((element) => element.clientHeight),
  };
}

/**
 * Plain-wheel pan on the expanded canvas. The viewport translates its content, so
 * panning is read from the transform matrix — the stage itself never scrolls.
 */
async function panPreviewStage(page: Page): Promise<Record<string, unknown>> {
  const stage = page.locator('.paper-preview-modal__sheet-stage');
  const stageBox = await stage.boundingBox();
  if (!stageBox) throw new Error('preview sheet stage has no box');
  await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
  const before = await canvasViewportState(page, '.paper-preview-modal .pp-canvas-viewport__content');
  const pace = createPacer(WHEEL_GAP_MS);
  for (let index = 0; index < WHEEL_EVENTS; index += 1) {
    await page.mouse.wheel(0, 220);
    await pace();
  }
  const after = await canvasViewportState(page, '.paper-preview-modal .pp-canvas-viewport__content');
  return {
    panXBefore: before.panX,
    panYBefore: before.panY,
    panXAfter: after.panX,
    panYAfter: after.panY,
    zoomBefore: before.zoom,
    zoomAfter: after.zoom,
    stageScrollTop: await stage.evaluate((element) => element.scrollTop),
  };
}

async function typeIntoInspectorX(page: Page): Promise<Record<string, unknown>> {
  const input = page.locator('.pp-studio__inspector .pp-props input[aria-label="X (mm)"]').first();
  await expect(input).toBeVisible();
  const valueBefore = await input.inputValue();
  const pace = createPacer(KEY_GAP_MS);
  let keystrokes = 0;
  for (let roundIndex = 0; roundIndex < EDIT_ROUNDS; roundIndex += 1) {
    await input.click();
    await page.keyboard.press('Control+a');
    // A number input reports an empty value mid-token, so the decimal point
    // commits nothing — by design; that keystroke is why the two edit latencies
    // (input value vs canvas value) are measured separately.
    const typed = TYPED_VALUES[roundIndex % TYPED_VALUES.length].slice(0, KEYS_PER_ROUND);
    for (let index = 0; index < typed.length; index += 1) {
      await page.keyboard.type(typed[index]);
      keystrokes += 1;
      await pace();
    }
  }
  const valueAfter = await input.inputValue();
  return { keystrokes, valueBefore, valueAfter, rounds: EDIT_ROUNDS };
}

// ── selection probe ────────────────────────────────────────────────────────────

interface SelectionSample {
  /** Pointerdown of the click gesture: the editor selects on pointerdown. */
  downAt: number;
  /** The click event of the same gesture, recorded as evidence only. */
  clickAt: number | null;
  commitAt: number | null;
  ringAt: number | null;
  mutations: number;
}

/**
 * The editor commits the selection ring on `pointerdown` — `startDrag` calls
 * `selectField` before the drag starts — so the gesture anchor is the
 * pointerdown of the click; the `click` event arrives ~30 ms later and is kept as
 * evidence of the gesture length. Commit attribution reads the newest sample,
 * never a "pending" flag that the frame loop could clear first, so the ordering
 * of the MutationObserver microtask and the rAF callback cannot lose a sample.
 */
async function installSelectionProbe(page: Page, surface: SelectionSurface = 'canvas'): Promise<void> {
  await page.evaluate(({ fieldId, containerSelector }) => {
    const state = (window as unknown as { __ppMatrix?: Record<string, any> }).__ppMatrix;
    if (!state) throw new Error('instrumentation was not installed');
    if (state.selection?.observer) (state.selection.observer as MutationObserver).disconnect();
    const container = document.querySelector(containerSelector);
    if (!container) throw new Error(`selection probe container ${containerSelector} is missing`);
    const selector = `[data-field-id="${CSS.escape(fieldId)}"]`;
    const field = container.querySelector(selector);
    if (!field) throw new Error('selection target field is missing');
    const probe: Record<string, any> = { samples: [] as SelectionSample[], pending: null, running: true };
    state.selection = probe;
    // The selection ring is painted on the field's printed content layer, not
    // on the `.pp-canvas-field` wrapper: the wrapper is the unturned, aligned
    // box every measurement and hit test reads, so its own outline is always
    // `none` (PaperCanvas.tsx:667-669). The ring is an inline `outline` on
    // `.pp-canvas-field__content` while the field is selected
    // (PaperCanvas.tsx:686), and the focus ring follows the same layer
    // (canvas.css:130-138). The paint signal is therefore `aria-pressed` plus a
    // non-zero outline on that content layer, sampled once per frame: the first
    // frame in which it is observable is the frame the ring is composited.
    const ringVisible = () => {
      const element = container.querySelector(selector);
      if (!element) return false;
      if (element.getAttribute('aria-pressed') !== 'true') return false;
      const content = element.querySelector('.pp-canvas-field__content');
      if (!content) return false;
      const style = getComputedStyle(content);
      return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
    };
    field.addEventListener('pointerdown', () => {
      const sample = {
        downAt: performance.now(),
        clickAt: null as number | null,
        commitAt: null as number | null,
        ringAt: null as number | null,
        mutations: 0,
      };
      probe.samples.push(sample);
      probe.pending = sample;
    }, true);
    field.addEventListener('click', () => {
      const last = probe.samples[probe.samples.length - 1];
      if (last && last.clickAt === null) last.clickAt = performance.now();
    }, true);
    const observer = new MutationObserver((records) => {
      const last = probe.samples[probe.samples.length - 1];
      if (!last || last.commitAt !== null || records.length === 0) return;
      last.commitAt = performance.now();
      last.mutations += records.length;
    });
    observer.observe(field, { attributes: true, attributeFilter: ['aria-pressed', 'style'] });
    probe.observer = observer;
    state.observers.push(observer);
    const loop = () => {
      if (!probe.running) return;
      const pending = probe.pending;
      if (pending && pending.ringAt === null && ringVisible()) pending.ringAt = performance.now();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }, { fieldId: TARGET_FIELD_ID, containerSelector: SURFACE_CONTAINERS[surface] });
}

async function readSelectionProbe(page: Page): Promise<SelectionSample[]> {
  return page.evaluate(() => {
    const state = (window as unknown as { __ppMatrix?: Record<string, any> }).__ppMatrix;
    if (!state?.selection) throw new Error('selection probe was not installed');
    state.selection.running = false;
    return (state.selection.samples as SelectionSample[]).map((sample) => ({
      downAt: sample.downAt,
      clickAt: sample.clickAt,
      commitAt: sample.commitAt,
      ringAt: sample.ringAt,
      mutations: sample.mutations,
    }));
  });
}

/**
 * Gesture -> selection ring, repeated on one surface.
 *
 * The canvas and the fullscreen editor clear the selection with Escape — the
 * stage's keyboard contract, which works on every canvas layout, unlike the
 * deselect pill that a clipped viewport can hide. The expanded dialog's modal focus
 * trap owns Escape (it closes the dialog), so there the selection is moved to
 * another field through the dialog's own field list; the next click on the target
 * is still a real false -> true transition of its ring.
 */
async function measureSelection(page: Page, surface: SelectionSurface = 'canvas'): Promise<{ samples: SelectionSample[]; deselects: number }> {
  const container = SURFACE_CONTAINERS[surface];
  let deselects = 0;
  for (let index = 0; index < SELECTION_SAMPLES; index += 1) {
    await clearSelectionOnSurface(page, surface);
    deselects += 1;
    await page.waitForTimeout(70);
    await page.evaluate(() => {
      const state = (window as unknown as { __ppMatrix?: Record<string, any> }).__ppMatrix;
      if (state?.selection) state.selection.pending = null;
    });
    await page.locator(`${container} [data-field-id="${TARGET_FIELD_ID}"]`).click();
    await page.waitForTimeout(70);
  }
  const samples = await readSelectionProbe(page);
  return { samples, deselects };
}

/** The selection measurement of one surface, with its own frame window. */
interface SurfaceSelection {
  samples: number;
  deselects: number;
  /** pointerdown -> ring committed (the graded number). */
  commitMs: LatencySummary;
  /** pointerdown -> first frame the ring is observable (frame-quantised). */
  paintMs: LatencySummary;
  /** pointerdown -> click event: the gesture length, evidence only. */
  gestureMs: LatencySummary;
  window: WindowResult;
}

/**
 * Clears the current selection on one surface, without leaving that surface.
 *
 * The design canvas and the expanded dialog clear with Escape; focus mode must
 * not (the studio treats Escape as "leave focus mode" when nothing is selected,
 * which would unmount the probe container), so there the selection is cleared by
 * clicking empty canvas — the same operator gesture, from the documented stage
 * contract.
 */
async function clearSelectionOnSurface(page: Page, surface: SelectionSurface): Promise<void> {
  const container = SURFACE_CONTAINERS[surface];
  if (surface === 'expanded') {
    const rows = page.locator(`${container} .paper-preview-modal__field`);
    const rowCount = await rows.count();
    await rows.nth(rowCount > 1 ? 1 : 0).click();
    return;
  }
  if (surface === 'fullscreen') {
    const viewport = await page.locator(`${container} .pp-canvas-viewport`).boundingBox();
    if (!viewport) throw new Error('focus-mode canvas viewport has no box');
    await page.mouse.click(viewport.x + 4, viewport.y + 4);
    return;
  }
  await page.keyboard.press('Escape');
}

/** One unmeasured gesture on the surface, so the first measured click is not the one paying its layout. */
async function warmUpSelection(page: Page, surface: SelectionSurface): Promise<void> {
  const container = SURFACE_CONTAINERS[surface];
  await clearSelectionOnSurface(page, surface);
  await page.waitForTimeout(120);
  await page.locator(`${container} [data-field-id="${TARGET_FIELD_ID}"]`).click();
  await page.waitForTimeout(180);
}

/** Installs the probe on a surface, samples the ring commit, and closes the window. */
async function measureSelectionSurface(
  page: Page,
  surface: SelectionSurface,
  uaMemory: UaMemoryProbe,
): Promise<SurfaceSelection> {
  await warmUpSelection(page, surface);
  await installSelectionProbe(page, surface);
  const handle = await beginWindow(page);
  const wall = Date.now();
  const { samples, deselects } = await measureSelection(page, surface);
  const interactionMs = Date.now() - wall;
  const raw = await endWindow(page, handle);
  const commitSamples = samples.flatMap((sample) => (sample.commitAt === null ? [] : [sample.commitAt - sample.downAt]));
  const paintSamples = samples.flatMap((sample) => (sample.ringAt === null ? [] : [sample.ringAt - sample.downAt]));
  const gestureSamples = samples.flatMap((sample) => (sample.clickAt === null ? [] : [sample.clickAt - sample.downAt]));
  return {
    samples: samples.length,
    deselects,
    commitMs: latencySummary(commitSamples),
    paintMs: latencySummary(paintSamples),
    gestureMs: latencySummary(gestureSamples),
    window: buildWindowResult(raw, handle, interactionMs, uaMemory),
  };
}

// ── edit + preview probes ───────────────────────────────────────────────────────

interface EditProbe {
  keydowns: number[];
  inputs: Array<[number, string]>;
  canvas: number[];
  frames: Array<[number, string, string]>;
  initial: { value: string; position: string };
}

async function installEditProbe(page: Page): Promise<void> {
  await page.evaluate((fieldId) => {
    const state = (window as unknown as { __ppMatrix?: Record<string, any> }).__ppMatrix;
    if (!state) throw new Error('instrumentation was not installed');
    const fieldSelector = `[data-field-id="${CSS.escape(fieldId)}"]`;
    const inputSelector = '.pp-studio__inspector .pp-props input[aria-label="X (mm)"]';
    const field = document.querySelector(fieldSelector) as HTMLElement | null;
    const input = document.querySelector(inputSelector) as HTMLInputElement | null;
    if (!field || !input) throw new Error('edit probe targets are missing');
    const probe: Record<string, any> = {
      keydowns: [] as number[],
      inputs: [] as Array<[number, string]>,
      canvas: [] as number[],
      frames: [] as Array<[number, string, string]>,
      running: true,
      initial: { value: input.value, position: `${field.style.left}|${field.style.top}` },
    };
    state.edit = probe;
    const isTarget = (element: EventTarget | null) => element instanceof HTMLElement && element.getAttribute('aria-label') === 'X (mm)';
    document.addEventListener('keydown', (event) => {
      if (isTarget(event.target)) probe.keydowns.push(performance.now());
    }, true);
    document.addEventListener('input', (event) => {
      if (isTarget(event.target)) probe.inputs.push([performance.now(), (event.target as HTMLInputElement).value]);
    }, true);
    const observer = new MutationObserver((records) => {
      if (records.length > 0) probe.canvas.push(performance.now());
    });
    observer.observe(field, { attributes: true, childList: true, characterData: true, subtree: true });
    state.observers.push(observer);
    const loop = () => {
      if (!probe.running) return;
      const element = document.querySelector(fieldSelector) as HTMLElement | null;
      const box = document.querySelector(inputSelector) as HTMLInputElement | null;
      probe.frames.push([
        performance.now(),
        box ? box.value : '',
        element ? `${element.style.left}|${element.style.top}` : '',
      ]);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }, TARGET_FIELD_ID);
}

async function readEditProbe(page: Page): Promise<EditProbe> {
  return page.evaluate(() => {
    const state = (window as unknown as { __ppMatrix?: Record<string, any> }).__ppMatrix;
    if (!state?.edit) throw new Error('edit probe was not installed');
    state.edit.running = false;
    return {
      keydowns: state.edit.keydowns as number[],
      inputs: state.edit.inputs as Array<[number, string]>,
      canvas: state.edit.canvas as number[],
      frames: state.edit.frames as Array<[number, string, string]>,
      initial: state.edit.initial,
    } as EditProbe;
  });
}

interface EditLatency {
  keystrokes: number;
  inputValue: LatencySummary;
  inputEvent: LatencySummary;
  canvasCommit: LatencySummary;
  canvasFrame: LatencySummary;
}

/**
 * Per keystroke, four separate deltas:
 *   inputEvent  keydown -> the input event (the DOM value already changed);
 *   inputValue  keydown -> the first frame in which the input displays the new draft;
 *   canvasCommit keydown -> the canvas field's first mutation (the app's render work);
 *   canvasFrame keydown -> the first frame in which the canvas field moved.
 * A keystroke that commits nothing (the decimal point) matches the first two and
 * not the last two, which is exactly the distinction this probe exists for.
 */
function editLatencyStats(probe: EditProbe): EditLatency {
  const stateAt = (time: number): { value: string; position: string } => {
    let value = probe.initial.value;
    let position = probe.initial.position;
    for (const [frameTime, frameValue, framePosition] of probe.frames) {
      if (frameTime > time) break;
      value = frameValue;
      position = framePosition;
    }
    return { value, position };
  };
  const inputValueSamples: number[] = [];
  const inputEventSamples: number[] = [];
  const canvasCommitSamples: number[] = [];
  const canvasFrameSamples: number[] = [];
  for (const keydown of probe.keydowns) {
    const before = stateAt(keydown);
    const valueEvent = probe.inputs.find(([time, value]) => time >= keydown && value !== before.value);
    if (valueEvent) inputEventSamples.push(valueEvent[0] - keydown);
    const valueFrame = probe.frames.find(([time, value]) => time >= keydown && value !== before.value);
    if (valueFrame) inputValueSamples.push(valueFrame[0] - keydown);
    const mutation = probe.canvas.find((time) => time >= keydown);
    if (mutation !== undefined) canvasCommitSamples.push(mutation - keydown);
    const positionFrame = probe.frames.find(([time, , position]) => time >= keydown && position !== before.position);
    if (positionFrame) canvasFrameSamples.push(positionFrame[0] - keydown);
  }
  return {
    keystrokes: probe.keydowns.length,
    inputValue: latencySummary(inputValueSamples),
    inputEvent: latencySummary(inputEventSamples),
    canvasCommit: latencySummary(canvasCommitSamples),
    canvasFrame: latencySummary(canvasFrameSamples),
  };
}

interface PreviewProbeResult {
  srcdoc: number[];
  loads: number[];
  inputs: number[];
  srcdocBefore: number;
  srcdocAfter: number | null;
}

async function installPreviewProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const iframe = document.querySelector('iframe[data-printops-preview-html]');
    if (!(iframe instanceof HTMLIFrameElement)) throw new Error('live output iframe not found');
    const probe = {
      srcdoc: [] as number[],
      loads: [] as number[],
      inputs: [] as number[],
      srcdocBefore: (iframe.getAttribute('srcdoc') ?? '').length,
      srcdocAfter: null as number | null,
    };
    (window as unknown as { __previewProbe?: typeof probe }).__previewProbe = probe;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') probe.srcdoc.push(performance.now());
      }
    });
    observer.observe(iframe, { attributes: true, attributeFilter: ['srcdoc'] });
    iframe.addEventListener('load', () => probe.loads.push(performance.now()));
    document.addEventListener(
      'input',
      (event) => {
        const target = event.target as HTMLElement | null;
        if (target && target.getAttribute('aria-label') === 'X (mm)') probe.inputs.push(performance.now());
      },
      true,
    );
    (window as unknown as { __previewProbeStop?: () => void }).__previewProbeStop = () => observer.disconnect();
  });
}

async function readPreviewProbe(page: Page): Promise<PreviewProbeResult> {
  return page.evaluate(() => {
    const probe = (window as unknown as { __previewProbe?: PreviewProbeResult }).__previewProbe;
    if (!probe) throw new Error('preview probe was not installed');
    (window as unknown as { __previewProbeStop?: () => void }).__previewProbeStop?.();
    const iframe = document.querySelector('iframe[data-printops-preview-html]');
    return {
      srcdoc: probe.srcdoc,
      loads: probe.loads,
      inputs: probe.inputs,
      srcdocBefore: probe.srcdocBefore,
      srcdocAfter: iframe ? (iframe.getAttribute('srcdoc') ?? '').length : null,
    };
  });
}

/**
 * Live-output latency: keystroke -> `srcdoc` mutation (the production document a
 * printer receives), measured over every repaint instead of only the last one.
 *
 * Each repaint is attributed to the latest keystroke at or before it: React
 * renders the deferred state, so the repaint a keystroke causes is the first one
 * after it, and a repaint that coalesces several keystrokes still belongs to the
 * last of them. `srcdocMs` is the p95 of those pairs (the graded number).
 * `lastKeystrokeMs` keeps the earlier harness's single-sample anchor, which is
 * null whenever the final keystroke changes nothing the document renders — the
 * preview rounds geometry to 0.01 mm, so the last digit of a typed number can be
 * invisible. `documentMs` is the p95 keystroke -> iframe load.
 */
function previewLatency(probe: PreviewProbeResult): {
  keystrokes: number;
  matched: number;
  repaints: number;
  srcdocMs: number | null;
  srcdocP50Ms: number | null;
  srcdocP95Ms: number | null;
  srcdocMaxMs: number | null;
  lastKeystrokeMs: number | null;
  documentMs: number | null;
  srcdocMutations: number;
  documentLoads: number;
  srcdocBytesBefore: number;
  srcdocBytesAfter: number | null;
} {
  const inputs = [...probe.inputs].sort((a, b) => a - b);
  const latestInputBefore = (time: number): number | null => {
    let latest: number | null = null;
    for (const input of inputs) {
      if (input > time) break;
      latest = input;
    }
    return latest;
  };
  const repaintDeltas: number[] = [];
  for (const mutation of [...probe.srcdoc].sort((a, b) => a - b)) {
    const anchor = latestInputBefore(mutation);
    if (anchor !== null) repaintDeltas.push(mutation - anchor);
  }
  const loadDeltas: number[] = [];
  for (const load of [...probe.loads].sort((a, b) => a - b)) {
    const anchor = latestInputBefore(load);
    if (anchor !== null) loadDeltas.push(load - anchor);
  }
  const repaints = latencySummary(repaintDeltas);
  const loads = latencySummary(loadDeltas);
  const lastInput = inputs.length > 0 ? inputs[inputs.length - 1] : null;
  const afterLast = lastInput === null ? undefined : probe.srcdoc.find((time) => time >= lastInput);
  return {
    keystrokes: probe.inputs.length,
    matched: repaints.matched,
    repaints: probe.srcdoc.length,
    srcdocMs: repaints.matched > 0 ? repaints.p95Ms : null,
    srcdocP50Ms: repaints.matched > 0 ? repaints.p50Ms : null,
    srcdocP95Ms: repaints.matched > 0 ? repaints.p95Ms : null,
    srcdocMaxMs: repaints.matched > 0 ? repaints.maxMs : null,
    lastKeystrokeMs: lastInput !== null && afterLast !== undefined ? round2(afterLast - lastInput) : null,
    documentMs: loads.matched > 0 ? loads.p95Ms : null,
    srcdocMutations: probe.srcdoc.length,
    documentLoads: probe.loads.length,
    srcdocBytesBefore: probe.srcdocBefore,
    srcdocBytesAfter: probe.srcdocAfter,
  };
}

// ── environment ────────────────────────────────────────────────────────────────

function walkTree(dir: string, visit: (file: string, bytes: number) => void): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkTree(full, visit);
    else visit(full, statSync(full).size);
  }
}

function bundleInfo(): Record<string, unknown> {
  const dist = (process.env.PERF_BUNDLE_DIR ?? '').trim() || join(process.cwd(), 'apps', 'web', 'dist');
  const indexPath = join(dist, 'index.html');
  const html = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : '';
  const entryPaths = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((path) => path.startsWith('/assets/') || path.startsWith('assets/'));
  const entries = entryPaths.map((path) => {
    const full = join(dist, path.replace(/^\//, ''));
    return { path, bytes: existsSync(full) ? statSync(full).size : null };
  });
  let files = 0;
  let bytes = 0;
  if (existsSync(dist)) walkTree(dist, (_file, size) => { files += 1; bytes += size; });
  const buildMs = process.env.PERF_BUILD_MS ? Number(process.env.PERF_BUILD_MS) : null;
  return {
    builtAt: existsSync(indexPath) ? new Date(statSync(indexPath).mtimeMs).toISOString() : null,
    buildMs: Number.isFinite(buildMs) ? buildMs : null,
    buildMsSource: Number.isFinite(buildMs) ? 'PERF_BUILD_MS' : null,
    entries,
    files,
    bytes,
  };
}

function playwrightVersion(): string | null {
  try {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'node_modules', '@playwright', 'test', 'package.json'), 'utf8')) as { version?: string };
    return manifest.version ?? null;
  } catch {
    return null;
  }
}

function gitHead(): string | null {
  try {
    return execFileSync('git', ['-C', process.cwd(), 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

interface EnvironmentInfo {
  chromiumVersion: string;
  browserName: string;
  playwrightVersion: string | null;
  headless: boolean;
  softwareRasterisation: boolean | null;
  webglRenderer: string | null;
  webglVendor: string | null;
  crossOriginIsolated: boolean;
  os: { platform: string; type: string; release: string; version: string; arch: string; totalMemoryBytes: number };
  cpu: { cores: number; model: string | null; hardwareConcurrency: number | null };
  bundle: Record<string, unknown>;
  viewport: { width: number; height: number; devicePixelRatio: number };
  userAgent: string;
  gitHead: string | null;
  capturedAt: string;
  note: string;
}

async function captureEnvironment(page: Page, chromiumVersion: string, browserName: string, userAgent: string, hardwareConcurrency: number | null): Promise<EnvironmentInfo> {
  const gpu = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') as WebGLRenderingContext | null;
    if (!gl) return { webgl: false, renderer: null as string | null, vendor: null as string | null };
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      webgl: true,
      renderer: extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)),
      vendor: extension ? String(gl.getParameter(extension.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR)),
    };
  });
  const renderer = gpu.renderer;
  const software = renderer === null
    ? null
    : /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer)
      ? true
      : /angle|direct3d|metal|vulkan|opengl/i.test(renderer)
        ? false
        : null;
  const cores = os.cpus();
  return {
    chromiumVersion,
    browserName,
    playwrightVersion: playwrightVersion(),
    headless: !(process.argv.includes('--headed') || process.env.PERF_HEADED === '1'),
    softwareRasterisation: software,
    webglRenderer: renderer,
    webglVendor: gpu.vendor,
    crossOriginIsolated: await page.evaluate(() => window.crossOriginIsolated === true),
    os: {
      platform: os.platform(),
      type: os.type(),
      release: os.release(),
      version: os.version(),
      arch: os.arch(),
      totalMemoryBytes: os.totalmem(),
    },
    cpu: { cores: cores.length, model: cores[0]?.model ?? null, hardwareConcurrency },
    bundle: bundleInfo(),
    viewport: await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
    })),
    userAgent,
    gitHead: gitHead(),
    capturedAt: new Date().toISOString(),
    note: 'Numbers assume an otherwise idle host: another Playwright worker on the same machine inflates every frame interval.',
  };
}

// ── case result ────────────────────────────────────────────────────────────────

interface CaseResult {
  elements: number;
  gated: boolean;
  layout: SeedLayout;
  dom: Record<string, number>;
  openMs: number;
  idle: WindowResult;
  interactions: Record<WindowedKey, WindowResult>;
  interactionEvidence: Record<WindowedKey, Record<string, unknown>>;
  /** Selection on the studio's design canvas. */
  selection: SurfaceSelection;
  /** The same probe repeated on the expanded canvas and in fullscreen. */
  selectionSurfaces: Record<SelectionSurface, SurfaceSelection>;
  editLatency: EditLatency;
  preview: ReturnType<typeof previewLatency> & { budgetMs: number; verdict: string };
  integrity: Record<string, unknown> | null;
  appRenderCounter: { found: boolean; keys: string[]; note: string };
  verdict: {
    cells: Array<{ interaction: InteractionKey; metric: string; p95Ms: number | null; budgetMs: number; verdict: string }>;
    /** The same selection metric on the three surfaces that share the viewport model. */
    selectionSurfaces: Array<{
      surface: SelectionSurface;
      metric: string;
      p95Ms: number | null;
      paintP95Ms: number | null;
      budgetMs: number;
      verdict: string;
    }>;
    preview: string;
    overall: string;
  };
}

function caseVerdict(caseResult: Omit<CaseResult, 'verdict'>): CaseResult['verdict'] {
  const gated = GATED_COUNTS.has(caseResult.elements);
  const selectionBudget = selectionBudgetMs(caseResult.elements);
  // The selection metric has its own ladder: it is a one-shot commit, not a
  // frame-cadence interaction, so it is graded at every element count — including
  // the 500-field stress case, which the target gives a 100 ms budget.
  const grade = (p95Ms: number | null, budgetMs: number): string => (
    p95Ms === null ? 'NO DATA' : p95Ms <= budgetMs ? 'PASS' : 'FAIL'
  );
  const cells = INTERACTION_ORDER.map((key) => {
    const p95Ms = key === 'selection' ? caseResult.selection.commitMs.p95Ms : caseResult.interactions[key].frame.p95Ms;
    const metric = key === 'selection' ? 'click-to-ring-commit-p95' : 'frame-interval-p95';
    const budgetMs = key === 'selection' ? selectionBudget : BUDGET.interactionP95Ms;
    const verdict = key === 'selection'
      ? grade(p95Ms, budgetMs)
      : !gated
        ? 'N/A (stress)'
        : grade(p95Ms, budgetMs);
    return { interaction: key, metric, p95Ms, budgetMs, verdict };
  });
  const selectionSurfaces = SELECTION_SURFACES.map((surface) => {
    const surfaceResult = caseResult.selectionSurfaces[surface];
    return {
      surface,
      metric: 'click-to-ring-commit-p95',
      p95Ms: surfaceResult.commitMs.p95Ms,
      paintP95Ms: surfaceResult.paintMs.p95Ms,
      budgetMs: selectionBudget,
      verdict: grade(surfaceResult.commitMs.p95Ms, selectionBudget),
    };
  });
  const previewVerdict = !gated
    ? 'N/A (stress)'
    : caseResult.preview.srcdocMs !== null && caseResult.preview.srcdocMs <= BUDGET.previewMs
      ? 'PASS'
      : 'FAIL';
  // Canvas selection is already one of `cells`; only the two extra surfaces add here.
  const selectionFailures = selectionSurfaces
    .filter((cell) => cell.surface !== 'canvas' && cell.verdict === 'FAIL').length;
  const failures = cells.filter((cell) => cell.verdict === 'FAIL').length
    + selectionFailures
    + (previewVerdict === 'FAIL' ? 1 : 0);
  return {
    cells,
    selectionSurfaces,
    preview: previewVerdict,
    overall: !gated ? 'STRESS' : failures === 0 ? 'PASS' : 'FAIL',
  };
}

// ── markdown ───────────────────────────────────────────────────────────────────

function markdownTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, column) => Math.max(header.length, ...rows.map((row) => (row[column] ?? '').length)));
  const render = (cells: string[]) => `| ${cells.map((value, column) => (value ?? '').padEnd(widths[column])).join(' | ')} |`;
  return [render(headers), `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`, ...rows.map(render)].join('\n');
}

const fixed1 = (value: number | null | undefined): string => (value === null || value === undefined ? 'n/a' : value.toFixed(1));
const bytes = (value: number | null | undefined): string => {
  if (value === null || value === undefined) return 'n/a';
  if (Math.abs(value) >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (Math.abs(value) >= 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${value} B`;
};

function environmentMarkdown(environment: EnvironmentInfo, runLabel: string): string {
  const bundle = environment.bundle as { builtAt?: string | null; buildMs?: number | null; entries?: Array<{ path: string; bytes: number | null }>; files?: number; bytes?: number };
  const entries = bundle.entries ?? [];
  const entryText = entries.map((entry) => `${entry.path.replace(/^\/?(assets\/)?/, '')} (${bytes(entry.bytes)})`).join(', ');
  return markdownTable(['field', 'value'], [
    ['run', runLabel],
    ['generated', new Date().toISOString()],
    ['Chromium', environment.chromiumVersion],
    ['browser', environment.browserName],
    ['Playwright', environment.playwrightVersion ?? 'n/a'],
    ['headless', String(environment.headless)],
    ['software rasterisation', environment.softwareRasterisation === null ? 'unknown' : String(environment.softwareRasterisation)],
    ['WebGL renderer', environment.webglRenderer ?? 'n/a'],
    ['cross-origin isolated', String(environment.crossOriginIsolated)],
    ['OS', `${environment.os.type} ${environment.os.release} (${environment.os.version}) ${environment.os.arch}`],
    ['CPU cores', `${environment.cpu.cores} physical/logical (navigator.hardwareConcurrency ${environment.cpu.hardwareConcurrency ?? 'n/a'})`],
    ['CPU model', environment.cpu.model ?? 'n/a'],
    ['RAM', bytes(environment.os.totalMemoryBytes)],
    ['bundle build time', bundle.buildMs === null || bundle.buildMs === undefined ? 'not supplied (PERF_BUILD_MS)' : `${(bundle.buildMs / 1000).toFixed(1)} s`],
    ['bundle built at', bundle.builtAt ?? 'n/a'],
    ['bundle', `${entries.length} entries, ${bundle.files ?? 0} files, ${bytes(bundle.bytes)}${entryText ? ` — ${entryText}` : ''}`],
    ['viewport', `${environment.viewport.width}x${environment.viewport.height} @ ${environment.viewport.devicePixelRatio}x`],
    ['git HEAD', environment.gitHead ?? 'n/a'],
    ['note', environment.note],
  ]);
}

function frameTable(cases: CaseResult[]): string {
  const rows = cases.flatMap((caseResult) => (['drag', 'resize', 'zoom', 'pan', 'edit'] as WindowedKey[]).map((key) => {
    const window = caseResult.interactions[key];
    return [
      String(caseResult.elements),
      key,
      fixed1(window.frame.p50Ms),
      fixed1(window.frame.p95Ms),
      fixed1(window.frame.p99Ms),
      fixed1(window.frame.maxMs),
      window.frame.fps.toFixed(1),
      `${window.droppedFrames}/${window.frame.intervals}`,
      `${window.droppedPct.toFixed(1)}%`,
    ];
  }));
  return markdownTable(['elements', 'interaction', 'p50 ms', 'p95 ms', 'p99 ms', 'max ms', 'FPS', 'dropped', 'dropped %'], rows);
}

function costTable(cases: CaseResult[]): string {
  const rows = cases.flatMap((caseResult) => (['drag', 'resize', 'zoom', 'pan', 'edit'] as WindowedKey[]).map((key) => {
    const window = caseResult.interactions[key];
    return [
      String(caseResult.elements),
      key,
      String(window.longTasks.count),
      fixed1(window.longTasks.totalMs),
      fixed1(window.longTasks.maxMs),
      String(window.longTasks.frameProxyCount),
      bytes(window.memory.heapBeforeBytes),
      bytes(window.memory.heapAfterBytes),
      bytes(window.memory.heapDeltaBytes),
      String(window.renders.commits),
      String(window.renders.records),
      String(window.renders.fieldNodesTouched),
      String(window.renders.framesWithFieldRenders),
      String(window.renders.recordsPerCommit.max),
    ];
  }));
  return markdownTable(
    ['elements', 'interaction', 'longtasks', 'long ms', 'max long ms', 'frames > 50 ms', 'heap before', 'heap after', 'heap delta', 'commits', 'mutation records', 'field nodes touched', 'frames with field writes', 'records / commit (max)'],
    rows,
  );
}

function selectionSurfaceTable(cases: CaseResult[]): string {
  const rows = cases.flatMap((caseResult) => SELECTION_SURFACES.map((surface) => {
    const selection = caseResult.selectionSurfaces[surface];
    const cell = caseResult.verdict.selectionSurfaces.find((entry) => entry.surface === surface);
    return [
      String(caseResult.elements),
      SURFACE_TITLES[surface],
      `${fixed1(selection.commitMs.p50Ms)} / ${fixed1(selection.commitMs.p95Ms)}`,
      `${fixed1(selection.paintMs.p50Ms)} / ${fixed1(selection.paintMs.p95Ms)}`,
      String(selection.commitMs.matched),
      fixed1(cell?.budgetMs),
      cell?.verdict ?? '',
    ];
  }));
  return markdownTable(['elements', 'surface', 'commit p50 / p95 ms', 'paint p50 / p95 ms', 'samples', 'budget ms', 'verdict'], rows);
}

function latencyTable(cases: CaseResult[]): string {
  const rows = cases.flatMap((caseResult) => {
    const edit = caseResult.editLatency;
    const preview = caseResult.preview;
    const ua = caseResult.interactions.drag.memory;
    const selectionRows = SELECTION_SURFACES.map((surface) => {
      const selection = caseResult.selectionSurfaces[surface];
      const cell = caseResult.verdict.selectionSurfaces.find((entry) => entry.surface === surface);
      return [
        String(caseResult.elements),
        surface === 'canvas' ? 'selection' : `selection: ${SURFACE_TITLES[surface]}`,
        `${fixed1(selection.commitMs.p50Ms)} / ${fixed1(selection.commitMs.p95Ms)}`,
        `${fixed1(selection.paintMs.p50Ms)} / ${fixed1(selection.paintMs.p95Ms)}`,
        String(selection.commitMs.matched),
        cell?.verdict ?? '',
      ];
    });
    return [
      ...selectionRows,
      [
        String(caseResult.elements),
        'edit: input value',
        `${fixed1(edit.inputValue.p50Ms)} / ${fixed1(edit.inputValue.p95Ms)}`,
        `${fixed1(edit.inputEvent.p50Ms)} / ${fixed1(edit.inputEvent.p95Ms)}`,
        String(edit.inputValue.matched),
        '',
      ],
      [
        String(caseResult.elements),
        'edit: canvas value',
        `${fixed1(edit.canvasCommit.p50Ms)} / ${fixed1(edit.canvasCommit.p95Ms)}`,
        `${fixed1(edit.canvasFrame.p50Ms)} / ${fixed1(edit.canvasFrame.p95Ms)}`,
        String(edit.canvasCommit.matched),
        caseResult.verdict.cells.find((cell) => cell.interaction === 'edit')?.verdict ?? '',
      ],
      [
        String(caseResult.elements),
        'preview: keystroke -> repaint',
        `${fixed1(preview.srcdocP50Ms)} / ${fixed1(preview.srcdocP95Ms)}`,
        `${preview.matched} matched / ${preview.repaints} repaints / last ${fixed1(preview.lastKeystrokeMs)} / max ${fixed1(preview.srcdocMaxMs)}`,
        String(preview.keystrokes),
        caseResult.verdict.preview,
      ],
      [
        String(caseResult.elements),
        'memory: UA-specific',
        ua.uaSpecificBytes === null ? 'n/a' : bytes(ua.uaSpecificBytes),
        ua.uaSpecificError ?? '',
        '',
        '',
      ],
    ];
  });
  return markdownTable(['elements', 'metric', 'p50 / p95 ms', 'secondary', 'samples', 'verdict'], rows);
}

function verdictTable(cases: CaseResult[]): string {
  const extraSurfaces = SELECTION_SURFACES.filter((surface) => surface !== 'canvas');
  const headers = ['elements', ...INTERACTION_ORDER, ...extraSurfaces.map((surface) => `selection:${surface}`), 'preview', 'overall'];
  const rows = cases.map((caseResult) => [
    String(caseResult.elements),
    ...INTERACTION_ORDER.map((key) => {
      const cell = caseResult.verdict.cells.find((entry) => entry.interaction === key);
      if (!cell) return 'n/a';
      if (cell.verdict === 'N/A (stress)') return 'stress';
      return `${cell.verdict} ${fixed1(cell.p95Ms)}`;
    }),
    ...extraSurfaces.map((surface) => {
      const cell = caseResult.verdict.selectionSurfaces.find((entry) => entry.surface === surface);
      return cell ? `${cell.verdict} ${fixed1(cell.p95Ms)}/${fixed1(cell.budgetMs)}` : 'n/a';
    }),
    caseResult.verdict.preview === 'N/A (stress)' ? 'stress' : `${caseResult.verdict.preview} ${fixed1(caseResult.preview.srcdocMs)}`,
    caseResult.verdict.overall,
  ]);
  return markdownTable(headers, rows);
}

interface ComparisonRow {
  elements: number;
  interaction: InteractionKey;
  metric: string;
  beforeP95Ms: number | null;
  afterP95Ms: number | null;
  deltaMs: number | null;
  deltaPct: number | null;
  beforeVerdict: string;
  afterVerdict: string;
}

interface PreviewComparisonRow {
  elements: number;
  beforeMs: number | null;
  afterMs: number | null;
  deltaMs: number | null;
}

function buildComparison(baseline: Record<string, any>, cases: CaseResult[]): { baselinePath: string; baselineGeneratedAt: string | null; cells: ComparisonRow[]; preview: PreviewComparisonRow[]; changes: string[] } {
  const beforeCases = (baseline.cases ?? []) as Array<Record<string, any>>;
  const byCount = new Map<number, Record<string, any>>(beforeCases.map((entry) => [Number(entry.elements), entry]));
  const cells: ComparisonRow[] = [];
  const preview: PreviewComparisonRow[] = [];
  for (const caseResult of cases) {
    const before = byCount.get(caseResult.elements);
    if (!before) continue;
    const beforeCells = (before.verdict?.cells ?? []) as Array<Record<string, any>>;
    for (const key of INTERACTION_ORDER) {
      const afterCell = caseResult.verdict.cells.find((cell) => cell.interaction === key);
      const beforeCell = beforeCells.find((cell) => cell.interaction === key);
      if (!afterCell || !beforeCell) continue;
      const beforeP95 = typeof beforeCell.p95Ms === 'number' ? beforeCell.p95Ms : null;
      const afterP95 = typeof afterCell.p95Ms === 'number' ? afterCell.p95Ms : null;
      cells.push({
        elements: caseResult.elements,
        interaction: key,
        metric: afterCell.metric,
        beforeP95Ms: beforeP95,
        afterP95Ms: afterP95,
        deltaMs: beforeP95 !== null && afterP95 !== null ? round2(afterP95 - beforeP95) : null,
        deltaPct: beforeP95 !== null && afterP95 !== null && beforeP95 > 0 ? round2(((afterP95 - beforeP95) / beforeP95) * 100) : null,
        beforeVerdict: beforeCell.verdict ?? '',
        afterVerdict: afterCell.verdict,
      });
    }
    const beforePreview = typeof before.preview?.srcdocMs === 'number' ? before.preview.srcdocMs : null;
    const afterPreview = caseResult.preview.srcdocMs;
    preview.push({
      elements: caseResult.elements,
      beforeMs: beforePreview,
      afterMs: afterPreview,
      deltaMs: beforePreview !== null && afterPreview !== null ? round2(afterPreview - beforePreview) : null,
    });
  }
  const changes = cells
    .filter((cell) => cell.beforeVerdict !== cell.afterVerdict)
    .map((cell) => `${cell.interaction}@${cell.elements}: ${cell.beforeVerdict} -> ${cell.afterVerdict}`);
  return {
    baselinePath: BASELINE_PATH,
    baselineGeneratedAt: typeof baseline.generatedAt === 'string' ? baseline.generatedAt : null,
    cells,
    preview,
    changes,
  };
}

function comparisonMarkdown(comparison: ReturnType<typeof buildComparison>): string {
  const cellRows = comparison.cells.map((cell) => [
    String(cell.elements),
    cell.interaction,
    cell.metric,
    fixed1(cell.beforeP95Ms),
    fixed1(cell.afterP95Ms),
    cell.deltaMs === null ? 'n/a' : `${cell.deltaMs > 0 ? '+' : ''}${cell.deltaMs.toFixed(1)}`,
    cell.deltaPct === null ? 'n/a' : `${cell.deltaPct > 0 ? '+' : ''}${cell.deltaPct.toFixed(0)}%`,
    cell.beforeVerdict,
    cell.afterVerdict,
  ]);
  const previewRows = comparison.preview.map((row) => [
    String(row.elements),
    fixed1(row.beforeMs),
    fixed1(row.afterMs),
    row.deltaMs === null ? 'n/a' : `${row.deltaMs > 0 ? '+' : ''}${row.deltaMs.toFixed(1)}`,
  ]);
  return [
    markdownTable(['elements', 'interaction', 'metric', 'before p95 ms', 'after p95 ms', 'delta ms', 'delta %', 'before', 'after'], cellRows),
    '',
    markdownTable(['elements', 'before preview ms', 'after preview ms', 'delta ms'], previewRows),
  ].join('\n');
}

// ── the run ───────────────────────────────────────────────────────────────────

test('paper profile studio interaction performance matrix', async ({ page, browser }) => {
  // The module-level call does not reach the runner in this repo's setup; the
  // in-test call is the one that applies (the earlier harness found the same).
  test.setTimeout(900_000);
  const startedAt = Date.now();
  await page.setViewportSize(VIEWPORT);
  page.on('dialog', (dialog) => void dialog.accept());
  await installEditorHarness(page);
  const bundleDir = (process.env.PERF_BUNDLE_DIR ?? '').trim();
  if (bundleDir) await serveBundle(page, bundleDir);

  const chromiumVersion = browser.version();
  const browserName = browser.browserType().name();
  let environment: EnvironmentInfo | null = null;
  const appRenderCounter: { found: boolean; keys: string[]; note: string } = {
    found: false,
    keys: [],
    note: 'not probed yet',
  };

  const cases: CaseResult[] = [];

  for (const count of ELEMENT_COUNTS) {
    harness.profile = profileFor(count);
    harness.writes = [];

    const openStart = Date.now();
    await test.step(`${count} fields: open the editor`, async () => {
      await page.goto('/paper-profiles');
      await expect(page.locator('.paper-profiles-page')).toBeVisible();
      await page.getByRole('button', { name: `Edit: Perf ${count} fields` }).click();
      await expect(page.locator('.pp-studio')).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('.pp-canvas-field')).toHaveCount(count, { timeout: 120_000 });
      await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', 'design');
      await expect(page.locator('.pp-studio__mode[data-mode="design"]')).toHaveAttribute('aria-selected', 'true');
    });
    const openMs = Date.now() - openStart;

    await installInstrumentation(page);
    await observeCanvas(page, '.pp-preview-stage', true);
    await observeCanvas(page, '.pp-studio__inspector', true);
    await observeCanvas(page, '.pp-studio__rail', true);

    if (!environment) {
      const hardwareConcurrency = await page.evaluate(() => navigator.hardwareConcurrency);
      const userAgent = await page.evaluate(() => navigator.userAgent);
      environment = await captureEnvironment(page, chromiumVersion, browserName, userAgent, hardwareConcurrency);
    }
    if (appRenderCounter.note === 'not probed yet') {
      const keys = await page.evaluate(() => (window as unknown as { __ppRenderCounterKeys?: string[] }).__ppRenderCounterKeys ?? []);
      appRenderCounter.keys = keys;
      appRenderCounter.found = keys.length > 0;
      appRenderCounter.note = keys.length > 0
        ? `window exposes ${keys.join(', ')} — candidate render counters`
        : 'the app exposes no render counter and no [data-pp-field] hook; renders are counted as MutationObserver records on the canvas/inspector/rail containers and on the field nodes that carry [data-field-id] (canvas) / .pp-props__row (inspector rows)';
    }
    const uaMemory = await probeUaSpecificMemory(page);

    const dom = await page.evaluate((count) => ({
      nodes: document.querySelectorAll('*').length,
      canvasFields: document.querySelectorAll('[data-field-id]').length,
      propertyRows: document.querySelectorAll('.pp-studio__inspector .pp-props__row').length,
      sheets: document.querySelectorAll('.pp-preview-stage').length,
      expected: count,
    }), count);

    const idle = await test.step(`${count} fields: idle baseline`, async () => {
      await page.waitForTimeout(400);
      const handle = await beginWindow(page);
      await page.waitForTimeout(BASELINE_MS);
      const raw = await endWindow(page, handle);
      return buildWindowResult(raw, handle, BASELINE_MS, uaMemory);
    });

    // Selection on the design canvas: pointerdown -> ring, six times. The editor
    // selects on pointerdown (`startDrag` calls `selectField` before the click
    // event), so the gesture anchor is the pointerdown. Leaves one field selected,
    // so the resize grip is on the canvas for the next step.
    const canvasSelection = await measureSelectionSurface(page, 'canvas', uaMemory);
    expect(canvasSelection.commitMs.matched, 'selection ring never committed on the design canvas').toBeGreaterThan(2);
    expect(canvasSelection.paintMs.matched, 'selection ring was never observed in a frame on the design canvas').toBeGreaterThan(2);

    // Drag.
    const dragHandle = await beginWindow(page);
    const dragWall = Date.now();
    const dragEvidence = await test.step(`${count} fields: drag`, () => dragField(page));
    const dragMs = Date.now() - dragWall;
    const drag = buildWindowResult(await endWindow(page, dragHandle), dragHandle, dragMs, uaMemory);
    expect(dragEvidence.leftAfter, 'drag did not move the field').not.toBe(dragEvidence.leftBefore);
    expect(drag.frame.frames, 'too few frames to report').toBeGreaterThan(4);

    // Resize from the corner grip (target is still selected).
    const resizeHandle = await beginWindow(page);
    const resizeWall = Date.now();
    const resizeEvidence = await test.step(`${count} fields: resize`, () => resizeField(page));
    const resizeMs = Date.now() - resizeWall;
    const resize = buildWindowResult(await endWindow(page, resizeHandle), resizeHandle, resizeMs, uaMemory);
    expect(resizeEvidence.widthAfter, 'resize did not change the field size').not.toBe(resizeEvidence.widthBefore);

    // Expanded canvas: the same viewport model as the design canvas. Measure
    // selection inside the dialog first, then zoom and pan the same stage.
    // The command is the studio toolbar's overflow-menu item (the design pane's
    // canvas toolbar is not painted inside the studio).
    await page.locator('.pp-studio__menu summary').click();
    await page.locator('.pp-studio__menu').getByRole('menuitem', { name: 'Expand canvas' }).click();
    await expect(page.locator('.paper-preview-modal__sheet-stage')).toBeVisible();
    await observeCanvas(page, '.paper-preview-modal__canvas', true);
    const expandedSelection = await measureSelectionSurface(page, 'expanded', uaMemory);
    expect(expandedSelection.commitMs.matched, 'selection ring never committed in the expanded canvas').toBeGreaterThan(2);
    expect(expandedSelection.paintMs.matched, 'selection ring was never observed in a frame in the expanded canvas').toBeGreaterThan(2);

    const zoomHandle = await beginWindow(page);
    const zoomWall = Date.now();
    const zoomEvidence = await test.step(`${count} fields: zoom`, () => zoomWithCtrlWheel(page));
    const zoomMs = Date.now() - zoomWall;
    const zoom = buildWindowResult(await endWindow(page, zoomHandle), zoomHandle, zoomMs, uaMemory);
    expect(zoomEvidence.readoutAfter, 'zoom did not change the zoom readout').not.toBe(zoomEvidence.readoutBefore);
    expect(Number(zoomEvidence.zoomAfter), 'the viewport did not publish a new data-canvas-zoom').not.toBe(Number(zoomEvidence.zoomBefore));
    expect(zoomEvidence.baseScaleBefore, 'the expanded canvas must publish the same data-canvas-base-scale as the studio canvas').not.toBeNull();

    const panHandle = await beginWindow(page);
    const panWall = Date.now();
    const panEvidence = await test.step(`${count} fields: pan`, () => panPreviewStage(page));
    const panMs = Date.now() - panWall;
    const pan = buildWindowResult(await endWindow(page, panHandle), panHandle, panMs, uaMemory);
    const panMoved = Number(panEvidence.panXAfter) !== Number(panEvidence.panXBefore)
      || Number(panEvidence.panYAfter) !== Number(panEvidence.panYBefore);
    expect(panMoved, 'pan did not move the viewport transform').toBe(true);
    expect(Number(panEvidence.stageScrollTop), 'the expanded stage must not scroll: the viewport transforms its content').toBe(0);

    await page.getByRole('button', { name: 'Close Preview' }).click();
    await expect(page.locator('.paper-preview-modal')).toHaveCount(0);
    // Choosing an item in the toolbar's overflow menu leaves the <details> open;
    // its sheet floats over the inspector, so the operator dismisses it explicitly
    // before the measured interactions continue.
    if (await page.locator('.pp-studio__menu-sheet').isVisible()) {
      await page.locator('.pp-studio__menu summary').click();
    }
    await expect(page.locator('.pp-studio__menu-sheet')).toBeHidden();

    // Fullscreen editing: the shell grows, the canvas viewport is the same object,
    // so the same probe must produce the same behaviour.
    await page.getByRole('button', { name: 'Hide panels (focus canvas)' }).click();
    await expect(page.locator('.pp-studio[data-focus="true"]')).toBeVisible();
    // "Fullscreen" is the panels leaving the screen; the canvas keeps the same
    // viewport object, so the published state stays directly comparable.
    await expect(page.locator('.pp-studio__inspector')).toHaveCount(0);
    await expect(page.locator('.pp-studio__rail')).toHaveCount(0);
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await page.waitForTimeout(250);
    const fullscreenSelection = await measureSelectionSurface(page, 'fullscreen', uaMemory);
    expect(fullscreenSelection.commitMs.matched, 'selection ring never committed in fullscreen').toBeGreaterThan(2);
    expect(fullscreenSelection.paintMs.matched, 'selection ring was never observed in a frame in fullscreen').toBeGreaterThan(2);
    // Fullscreen only hands the shell the whole viewport; the canvas viewport is
    // the same PreviewPanel instance. Assert the published state and both gesture
    // paths still work there, so fullscreen is not a separate navigation model.
    const fullscreenContent = '.pp-studio[data-focus="true"] .pp-canvas-viewport__content';
    const fullscreenBefore = await canvasViewportState(page, fullscreenContent);
    expect(fullscreenBefore.baseScale, 'fullscreen must publish data-canvas-base-scale').not.toBeNull();
    const fullscreenViewport = page.locator('.pp-studio[data-focus="true"] .pp-canvas-viewport');
    const fullscreenBox = await fullscreenViewport.boundingBox();
    if (!fullscreenBox) throw new Error('fullscreen canvas viewport has no box');
    await page.mouse.move(fullscreenBox.x + fullscreenBox.width / 2, fullscreenBox.y + fullscreenBox.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    const fullscreenZoomed = await canvasViewportState(page, fullscreenContent);
    expect(Number(fullscreenZoomed.zoom), 'ctrl+wheel must zoom the fullscreen canvas').toBeGreaterThan(Number(fullscreenBefore.zoom));
    expect(fullscreenZoomed.baseScale, 'the base scale must not change with zoom').toBe(fullscreenBefore.baseScale);
    await page.mouse.wheel(0, 160);
    await page.waitForTimeout(60);
    const fullscreenPanned = await canvasViewportState(page, fullscreenContent);
    const fullscreenPanMoved = fullscreenPanned.panX !== fullscreenZoomed.panX || fullscreenPanned.panY !== fullscreenZoomed.panY;
    expect(fullscreenPanMoved, 'plain wheel must pan the fullscreen canvas').toBe(true);
    await page.getByRole('button', { name: 'Show panels' }).click();
    await expect(page.locator('.pp-studio[data-focus="true"]')).toHaveCount(0);
    (zoomEvidence as Record<string, unknown>).panMoved = panMoved;
    (zoomEvidence as Record<string, unknown>).fullscreen = {
      baseScale: fullscreenBefore.baseScale,
      zoomBefore: fullscreenBefore.zoom,
      zoomAfter: fullscreenZoomed.zoom,
      panMoved: fullscreenPanMoved,
    };

    // Split view: the production preview is mounted, so the edit is measured
    // with the live document updating next to the canvas — the real condition.
    await page.locator('.pp-studio__mode[data-mode="split"]').click();
    await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', 'split');
    await expect(page.locator('iframe[data-printops-preview-html]')).toBeVisible();
    await observeCanvas(page, '.pp-preview-stage', true);
    await observeCanvas(page, '.pp-studio__inspector', true);
    await observeCanvas(page, '.pp-studio__rail', true);
    await observeCanvas(page, '.print-preview', true);
    await installPreviewProbe(page);
    await installEditProbe(page);

    // With nothing selected the inspector shows the paper settings, so the edit
    // target is selected on the canvas first and the keystroke window opens on the
    // element properties — the same operator path the old form panel's X input was.
    await page.locator(`.pp-studio__pane--design [data-field-id="${TARGET_FIELD_ID}"]`).click();
    await expect(page.locator('.pp-studio__inspector .pp-props input[aria-label="X (mm)"]')).toBeVisible();

    const editHandle = await beginWindow(page);
    const editWall = Date.now();
    const editEvidence = await test.step(`${count} fields: property edit`, () => typeIntoInspectorX(page));
    const editMs = Date.now() - editWall;
    const edit = buildWindowResult(await endWindow(page, editHandle), editHandle, editMs, uaMemory);
    const editLatency = editLatencyStats(await readEditProbe(page));
    await page.waitForTimeout(PREVIEW_SETTLE_MS);
    const preview = await readPreviewProbe(page);
    const previewNumbers = previewLatency(preview);
    expect(previewNumbers.keystrokes, 'the inspector input produced no input events').toBeGreaterThan(EDIT_ROUNDS);
    expect(previewNumbers.srcdocMutations, 'the live output document never re-rendered').toBeGreaterThan(0);
    expect(previewNumbers.srcdocMs, 'live output did not refresh after the last keystroke').not.toBeNull();
    expect(editLatency.inputValue.matched, 'no keystroke reached the inspector input').toBeGreaterThan(EDIT_ROUNDS);
    expect(editLatency.canvasCommit.matched, 'no keystroke reached the canvas').toBeGreaterThan(EDIT_ROUNDS);

    // Document integrity: the stress case must survive its own interactions and
    let integrity: Record<string, unknown> | null = null;
    if (count === STRESS_COUNT) {
      integrity = await test.step(`${count} fields: document integrity + save round-trip`, async () => {
        const canvasFieldsAfter = await page.locator('.pp-canvas-field').count();
        expect(canvasFieldsAfter, 'the stress interactions lost canvas field nodes').toBe(count);
        const inspectorX = Number(await page.locator('.pp-studio__inspector .pp-props input[aria-label="X (mm)"]').first().inputValue());
        await page.locator('.pp-studio__bar button[data-save-status]').click();
        await expect
          .poll(() => harness.writes.filter((write) => write.method === 'PUT').length, { timeout: 30_000 })
          .toBeGreaterThan(0);
        const put = harness.writes.filter((write) => write.method === 'PUT').pop();
        const posted = (put?.body ?? null) as { fields?: Array<Record<string, unknown>> } | null;
        const postedFields = posted?.fields ?? [];
        const seeded = seedFields(count);
        const ids = new Set(postedFields.map((field) => String(field.id)));
        const untouchedProbes = seeded
          .filter((field) => field.id !== TARGET_FIELD_ID)
          .filter((_field, index, all) => index === 0 || index === Math.floor(all.length / 2) || index === all.length - 1);
        const coordinateChecks = untouchedProbes.map((field) => {
          const postedField = postedFields.find((entry) => String(entry.id) === field.id);
          return {
            id: field.id,
            seeded: { xMm: field.xMm, yMm: field.yMm },
            posted: postedField ? { xMm: postedField.xMm, yMm: postedField.yMm } : null,
            ok: Boolean(postedField) && Number(postedField?.xMm) === field.xMm && Number(postedField?.yMm) === field.yMm,
          };
        });
        const postedTarget = postedFields.find((entry) => String(entry.id) === TARGET_FIELD_ID) ?? null;
        const targetX = Number(postedTarget?.xMm);
        expect(postedFields.length, 'the saved profile no longer has 500 fields').toBe(count);
        expect(ids.size, 'the saved profile has duplicate field ids').toBe(count);
        expect(coordinateChecks.every((check) => check.ok), 'a field that was never touched lost its coordinates').toBe(true);
        // Tolerance: the app may normalise the edited coordinate (the drag path
        // already rounds to 0.1 mm), so allow a tenth of a millimetre; the point
        // of the check is that the edited value survived the round-trip at all.
        expect(Math.abs(targetX - inspectorX), 'the edited field did not persist its new X').toBeLessThanOrEqual(0.1);
        return {
          canvasFieldsAfter,
          putPath: put?.path ?? null,
          postedFieldCount: postedFields.length,
          postedUniqueIds: ids.size,
          seededFieldCount: seeded.length,
          target: { inspectorX, postedX: Number.isFinite(targetX) ? targetX : null, postedWidthMm: Number(postedTarget?.barcodeWidthMm) },
          untouchedProbes: coordinateChecks,
          documentIntact: postedFields.length === count && ids.size === count && coordinateChecks.every((check) => check.ok),
        };
      });
      // Saving returns to the library; the editor is gone.
      await expect(page.locator('.pp-studio')).toHaveCount(0, { timeout: 30_000 });
    }

    const base: Omit<CaseResult, 'verdict'> = {
      elements: count,
      gated: GATED_COUNTS.has(count),
      layout: seedLayout(count),
      dom,
      openMs,
      idle,
      interactions: { drag, resize, zoom, pan, edit },
      interactionEvidence: {
        drag: dragEvidence,
        resize: resizeEvidence,
        zoom: zoomEvidence,
        pan: panEvidence,
        edit: editEvidence,
      },
      selection: canvasSelection,
      selectionSurfaces: {
        canvas: canvasSelection,
        expanded: expandedSelection,
        fullscreen: fullscreenSelection,
      },
      editLatency,
      preview: { ...previewNumbers, budgetMs: BUDGET.previewMs, verdict: 'PENDING' },
      integrity,
      appRenderCounter,
    };
    const verdict = caseVerdict(base);
    base.preview.verdict = verdict.preview;
    const caseResult: CaseResult = { ...base, verdict };
    cases.push(caseResult);

    console.log(
      `[perf-matrix] ${count} fields done: drag p95 ${fixed1(drag.frame.p95Ms)}ms, resize ${fixed1(resize.frame.p95Ms)}ms, `
      + `zoom ${fixed1(zoom.frame.p95Ms)}ms, pan ${fixed1(pan.frame.p95Ms)}ms, edit ${fixed1(edit.frame.p95Ms)}ms, `
      + `selection p95 ${fixed1(canvasSelection.commitMs.p95Ms)}/${fixed1(expandedSelection.commitMs.p95Ms)}/${fixed1(fullscreenSelection.commitMs.p95Ms)}ms (canvas/dialog/fullscreen), `
      + `preview ${fixed1(previewNumbers.srcdocMs)}ms — ${verdict.overall}`,
    );
  }

  // ── report ────────────────────────────────────────────────────────────────
  expect(environment, 'environment was never captured').not.toBeNull();
  const environmentInfo = environment as EnvironmentInfo;
  const durationMs = Date.now() - startedAt;

  const failedCells = cases.flatMap((caseResult) => [
    ...caseResult.verdict.cells
      .filter((cell) => cell.verdict === 'FAIL')
      .map((cell) => `${cell.interaction}@${caseResult.elements} p95 ${fixed1(cell.p95Ms)}ms > ${cell.budgetMs}ms`),
    ...caseResult.verdict.selectionSurfaces
      .filter((cell) => cell.surface !== 'canvas' && cell.verdict === 'FAIL')
      .map((cell) => `selection[${cell.surface}]@${caseResult.elements} p95 ${fixed1(cell.p95Ms)}ms > ${cell.budgetMs}ms`),
  ]);
  const previewFailed = cases.filter((caseResult) => caseResult.verdict.preview === 'FAIL')
    .map((caseResult) => `preview@${caseResult.elements} ${fixed1(caseResult.preview.srcdocMs)}ms > ${BUDGET.previewMs}ms`);
  const stressCase = cases.find((caseResult) => caseResult.elements === STRESS_COUNT);
  const summary = {
    phase: RUN_LABEL,
    verdict: failedCells.length === 0 && previewFailed.length === 0 ? 'PASS' : 'FAIL',
    gatedCounts: [...GATED_COUNTS],
    failedCells,
    preview: {
      verdict: previewFailed.length === 0 ? 'PASS' : 'FAIL',
      budgetMs: BUDGET.previewMs,
      worstMs: cases.reduce<number | null>((worst, caseResult) => {
        if (caseResult.preview.srcdocMs === null) return worst;
        return worst === null ? caseResult.preview.srcdocMs : Math.max(worst, caseResult.preview.srcdocMs);
      }, null),
      byElements: cases.map((caseResult) => ({ elements: caseResult.elements, srcdocMs: caseResult.preview.srcdocMs, documentMs: caseResult.preview.documentMs, verdict: caseResult.verdict.preview })),
    },
    stress: {
      elements: STRESS_COUNT,
      documentIntact: stressCase?.integrity ? Boolean(stressCase.integrity.documentIntact) : null,
      preview: stressCase?.preview.srcdocMs ?? null,
    },
    selection: {
      budgetMs: { upTo250: BUDGET.selectionP95Ms, stress500: BUDGET.selectionStressP95Ms },
      surfaces: [...SELECTION_SURFACES],
      byElements: cases.map((caseResult) => ({
        elements: caseResult.elements,
        gated: caseResult.gated,
        budgetMs: selectionBudgetMs(caseResult.elements),
        surfaces: Object.fromEntries(SELECTION_SURFACES.map((surface) => {
          const selection = caseResult.selectionSurfaces[surface];
          const verdict = caseResult.verdict.selectionSurfaces.find((cell) => cell.surface === surface);
          return [surface, {
            commitP95Ms: selection.commitMs.p95Ms,
            paintP95Ms: selection.paintMs.p95Ms,
            samples: selection.samples,
            verdict: verdict?.verdict ?? 'NO DATA',
          }];
        })),
      })),
    },
    slowest: cases
      .flatMap((caseResult) => (['drag', 'resize', 'zoom', 'pan', 'edit'] as WindowedKey[])
        .map((key) => ({ elements: caseResult.elements, interaction: key, p95Ms: caseResult.interactions[key].frame.p95Ms })))
      .sort((a, b) => b.p95Ms - a.p95Ms)
      .slice(0, 5),
    durationMs,
  };

  let comparison: ReturnType<typeof buildComparison> | null = null;
  if (BASELINE_PATH && existsSync(BASELINE_PATH)) {
    try {
      comparison = buildComparison(JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Record<string, any>, cases);
    } catch (error) {
      console.log(`[perf-matrix] could not read the baseline at ${BASELINE_PATH}: ${String(error)}`);
    }
  }

  const method = {
    sampling: 'one requestAnimationFrame loop inside the page for the whole run; a measurement window is a [t0, t1] slice of that timeline, with no idle padding',
    pacing: `fixed cadence, each step aimed at start + n * step (${POINTER_STEP_MS} ms pointer / ${WHEEL_GAP_MS} ms wheel / ${KEY_GAP_MS} ms key); a slow renderer stretches the window, not the cadence`,
    drag: `${POINTER_STEPS} pointermove steps on the target barcode, delta ${DRAG_DX_PX}x${DRAG_DY_PX}px`,
    resize: `${POINTER_STEPS} pointermove steps on the corner grip, delta ${RESIZE_DX_PX}x${RESIZE_DY_PX}px`,
    zoom: `${WHEEL_EVENTS} ctrl+wheel events over the expanded canvas stage; the shared useCanvasViewport zooms about the cursor and publishes data-canvas-zoom / data-canvas-scale`,
    pan: `${WHEEL_EVENTS} plain-wheel events over the expanded canvas stage; the shared useCanvasViewport pans its transformed content, so the stage itself never scrolls (asserted)`,
    edit: `${EDIT_ROUNDS} rounds x ${KEYS_PER_ROUND} keystrokes into the inspector "X (mm)" numeric input`,
    selection: `${SELECTION_SAMPLES} x (clear the current selection, then click the target) on each of the three surfaces that share the viewport model: ${SURFACE_TITLES.canvas}, ${SURFACE_TITLES.expanded}, ${SURFACE_TITLES.fullscreen}; commit = MutationObserver on aria-pressed/style, paint = first frame the ring's outline is observable on the printed content layer (.pp-canvas-field__content)`,
    selectionSurfaces: 'canvas and fullscreen clear with Escape (stage keyboard contract); the expanded dialog moves the selection through its own field list, because the modal focus trap owns Escape',
    viewportParity: 'normal, expanded and fullscreen all mount useCanvasViewport: the probe reads data-canvas-scale / data-canvas-base-scale from each surface, checks ctrl+wheel zoom about the cursor and plain-wheel pan on the expanded stage, and re-checks zoom/pan/base-scale in fullscreen',
    idle: `${BASELINE_MS} ms with nothing happening: the environment floor`,
    frameStats: 'p50/p95/p99 nearest-rank over frame intervals inside the window; FPS = 1000 / mean interval',
    droppedFrame: `interval > ${DROPPED_FRAME_MS} ms (one 60 Hz frame); severe > ${SEVERE_FRAME_MS} ms`,
    longTasks: `PerformanceObserver('longtask') entries overlapping the window (> ${LONG_FRAME_MS} ms blocks) plus an always-computed frame-interval proxy (frames > ${LONG_FRAME_MS} ms)`,
    memory: 'performance.memory.usedJSHeapSize before/after each window; measureUserAgentSpecificMemory when the context is cross-origin isolated',
    renders: appRenderCounter.note,
    preview: 'every keystroke -> MutationObserver on the live-output iframe srcdoc attribute, attributed per repaint to the keystroke that caused it, plus the iframe load event',
    selectionGrading: `graded on pointerdown -> ring commit on every surface: p95 <= ${BUDGET.selectionP95Ms} ms up to 250 fields and <= ${BUDGET.selectionStressP95Ms} ms at 500 (the editor commits the ring on pointerdown, before the click event, so that is the gesture anchor); the paint value is quantised to the display frame, where 16.7 ms is the floor and > 33.4 ms means a frame was missed`,
    integrity: '500-field stress case: canvas node count after all interactions, then a PUT intercepted and compared with the seeded document',
    note: 'budget misses are reported as verdicts, never asserted; the 500-field case is a stress case and is not gated',
  };

  const report = {
    schemaVersion: SCHEMA_VERSION,
    runLabel: RUN_LABEL,
    generatedAt: new Date().toISOString(),
    durationMs,
    spec: 'apps/web/e2e/paper-profile-perf.spec.ts',
    environment: environmentInfo,
    target: {
      surface: 'Paper Profile Studio (apps/web)',
      bundle: 'apps/web/dist production bundle, served statically, Chromium via Playwright',
      mockedApi: ['GET /api/v1/paper-profiles', 'PUT /api/v1/paper-profiles/:id'],
      viewport: VIEWPORT,
      elementCounts: [...ELEMENT_COUNTS],
      targetField: TARGET_FIELD_ID,
    },
    budget: {
      interactionP95Ms: BUDGET.interactionP95Ms,
      selectionP95Ms: BUDGET.selectionP95Ms,
      selectionStressP95Ms: BUDGET.selectionStressP95Ms,
      gatedCounts: [...GATED_COUNTS],
      previewMs: BUDGET.previewMs,
      droppedFrameMs: DROPPED_FRAME_MS,
      longFrameMs: LONG_FRAME_MS,
      note: 'p95 frame interval <= 16.7 ms up to 250 fields for drag/resize/zoom/pan/edit; selection (a one-shot commit, not a frame cadence) <= 50 ms up to 250 fields and <= 100 ms at 500 on all three canvas surfaces; live-output refresh <= 100 ms',
    },
    method,
    cases,
    summary,
    comparison,
  };

  mkdirSync(dirname(RESULT_JSON), { recursive: true });
  writeFileSync(RESULT_JSON, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const markdown = [
    `# Paper Profile Studio — interaction performance matrix (${RUN_LABEL})`,
    '',
    `Generated ${report.generatedAt} in ${(durationMs / 1000).toFixed(1)} s against the production bundle. Budget misses are verdicts, not failures.`,
    '',
    '## Environment',
    '',
    environmentMarkdown(environmentInfo, RUN_LABEL),
    '',
    '## Method',
    '',
    markdownTable(['item', 'value'], Object.entries(method).map(([key, value]) => [key, String(value)])),
    '',
    '## Frame intervals per interaction',
    '',
    frameTable(cases),
    '',
    '## Cost per interaction (long tasks, heap, render counts)',
    '',
    costTable(cases),
    '',
    '## Selection per surface (pointerdown -> ring commit)',
    '',
    selectionSurfaceTable(cases),
    '',
    'The design canvas, the expanded-canvas dialog and fullscreen all mount the same `useCanvasViewport`; the same probe is run on each.',
    '',
    '## Selection, edit and live-output latency',
    '',
    latencyTable(cases),
    '',
    '## Budget verdicts',
    '',
    verdictTable(cases),
    '',
    `Selection is graded on click -> ring commit (p95 <= ${BUDGET.interactionP95Ms} ms); the paint figure next to it is frame-quantised. 500 fields is a stress case: reported, not gated.`,
    '',
    ...(comparison
      ? [
        `## Before / after (${comparison.baselinePath})`,
        '',
        comparisonMarkdown(comparison),
        '',
        `Verdict changes: ${comparison.changes.length > 0 ? comparison.changes.join('; ') : 'none'}.`,
        '',
      ]
      : []),
    '## Summary',
    '',
    markdownTable(['field', 'value'], [
      ['overall verdict', summary.verdict],
      ['failed cells', summary.failedCells.length > 0 ? summary.failedCells.join('; ') : 'none'],
      ['preview verdict', `${summary.preview.verdict} (worst ${fixed1(summary.preview.worstMs)} ms, budget ${summary.preview.budgetMs} ms)`],
      ['stress case (500 fields)', summary.stress.documentIntact === null ? 'not measured' : summary.stress.documentIntact ? 'document intact after interactions and save round-trip' : 'DOCUMENT DAMAGED'],
      ['slowest cells', summary.slowest.map((entry) => `${entry.interaction}@${entry.elements} ${fixed1(entry.p95Ms)}ms`).join(', ')],
      ['app render counter', appRenderCounter.found ? appRenderCounter.keys.join(', ') : 'none exposed — MutationObserver proxy used'],
    ]),
    '',
    `JSON: ${RESULT_JSON}`,
    '',
  ].join('\n');
  writeFileSync(RESULT_MD, markdown, 'utf8');

  console.log('');
  console.log(`Paper Profile Studio — performance matrix (${RUN_LABEL}) — Chromium ${chromiumVersion}, ${VIEWPORT.width}x${VIEWPORT.height}, headless=${environmentInfo.headless}, software rasterisation=${String(environmentInfo.softwareRasterisation)}`);
  console.log(`OS ${environmentInfo.os.type} ${environmentInfo.os.release} · ${environmentInfo.cpu.cores} cores · bundle build ${environmentInfo.bundle.buildMs === null ? 'n/a' : `${((environmentInfo.bundle.buildMs as number) / 1000).toFixed(1)} s`}`);
  console.log('');
  console.log('FRAME INTERVALS (ms) — p50 / p95 / p99 / fps / dropped');
  console.log(frameTable(cases));
  console.log('');
  console.log('COST — long tasks / heap / render counts');
  console.log(costTable(cases));
  console.log('');
  console.log('SELECTION (ms) — pointerdown -> ring commit, per surface (budget 50 ms up to 250, 100 ms at 500)');
  console.log(selectionSurfaceTable(cases));
  console.log('');
  console.log('LATENCY (ms, p50 / p95) — selection, edit, live output');
  console.log(latencyTable(cases));
  console.log('');
  console.log('VERDICTS (budget p95 <= 16.7 ms up to 250 fields, preview <= 100 ms)');
  console.log(verdictTable(cases));
  if (comparison) {
    console.log('');
    console.log(`BEFORE / AFTER (${comparison.baselinePath})`);
    console.log(comparisonMarkdown(comparison));
    console.log(`verdict changes: ${comparison.changes.length > 0 ? comparison.changes.join('; ') : 'none'}`);
  }
  console.log('');
  console.log(`summary: ${summary.verdict}; failed cells: ${summary.failedCells.length > 0 ? summary.failedCells.join('; ') : 'none'}`);
  console.log(`preview: ${summary.preview.verdict} — worst ${fixed1(summary.preview.worstMs)} ms (budget ${summary.preview.budgetMs} ms)`);
  console.log(`stress 500: ${summary.stress.documentIntact === null ? 'not measured' : summary.stress.documentIntact ? 'document intact' : 'DOCUMENT DAMAGED'}`);
  console.log(`results: ${RESULT_JSON}`);
  console.log(`report:  ${RESULT_MD}`);
  console.log('');
});


// ── selection cost breakdown (temporary profiling harness) ────────────────────

/**
 * Prints where a selection change spends its time on an instrumented build.
 *
 * Requires a bundle built with `VITE_PP_PERF=1` (the app then records
 * `performance.mark` / `performance.measure` spans per component render plus the
 * commit point). Run one element count at a time:
 *
 *   PERF_MATRIX=1 PERF_PROFILE=1 PERF_PROFILE_TAG=before \
 *     PERF_BUNDLE_DIR=artifacts/browser/bundles/profile-before \
 *     npx playwright test --config=artifacts/browser/playwright.perf.config.ts \
 *     --workers=1 -g "selection cost breakdown"
 */
test('selection cost breakdown (instrumented build only)', async ({ page }) => {
  test.skip(process.env.PERF_PROFILE !== '1', 'set PERF_PROFILE=1 against a VITE_PP_PERF=1 build');
  test.setTimeout(300_000);
  await page.setViewportSize(VIEWPORT);
  await installEditorHarness(page);
  const count = Number(process.env.PERF_PROFILE_COUNT ?? '250');
  const tag = (process.env.PERF_PROFILE_TAG ?? 'run').trim() || 'run';
  // `installHarness` serves the document from the live `apps/web/dist`; when the
  // caller names a snapshot, serve that snapshot's documents and assets instead
  // (exactly like the matrix test does).
  const bundleDir = (process.env.PERF_BUNDLE_DIR ?? '').trim();
  if (bundleDir) await serveBundle(page, bundleDir);
  harness.profile = profileFor(count);
  harness.writes = [];

  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  await page.getByRole('button', { name: `Edit: Perf ${count} fields` }).click();
  await expect(page.locator('.pp-studio')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.pp-canvas-field')).toHaveCount(count, { timeout: 120_000 });
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', 'design');
  await expect(page.locator('.pp-studio__mode[data-mode="design"]')).toHaveAttribute('aria-selected', 'true');
  await page.waitForTimeout(800);
  const samples = Number(process.env.PERF_PROFILE_SAMPLES ?? '6');
  const round = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);
  const median = (values: number[]): number | null => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const describeCycle = (cycle: Record<string, any>, phase: string) => {
    const byName: Record<string, number> = {};
    for (const entry of cycle.entries) byName[entry.name] = (byName[entry.name] ?? 0) + entry.durationMs;
    const firstRender = cycle.entries.length > 0 ? Math.min(...cycle.entries.map((entry: any) => entry.start)) : null;
    const lastEnd = cycle.entries.length > 0
      ? Math.max(...cycle.entries.map((entry: any) => entry.start + entry.durationMs))
      : null;
    return {
      phase,
      latencyMs: round(cycle.commitAt - cycle.downAt),
      handlerMs: round(firstRender === null ? null : firstRender - cycle.downAt),
      renderMs: round(lastEnd === null ? null : lastEnd - firstRender),
      commitMs: round(lastEnd === null ? null : cycle.commitAt - lastEnd),
      byName: Object.fromEntries(Object.entries(byName).map(([name, value]) => [name, round(value)])),
      counts: cycle.counts,
      passCount: cycle.entries.filter((entry: any) => entry.name === 'PaperCanvas').length,
    };
  };
  /** Runs warm-up + measured selection clicks on the surface in front of the page. */
  const measureSurface = async (warmups: number) => {
    const from = await page.evaluate(() => (window as unknown as { __ppPerf?: { cycles?: unknown[] } }).__ppPerf?.cycles?.length ?? 0);
    for (let index = 0; index < warmups + samples; index += 1) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(120);
      await page.locator(`[data-field-id="${TARGET_FIELD_ID}"]`).click();
      await page.waitForTimeout(260);
    }
    const cycles = await page.evaluate((offset) => {
      const bag = (window as unknown as { __ppPerf?: { cycles: Array<Record<string, any>> } }).__ppPerf;
      return (bag?.cycles ?? []).slice(offset);
    }, from);
    return cycles
      .filter((cycle) => cycle.commitAt !== null)
      .map((cycle, index) => describeCycle(cycle, index < warmups ? 'warmup' : 'measured'));
  };
  const summarise = (label: string, cycles: Array<Record<string, any>>) => {
    const measured = cycles.filter((cycle) => cycle.phase === 'measured');
    const names = [...new Set(measured.flatMap((cycle) => Object.keys(cycle.byName)))].sort();
    return {
      surface: label,
      latencyMs: { median: round(median(measured.map((c) => c.latencyMs as number))), max: round(Math.max(...measured.map((c) => c.latencyMs as number))) },
      warmupLatencyMs: cycles.filter((cycle) => cycle.phase === 'warmup').map((cycle) => cycle.latencyMs),
      handlerMs: round(median(measured.map((c) => c.handlerMs as number))),
      renderMs: round(median(measured.map((c) => c.renderMs as number))),
      commitMs: round(median(measured.map((c) => c.commitMs as number))),
      renderPasses: round(median(measured.map((c) => c.passCount as number))),
      components: Object.fromEntries(names.map((name) => [name, round(median(measured.map((c) => (c.byName[name] as number | undefined) ?? 0)))])),
      counts: Object.fromEntries(Object.keys(measured[0]?.counts ?? {}).map((name) => [
        name,
        round(median(measured.map((c) => (c.counts[name] as number | undefined) ?? 0))),
      ])),
    };
  };

  const canvasCycles = await measureSurface(1);

  // Fullscreen: same viewport object, larger shell. The first click after the
  // shell grows is the one that pays the document's reflow, so two warm-up
  // gestures run before the measured window.
  await page.getByRole('button', { name: 'Hide panels (focus canvas)' }).click();
  await expect(page.locator('.pp-studio[data-focus="true"]')).toBeVisible();
  await page.waitForTimeout(300);
  const fullscreenCycles = await measureSurface(2);

  const report = {
    tag,
    count,
    canvas: summarise('canvas', canvasCycles),
    fullscreen: summarise('fullscreen', fullscreenCycles),
    cycles: { canvas: canvasCycles, fullscreen: fullscreenCycles },
  };
  const out = join(RESULT_DIR, `perf-breakdown.${tag}.${count}.json`);
  mkdirSync(RESULT_DIR, { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`[perf-breakdown] ${count} fields (${tag}) canvas: ${JSON.stringify(report.canvas)}`);
  console.log(`[perf-breakdown] ${count} fields (${tag}) fullscreen: ${JSON.stringify(report.fullscreen)}`);
  console.log(`[perf-breakdown] wrote ${out}`);
  expect(report.canvas.latencyMs.median, 'no canvas selection cycle was captured — is the bundle instrumented?').not.toBeNull();
  expect(report.fullscreen.latencyMs.median, 'no fullscreen selection cycle was captured').not.toBeNull();
});
