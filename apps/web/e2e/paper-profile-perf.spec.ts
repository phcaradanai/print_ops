/**
 * Paper Profile Studio — measured interaction performance.
 *
 * This spec is a *measurement harness*, not a regression gate. It drives the real
 * operator interactions against the production bundle (drag a field, resize it
 * from the corner grip, ctrl+wheel zoom, wheel pan, type into the inspector),
 * samples frame timings with `requestAnimationFrame` inside the page, and writes
 * the numbers to `artifacts/browser/perf-editor.json` plus a compact table on
 * stdout. Budget misses are reported, never asserted: the point of the run is the
 * number, and a red test would hide it.
 *
 * Why rAF and not the Performance timeline: the question is "does the canvas keep
 * up with a hand on the pointer", which is exactly the frame cadence the
 * compositor produces. A frame interval above 32 ms means two 60 Hz frames were
 * missed, so that is the long-frame threshold. The product budget for this surface
 * is p95 <= 20 ms (50 fps) and a live-output refresh under 250 ms.
 *
 * Three numbers are reported per interaction, and they answer different questions:
 *   - frame stats (p50/p95/max, long frames) — did the browser keep painting?
 *   - `interactionMs` / `steps` — how long the scripted interaction really took
 *     (a pointer event is acknowledged only after the renderer handles it, so this
 *     is also a blocked-input metric);
 *   - `pointerLatency` (drag only) — in-page timestamp of each `pointermove` minus
 *     the timestamp at which the dragged field's style actually changed. That is
 *     the per-event cost of the editor's React work, free of Playwright overhead.
 * An idle `baseline` sample per element count gives the environment floor: frames
 * dropped with no interaction at all cannot be attributed to the editor.
 *
 * Seeding: `/api/v1/paper-profiles` is mocked through `page.route` exactly like
 * `paper-profile-ux.spec.ts` does (same synthetic-auth harness from `support.ts`),
 * one profile per element count, with N fields laid out on a fixed 120 x 120 mm
 * sheet so the DOM cost — not the paper size — is what changes between rows. The
 * first field is a deliberately isolated barcode: it is the drag / resize / edit
 * target, and every other field starts 15 mm lower, so no sibling ever covers its
 * pointer targets while it moves during a run.
 *
 * Sampled window = the interaction itself, with no idle padding, so p95 describes
 * the interaction and not the silence around it. `frames` and `longFrames` are
 * reported next to every stat so the sample size is visible.
 *
 * Run it alone: `npx playwright test apps/web/e2e/paper-profile-perf.spec.ts --workers=1`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { installHarness } from './support.js';

test.setTimeout(300_000);
test.describe.configure({ mode: 'serial' });

const ELEMENT_COUNTS = [10, 50, 100, 250];
const LARGEST_COUNT = ELEMENT_COUNTS[ELEMENT_COUNTS.length - 1];
/** 40 pointer steps x 36 ms ~= 1.5 s of continuous dragging. */
const POINTER_STEPS = 40;
const POINTER_STEP_MS = 36;
/** 12 wheel events x 115 ms ~= 1.4 s. */
const WHEEL_EVENTS = 12;
const WHEEL_GAP_MS = 115;
/** 10 keystrokes x 140 ms ~= 1.4 s. */
const KEYSTROKES = 10;
const KEY_GAP_MS = 140;
const BASELINE_MS = 1500;
const BUDGET = { p95FrameMs: 20, previewLatencyMs: 250 };
const LONG_FRAME_MS = 32;
const VIEWPORT = { width: 1440, height: 900 };
const TARGET_FIELD_ID = 'f-perf-target';
const DRAG_DX_PX = 24;
const DRAG_DY_PX = 12;
const RESIZE_DX_PX = 18;
const RESIZE_DY_PX = 8;
const TYPED_VALUE = '12.3456789';
const RESULT_PATH = join(process.cwd(), 'artifacts', 'browser', 'perf-editor.json');

const round2 = (value: number): number => Math.round(value * 100) / 100;

type SeededField = {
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
};

/**
 * The interaction target: one barcode, alone in the top-left band of the sheet.
 * A barcode (rather than text) is used because a corner-handle drag changes its
 * width AND height in millimetres, so the resize measurement has an unambiguous
 * visible effect; its canvas box is also the box that prints.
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
    xMm: 3,
    yMm: 3,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
  };
}

/** N fields on a 120 x 120 mm sheet: 10 columns, rows from y = 18 mm down. */
function seedFields(count: number): SeededField[] {
  const fields: SeededField[] = [targetField()];
  const columns = 10;
  for (let index = 0; index < count - 1; index += 1) {
    fields.push({
      id: `f-perf-${index}`,
      key: `perf_${index}`,
      label: `Perf field ${index}`,
      defaultValue: `Value ${index}`,
      type: 'text',
      xMm: round2(3 + (index % columns) * 11.4),
      yMm: round2(18 + Math.floor(index / columns) * 3.9),
      fontSize: 8,
      bold: false,
      color: '#000000',
      align: 'left',
    });
  }
  return fields;
}

function profileFor(count: number): Record<string, unknown> {
  return {
    id: `pp-perf-${count}`,
    code: `perf_${count}_fields`,
    name: `Perf ${count} fields`,
    widthMm: 120,
    heightMm: 120,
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

/** The profile the mocked list endpoint currently serves (swapped per element count). */
const harness = { profile: null as Record<string, unknown> | null };

/**
 * Synthetic auth + document serving + API mocking. Mirrors the harness in
 * `paper-profile-ux.spec.ts`; the list payload is a mutable module binding so one
 * installed route can serve every element count.
 */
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
        route.fulfill({ status: 201, json: harness.profile ?? {} });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'PUT') {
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

// ── frame sampling ────────────────────────────────────────────────────────────

interface RawFrames {
  frames: number[];
  t0: number;
  t1: number;
}

interface PerfStat {
  frames: number;
  intervals: number;
  windowMs: number;
  interactionMs: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  fps: number;
  longFrames: number;
  over20msFrames: number;
}

type Measurement = PerfStat & { evidence: Record<string, unknown> };

async function startFrameSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = { frames: [] as number[], t0: performance.now(), running: true };
    (window as unknown as { __perfFrames?: typeof store }).__perfFrames = store;
    const tick = (timestamp: number) => {
      if (!store.running) return;
      store.frames.push(timestamp);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrameSampler(page: Page): Promise<RawFrames> {
  return page.evaluate(() => {
    const store = (window as unknown as {
      __perfFrames?: { frames: number[]; t0: number; running: boolean };
    }).__perfFrames;
    if (!store) throw new Error('frame sampler was not started');
    store.running = false;
    return { frames: store.frames, t0: store.t0, t1: performance.now() };
  });
}

function nearestRank(sorted: number[], percentile: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(percentile * sorted.length) - 1));
  return sorted[index];
}

function summarize(sample: RawFrames, interactionMs: number): PerfStat {
  const intervals: number[] = [];
  for (let index = 1; index < sample.frames.length; index += 1) {
    intervals.push(sample.frames[index] - sample.frames[index - 1]);
  }
  const sorted = [...intervals].sort((a, b) => a - b);
  const total = intervals.reduce((sum, value) => sum + value, 0);
  const mean = intervals.length > 0 ? total / intervals.length : 0;
  return {
    frames: sample.frames.length,
    intervals: intervals.length,
    windowMs: round2(sample.t1 - sample.t0),
    interactionMs,
    meanMs: round2(mean),
    p50Ms: round2(nearestRank(sorted, 0.5)),
    p95Ms: round2(nearestRank(sorted, 0.95)),
    maxMs: round2(sorted.length > 0 ? sorted[sorted.length - 1] : 0),
    fps: mean > 0 ? Math.round((1000 / mean) * 10) / 10 : 0,
    longFrames: intervals.filter((value) => value > LONG_FRAME_MS).length,
    over20msFrames: intervals.filter((value) => value > BUDGET.p95FrameMs).length,
  };
}

/** Sample frames around one scripted interaction; the window is the interaction. */
async function sampleInteraction(
  page: Page,
  body: () => Promise<Record<string, unknown>>,
): Promise<Measurement> {
  await startFrameSampler(page);
  const startedAt = Date.now();
  const evidence = await body();
  const interactionMs = Date.now() - startedAt;
  const raw = await stopFrameSampler(page);
  return { ...summarize(raw, interactionMs), evidence };
}

/** Frames with nothing happening: the environment floor, not the editor's cost. */
async function sampleIdleBaseline(page: Page): Promise<PerfStat> {
  await page.waitForTimeout(400);
  await startFrameSampler(page);
  await page.waitForTimeout(BASELINE_MS);
  const raw = await stopFrameSampler(page);
  return summarize(raw, raw.t1 - raw.t0);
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

// ── interactions ─────────────────────────────────────────────────────────────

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
    const probe: DragProbe = { moves: [], renders: [], mutationRecords: 0 };
    (window as unknown as { __dragProbe?: DragProbe }).__dragProbe = probe;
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

async function zoomWithCtrlWheel(page: Page): Promise<Record<string, unknown>> {
  const stage = page.locator('.paper-preview-modal__sheet-stage');
  const readout = page.locator('.paper-preview-modal__zoom-readout');
  const stageBox = await stage.boundingBox();
  if (!stageBox) throw new Error('preview sheet stage has no box');
  const centerX = stageBox.x + stageBox.width / 2;
  const centerY = stageBox.y + stageBox.height / 2;
  const readoutBefore = (await readout.innerText()).trim();
  const metricsBefore = await stage.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    scrollHeight: element.scrollHeight,
  }));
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
  const metricsAfter = await stage.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    scrollHeight: element.scrollHeight,
  }));
  return {
    driver,
    readoutBefore,
    readoutAfter,
    scrollWidthBefore: metricsBefore.scrollWidth,
    scrollWidthAfter: metricsAfter.scrollWidth,
    scrollHeightBefore: metricsBefore.scrollHeight,
    scrollHeightAfter: metricsAfter.scrollHeight,
  };
}

async function panPreviewStage(page: Page): Promise<Record<string, unknown>> {
  const stage = page.locator('.paper-preview-modal__sheet-stage');
  const stageBox = await stage.boundingBox();
  if (!stageBox) throw new Error('preview sheet stage has no box');
  await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
  // Panning needs something to pan: zoom until the sheet overflows the stage.
  let extraZoomClicks = 0;
  for (;;) {
    const metrics = await stage.evaluate((element) => ({
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    if (metrics.scrollHeight > metrics.clientHeight + 8 || extraZoomClicks >= 5) break;
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForTimeout(WHEEL_GAP_MS);
    extraZoomClicks += 1;
  }
  const metricsBefore = await stage.evaluate((element) => ({
    scrollTop: element.scrollTop,
    scrollLeft: element.scrollLeft,
  }));
  const pace = createPacer(WHEEL_GAP_MS);
  for (let index = 0; index < WHEEL_EVENTS; index += 1) {
    await page.mouse.wheel(0, 220);
    await pace();
  }
  const metricsAfter = await stage.evaluate((element) => ({
    scrollTop: element.scrollTop,
    scrollLeft: element.scrollLeft,
  }));
  return {
    extraZoomClicks,
    scrollTopBefore: metricsBefore.scrollTop,
    scrollTopAfter: metricsAfter.scrollTop,
    scrollLeftBefore: metricsBefore.scrollLeft,
    scrollLeftAfter: metricsAfter.scrollLeft,
  };
}

async function typeIntoInspectorX(page: Page): Promise<Record<string, unknown>> {
  const input = page.locator('.pp-props input[aria-label="X (mm)"]').first();
  await expect(input).toBeVisible();
  const valueBefore = await input.inputValue();
  await input.click();
  await page.keyboard.press('Control+a');
  // 10 keystrokes; the decimal point is one of them. A number input reports an
  // empty value mid-token, so that keystroke commits nothing — by design.
  const typed = TYPED_VALUE.slice(0, KEYSTROKES);
  const pace = createPacer(KEY_GAP_MS);
  for (let index = 0; index < typed.length; index += 1) {
    await page.keyboard.type(typed[index]);
    await pace();
  }
  const valueAfter = await input.inputValue();
  return { keystrokes: typed.length, valueBefore, valueAfter };
}
// ── live-output (preview) latency probe ───────────────────────────────────────

interface PreviewProbe {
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
    (window as unknown as { __previewProbe?: unknown }).__previewProbe = probe;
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

async function readPreviewProbe(page: Page): Promise<PreviewProbe> {
  return page.evaluate(() => {
    const probe = (window as unknown as { __previewProbe?: PreviewProbe }).__previewProbe;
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

function previewLatency(probe: PreviewProbe): Record<string, number | null> {
  const lastInput = probe.inputs.length > 0 ? probe.inputs[probe.inputs.length - 1] : null;
  const firstAfter = (times: number[]): number | undefined => {
    if (lastInput === null) return undefined;
    return times.find((time) => time >= lastInput);
  };
  const srcdocAt = firstAfter(probe.srcdoc);
  const loadAt = firstAfter(probe.loads);
  return {
    keystrokes: probe.inputs.length,
    srcdocMs: lastInput !== null && srcdocAt !== undefined ? round2(srcdocAt - lastInput) : null,
    documentMs: lastInput !== null && loadAt !== undefined ? round2(loadAt - lastInput) : null,
    srcdocMutations: probe.srcdoc.length,
    documentLoads: probe.loads.length,
    srcdocBytesBefore: probe.srcdocBefore,
    srcdocBytesAfter: probe.srcdocAfter,
  };
}

// ── reporting ─────────────────────────────────────────────────────────────────

const INTERACTION_ORDER = ['drag', 'resize', 'zoom', 'pan', 'edit'] as const;

interface RunResult {
  elements: number;
  dom: Record<string, number>;
  baseline: PerfStat;
  interactions: Record<(typeof INTERACTION_ORDER)[number], Measurement>;
  preview: Record<string, number | null>;
  budget: { verdict: 'PASS' | 'FAIL'; failedOn: string[] };
}

function verdictFor(run: RunResult): { verdict: 'PASS' | 'FAIL'; failedOn: string[] } {
  const failedOn = INTERACTION_ORDER
    .filter((key) => run.interactions[key].p95Ms > BUDGET.p95FrameMs)
    .map((key) => `${key} p95 ${run.interactions[key].p95Ms}ms`);
  const previewMs = run.preview.srcdocMs ?? run.preview.documentMs;
  if (previewMs === null || previewMs === undefined) failedOn.push('preview latency not measured');
  else if (previewMs > BUDGET.previewLatencyMs) failedOn.push(`preview ${previewMs}ms`);
  return { verdict: failedOn.length === 0 ? 'PASS' : 'FAIL', failedOn };
}

function cell(stat: PerfStat): string {
  return `${stat.p95Ms.toFixed(1)}ms/${stat.fps.toFixed(0)}fps`;
}

function formatTable(runs: RunResult[]): string[] {
  const header = [
    'elements',
    'drag p95/fps',
    'resize p95/fps',
    'zoom p95/fps',
    'pan p95/fps',
    'edit p95/fps',
    'preview ms',
    'budget',
  ];
  const rows = runs.map((run) => [
    String(run.elements),
    cell(run.interactions.drag),
    cell(run.interactions.resize),
    cell(run.interactions.zoom),
    cell(run.interactions.pan),
    cell(run.interactions.edit),
    String(run.preview.srcdocMs ?? run.preview.documentMs ?? 'n/a'),
    run.budget.verdict,
  ]);
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => row[column].length)));
  const format = (columns: string[]) =>
    columns.map((value, column) => value.padEnd(widths[column])).join(' | ').trimEnd();
  return [
    format(header),
    widths.map((width) => '-'.repeat(width)).join('-+-'),
    ...rows.map(format),
  ];
}

async function domSnapshot(page: Page): Promise<{ nodes: number; fieldCards: number }> {
  return page.evaluate(() => ({
    nodes: document.querySelectorAll('*').length,
    fieldCards: document.querySelectorAll('.pp-field-row').length,
  }));
}

// ── the run ───────────────────────────────────────────────────────────────────

test('paper profile studio interaction performance', async ({ page }) => {
  // Also set inside the test: the module-level call does not reach the runner.
  test.setTimeout(300_000);
  await page.setViewportSize(VIEWPORT);
  page.on('dialog', (dialog) => void dialog.accept());
  await installEditorHarness(page);

  const runs: RunResult[] = [];
  const attribution: Record<string, unknown>[] = [];
  let env: Record<string, unknown> = {};

  for (const count of ELEMENT_COUNTS) {
    await test.step(`${count} fields: open editor`, async () => {
      harness.profile = profileFor(count);
      await page.goto('/paper-profiles');
      await expect(page.locator('.paper-profiles-page')).toBeVisible();
      await page.getByRole('button', { name: `Edit: Perf ${count} fields` }).click();
      await expect(page.locator('.studio-shell')).toBeVisible();
      await expect(page.locator('.pp-canvas-field')).toHaveCount(count);
      await expect(page.locator('.studio-shell')).toHaveAttribute('data-mode', 'design');
    });

    if (Object.keys(env).length === 0) {
      env = await page.evaluate(() => ({
        userAgent: navigator.userAgent,
        devicePixelRatio: window.devicePixelRatio,
        hardwareConcurrency: navigator.hardwareConcurrency,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
      }));
    }

    const dom = await page.evaluate(() => ({
      nodes: document.querySelectorAll('*').length,
      canvasFields: document.querySelectorAll('[data-field-id]').length,
      fieldCards: document.querySelectorAll('.pp-field-row').length,
      previewIframes: document.querySelectorAll('iframe[data-printops-preview-html]').length,
    }));

    // The floor: frames dropped with nothing happening at all.
    const baseline = await test.step(`${count} fields: idle baseline`, () => sampleIdleBaseline(page));

    // Select the target (pointerdown starts a drag; the click selects, no movement).
    await page.locator(`[data-field-id="${TARGET_FIELD_ID}"]`).click();
    await expect(page.locator('.pp-props')).toBeVisible();
    // The click scrolls the inspector to the matching field card; let it settle.
    await page.waitForTimeout(400);

    const drag = await test.step(`${count} fields: drag`, () =>
      sampleInteraction(page, () => dragField(page)));
    expect(drag.evidence.leftAfter, 'drag did not move the field').not.toBe(drag.evidence.leftBefore);
    expect(drag.frames, 'too few frames to report').toBeGreaterThan(4);

    const resize = await test.step(`${count} fields: resize`, () =>
      sampleInteraction(page, () => resizeField(page)));
    expect(resize.evidence.widthAfter, 'resize did not change the field size')
      .not.toBe(resize.evidence.widthBefore);

    await test.step(`${count} fields: open expanded canvas`, async () => {
      await page.getByRole('button', { name: 'Expand canvas' }).click();
      await expect(page.locator('.paper-preview-modal__sheet-stage')).toBeVisible();
    });
    const zoom = await test.step(`${count} fields: zoom`, () =>
      sampleInteraction(page, () => zoomWithCtrlWheel(page)));
    expect(zoom.evidence.readoutAfter, 'zoom did not change the zoom readout')
      .not.toBe(zoom.evidence.readoutBefore);
    const pan = await test.step(`${count} fields: pan`, () =>
      sampleInteraction(page, () => panPreviewStage(page)));
    expect(Number(pan.evidence.scrollTopAfter), 'pan did not scroll the stage')
      .toBeGreaterThan(Number(pan.evidence.scrollTopBefore));
    await test.step(`${count} fields: close expanded canvas`, async () => {
      await page.getByRole('button', { name: 'Close Preview' }).click();
      await expect(page.locator('.paper-preview-modal')).toHaveCount(0);
    });

    await test.step(`${count} fields: split view`, async () => {
      await page.locator('[role="tab"][data-mode="split"]').click();
      await expect(page.locator('.studio-shell')).toHaveAttribute('data-mode', 'split');
      await expect(page.locator('iframe[data-printops-preview-html]')).toBeVisible();
      await installPreviewProbe(page);
    });
    const edit = await test.step(`${count} fields: property edit`, () =>
      sampleInteraction(page, () => typeIntoInspectorX(page)));
    const preview = await test.step(`${count} fields: preview latency`, async () => {
      const probe = await readPreviewProbe(page);
      return previewLatency(probe);
    });
    expect(preview.keystrokes, 'the inspector input produced no input events').toBeGreaterThan(3);
    expect(preview.srcdocMutations, 'the live output document never re-rendered').toBeGreaterThan(3);
    expect(preview.srcdocMs, 'live output did not refresh after the last keystroke').not.toBeNull();

    const run: RunResult = {
      elements: count,
      dom,
      baseline,
      interactions: { drag, resize, zoom, pan, edit },
      preview,
      budget: { verdict: 'PASS', failedOn: [] },
    };
    run.budget = verdictFor(run);
    runs.push(run);

    // Attribution for the largest count: the inspector column and its field list
    // are always mounted (collapsing them only sets `hidden`), so this pair
    // measures whether hiding the column changes the cost at all.
    if (count === LARGEST_COUNT) {
      const expanded = await sampleInteraction(page, () => dragField(page));
      const expandedDom = await domSnapshot(page);
      await page.getByRole('button', { name: 'Toggle properties inspector' }).click();
      await page.waitForTimeout(400);
      const hidden = await sampleInteraction(page, () => dragField(page));
      const hiddenDom = await domSnapshot(page);
      await page.getByRole('button', { name: 'Toggle properties inspector' }).click();
      attribution.push(
        {
          elements: count,
          view: 'split',
          inspector: 'expanded',
          dragP95Ms: expanded.p95Ms,
          dragFps: expanded.fps,
          longFrames: expanded.longFrames,
          nodes: expandedDom.nodes,
          fieldCards: expandedDom.fieldCards,
        },
        {
          elements: count,
          view: 'split',
          inspector: 'hidden',
          dragP95Ms: hidden.p95Ms,
          dragFps: hidden.fps,
          longFrames: hidden.longFrames,
          nodes: hiddenDom.nodes,
          fieldCards: hiddenDom.fieldCards,
        },
      );
    }
  }

  const table = formatTable(runs);
  const slowest = runs
    .flatMap((run) => INTERACTION_ORDER.map((key) => ({
      interaction: key,
      elements: run.elements,
      p95Ms: run.interactions[key].p95Ms,
      fps: run.interactions[key].fps,
      longFrames: run.interactions[key].longFrames,
    })))
    .sort((a, b) => b.p95Ms - a.p95Ms)
    .slice(0, 2);

  const report = {
    generatedAt: new Date().toISOString(),
    spec: 'apps/web/e2e/paper-profile-perf.spec.ts',
    target: 'apps/web/dist production bundle, served statically, Chromium via Playwright (headless, software rendering)',
    viewport: VIEWPORT,
    env,
    budget: { ...BUDGET, longFrameMs: LONG_FRAME_MS },
    method: {
      sampling: 'requestAnimationFrame loop inside the page; sampled window = the interaction itself',
      pacing: `fixed cadence, each step aimed at start + n * step (${POINTER_STEP_MS}ms pointer / ${WHEEL_GAP_MS}ms wheel / ${KEY_GAP_MS}ms key); a slow renderer stretches the window, not the cadence`,
      drag: `${POINTER_STEPS} pointermove steps on the target field, delta ${DRAG_DX_PX}x${DRAG_DY_PX}px`,
      resize: `${POINTER_STEPS} pointermove steps on the corner grip, delta ${RESIZE_DX_PX}x${RESIZE_DY_PX}px`,
      zoom: `${WHEEL_EVENTS} wheel events with Ctrl held over the expanded canvas stage (the zoom surface)`,
      pan: `${WHEEL_EVENTS} wheel events scrolling the expanded canvas stage after zooming past the viewport`,
      edit: `${KEYSTROKES} keystrokes into the inspector "X (mm)" numeric input`,
      baseline: `${BASELINE_MS}ms idle after the editor mounts: the environment floor`,
      pointerLatency: 'in-page pointermove timestamp -> MutationObserver on the dragged field style (drag only)',
      previewLatency: 'last input event -> MutationObserver on the live output iframe srcdoc attribute, plus the iframe load event',
      note: 'p95 over the interaction window; frames/longFrames expose the sample size, baseline exposes the floor',
    },
    runs,
    attribution,
    table,
    slowest,
  };

  mkdirSync(dirname(RESULT_PATH), { recursive: true });
  writeFileSync(RESULT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const ms = (value: number) => value.toFixed(1);
  console.log('');
  console.log('Paper Profile Studio — interaction performance (Chromium, 1440x900, production bundle)');
  console.log(table.join('\n'));
  console.log(
    `budget: PASS = every p95 frame interval <= ${BUDGET.p95FrameMs}ms (50 fps) AND live-output refresh <= ${BUDGET.previewLatencyMs}ms`,
  );
  for (const run of runs) {
    const failures = run.budget.failedOn.length > 0 ? ` — ${run.budget.failedOn.join('; ')}` : '';
    const latency = run.interactions.drag.evidence.pointerLatency as Record<string, number> | undefined;
    console.log(`  ${run.elements} fields: ${run.budget.verdict}${failures}`);
    console.log(
      `    floor (idle ${run.baseline.windowMs}ms): p50 ${ms(run.baseline.p50Ms)}ms, p95 ${ms(run.baseline.p95Ms)}ms, long ${run.baseline.longFrames}/${run.baseline.intervals}`
      + ` | pointer->field: median ${ms(latency?.medianMs ?? 0)}ms, p95 ${ms(latency?.p95Ms ?? 0)}ms, max ${ms(latency?.maxMs ?? 0)}ms`
      + ` | drag window ${run.interactions.drag.windowMs}ms/${run.interactions.drag.frames}f, edit window ${run.interactions.edit.windowMs}ms, preview ${run.preview.srcdocMs}ms`,
    );
  }
  for (const entry of attribution) {
    console.log(`  attribution: ${entry.elements} fields, inspector ${entry.inspector} — drag p95 ${entry.dragP95Ms}ms / ${entry.dragFps}fps, nodes ${entry.nodes}, field cards ${entry.fieldCards}`);
  }
  console.log(`slowest: ${slowest.map((entry) => `${entry.interaction}@${entry.elements} ${entry.p95Ms}ms`).join(', ')}`);
  console.log(`results: ${RESULT_PATH}`);
  console.log('');
});